import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WipeAbortedError,
  WipeTimeoutError,
  executeWipeAllData as wipeAllData,
  type WipeStage,
} from '../apiWipe.ts';

function mockFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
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
        JSON.stringify({ detail: 'Wipe timed out while clearing stored records. Please try again.' }),
        { status: 504, headers: { 'Content-Type': 'application/json' } }
      ),
    async () => {
      await assert.rejects(
        () => wipeAllData('WIPE', { timeoutMs: 5_000 }),
        (err: unknown) =>
          err instanceof Error &&
          err.message === 'Wipe timed out while clearing stored records. Please try again.'
      );
    }
  );
});
