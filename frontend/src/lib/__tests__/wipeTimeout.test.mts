import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WipeAbortedError,
  WipeOperationError,
  WipeTimeoutError,
  cancelWipeOperation,
  executeWipeAllData as wipeAllData,
  monitorWipeOperation,
  startWipeOperation,
  verifyVaultEmpty,
  type WipeOperationState,
  type WipeStage,
} from '../apiWipe.ts';

function mockFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
}

function makeOpState(overrides: Partial<WipeOperationState> = {}): WipeOperationState {
  const now = new Date().toISOString();
  return {
    operation_id: 'wipeop_test123',
    correlation_id: 'wipecorr_test123',
    status: 'RUNNING',
    stage: 'wiping_db',
    message: 'Removing database records…',
    progress: { completed: 2, total: 6, percent: 33, unit: 'stages' },
    created_at: now,
    updated_at: now,
    heartbeat_at: now,
    deadline_at: now,
    elapsed_ms: 120,
    cancel_requested: false,
    retryable: false,
    attempt: 1,
    purged_documents: 0,
    purged_exports: 0,
    purged_preview_sessions: 0,
    purged_chunk_sessions: 0,
    purged_files: 0,
    purged_audit_logs: 0,
    purged_idempotency_keys: 0,
    remaining_documents: 0,
    remaining_exports: 0,
    failed_items: [],
    timed_out_stages: [],
    stage_timings_ms: {},
    checkpoint_status: 'skipped',
    vacuum_status: 'skipped',
    verified: false,
    partial: false,
    session_revoked: false,
    ...overrides,
  };
}

test('wipeAllData throws WipeTimeoutError when request exceeds timeoutMs', async () => {
  await mockFetch(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    async () => {
      const stages: WipeStage[] = [];
      await assert.rejects(
        () =>
          wipeAllData('WIPE', {
            timeoutMs: 40,
            onStage: (s) => stages.push(s),
          }),
        (err: unknown) => err instanceof WipeTimeoutError && err.code === 'WIPE_TIMEOUT'
      );
      assert.deepEqual(stages, ['cancelling', 'requesting']);
    }
  );
});

test('wipeAllData throws WipeAbortedError when caller aborts via signal', async () => {
  const controller = new AbortController();
  await mockFetch(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    async () => {
      setTimeout(() => controller.abort(), 20);
      await assert.rejects(
        () =>
          wipeAllData('WIPE', {
            timeoutMs: 5_000,
            signal: controller.signal,
          }),
        (err: unknown) => err instanceof WipeAbortedError && err.code === 'WIPE_ABORTED'
      );
    }
  );
});

test('wipeAllData reports stages in order and returns profiling payload on success', async () => {
  const payload = {
    status: 'DATA_WIPED',
    purged_documents: 1,
    purged_exports: 0,
    purged_preview_sessions: 1,
    purged_chunk_sessions: 0,
    purged_files: 1,
    stage_timings_ms: { wipe_scope_data: 12.3, total: 18.7 },
    timed_out_stages: [],
    partial: false,
  };
  await mockFetch(
    async () =>
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      const stages: WipeStage[] = [];
      const res = await wipeAllData('WIPE', {
        timeoutMs: 5_000,
        onStage: (s) => stages.push(s),
      });
      assert.deepEqual(stages, ['cancelling', 'requesting', 'cleaning_browser']);
      assert.equal(res.status, 'DATA_WIPED');
      assert.equal(res.stage_timings_ms?.total, 18.7);
      assert.equal(res.partial, false);
    }
  );
});

test('wipeAllData surfaces server error message cleanly on non-2xx response', async () => {
  await mockFetch(
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'WIPE_TIMEOUT',
            message: 'Wipe timed out while clearing stored records. Please try again.',
          },
          detail: 'Wipe timed out while clearing stored records. Please try again.',
        }),
        { status: 504, headers: { 'Content-Type': 'application/json' } }
      ),
    async () => {
      await assert.rejects(
        () => wipeAllData('WIPE', { timeoutMs: 5_000 }),
        (err: unknown) =>
          err instanceof WipeOperationError &&
          err.code === 'WIPE_TIMEOUT' &&
          err.message === 'Wipe timed out while clearing stored records. Please try again.'
      );
    }
  );
});

test('startWipeOperation attaches to existing operation on 409 WIPE_IN_PROGRESS', async () => {
  const seenUrls: string[] = [];
  await mockFetch(
    async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.endsWith('/vault/wipe/operations')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'WIPE_IN_PROGRESS',
              message: 'A wipe is already running for this session.',
              details: { operation_id: 'wipeop_existing' },
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(makeOpState({ operation_id: 'wipeop_existing' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async () => {
      const state = await startWipeOperation('WIPE', {
        idempotencyKey: 'wipe_idem_1',
        correlationId: 'wipecorr_1',
      });
      assert.equal(state.operation_id, 'wipeop_existing');
      assert.equal(seenUrls.length, 2);
      assert.ok(seenUrls[1].endsWith('/vault/wipe/operations/wipeop_existing'));
    }
  );
});

test('monitorWipeOperation reconnects across transient network errors and settles on COMPLETED', async () => {
  let polls = 0;
  const reconnectAttempts: number[] = [];
  await mockFetch(
    async () => {
      polls += 1;
      if (polls === 1) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(
        JSON.stringify(
          makeOpState({
            status: 'COMPLETED',
            stage: 'done',
            verified: true,
            progress: { completed: 6, total: 6, percent: 100, unit: 'stages' },
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
    async () => {
      const finalState = await monitorWipeOperation(makeOpState(), {
        pollIntervalMs: 10,
        timeoutMs: 5_000,
        onReconnecting: (attempt) => reconnectAttempts.push(attempt),
      });
      assert.equal(finalState.status, 'COMPLETED');
      assert.equal(finalState.verified, true);
      assert.deepEqual(reconnectAttempts, [1]);
    }
  );
});

test('monitorWipeOperation throws WipeTimeoutError when overall polling exceeds timeoutMs', async () => {
  await mockFetch(
    async () =>
      new Response(JSON.stringify(makeOpState({ status: 'RUNNING' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      await assert.rejects(
        () =>
          monitorWipeOperation(makeOpState(), {
            pollIntervalMs: 15,
            timeoutMs: 40,
          }),
        (err: unknown) => err instanceof WipeTimeoutError && err.code === 'WIPE_TIMEOUT'
      );
    }
  );
});

test('cancelWipeOperation sends POST cancel with correlation header', async () => {
  let capturedMethod = '';
  let capturedCorr = '';
  await mockFetch(
    async (_input, init) => {
      capturedMethod = init?.method ?? '';
      capturedCorr = new Headers(init?.headers).get('X-Correlation-ID') ?? '';
      return new Response(
        JSON.stringify(makeOpState({ status: 'CANCELLING', cancel_requested: true })),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
    async () => {
      const res = await cancelWipeOperation('wipeop_test123', 'wipecorr_abc');
      assert.equal(capturedMethod, 'POST');
      assert.equal(capturedCorr, 'wipecorr_abc');
      assert.equal(res.cancel_requested, true);
    }
  );
});

test('verifyVaultEmpty returns false when documents remain', async () => {
  await mockFetch(
    async () =>
      new Response(JSON.stringify({ total_documents: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async () => {
      assert.equal(await verifyVaultEmpty('wipecorr_v'), false);
    }
  );
});
