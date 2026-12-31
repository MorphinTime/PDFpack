export const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api/v1';

/**
 * Generates a hex token using the Web Crypto API.
 */
function createCryptoHex(byteCount: number = 16): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Cryptographically secure random generator is unavailable in this browser.');
}

/**
 * Generates a unique idempotency key with the given prefix.
 */
export function createIdempotencyKey(prefix: string): string {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : createCryptoHex(16);
  return `${prefix}_${token}`;
}

/**
 * Extracts a human-readable error message from a JSON error response.
 */
export function extractApiErrorMessage(errJson: unknown, fallback: string): string {
  if (errJson && typeof errJson === 'object') {
    const obj = errJson as {
      error?: { message?: unknown };
      detail?: unknown;
    };
    if (typeof obj.error?.message === 'string' && obj.error.message.trim()) {
      return obj.error.message;
    }
    if (typeof obj.detail === 'string' && obj.detail.trim()) {
      return obj.detail;
    }
    if (obj.detail && typeof obj.detail === 'object') {
      const nested = (obj.detail as { message?: unknown }).message;
      if (typeof nested === 'string' && nested.trim()) {
        return nested;
      }
      return JSON.stringify(obj.detail);
    }
  }
  return fallback;
}

let redirectingToLogin = false;

/**
 * Retrieves or generates a persistent workstation session ID (SEC-04 Workstation Isolation).
 * Guarantees that multiple engineers accessing the vault from different browsers/machines
 * have completely isolated, private document rosters and cannot view, edit, or purge each other's files.
 */
export function getWorkstationSessionId(): string {
  if (typeof window === 'undefined') return 'server_session';
  let id = localStorage.getItem('pdfpack_workstation_session_id');
  if (!id || id.length < 16) {
    const randomHex =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : createCryptoHex(16);
    id = `ws_${randomHex}`;
    localStorage.setItem('pdfpack_workstation_session_id', id);
  }
  // Ensure cookie is synced for native browser media/download requests
  if (typeof document !== 'undefined') {
    const cookieToken = `pdfpack_workstation_session=${id}`;
    if (!document.cookie.includes(cookieToken)) {
      const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `pdfpack_workstation_session=${id}; Path=/; SameSite=Lax; Max-Age=31536000${secureFlag}`;
    }
  }
  return id;
}

/**
 * Performs a fetch request with workstation session headers and 401 login redirect handling.
 */
export async function apiFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const wsId = getWorkstationSessionId();
  const headers = new Headers(init?.headers);
  if (!headers.has('X-Workstation-Session')) {
    headers.set('X-Workstation-Session', wsId);
  }

  const options: RequestInit = {
    ...init,
    headers,
    credentials: 'include',
  };
  const res = await fetch(input, options);
  if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    if (!redirectingToLogin) {
      redirectingToLogin = true;
      const from = window.location.pathname + window.location.search;
      window.location.href = `/login?from=${encodeURIComponent(from)}`;
    }
    throw new Error('Your session expired. Redirecting to sign in.');
  }
  return res;
}
