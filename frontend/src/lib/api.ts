import { DocumentMeta, SearchResponse, ExportResponse, MatchTier } from '../types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';

export const EMPTY_SEARCH_RESPONSE: SearchResponse = {
  search_run_id: '',
  query_normalized: '',
  total_hits: 0,
  coverage_status: 'FULL_COVERAGE',
  unindexed_pages: [],
  hits: [],
};

export function getPagePreviewUrl(
  docId: string,
  pageNumber: number,
  dpi: number = 150
): string {
  return `${API_BASE}/documents/${docId}/pages/${pageNumber}/preview?dpi=${dpi}`;
}

export function getPageThumbnailUrl(
  docId: string,
  pageNumber: number
): string {
  return `${API_BASE}/documents/${docId}/pages/${pageNumber}/thumbnail`;
}

export async function searchDocument(
  docId: string,
  query: string,
  modes: MatchTier[],
  includeFuzzy: boolean
): Promise<SearchResponse> {
  if (!docId || !query.trim()) {
    return {
      search_run_id: '',
      query_normalized: query.trim(),
      total_hits: 0,
      coverage_status: 'FULL_COVERAGE',
      unindexed_pages: [],
      hits: [],
    };
  }

  const res = await fetch(`${API_BASE}/documents/${docId}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: query.trim(),
      modes,
      include_fuzzy: includeFuzzy,
      case_sensitive: false,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Search request failed' }));
    throw new Error(err.detail || 'Search request failed');
  }

  return await res.json();
}

export function getExportDownloadUrl(downloadUrl: string): string {
  if (!downloadUrl) return '';
  if (downloadUrl.startsWith('http://') || downloadUrl.startsWith('https://')) {
    return downloadUrl;
  }
  const cleanPath = downloadUrl.startsWith('/') ? downloadUrl : `/${downloadUrl}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${cleanPath}`;
  }
  if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
    try {
      const origin = new URL(API_BASE).origin;
      return `${origin}${cleanPath}`;
    } catch {
      return cleanPath;
    }
  }
  return cleanPath;
}

export function triggerDirectDownload(downloadUrl: string, filename: string): void {
  const fullUrl = getExportDownloadUrl(downloadUrl);
  const targetFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  const link = document.createElement('a');
  link.href = fullUrl;
  link.setAttribute('download', targetFilename);
  link.target = '_self';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    if (document.body.contains(link)) {
      document.body.removeChild(link);
    }
  }, 1000);
}

export async function downloadWorkPackBlob(
  downloadUrl: string,
  filename: string
): Promise<void> {
  const fullUrl = getExportDownloadUrl(downloadUrl);
  const targetFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/pdf',
      },
    });

    if (!res.ok) {
      let errDetail = `Export download returned HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson.detail) errDetail = errJson.detail;
      } catch {
        // Not JSON
      }
      throw new Error(errDetail);
    }

    const blob = await res.blob();
    const blobUrl = window.URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.setAttribute('download', targetFilename);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();

    setTimeout(() => {
      if (document.body.contains(link)) {
        document.body.removeChild(link);
      }
      window.URL.revokeObjectURL(blobUrl);
    }, 2000);
  } catch (err: any) {
    console.warn('Programmatic blob download failed, trying direct link fallback:', err);
    triggerDirectDownload(fullUrl, targetFilename);
    throw err;
  }
}

export async function getDocument(docId: string): Promise<DocumentMeta> {
  const res = await fetch(`${API_BASE}/documents/${docId}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Document not found' }));
    throw new Error(err.detail || 'Document not found');
  }
  return await res.json();
}


export async function exportWorkPack(
  docId: string,
  selectedPages: number[]
): Promise<ExportResponse> {
  if (!docId || selectedPages.length === 0) {
    throw new Error('Please select at least one sheet to export a work pack.');
  }

  const res = await fetch(`${API_BASE}/documents/${docId}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      selected_pages: selectedPages,
      preserve_order: true,
      insert_manifest_cover: false,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Work pack export failed' }));
    throw new Error(err.detail || 'Work pack export failed');
  }

  return await res.json();
}

export async function uploadDocument(
  file: File,
  onProgress?: (percent: number, stage: string) => void
): Promise<DocumentMeta> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(`${API_BASE}/documents/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
    throw new Error(err.detail || 'Upload failed');
  }

  const uploadData = await res.json();
  const docId = uploadData.document_id;

  return new Promise((resolve, reject) => {
    let resolved = false;
    let eventSource: EventSource | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;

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
    };

    const finishSuccess = async () => {
      if (resolved) return;
      cleanup();
      try {
        const metaRes = await fetch(`${API_BASE}/documents/${docId}`);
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
        const checkRes = await fetch(`${API_BASE}/documents/${docId}`);
        if (checkRes.ok) {
          const meta = await checkRes.json();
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
              (p: any) => p.status === 'INDEXED'
            ).length;
            const pct = Math.min(
              95,
              Math.round(10 + (pagesIndexed / meta.total_pages) * 85)
            );
            if (onProgress) onProgress(pct, 'EXTRACTING');
          } else if (meta.status === 'INVENTORYING') {
            if (onProgress) onProgress(10, 'INVENTORYING');
          }
        }
      } catch (_) {}
    };

    // 1. Setup EventSource for real-time SSE stream
    try {
      eventSource = new EventSource(`${API_BASE}/documents/${docId}/events`);

      eventSource.addEventListener('progress', (e: MessageEvent) => {
        if (resolved) return;
        try {
          const data = JSON.parse(e.data);
          if (onProgress)
            onProgress(data.percent || 10, data.stage || 'PROCESSING');
        } catch (_) {}
      });

      eventSource.addEventListener('page_done', (e: MessageEvent) => {
        if (resolved) return;
        try {
          const data = JSON.parse(e.data);
          if (onProgress) onProgress(data.percent || 50, 'EXTRACTING');
        } catch (_) {}
      });

      eventSource.addEventListener('complete', () => {
        finishSuccess();
      });

      eventSource.addEventListener('error', (e: any) => {
        if (resolved) return;
        if (e?.data) {
          try {
            const errData = JSON.parse(e.data);
            cleanup();
            reject(new Error(errData.error || 'Pipeline error'));
            return;
          } catch (_) {}
        }
        // If transport connection closed or errored, query terminal status
        checkStatus();
      });
    } catch (e) {
      console.warn('EventSource initialization error:', e);
    }

    // 2. Active Polling Fallback (every 800ms) to guarantee no UI hangs
    pollInterval = setInterval(checkStatus, 800);
    // Initial check immediately
    checkStatus();
  });
}
