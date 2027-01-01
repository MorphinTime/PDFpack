export const PENDING_REQUEST_STORAGE_KEY = 'pdfpack_pending_access_request_v1';
export const PENDING_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PendingRequestSnapshot {
  name: string;
  email: string;
  status: 'pending';
  submittedAt: string;
}

export type AuthErrorKind =
  | 'offline'
  | 'timeout'
  | 'network'
  | 'auth_expired'
  | 'conflict'
  | 'rate_limited'
  | 'server'
  | 'validation'
  | 'pending'
  | 'locked'
  | 'unknown';

export interface ClassifiedAuthError {
  kind: AuthErrorKind;
  message: string;
  retryable: boolean;
}

function getStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function savePendingRequest(
  snapshot: PendingRequestSnapshot,
  storage?: Storage | null
): void {
  const target = getStorage(storage);
  if (!target) return;
  try {
    const safeSnapshot: PendingRequestSnapshot = {
      name: snapshot.name.slice(0, 120),
      email: snapshot.email.slice(0, 254),
      status: 'pending',
      submittedAt: snapshot.submittedAt,
    };
    target.setItem(PENDING_REQUEST_STORAGE_KEY, JSON.stringify(safeSnapshot));
  } catch {
    // Ignore storage quota or restriction errors
  }
}

export function loadPendingRequest(
  nowMs: number = Date.now(),
  storage?: Storage | null
): PendingRequestSnapshot | null {
  const target = getStorage(storage);
  if (!target) return null;
  try {
    const raw = target.getItem(PENDING_REQUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingRequestSnapshot> | null;
    if (!parsed || typeof parsed.name !== 'string' || typeof parsed.email !== 'string') {
      target.removeItem(PENDING_REQUEST_STORAGE_KEY);
      return null;
    }
    if (typeof parsed.submittedAt !== 'string') {
      target.removeItem(PENDING_REQUEST_STORAGE_KEY);
      return null;
    }
    const submittedMs = Date.parse(parsed.submittedAt);
    if (!Number.isFinite(submittedMs) || nowMs - submittedMs > PENDING_REQUEST_TTL_MS) {
      target.removeItem(PENDING_REQUEST_STORAGE_KEY);
      return null;
    }
    return {
      name: parsed.name,
      email: parsed.email,
      status: 'pending',
      submittedAt: parsed.submittedAt,
    };
  } catch {
    try {
      target.removeItem(PENDING_REQUEST_STORAGE_KEY);
    } catch {
      // Ignore storage restriction errors
    }
    return null;
  }
}

export function clearPendingRequest(storage?: Storage | null): void {
  const target = getStorage(storage);
  if (!target) return;
  try {
    target.removeItem(PENDING_REQUEST_STORAGE_KEY);
  } catch {
    // Ignore storage restriction errors
  }
}

export function classifyAuthError(err: unknown, fallback: string): ClassifiedAuthError {
  if (!err || typeof err !== 'object') {
    return { kind: 'unknown', message: fallback, retryable: true };
  }
  const e = err as { code?: string; status?: number; message?: string; name?: string };
  const rawMessage = typeof e.message === 'string' && e.message.trim() ? e.message.trim() : fallback;

  if (e.code === 'OFFLINE') {
    return {
      kind: 'offline',
      message: 'You are offline. Reconnect to the internet and try again.',
      retryable: true,
    };
  }
  if (e.code === 'REQUEST_TIMEOUT' || e.name === 'AbortError') {
    return {
      kind: 'timeout',
      message: 'The request timed out. Check your connection and try again.',
      retryable: true,
    };
  }
  if (e.code === 'NETWORK_ERROR') {
    return {
      kind: 'network',
      message: 'Could not reach the server. Check your connection and try again.',
      retryable: true,
    };
  }
  if (e.code === 'ACCOUNT_PENDING') {
    return { kind: 'pending', message: rawMessage, retryable: false };
  }
  if (e.code === 'ACCOUNT_LOCKED') {
    return { kind: 'locked', message: rawMessage, retryable: false };
  }
  if (e.code === 'AUTH_EXPIRED' || e.status === 401) {
    return {
      kind: 'auth_expired',
      message:
        rawMessage && rawMessage !== fallback
          ? rawMessage
          : 'Your session expired. Sign in again to continue.',
      retryable: false,
    };
  }
  if (e.status === 429 || e.code === 'RATE_LIMITED') {
    return { kind: 'rate_limited', message: rawMessage, retryable: true };
  }
  if (e.status === 409) {
    return {
      kind: 'conflict',
      message: rawMessage,
      retryable: e.code === 'IDEMPOTENCY_CONFLICT',
    };
  }
  if (e.status === 400 || e.status === 422) {
    return { kind: 'validation', message: rawMessage, retryable: false };
  }
  if (typeof e.status === 'number' && e.status >= 500) {
    return {
      kind: 'server',
      message:
        rawMessage && rawMessage !== fallback
          ? rawMessage
          : 'The server ran into a problem. Try again in a moment.',
      retryable: true,
    };
  }
  return { kind: 'unknown', message: rawMessage, retryable: true };
}
