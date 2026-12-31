import {
  API_BASE,
  apiFetch,
  createIdempotencyKey,
  extractApiErrorMessage,
} from './apiClient.ts';

export type WipeStage =
  | 'cancelling'
  | 'requesting'
  | 'cleaning_browser'
  | 'queued'
  | 'cancelling_jobs'
  | 'wiping_db'
  | 'purging_tasks'
  | 'purging_files'
  | 'purging_sessions'
  | 'sweeping_orphans'
  | 'verifying'
  | 'done';

export type WipeOperationStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'CANCELLING'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'TIMED_OUT'
  | 'FAILED';

export interface WipeFailureItem {
  item: string;
  reason: string;
}

export interface WipeProgress {
  completed: number;
  total: number;
  percent: number | null;
  unit: string;
}

export interface WipeOperationState {
  operation_id: string;
  correlation_id: string;
  status: WipeOperationStatus;
  stage: WipeStage;
  message: string;
  progress: WipeProgress;
  created_at: string;
  updated_at: string;
  heartbeat_at: string;
  deadline_at: string;
  elapsed_ms: number;
  cancel_requested: boolean;
  retryable: boolean;
  attempt: number;
  retry_of?: string | null;
  purged_documents: number;
  purged_exports: number;
  purged_preview_sessions: number;
  purged_chunk_sessions: number;
  purged_files: number;
  purged_audit_logs: number;
  purged_idempotency_keys: number;
  remaining_documents: number;
  remaining_exports: number;
  failed_items: WipeFailureItem[];
  timed_out_stages: string[];
  stage_timings_ms: Record<string, number>;
  checkpoint_status: string;
  vacuum_status: string;
  verified: boolean;
  partial: boolean;
  error_code?: string | null;
  error_message?: string | null;
  session_revoked: boolean;
}

export interface WipeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
  idempotencyKey?: string;
  correlationId?: string;
  retryOf?: string | null;
  onStage?: (stage: WipeStage) => void;
  onOperationUpdate?: (state: WipeOperationState) => void;
  onReconnecting?: (attempt: number) => void;
}

export const WIPE_REQUEST_TIMEOUT_MS = 75_000;
export const WIPE_HTTP_START_TIMEOUT_MS = 15_000;
export const WIPE_HTTP_POLL_TIMEOUT_MS = 10_000;
export const WIPE_HTTP_CANCEL_TIMEOUT_MS = 10_000;
export const WIPE_CANCEL_SETTLE_TIMEOUT_MS = 10_000;
const BROWSER_CLEANUP_TIMEOUT_MS = 300;
const DEFAULT_POLL_INTERVAL_MS = 300;
const SLOW_POLL_INTERVAL_MS = 750;
const MAX_TRANSIENT_POLL_ERRORS = 3;

const TERMINAL_STATUSES = new Set<WipeOperationStatus>([
  'CANCELLED',
  'COMPLETED',
  'PARTIAL',
  'TIMED_OUT',
  'FAILED',
]);

export class WipeTimeoutError extends Error {
  readonly code = 'WIPE_TIMEOUT';
  readonly timeoutMs: number;
  readonly operationId?: string;
  readonly correlationId?: string;

  constructor(
    timeoutMs: number,
    options?: { operationId?: string; correlationId?: string; message?: string }
  ) {
    super(
      options?.message ??
        `Wipe took longer than ${Math.round(timeoutMs / 1000)} seconds and timed out. Check your connection and retry.`
    );
    this.name = 'WipeTimeoutError';
    this.timeoutMs = timeoutMs;
    this.operationId = options?.operationId;
    this.correlationId = options?.correlationId;
  }
}

export class WipeAbortedError extends Error {
  readonly code = 'WIPE_ABORTED';
  readonly operationId?: string;
  readonly correlationId?: string;

  constructor(
    message = 'Wipe cancelled before it finished. You are still signed in.',
    options?: { operationId?: string; correlationId?: string }
  ) {
    super(message);
    this.name = 'WipeAbortedError';
    this.operationId = options?.operationId;
    this.correlationId = options?.correlationId;
  }
}

export class WipeOperationError extends Error {
  readonly code: string;
  readonly operationId?: string;
  readonly correlationId?: string;
  readonly retryable: boolean;
  readonly remainingDocuments: number;
  readonly remainingExports: number;
  readonly failedItems: WipeFailureItem[];
  readonly status?: number;
  readonly operationState?: WipeOperationState;

