import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiFetch,
  createIdempotencyKey,
  extractApiErrorMessage,
  getWorkstationSessionId,
} from '../apiClient.ts';

test('extractApiErrorMessage prefers canonical error.message and nested detail.message', () => {
  assert.equal(
    extractApiErrorMessage({ error: { message: 'Canonical error' }, detail: 'Legacy' }, 'Fallback'),
    'Canonical error'
  );
  assert.equal(
    extractApiErrorMessage({ detail: 'Legacy detail' }, 'Fallback'),
    'Legacy detail'
  );
  assert.equal(
    extractApiErrorMessage({ detail: { message: 'Nested detail' } }, 'Fallback'),
    'Nested detail'
  );
  assert.equal(extractApiErrorMessage(null, 'Fallback'), 'Fallback');
});

test('createIdempotencyKey prefixes a non-empty hex/uuid token', () => {
  const key1 = createIdempotencyKey('export');
  const key2 = createIdempotencyKey('export');
  assert.match(key1, /^export_[0-9a-f]{32}$/);
  assert.notEqual(key1, key2);
});

test('getWorkstationSessionId returns server_session when window is unavailable', () => {
  assert.equal(getWorkstationSessionId(), 'server_session');
});

test('apiFetch attaches X-Workstation-Session header and include credentials', async () => {
  const originalFetch = globalThis.fetch;
  let capturedInit: RequestInit | undefined;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedInit = init;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const res = await apiFetch('/api/v1/health');
    assert.equal(res.status, 200);
    const headers = new Headers(capturedInit?.headers);
    assert.equal(headers.get('X-Workstation-Session'), 'server_session');
    assert.equal(capturedInit?.credentials, 'include');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
