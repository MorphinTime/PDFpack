import { DocumentMeta } from '../types';
import {
  API_BASE,
  apiFetch,
  extractApiErrorMessage,
  getWorkstationSessionId,
} from './apiClient';

export interface UploadProgressDetails {
  speedMBps?: number;
  uploadedBytes?: number;
  totalBytes?: number;
  currentChunk?: number;
  totalChunks?: number;
  isChunked?: boolean;
}

// Global registry to abort active SSE / polling pipelines instantly upon offload, delete, or cancel
const activePipelineCleanups = new Map<string, () => void>();

export function abortActivePipeline(docId?: string): void {
  if (docId) {
    const fn = activePipelineCleanups.get(docId);
    if (fn) {
      try { fn(); } catch { /* ignore cleanup errors */ }
      activePipelineCleanups.delete(docId);
    }
  } else {
    activePipelineCleanups.forEach((fn) => {
      try { fn(); } catch { /* ignore cleanup errors */ }
    });
    activePipelineCleanups.clear();
  }
}

export interface UploadOptions {
  orientation?: number; // 0, 90, 180, 270
  isEngineeringDrawing?: boolean;
  skipIndexing?: boolean;
  pageOrientations?: Record<number, number>;
  skipHashPrecheck?: boolean;
  useTusUpload?: boolean;
}