  constructor(
    code: string,
    message: string,
    options?: {
      operationId?: string;
      correlationId?: string;
      retryable?: boolean;
      remainingDocuments?: number;
      remainingExports?: number;
      failedItems?: WipeFailureItem[];
      status?: number;
      operationState?: WipeOperationState;
    }
  ) {
    super(message);
    this.name = 'WipeOperationError';
    this.code = code;
    this.operationId = options?.operationId;
    this.correlationId = options?.correlationId;
    this.retryable = options?.retryable ?? true;
    this.remainingDocuments = options?.remainingDocuments ?? 0;
    this.remainingExports = options?.remainingExports ?? 0;
    this.failedItems = options?.failedItems ?? [];
    this.status = options?.status;
    this.operationState = options?.operationState;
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
  operation_id?: string;
  correlation_id?: string;
  failed_items?: WipeFailureItem[];
  remaining_scope_documents?: number;
  remaining_scope_exports?: number;
  checkpoint_status?: string;
  vacuum_status?: string;
  verified?: boolean;
}

export function createWipeIntentKeys(): {
  idempotencyKey: string;
  correlationId: string;
} {
  return {
    idempotencyKey: createIdempotencyKey('wipe'),
    correlationId: createIdempotencyKey('wipecorr'),
  };
}

function isAbortLikeError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError')
  );
}

function extractErrorCode(errJson: unknown): string | null {
  if (errJson && typeof errJson === 'object') {
    const obj = errJson as { error?: { code?: unknown } };
    if (typeof obj.error?.code === 'string' && obj.error.code.trim()) {
      return obj.error.code;
    }
  }
  return null;
}

function extractErrorDetails(errJson: unknown): Record<string, unknown> {
  if (errJson && typeof errJson === 'object') {
    const obj = errJson as { error?: { details?: unknown } };
    if (obj.error?.details && typeof obj.error.details === 'object') {
      return obj.error.details as Record<string, unknown>;
    }
  }
  return {};
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new WipeAbortedError();
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new WipeTimeoutError(timeoutMs));
  }, timeoutMs);

  try {
    return await apiFetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new WipeTimeoutError(timeoutMs);
    }
    if (externalSignal?.aborted || isAbortLikeError(err)) {
      throw new WipeAbortedError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new WipeAbortedError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new WipeAbortedError());
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function logWipeClientEvent(
  event: string,
  fields: Record<string, unknown>
): void {
  if (typeof console === 'undefined') return;
  try {
    console.info(
      JSON.stringify({
        service: 'pdfpack-frontend',
        event,
        timestamp: new Date().toISOString(),
        ...fields,
      })
    );
  } catch {
    // Never let logging break wipe recovery
  }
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

export async function getActiveWipeOperation(
  correlationId?: string
): Promise<WipeOperationState | null> {
  const headers: Record<string, string> = {};
  if (correlationId) headers['X-Correlation-ID'] = correlationId;
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe/operations/active`,
    { method: 'GET', headers },
    WIPE_HTTP_POLL_TIMEOUT_MS
  );
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as {
    operation?: WipeOperationState | null;
  } | null;
  return body?.operation ?? null;
}

export async function startWipeOperation(
  confirmationPhrase: string,
  options: {
    idempotencyKey: string;
    correlationId: string;
    retryOf?: string | null;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<WipeOperationState> {
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe/operations`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': options.idempotencyKey,
        'X-Correlation-ID': options.correlationId,
      },
      body: JSON.stringify({
        confirm: true,
        confirmation_phrase: confirmationPhrase,
        ...(options.retryOf ? { retry_of: options.retryOf } : {}),
      }),
    },
    options.timeoutMs ?? WIPE_HTTP_START_TIMEOUT_MS,
    options.signal
  );

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const code = extractErrorCode(errJson) || `HTTP_${res.status}`;
    const details = extractErrorDetails(errJson);
    const message = extractApiErrorMessage(
      errJson,
      'Could not start wipe. Please try again.'
    );
    // On 409 WIPE_IN_PROGRESS, attach to the active operation rather than dead-ending
    if (
      res.status === 409 &&
      code === 'WIPE_IN_PROGRESS' &&
      typeof details.operation_id === 'string'
    ) {
      logWipeClientEvent('wipe.attached_existing', {
        operation_id: details.operation_id,
        correlation_id: options.correlationId,
      });
      return pollSingleWipeOperation(details.operation_id, {
        correlationId: options.correlationId,
        signal: options.signal,
      });
    }
    throw new WipeOperationError(code, message, {
      correlationId: options.correlationId,
      status: res.status,
      retryable: res.status >= 500 || res.status === 409 || res.status === 429,
    });
  }

  return (await res.json()) as WipeOperationState;
}

