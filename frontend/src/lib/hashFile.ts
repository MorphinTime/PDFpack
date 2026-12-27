import type { HashWorkerResponse } from '../workers/sha256Worker';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const MAX_HASHABLE_BYTES = 250 * 1024 * 1024; // Keep aligned with worker cap

export function isValidSha256Hex(value: string): boolean {
  return SHA256_HEX_RE.test(value.trim());
}

/**
 * Computes a file's SHA-256 digest in a Web Worker using crypto.subtle.digest on slices.
 * Never throws: returns null if Workers or Web Crypto are unavailable, file is too large,
 * hashing is aborted, or any error occurs, so uploads always fall back cleanly.
 */
export function computeFileSha256(
  file: File,
  onProgress?: (percent: number, loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<string | null> {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return Promise.resolve(null);
  }
  if (!file || file.size <= 0 || file.size > MAX_HASHABLE_BYTES) {
    return Promise.resolve(null);
  }
  if (signal?.aborted) {
    return Promise.resolve(null);
  }

  return new Promise<string | null>((resolve) => {
    let worker: Worker | null = null;
    let settled = false;

    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore worker shutdown errors
        }
        worker = null;
      }
      resolve(value);
    };

    const onAbort = () => finish(null);

    try {
      worker = new Worker(new URL('../workers/sha256Worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      finish(null);
      return;
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (event: MessageEvent<HashWorkerResponse>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'progress') {
        const pct = msg.total > 0 ? Math.min(100, Math.round((msg.loaded / msg.total) * 100)) : 0;
        onProgress?.(pct, msg.loaded, msg.total);
      } else if (msg.type === 'done' && isValidSha256Hex(msg.sha256)) {
        finish(msg.sha256.toLowerCase());
      } else if (msg.type === 'error') {
        finish(null);
      }
    };

    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);

    try {
      worker.postMessage({ file });
    } catch {
      finish(null);
    }
  });
}