export async function uploadDocumentAsCopy(
  sha256: string,
  filename: string,
  size: number,
  options?: Pick<UploadOptions, 'orientation' | 'isEngineeringDrawing' | 'skipIndexing' | 'pageOrientations'>
): Promise<DocumentMeta | null> {
  try {
    const res = await apiFetch(`${API_BASE}/documents/upload-as-copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sha256,
        filename,
        size,
        orientation: options?.orientation ?? 0,
        is_engineering_drawing: options?.isEngineeringDrawing ?? false,
        skip_indexing: options?.skipIndexing ?? false,
        page_orientations: options?.pageOrientations ?? null,
      }),
    });
    if (!res.ok) return null;
    return (await res.json()) as DocumentMeta;
  } catch {
    return null;
  }
}

export async function triggerDocumentIndexing(
  documentId: string,
  orientation: number = 0,
  isEngineeringDrawing: boolean = false
): Promise<{ document_id: string; status: string; sse_stream_url: string }> {
  const params = new URLSearchParams({
    orientation: orientation.toString(),
    is_engineering_drawing: isEngineeringDrawing.toString(),
  });
  const res = await apiFetch(`${API_BASE}/documents/${documentId}/index?${params.toString()}`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to trigger indexing' }));
    throw new Error(err.detail || 'Failed to trigger indexing');
  }
  return await res.json();
}

const CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB chunks (3x fewer HTTP round-trips on large PDFs)

export class UploadCancelledError extends Error {
  constructor(message = 'Upload cancelled by user') {
    super(message);
    this.name = 'UploadCancelledError';
  }
}

export interface UploadControl {
  signal?: AbortSignal;
  onDocumentCreated?: (docId: string) => void;
}

export async function uploadDocument(
  file: File,
  onProgress?: (percent: number, stage: string, details?: UploadProgressDetails) => void,
  onReadyForView?: (meta: DocumentMeta) => void,
  options?: UploadOptions,
  control?: UploadControl
): Promise<DocumentMeta> {
  const signal = control?.signal;
  if (signal?.aborted) {
    throw new UploadCancelledError();
  }

  let docId = '';
  const startTime = Date.now();

  if (file.size > CHUNK_SIZE && options?.useTusUpload) {
    try {
      const { uploadFileViaTus } = await import('./tusUpload');
      const tusRes = await uploadFileViaTus({
        file,
        endpoint: `${API_BASE}/documents/tus`,
        workstationSessionId: getWorkstationSessionId(),
        orientation: options.orientation,
        isEngineeringDrawing: options.isEngineeringDrawing,
        skipIndexing: options.skipIndexing,
        pageOrientations: options.pageOrientations,
        signal,
        onProgress: (pct, uploadedBytes, totalBytes, speedMBps) => {
          onProgress?.(pct, 'UPLOADING (RESUMABLE)', {
            speedMBps,
            uploadedBytes,
            totalBytes,
            isChunked: true,
          });
        },
      });
      docId = tusRes.documentId;
      control?.onDocumentCreated?.(docId);
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new UploadCancelledError();
      }
      // Automatic fallback to standard chunked upload on any tus failure.
      docId = '';
    }
  }

  if (docId) {
    // Completed via tus; jump straight to SSE/polling pipeline monitoring.
  } else if (file.size > CHUNK_SIZE) {
    // -------------------------------------------------------------------------
    // Method 1: Robust Resumable Chunked Multipart Upload
    // -------------------------------------------------------------------------
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

    // 1. Initialize upload session
    let initRes: Response;
    try {
      initRes = await apiFetch(`${API_BASE}/documents/upload/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          filename: file.name,
          total_size: file.size,
          total_chunks: totalChunks,
        }),
      });
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new UploadCancelledError();
      }
      throw err;
    }

    if (!initRes.ok) {
      const err = await initRes.json().catch(() => ({ detail: 'Failed to initialize chunked upload' }));
      throw new Error(err.detail || 'Failed to initialize chunked upload');
    }

    const initData = await initRes.json();
    const uploadId = initData.upload_id;

    let uploadedBytes = 0;

    // Helper to upload a single chunk with automatic retry
    const uploadSingleChunk = async (chunkIndex: number, attempt = 1): Promise<void> => {
      if (signal?.aborted) {
        throw new UploadCancelledError();
      }
      const start = chunkIndex * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunkBlob = file.slice(start, end);

      const chunkForm = new FormData();
      chunkForm.append('upload_id', uploadId);
      chunkForm.append('chunk_index', chunkIndex.toString());
      chunkForm.append('chunk_file', chunkBlob, `part_${chunkIndex}.part`);

      try {
        const chunkRes = await apiFetch(`${API_BASE}/documents/upload/chunk`, {
          method: 'POST',
          body: chunkForm,
          signal,
        });

        if (!chunkRes.ok) {
          throw new Error(`Chunk ${chunkIndex + 1} rejected with status ${chunkRes.status}`);
        }

        uploadedBytes += (end - start);
        const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
        const speedMBps = Number((uploadedBytes / (1024 * 1024) / elapsedSec).toFixed(1));
        const pct = Math.min(88, Math.round((uploadedBytes / file.size) * 88));

        if (onProgress && !signal?.aborted) {
          onProgress(pct, `UPLOADING CHUNK ${chunkIndex + 1}/${totalChunks}`, {
            speedMBps,
            uploadedBytes,
            totalBytes: file.size,
            currentChunk: chunkIndex + 1,
            totalChunks,
            isChunked: true,
          });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError') || err instanceof UploadCancelledError) {
          throw new UploadCancelledError();
        }
        if (attempt <= 3) {
          // Retry with exponential backoff
          await new Promise((r) => setTimeout(r, attempt * 500));
          return uploadSingleChunk(chunkIndex, attempt + 1);
        }
        throw new Error(`Failed to upload chunk ${chunkIndex + 1} after 3 attempts: ${message}`);
      }
    };

    // Upload chunks with 2 concurrent workers for high throughput without saturating browser connection
    const chunkIndices = Array.from({ length: totalChunks }, (_, i) => i);
    const workerPool = async () => {
      while (chunkIndices.length > 0) {
        if (signal?.aborted) {
          throw new UploadCancelledError();
        }
        const nextIdx = chunkIndices.shift();
        if (nextIdx !== undefined) {
          await uploadSingleChunk(nextIdx);
        }
      }
    };

    const workers = [workerPool(), workerPool(), workerPool(), workerPool()];
    await Promise.all(workers);

    if (signal?.aborted) {
      throw new UploadCancelledError();
    }

    // 2. Complete and assemble chunks
    if (onProgress) {
      onProgress(90, 'Assembling and verifying WorkPack', {
        uploadedBytes: file.size,
        totalBytes: file.size,
        currentChunk: totalChunks,
        totalChunks,
        isChunked: true,
      });
    }

    let completeRes: Response;
    const completeIdemKey = `upload_${uploadId}`;
    try {
      completeRes = await apiFetch(`${API_BASE}/documents/upload/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': completeIdemKey,
        },
        signal,
        body: JSON.stringify({
          upload_id: uploadId,
          filename: file.name,
          total_chunks: totalChunks,
          orientation: options?.orientation ?? 0,
          is_engineering_drawing: options?.isEngineeringDrawing ?? false,
          skip_indexing: options?.skipIndexing ?? false,
          page_orientations: options?.pageOrientations ?? {},
        }),
      });
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new UploadCancelledError();
      }
      throw err;
    }

    if (!completeRes.ok) {
      const err = await completeRes.json().catch(() => null);
      throw new Error(extractApiErrorMessage(err, 'Failed to finalize chunked upload'));
    }

    const completeData = await completeRes.json();
    docId = completeData.document_id;
    if (completeData.queue_message && onProgress) {
      onProgress(92, completeData.queue_message);
    }
    control?.onDocumentCreated?.(docId);

  } else {
    // -------------------------------------------------------------------------
    // Standard Direct Upload for smaller files with XHR Progress
    // -------------------------------------------------------------------------
    docId = await new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        xhr.abort();
        reject(new UploadCancelledError());
      };

      const detachAbort = () => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      if (signal) {
        if (signal.aborted) {
          reject(new UploadCancelledError());
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      xhr.open('POST', `${API_BASE}/documents/upload`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Workstation-Session', getWorkstationSessionId());

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress && !settled) {
          const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
          const speedMBps = Number((e.loaded / (1024 * 1024) / elapsedSec).toFixed(1));
          const pct = Math.min(88, Math.round((e.loaded / e.total) * 88));
          onProgress(pct, 'TRANSMITTING', {
            speedMBps,
            uploadedBytes: e.loaded,
            totalBytes: e.total,
            isChunked: false,
          });
        }
      };

      xhr.onload = () => {
        if (settled) return;
        detachAbort();
        settled = true;
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            resolve(data.document_id);
          } catch {
            reject(new Error('Invalid response from server'));
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(extractApiErrorMessage(err, 'Upload failed')));
          } catch {
            reject(new Error(`Upload failed with HTTP ${xhr.status}`));
          }
        }
      };

      xhr.onerror = () => {
        if (settled) return;
        detachAbort();
        settled = true;
        reject(new Error('Network error during upload'));
      };

      xhr.onabort = () => {
        if (settled) return;
        detachAbort();
        settled = true;
        reject(new UploadCancelledError());
      };

      const formData = new FormData();
      formData.append('file', file);
      formData.append('orientation', (options?.orientation ?? 0).toString());
      formData.append('is_engineering_drawing', (options?.isEngineeringDrawing ?? false).toString());
      formData.append('skip_indexing', (options?.skipIndexing ?? false).toString());
      if (options?.pageOrientations && Object.keys(options.pageOrientations).length > 0) {
        formData.append('page_orientations', JSON.stringify(options.pageOrientations));
      }
      xhr.send(formData);
    });
    control?.onDocumentCreated?.(docId);
  }

  // If aborted right after server created the document, cancel server indexing immediately
  if (signal?.aborted) {
    cancelDocument(docId).catch(() => {});
    throw new UploadCancelledError();
  }

  // ---------------------------------------------------------------------------
  // Pipeline Progress & Progressive Unlock Monitoring
  // ---------------------------------------------------------------------------
  return new Promise((resolve, reject) => {
    let resolved = false;
    let unlocked = false;
    let eventSource: EventSource | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;

    const onAbort = () => {
      if (resolved) return;
      cleanup();
      cancelDocument(docId).catch(() => {});
      reject(new UploadCancelledError());
    };

    const cleanup = () => {
      resolved = true;
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      activePipelineCleanups.delete(docId);
    };

    activePipelineCleanups.set(docId, cleanup);

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const tryUnlockView = async (meta: DocumentMeta) => {
      if (unlocked || resolved) return;
      if (meta && meta.total_pages > 0 && onReadyForView) {
        unlocked = true;
        onReadyForView(meta);
      }
    };

    const finishSuccess = async () => {
      if (resolved) return;
      cleanup();
      try {
        const metaRes = await apiFetch(`${API_BASE}/documents/${docId}`);
        if (metaRes.ok) {
          const meta = await metaRes.json();
          resolve(meta);
        } else {
          reject(new Error('Failed to retrieve processed document metadata'));
        }
      } catch (err) {
        reject(err);
      }
    };

    const checkStatus = async () => {
      if (resolved) return;
      try {
        const checkRes = await apiFetch(`${API_BASE}/documents/${docId}`);
        if (checkRes.ok) {
          const meta = await checkRes.json();

          // Progressive Unlock: trigger immediate workstation access as soon as pages are inventoried
          if (meta.total_pages > 0 && meta.status !== 'VALIDATING') {
            await tryUnlockView(meta);
          }

          if (
            meta.status === 'READY_FOR_SEARCH' ||
            meta.status === 'COMPLETED_WITH_WARNINGS'
          ) {
            await finishSuccess();
            return;
          }
          if (meta.status === 'FAILED') {
            cleanup();
            reject(
              new Error(
                meta.details?.error || 'Document processing pipeline failed.'
              )
            );
            return;
          }
          if (meta.status === 'EXTRACTING' && meta.total_pages > 0) {
            const pagesIndexed = (meta.pages || []).filter(
              (p: { status?: string }) => p.status === 'INDEXED'
            ).length;
            const pct = Math.min(
              98,
              Math.round(15 + (pagesIndexed / meta.total_pages) * 80)
            );
            if (onProgress) onProgress(pct, `INDEXING PAGES (${pagesIndexed}/${meta.total_pages})`);
          } else if (meta.status === 'INVENTORYING') {
            if (onProgress) onProgress(12, 'PAGE INVENTORY');
          }
        }
      } catch {
        // Transient polling error; next tick will retry
      }
    };

    // 1. SSE Live Events
    try {
      eventSource = new EventSource(`${API_BASE}/documents/${docId}/events`);

      eventSource.addEventListener('ready_for_view', async () => {
        if (resolved) return;
        try {
          const metaRes = await apiFetch(`${API_BASE}/documents/${docId}`);
          if (metaRes.ok) {
            const meta = await metaRes.json();
            await tryUnlockView(meta);
          }
        } catch {
          // Ignore malformed payload
        }
      });

      eventSource.addEventListener('progress', (e: MessageEvent) => {
        if (resolved) return;
        try {
          const data = JSON.parse(e.data);
          if (onProgress) {
            const stageText = data.pages_completed !== undefined
              ? `INDEXING PAGES (${data.pages_completed}/${data.pages_total || '?'})`
              : (data.stage || 'INDEXING');
            onProgress(data.percent || 15, stageText);
          }
        } catch {
          // Ignore malformed payload
        }
      });

      eventSource.addEventListener('page_done', (e: MessageEvent) => {
        if (resolved) return;
        try {
          const data = JSON.parse(e.data);
          if (onProgress && data.pages_completed !== undefined) {
            onProgress(
              data.percent || 50,
              `INDEXING PAGES (${data.pages_completed}/${data.pages_total})`
            );
          }
        } catch {
          // Ignore malformed payload
        }
      });

      eventSource.addEventListener('complete', () => {
        finishSuccess();
      });

      eventSource.addEventListener('error', (e: Event) => {
        if (resolved) return;
        const msgEvent = e as MessageEvent<string>;
        if (typeof msgEvent.data === 'string' && msgEvent.data) {
          try {
            const errData = JSON.parse(msgEvent.data) as { error?: string };
            cleanup();
            reject(new Error(errData.error || 'Pipeline error'));
            return;
          } catch {
            // Fall through to status check
          }
        }
        checkStatus();
      });
    } catch (e) {
      console.warn('EventSource initialization warning:', e);
    }

    // 2. Active Polling Fallback (every 750ms) to guarantee no UI hangs
    pollInterval = setInterval(checkStatus, 750);
    checkStatus();
  });
}

export async function offloadDocument(
  docId: string,
  purgeVault: boolean = false
): Promise<{ document_id: string; status: string; evicted_pages: number; evicted_regions: number; purged_file: boolean; purge_vault: boolean }> {
  const res = await apiFetch(`${API_BASE}/documents/${docId}/offload?purge_vault=${purgeVault}`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to offload document' }));
    throw new Error(err.detail || 'Failed to offload document');
  }
  return await res.json();
}

export async function deleteDocument(docId: string): Promise<Record<string, unknown>> {
  // Instantly terminate client-side SSE/polling pipeline for this document
  abortActivePipeline(docId);

  const res = await apiFetch(`${API_BASE}/documents/${docId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to delete document from vault' }));
    throw new Error(err.detail || 'Failed to delete document from vault');
  }
  return await res.json();
}

export async function cancelDocument(docId: string): Promise<Record<string, unknown>> {
  // Abort any client-side SSE/polling listeners immediately
  abortActivePipeline(docId);
  const res = await apiFetch(`${API_BASE}/documents/${docId}/cancel`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to cancel document indexing' }));
    throw new Error(err.detail || 'Failed to cancel document indexing');
  }
  return await res.json();
}