export async function retryWipeOperation(
  operationId: string,
  options: {
    idempotencyKey: string;
    correlationId: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<WipeOperationState> {
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe/operations/${encodeURIComponent(operationId)}/retry`,
    {
      method: 'POST',
      headers: {
        'Idempotency-Key': options.idempotencyKey,
        'X-Correlation-ID': options.correlationId,
      },
    },
    options.timeoutMs ?? WIPE_HTTP_START_TIMEOUT_MS,
    options.signal
  );

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const code = extractErrorCode(errJson) || `HTTP_${res.status}`;
    const details = extractErrorDetails(errJson);
    const message = extractApiErrorMessage(
      errJson,
      'Could not retry wipe. Please try again.'
    );
    if (
      res.status === 409 &&
      code === 'WIPE_IN_PROGRESS' &&
      typeof details.operation_id === 'string'
    ) {
      return pollSingleWipeOperation(details.operation_id, {
        correlationId: options.correlationId,
        signal: options.signal,
      });
    }
    throw new WipeOperationError(code, message, {
      operationId,
      correlationId: options.correlationId,
      status: res.status,
      retryable: res.status >= 500 || res.status === 409 || res.status === 429,
    });
  }

  return (await res.json()) as WipeOperationState;
}

async function pollSingleWipeOperation(
  operationId: string,
  options: { correlationId: string; signal?: AbortSignal; timeoutMs?: number }
): Promise<WipeOperationState> {
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe/operations/${encodeURIComponent(operationId)}`,
    {
      method: 'GET',
      headers: { 'X-Correlation-ID': options.correlationId },
    },
    options.timeoutMs ?? WIPE_HTTP_POLL_TIMEOUT_MS,
    options.signal
  );

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    const code = extractErrorCode(errJson) || `HTTP_${res.status}`;
    const message = extractApiErrorMessage(
      errJson,
      'Could not check wipe status. Please retry.'
    );
    throw new WipeOperationError(code, message, {
      operationId,
      correlationId: options.correlationId,
      status: res.status,
      retryable: true,
    });
  }
  return (await res.json()) as WipeOperationState;
}

export async function cancelWipeOperation(
  operationId: string,
  correlationId: string
): Promise<WipeOperationState> {
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe/operations/${encodeURIComponent(operationId)}/cancel`,
    {
      method: 'POST',
      headers: { 'X-Correlation-ID': correlationId },
    },
    WIPE_HTTP_CANCEL_TIMEOUT_MS
  );
  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    throw new WipeOperationError(
      extractErrorCode(errJson) || `HTTP_${res.status}`,
      extractApiErrorMessage(errJson, 'Could not confirm cancellation.'),
      { operationId, correlationId, status: res.status, retryable: true }
    );
  }
  return (await res.json()) as WipeOperationState;
}

export async function monitorWipeOperation(
  initialState: WipeOperationState,
  options: WipeOptions = {}
): Promise<WipeOperationState> {
  const totalTimeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : WIPE_REQUEST_TIMEOUT_MS;
  const startedAt = Date.now();
  const pollBaseMs =
    typeof options.pollIntervalMs === 'number' && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : DEFAULT_POLL_INTERVAL_MS;

  let current = initialState;
  let transientErrors = 0;

  options.onOperationUpdate?.(current);
  options.onStage?.(current.stage);

  while (!TERMINAL_STATUSES.has(current.status)) {
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= totalTimeoutMs) {
      throw new WipeTimeoutError(totalTimeoutMs, {
        operationId: current.operation_id,
        correlationId: current.correlation_id,
      });
    }

    const delayMs = elapsedMs > 5_000 ? Math.max(pollBaseMs, SLOW_POLL_INTERVAL_MS) : pollBaseMs;
    await sleep(delayMs, options.signal);

    try {
      const remainingMs = Math.max(500, totalTimeoutMs - (Date.now() - startedAt));
      current = await pollSingleWipeOperation(current.operation_id, {
        correlationId: current.correlation_id,
        signal: options.signal,
        timeoutMs: Math.min(WIPE_HTTP_POLL_TIMEOUT_MS, remainingMs),
      });
      transientErrors = 0;
      options.onOperationUpdate?.(current);
      options.onStage?.(current.stage);
    } catch (err) {
      if (err instanceof WipeAbortedError) {
        throw err;
      }
      if (err instanceof WipeOperationError && err.status && err.status < 500 && err.status !== 429) {
        throw err;
      }
      transientErrors += 1;
      logWipeClientEvent('wipe.poll_retry', {
        operation_id: current.operation_id,
        correlation_id: current.correlation_id,
        attempt: transientErrors,
      });
      if (transientErrors > MAX_TRANSIENT_POLL_ERRORS) {
        throw new WipeOperationError(
          'WIPE_NETWORK_ERROR',
          'Lost connection while checking wipe status. You are still signed in. Retry to verify or finish.',
          {
            operationId: current.operation_id,
            correlationId: current.correlation_id,
            retryable: true,
          }
        );
      }
      options.onReconnecting?.(transientErrors);
      await sleep(Math.min(2_000, 400 * Math.pow(2, transientErrors - 1)), options.signal);
    }
  }

  return current;
}

export async function verifyVaultEmpty(correlationId: string): Promise<boolean> {
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/stats`,
    {
      method: 'GET',
      headers: { 'X-Correlation-ID': correlationId },
    },
    WIPE_HTTP_POLL_TIMEOUT_MS
  );
  if (!res.ok) {
    throw new WipeOperationError(
      'WIPE_VERIFICATION_FAILED',
      'Could not verify that your vault is empty. You are still signed in. Please retry.',
      { correlationId, status: res.status, retryable: true }
    );
  }
  const stats = (await res.json()) as { total_documents?: number };
  return Number(stats.total_documents ?? 0) === 0;
}

