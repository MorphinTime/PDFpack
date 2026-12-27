import * as tus from 'tus-js-client';

export const TUS_CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB chunks
export const TUS_RETRY_DELAYS = [0, 500, 1500, 3000];
const TUS_STORAGE_PREFIX = 'pdfpack_tus_resume_';

export function buildTusFingerprint(file: { name: string; size: number; lastModified?: number }): string {
  return `${file.name}:${file.size}:${file.lastModified ?? 0}`;
}

export function getSavedTusUploadUrl(fingerprint: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TUS_STORAGE_PREFIX + fingerprint);
  } catch {
    return null;
  }
}

export function saveTusUploadUrl(fingerprint: string, url: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TUS_STORAGE_PREFIX + fingerprint, url);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearSavedTusUploadUrl(fingerprint: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TUS_STORAGE_PREFIX + fingerprint);
  } catch {
    // Ignore storage errors
  }
}

export interface TusUploadParams {
  file: File;
  endpoint: string;
  workstationSessionId: string;
  orientation?: number;
  isEngineeringDrawing?: boolean;
  skipIndexing?: boolean;
  pageOrientations?: Record<number, number>;
  signal?: AbortSignal;
  onProgress?: (percent: number, uploadedBytes: number, totalBytes: number, speedMBps: number) => void;
}

export interface TusUploadResult {
  documentId: string;
  uploadUrl: string;
}

/**
 * Uploads a PDF using tus 1.0.0 with localStorage resume persistence across tab reloads.
 * Rejects on any error so the caller can fall back to the standard chunked upload path.
 */
export function uploadFileViaTus(params: TusUploadParams): Promise<TusUploadResult> {
  const { file, endpoint, signal, onProgress } = params;
  const fingerprint = buildTusFingerprint(file);
  const startTime = Date.now();

  return new Promise<TusUploadResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload cancelled', 'AbortError'));
      return;
    }

    let documentId = '';
    let finished = false;
    const savedUrl = getSavedTusUploadUrl(fingerprint);

    const metadata: Record<string, string> = {
      filename: file.name,
      orientation: String(params.orientation ?? 0),
      is_engineering_drawing: String(Boolean(params.isEngineeringDrawing)),
      skip_indexing: String(Boolean(params.skipIndexing)),
    };
    if (params.pageOrientations && Object.keys(params.pageOrientations).length > 0) {
      metadata.page_orientations = JSON.stringify(params.pageOrientations);
    }

    const upload = new tus.Upload(file, {
      endpoint,
      uploadUrl: savedUrl || undefined,
      chunkSize: TUS_CHUNK_SIZE,
      retryDelays: TUS_RETRY_DELAYS,
      fingerprint: async () => fingerprint,
      storeFingerprintForResuming: false,
      metadata,
      headers: {
        'X-Workstation-Session': params.workstationSessionId,
      },
      onBeforeRequest: (req) => {
        const xhr = req.getUnderlyingObject?.() as XMLHttpRequest | undefined;
        if (xhr) {
          xhr.withCredentials = true;
        }
      },
      onAfterResponse: (_req, res) => {
        if (upload.url) {
          saveTusUploadUrl(fingerprint, upload.url);
        }
        const docIdHeader = res.getHeader('X-Document-Id');
        if (docIdHeader) {
          documentId = docIdHeader;
        }
      },
      onProgress: (bytesUploaded, bytesTotal) => {
        const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
        const speedMBps = Number((bytesUploaded / (1024 * 1024) / elapsedSec).toFixed(1));
        const pct = bytesTotal > 0 ? Math.min(88, Math.round((bytesUploaded / bytesTotal) * 88)) : 0;
        onProgress?.(pct, bytesUploaded, bytesTotal, speedMBps);
      },
      onError: (err) => {
        if (finished) return;
        finished = true;
        cleanupAbort();
        // If resuming a stale/expired saved URL failed with 404/410, drop it so fallback starts fresh.
        const msg = err?.message || '';
        if (msg.includes('404') || msg.includes('410')) {
          clearSavedTusUploadUrl(fingerprint);
        }
        reject(err);
      },
      onSuccess: () => {
        if (finished) return;
        finished = true;
        cleanupAbort();
        clearSavedTusUploadUrl(fingerprint);
        if (!documentId) {
          reject(new Error('tus upload completed without X-Document-Id header'));
          return;
        }
        resolve({ documentId, uploadUrl: upload.url || '' });
      },
    });

    const onAbort = () => {
      if (finished) return;
      finished = true;
      void upload.abort(false).catch(() => undefined);
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    const cleanupAbort = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    upload.start();
  });
}
