import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PENDING_REQUEST_STORAGE_KEY,
  PENDING_REQUEST_TTL_MS,
  classifyAuthError,
  clearPendingRequest,
  isSafeNotifyUrl,
  loadPendingRequest,
  markPendingRequestNotified,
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
  it('validates notify URLs strictly as relative server-side ticket links', () => {
    assert.equal(isSafeNotifyUrl('/api/v1/auth/notify-admin?ticket=abcdef123456.sig'), true);
    assert.equal(isSafeNotifyUrl(null), false);
    assert.equal(isSafeNotifyUrl(undefined), false);
    assert.equal(isSafeNotifyUrl(''), false);
    assert.equal(isSafeNotifyUrl('https://example.com/notify?text=hi'), false);
    assert.equal(isSafeNotifyUrl('javascript:alert(1)'), false);
    assert.equal(isSafeNotifyUrl('/api/v1/auth/notify-admin?ticket=short'), false);
    assert.equal(isSafeNotifyUrl('/api/v1/auth/notify-admin?ticket=abcdef123456&next=evil'), false);
    assert.equal(isSafeNotifyUrl('/api/v1/auth/notify-admin?ticket=abcdef123456\n'), false);
    assert.equal(isSafeNotifyUrl('/api/v1/auth/notify-admin?ticket=abcdef123456#hash'), false);
  });

  it('persists, restores, updates notified state, and clears pending snapshots', () => {
    const storage = createMemoryStorage();
    const submittedAt = '2027-01-01T08:00:00.000Z';
    const notifyUrl = '/api/v1/auth/notify-admin?ticket=payload123456.signature789';

    savePendingRequest(
      {
        name: 'Test User',
        email: 'test@example.com',
        notifyUrl,
        status: 'pending',
        submittedAt,
        notifiedAt: null,
      },
      storage
    );

    const loaded = loadPendingRequest(Date.parse(submittedAt) + 5000, storage);
    assert.ok(loaded);
    assert.equal(loaded.name, 'Test User');
    assert.equal(loaded.email, 'test@example.com');
    assert.equal(loaded.notifyUrl, notifyUrl);
    assert.equal(loaded.status, 'pending');

    const notified = markPendingRequestNotified('2027-01-01T08:01:00.000Z', storage);
    assert.ok(notified);
    assert.equal(notified.status, 'notified');
    assert.equal(notified.notifiedAt, '2027-01-01T08:01:00.000Z');

    clearPendingRequest(storage);
    assert.equal(loadPendingRequest(Date.now(), storage), null);
  });

  it('strips unsafe notify URLs and expires stale snapshots', () => {
    const storage = createMemoryStorage();
    const submittedAt = new Date(Date.now() - 1000).toISOString();

    savePendingRequest(
      {
        name: 'Test User',
        email: 'test@example.com',
        notifyUrl: 'https://example.com/notify?text=leak',
        status: 'pending',
        submittedAt,
        notifiedAt: null,
      },
      storage
    );

    const loaded = loadPendingRequest(Date.now(), storage);
    assert.ok(loaded);
    assert.equal(loaded.notifyUrl, null);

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

describe('login Send Request & Notify Admin guardrails', () => {
  it('never opens an extra tab or uses window.open on Submit or Notify Admin', () => {
    const loginSrc = fs.readFileSync(path.join(SRC_ROOT, 'src/app/login/page.tsx'), 'utf8');
    assert.equal(loginSrc.includes('target="_blank"'), false, 'Notify Admin must not open a blank/extra tab');
    assert.equal(loginSrc.includes('window.open('), false, 'Login page must not call window.open');
    assert.match(loginSrc, /submitLockRef\.current = true/);
    assert.match(loginSrc, /notifyLockRef\.current = true/);
    assert.match(loginSrc, /registerIntentKeyRef\.current = createIdempotencyKey\('reg'\)/);
    assert.match(loginSrc, /isSafeNotifyUrl\(pendingNotifyUrl\)/);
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
