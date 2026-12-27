/// <reference lib="webworker" />

const DEFAULT_SLICE_BYTES = 8 * 1024 * 1024; // 8 MB slices
const MAX_WEBCRYPTO_HASH_BYTES = 250 * 1024 * 1024; // 250 MB safety cap

export interface HashWorkerRequest {
  file: File;
  sliceBytes?: number;
}

export type HashWorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'done'; sha256: string }
  | { type: 'error'; reason: string };

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const parts: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    parts[i] = bytes[i].toString(16).padStart(2, '0');
  }
  return parts.join('');
}

self.onmessage = async (event: MessageEvent<HashWorkerRequest>) => {
  try {
    const file = event.data?.file;
    if (!file) {
      self.postMessage({ type: 'error', reason: 'MISSING_FILE' } satisfies HashWorkerResponse);
      return;
    }

    if (file.size > MAX_WEBCRYPTO_HASH_BYTES) {
      self.postMessage({ type: 'error', reason: 'FILE_TOO_LARGE' } satisfies HashWorkerResponse);
      return;
    }

    if (typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') {
      self.postMessage({ type: 'error', reason: 'SUBTLE_CRYPTO_UNAVAILABLE' } satisfies HashWorkerResponse);
      return;
    }

    const sliceBytes = Math.max(1024 * 1024, event.data?.sliceBytes ?? DEFAULT_SLICE_BYTES);
    const total = file.size;
    const merged = new Uint8Array(total);
    let offset = 0;

    while (offset < total) {
      const end = Math.min(total, offset + sliceBytes);
      const chunkBuf = await file.slice(offset, end).arrayBuffer();
      merged.set(new Uint8Array(chunkBuf), offset);
      offset = end;
      self.postMessage({ type: 'progress', loaded: offset, total } satisfies HashWorkerResponse);
    }

    const digest = await crypto.subtle.digest('SHA-256', merged.buffer);
    const sha256 = bufferToHex(digest);
    self.postMessage({ type: 'done', sha256 } satisfies HashWorkerResponse);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'HASH_FAILED';
    self.postMessage({ type: 'error', reason } satisfies HashWorkerResponse);
  }
};