export async function logoutAfterVerifiedWipe(correlationId: string): Promise<void> {
  try {
    await fetchWithTimeout(
      `${API_BASE}/auth/logout`,
      {
        method: 'POST',
        headers: { 'X-Correlation-ID': correlationId },
      },
      WIPE_HTTP_POLL_TIMEOUT_MS
    );
  } catch (err) {
    logWipeClientEvent('wipe.logout_warning', {
      correlation_id: correlationId,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

export function operationStateToWipeResponse(
  state: WipeOperationState
): WipeDataResponse {
  return {
    status: state.status === 'COMPLETED' ? 'DATA_WIPED' : state.status,
    purged_documents: state.purged_documents,
    purged_exports: state.purged_exports,
    purged_preview_sessions: state.purged_preview_sessions,
    purged_chunk_sessions: state.purged_chunk_sessions,
    purged_files: state.purged_files,
    stage_timings_ms: state.stage_timings_ms,
    timed_out_stages: state.timed_out_stages,
    partial: state.partial,
    operation_id: state.operation_id,
    correlation_id: state.correlation_id,
    failed_items: state.failed_items,
    remaining_scope_documents: state.remaining_documents,
    remaining_scope_exports: state.remaining_exports,
    checkpoint_status: state.checkpoint_status,
    vacuum_status: state.vacuum_status,
    verified: state.verified,
  };
}

/**
 * Legacy single-request wipe helper retained for unit tests and direct compatibility.
 * Sends X-Correlation-ID and enforces a bounded client timeout + AbortSignal.
 */
export async function executeWipeAllData(
  confirmationPhrase: string,
  options: WipeOptions = {},
  onBeforeRequest?: () => void
): Promise<WipeDataResponse> {
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : WIPE_REQUEST_TIMEOUT_MS;
  const correlationId =
    options.correlationId ?? createIdempotencyKey('wipecorr');

  options.onStage?.('cancelling');
  onBeforeRequest?.();

  if (options.signal?.aborted) {
    throw new WipeAbortedError();
  }

  options.onStage?.('requesting');
  const res = await fetchWithTimeout(
    `${API_BASE}/vault/wipe`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Correlation-ID': correlationId,
      },
      body: JSON.stringify({
        confirm: true,
        confirmation_phrase: confirmationPhrase,
      }),
    },
    timeoutMs,
    options.signal
  );

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    const message = extractApiErrorMessage(
      err,
      'Could not wipe data. Please try again.'
    );
    throw new WipeOperationError(
      extractErrorCode(err) || `HTTP_${res.status}`,
      message,
      {
        correlationId,
        status: res.status,
        retryable: res.status >= 500 || res.status === 409 || res.status === 429,
      }
    );
  }

  const data = (await res.json()) as WipeDataResponse;
  options.onStage?.('cleaning_browser');
  await purgeBrowserEvidence();
  return data;
}
