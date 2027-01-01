import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PENDING_REQUEST_STORAGE_KEY,
  PENDING_REQUEST_TTL_MS,
  classifyAuthError,
  clearPendingRequest,
  loadPendingRequest,
  savePendingRequest,
} from '../sendRequestFlow.ts';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../..');

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('sendRequestFlow helpers', () => {
  it('persists, restores, and clears pending snapshots', () => {
    const storage = createMemoryStorage();
    const submittedAt = '2027-01-01T08:00:00.000Z';

    savePendingRequest(
      {
        name: 'Test User',
        email: 'test@example.com',
        status: 'pending',
        submittedAt,
      },
      storage
    );

    const loaded = loadPendingRequest(Date.parse(submittedAt) + 5000, storage);
    assert.ok(loaded);
    assert.equal(loaded.name, 'Test User');
    assert.equal(loaded.email, 'test@example.com');
    assert.equal(loaded.status, 'pending');

    clearPendingRequest(storage);
    assert.equal(loadPendingRequest(Date.now(), storage), null);
  });

  it('expires stale snapshots', () => {
    const storage = createMemoryStorage();
    const submittedAt = new Date(Date.now() - 1000).toISOString();

    savePendingRequest(
      {
        name: 'Test User',
        email: 'test@example.com',
        status: 'pending',
        submittedAt,
      },
      storage
    );

    const loaded = loadPendingRequest(Date.now(), storage);
    assert.ok(loaded);

    // Expired entry is automatically purged
    const expired = loadPendingRequest(Date.parse(submittedAt) + PENDING_REQUEST_TTL_MS + 1, storage);
    assert.equal(expired, null);
    assert.equal(storage.getItem(PENDING_REQUEST_STORAGE_KEY), null);
  });

  it('drops corrupt sessionStorage data gracefully', () => {
    const storage = createMemoryStorage();
    storage.setItem(PENDING_REQUEST_STORAGE_KEY, '{not-json');
    assert.equal(loadPendingRequest(Date.now(), storage), null);
    assert.equal(storage.getItem(PENDING_REQUEST_STORAGE_KEY), null);
  });

  it('classifies offline, timeout, network, auth, conflict, rate-limit, and server errors clearly', () => {
    const offline = classifyAuthError({ code: 'OFFLINE', message: 'raw' }, 'fallback');
    assert.equal(offline.kind, 'offline');
    assert.equal(offline.retryable, true);

    const timeout = classifyAuthError({ code: 'REQUEST_TIMEOUT' }, 'fallback');
    assert.equal(timeout.kind, 'timeout');
    assert.equal(timeout.retryable, true);

    const network = classifyAuthError({ code: 'NETWORK_ERROR' }, 'fallback');
    assert.equal(network.kind, 'network');
    assert.equal(network.retryable, true);

    const expired = classifyAuthError({ status: 401, code: 'AUTH_EXPIRED' }, 'fallback');
    assert.equal(expired.kind, 'auth_expired');
    assert.equal(expired.retryable, false);

    const rateLimited = classifyAuthError({ status: 429, message: 'Too many requests.' }, 'fallback');
    assert.equal(rateLimited.kind, 'rate_limited');
    assert.equal(rateLimited.retryable, true);

    const emailConflict = classifyAuthError(
      { status: 409, code: 'EMAIL_EXISTS', message: 'Already registered.' },
      'fallback'
    );
    assert.equal(emailConflict.kind, 'conflict');
    assert.equal(emailConflict.retryable, false);

    const idemConflict = classifyAuthError(
      { status: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'In flight.' },
      'fallback'
    );
    assert.equal(idemConflict.kind, 'conflict');
    assert.equal(idemConflict.retryable, true);

    const serverErr = classifyAuthError({ status: 503 }, 'fallback');
    assert.equal(serverErr.kind, 'server');
    assert.equal(serverErr.retryable, true);

    const pendingErr = classifyAuthError(
      { status: 403, code: 'ACCOUNT_PENDING', message: 'Waiting for approval.' },
      'fallback'
    );
    assert.equal(pendingErr.kind, 'pending');
    assert.equal(pendingErr.retryable, false);
  });
});

describe('login Send Request guardrails', () => {
  it('never opens an extra tab or uses window.open on Submit', () => {
    const loginSrc = fs.readFileSync(path.join(SRC_ROOT, 'src/app/login/page.tsx'), 'utf8');
    assert.equal(loginSrc.includes('target="_blank"'), false, 'Login page must not open a blank/extra tab');
    assert.equal(loginSrc.includes('window.open('), false, 'Login page must not call window.open');
    assert.match(loginSrc, /submitLockRef\.current = true/);
    assert.match(loginSrc, /registerIntentKeyRef\.current = createIdempotencyKey\('reg'\)/);
    assert.equal(loginSrc.includes('notify-admin'), false, 'Removed notify-admin endpoint must not be referenced');
    assert.match(loginSrc, /window\.addEventListener\('pageshow'/);
    assert.match(loginSrc, /pendingHeadingRef\.current\?\.focus\(\)/);
    assert.match(loginSrc, /aria-live="polite"/);
    assert.equal(loginSrc.includes('MagneticButton'), false, 'Submit tap target must not move under pointer');
  });

  it('adds request timeout and offline checks in apiAuth', () => {
    const apiAuthSrc = fs.readFileSync(path.join(SRC_ROOT, 'src/lib/apiAuth.ts'), 'utf8');
    assert.match(apiAuthSrc, /new AbortController\(\)/);
    assert.match(apiAuthSrc, /navigator\.onLine === false/);
    assert.match(apiAuthSrc, /REQUEST_TIMEOUT/);
    assert.match(apiAuthSrc, /Idempotency-Key/);
  });

  it('uses semantic tokens and reduced-motion guards for login states', () => {
    const css = fs.readFileSync(path.join(SRC_ROOT, 'src/app/login/login.module.css'), 'utf8');
    assert.equal(/#[0-9A-Fa-f]{3,8}\b/.test(css), false, 'Found raw hex color in login.module.css');
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /\.pendingCard/);
    assert.match(css, /\.inlineRetryBtn/);
  });
});
