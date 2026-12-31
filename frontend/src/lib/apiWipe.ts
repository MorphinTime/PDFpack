import { API_BASE, apiFetch, extractApiErrorMessage } from './apiClient.ts';

export type WipeStage = 'cancelling' | 'requesting' | 'cleaning_browser';

export interface WipeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  onStage?: (stage: WipeStage) => void;
}

export const WIPE_REQUEST_TIMEOUT_MS = 30_000;
const BROWSER_CLEANUP_TIMEOUT_MS = 300;

export class WipeTimeoutError extends Error {
  readonly code = 'WIPE_TIMEOUT';
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(
      `Wipe took longer than ${Math.round(timeoutMs / 1000)} seconds and timed out. Check your connection and try again.`
    );
    this.name = 'WipeTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class WipeAbortedError extends Error {
  readonly code = 'WIPE_ABORTED';

  constructor() {
    super('Wipe cancelled before it finished.');
    this.name = 'WipeAbortedError';
  }
}

export interface WipeDataResponse {
  status: string;
  purged_documents: number;
  purged_exports: number;
  purged_preview_sessions: number;
  purged_chunk_sessions: number;
  purged_files: number;
  stage_timings_ms?: Record<string, number>;
  timed_out_stages?: string[];
  partial?: boolean;
}

export async function purgeBrowserEvidence(): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.clear();
  } catch {
    // Ignore storage restrictions
  }

  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore storage restrictions
  }

  // Expire workstation and any accessible pdfpack_* cookies
  try {
    const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
    const cookies = document.cookie ? document.cookie.split(';') : [];
    const names = new Set(['pdfpack_workstation_session', 'pdfpack_session']);
    for (const part of cookies) {
      const name = part.split('=')[0]?.trim();
      if (name && name.startsWith('pdfpack_')) {
        names.add(name);
      }
    }
    for (const name of names) {
      document.cookie = `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secureFlag}`;
    }
  } catch {
    // Ignore cookie restrictions
  }

  // Clear Cache Storage entries if supported (bounded so a stuck cache never hangs wipe)
  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      await Promise.race([
        (async () => {
          const keys = await window.caches.keys();
          await Promise.all(keys.map((key) => window.caches.delete(key)));
        })(),
        new Promise<void>((resolve) =>
          window.setTimeout(resolve, BROWSER_CLEANUP_TIMEOUT_MS)
        ),
      ]);
    }
  } catch {
    // Ignore cache API errors
  }

  // Clear IndexedDB databases if supported
  try {
    if (
      'indexedDB' in window &&
      typeof window.indexedDB?.databases === 'function'
    ) {
      await Promise.race([
        (async () => {
          const dbs = await window.indexedDB.databases();
          await Promise.all(
            dbs
              .map((db) => db.name)
              .filter((name): name is string => Boolean(name))
              .map(
                (name) =>
                  new Promise<void>((resolve) => {
                    const req = window.indexedDB.deleteDatabase(name);
                    req.onsuccess = () => resolve();
                    req.onerror = () => resolve();
                    req.onblocked = () => resolve();
                  })
              )
          );
        })(),
        new Promise<void>((resolve) =>
          window.setTimeout(resolve, BROWSER_CLEANUP_TIMEOUT_MS)
        ),
      ]);
    }
  } catch {
    // Ignore IndexedDB restrictions
  }

  // Strip documentId or other query parameters from the current history entry
  try {
    window.history.replaceState({}, '', '/');
  } catch {
    // Ignore history errors
  }
}

export async function executeWipeAllData(
  confirmationPhrase: string,
  options: WipeOptions = {},
  onBeforeRequest?: () => void
): Promise<WipeDataResponse> {
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : WIPE_REQUEST_TIMEOUT_MS;

  options.onStage?.('cancelling');
  onBeforeRequest?.();

  if (options.signal?.aborted) {
    throw new WipeAbortedError();
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort(options.signal?.reason);
  };
  if (options.signal) {
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new WipeTimeoutError(timeoutMs));
  }, timeoutMs);

  let data: WipeDataResponse;
  try {
    options.onStage?.('requesting');
    const res = await apiFetch(`${API_BASE}/vault/wipe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: true,
        confirmation_phrase: confirmationPhrase,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = await res.json().catch(() => null);
      const message = extractApiErrorMessage(
        err,
        'Could not wipe data. Please try again.'
      );
      throw new Error(message);
    }

    data = await res.json();
  } catch (err) {
    if (timedOut) {
      throw new WipeTimeoutError(timeoutMs);
    }
    if (
      options.signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new WipeAbortedError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }

  options.onStage?.('cleaning_browser');
  await purgeBrowserEvidence();
  return data;
}
