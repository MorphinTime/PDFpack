import {
  DocumentMeta,
  SearchResponse,
  SearchSuggestResponse,
  SearchScope,
  SearchRequestOptions,
  ExportResponse,
  MatchTier,
} from '../types';
import { buildSuggestUrl } from './searchOptions';
import {
  API_BASE,
  apiFetch,
  createIdempotencyKey,
  extractApiErrorMessage,
  getWorkstationSessionId,
} from './apiClient';
import { abortActivePipeline } from './apiUpload';

export { getWorkstationSessionId, apiFetch };
export {
  abortActivePipeline,
  cancelDocument,
  deleteDocument,
  offloadDocument,
  triggerDocumentIndexing,
  UploadCancelledError,
  uploadDocument,
  uploadDocumentAsCopy,
} from './apiUpload';
export type {
  UploadControl,
  UploadOptions,
  UploadProgressDetails,
} from './apiUpload';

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

function buildSearchPayload(
  query: string,
  modes: MatchTier[],
  includeFuzzy: boolean,
  caseSensitive: boolean,
  options?: SearchRequestOptions
) {
  return {
    query: query.trim(),
    modes,
    include_fuzzy: includeFuzzy,
    case_sensitive: caseSensitive,
    ...(options?.searchType ? { search_type: options.searchType } : {}),
    ...(options?.fuzzyMaxDistance ? { fuzzy_max_distance: options.fuzzyMaxDistance } : {}),
    ...(typeof options?.proximityDistance === 'number' && options.proximityDistance > 0
      ? { proximity_distance: options.proximityDistance }
      : {}),
    ...(options?.proximityMetric ? { proximity_metric: options.proximityMetric } : {}),
    ...(options?.sortBy ? { sort_by: options.sortBy } : {}),
    ...(options?.filters ? { filters: options.filters } : {}),
    ...(typeof options?.limit === 'number' ? { limit: options.limit } : {}),
    ...(typeof options?.offset === 'number' ? { offset: options.offset } : {}),
    ...(options?.searchRunId ? { search_run_id: options.searchRunId } : {}),
    ...(typeof options?.includeAll === 'boolean' ? { include_all: options.includeAll } : {}),
    ...(typeof options?.includeFacets === 'boolean' ? { include_facets: options.includeFacets } : {}),
    ...(typeof options?.includeContext === 'boolean' ? { include_context: options.includeContext } : {}),
    ...(typeof options?.explain === 'boolean' ? { explain: options.explain } : {}),
  };
}

export async function searchDocument(
  docId: string,
  query: string,
  modes: MatchTier[],
  includeFuzzy: boolean,
  caseSensitive = false,
  options?: SearchRequestOptions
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

  const res = await apiFetch(`${API_BASE}/documents/${docId}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildSearchPayload(query, modes, includeFuzzy, caseSensitive, options)),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(extractApiErrorMessage(err, 'Search request failed'));
  }

  return await res.json();
}

export async function searchVault(
  query: string,
  modes: MatchTier[],
  includeFuzzy: boolean,
  caseSensitive = false,
  options?: SearchRequestOptions
): Promise<SearchResponse> {
  if (!query.trim()) {
    return {
      search_run_id: '',
      query_normalized: '',
      total_hits: 0,
      coverage_status: 'FULL_COVERAGE',
      unindexed_pages: [],
      hits: [],
    };
  }

  const res = await apiFetch(`${API_BASE}/vault/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildSearchPayload(query, modes, includeFuzzy, caseSensitive, options)),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(extractApiErrorMessage(err, 'Vault search request failed'));
  }

  return await res.json();
}

export async function fetchSearchSuggestions(
  scope: SearchScope,
  query: string,
  docId?: string,
  limit?: number,
  signal?: AbortSignal,
  sourceFilter: 'ALL' | 'NATIVE' | 'OCR' = 'ALL'
): Promise<SearchSuggestResponse> {
  const trimmed = query.trim();
  const empty: SearchSuggestResponse = {
    query,
    effective_token: trimmed,
    scope,
    suggestions: [],
    total_candidates: 0,
    execution_time_ms: 0,
  };

  if (trimmed.length < 2) {
    return empty;
  }
  if (scope === 'ACTIVE_DOC' && !docId) {
    return empty;
  }

  const url = buildSuggestUrl(API_BASE, scope, query, docId, limit, sourceFilter);

  const res = await apiFetch(url, { method: 'GET', signal });
  if (!res.ok) {
    return empty;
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

export async function fetchWorkPackBlob(downloadUrl: string): Promise<Blob> {
  const fullUrl = getExportDownloadUrl(downloadUrl);
  const res = await apiFetch(fullUrl, {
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

  return await res.blob();
}

export async function downloadWorkPackBlob(
  downloadUrl: string,
  filename: string
): Promise<number> {
  const fullUrl = getExportDownloadUrl(downloadUrl);
  const targetFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  try {
    const blob = await fetchWorkPackBlob(fullUrl);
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

    return blob.size;
  } catch (err: unknown) {
    console.warn('Programmatic blob download failed, trying direct link fallback:', err);
    triggerDirectDownload(fullUrl, targetFilename);
    throw err;
  }
}

export async function renameExportWorkPack(
  exportId: string,
  filename: string
): Promise<{ export_id: string; filename: string; download_url: string }> {
  const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  const res = await apiFetch(`${API_BASE}/exports/${exportId}/filename`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ filename: cleanFilename }),
  });

  if (!res.ok) {
    let errDetail = 'Failed to rename export work pack';
    try {
      const errJson = await res.json();
      if (errJson.detail) errDetail = errJson.detail;
    } catch {
      // Non-JSON
    }
    throw new Error(errDetail);
  }

  return await res.json();
}

export async function getDocument(docId: string): Promise<DocumentMeta> {
  const res = await apiFetch(`${API_BASE}/documents/${docId}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Document not found' }));
    throw new Error(err.detail || 'Document not found');
  }
  return await res.json();
}


import { MarkupStyle, SearchHit, MultiDocumentExportPayload, VaultStats } from '../types';

export async function listVaultDocuments(): Promise<DocumentMeta[]> {
  try {
    const res = await apiFetch(`${API_BASE}/documents`);
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export function getMasterPdfDownloadUrl(docId: string): string {
  return `${API_BASE}/documents/${docId}/download`;
}

export async function downloadMasterPdfBlob(
  docId: string,
  filename: string
): Promise<void> {
  const url = getMasterPdfDownloadUrl(docId);
  const targetFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;

  const res = await apiFetch(url, {
    method: 'GET',
    headers: { Accept: 'application/pdf' },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `Download failed with HTTP ${res.status}` }));
    throw new Error(err.detail || 'Failed to download master PDF');
  }

  const blob = await res.blob();
  const blobUrl = window.URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = targetFilename;
  window.document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    window.URL.revokeObjectURL(blobUrl);
    window.document.body.removeChild(anchor);
  }, 200);
}

export async function getVaultStats(): Promise<VaultStats> {
  const res = await apiFetch(`${API_BASE}/vault/stats`);
  if (!res.ok) {
    throw new Error('Failed to fetch vault statistics');
  }
  return await res.json();
}

export async function bulkDeleteVaultDocuments(
  documentIds: string[]
): Promise<{ status: string; deleted_count: number; deleted_ids: string[]; failed_ids?: string[] }> {
  // Instantly terminate client-side SSE/polling pipelines for these documents
  documentIds.forEach((id) => abortActivePipeline(id));

  const res = await apiFetch(`${API_BASE}/vault/bulk-delete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': createIdempotencyKey('bulkdel'),
    },
    body: JSON.stringify({ document_ids: documentIds }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(extractApiErrorMessage(err, 'Bulk deletion failed'));
  }
  return await res.json();
}

export async function emptyVault(): Promise<{ status: string; purged_count: number }> {
  // Instantly terminate all client-side pipelines
  abortActivePipeline();

  const res = await apiFetch(`${API_BASE}/vault/empty`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': createIdempotencyKey('empty'),
    },
    body: JSON.stringify({ confirm: true }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(extractApiErrorMessage(err, 'Failed to empty vault'));
  }
  return await res.json();
}

export interface WipeDataResponse {
  status: string;
  purged_documents: number;
  purged_exports: number;
  purged_preview_sessions: number;
  purged_chunk_sessions: number;
  purged_files: number;
}

async function purgeBrowserEvidence(): Promise<void> {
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

  // Clear Cache Storage entries if supported
  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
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
        new Promise<void>((resolve) => window.setTimeout(resolve, 300)),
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

export async function wipeAllData(confirmationPhrase: string): Promise<WipeDataResponse> {
  // Instantly terminate all client-side SSE/polling pipelines
  abortActivePipeline();

  const res = await apiFetch(`${API_BASE}/vault/wipe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      confirm: true,
      confirmation_phrase: confirmationPhrase,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    const message =
      err?.error?.message ||
      (typeof err?.detail === 'string' ? err.detail : null) ||
      'Could not wipe data. Please try again.';
    throw new Error(message);
  }

  const data: WipeDataResponse = await res.json();
  await purgeBrowserEvidence();
  return data;
}

export interface ApiError extends Error {
  status?: number;
  details?: unknown;
}

export async function exportMultiDocumentWorkPack(
  payload: MultiDocumentExportPayload
): Promise<ExportResponse> {
  if (!payload.items || payload.items.length === 0) {
    throw new Error('Please select at least one sheet to export a work pack.');
  }

  const res = await apiFetch(`${API_BASE}/workpack/export`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': createIdempotencyKey('wpexport'),
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let errDetail = 'Work pack export failed';
    let errJson: { detail?: string | { message?: string }; error?: { message?: string; details?: unknown } } | null = null;
    try {
      errJson = await res.json();
      errDetail = extractApiErrorMessage(errJson, errDetail);
    } catch {
      // Non-JSON response
    }
    const err: ApiError = new Error(errDetail);
    err.status = res.status;
    err.details = errJson?.detail ?? errJson?.error?.details;
    throw err;
  }

  return await res.json();
}

export interface ExportWorkPackOptions {
  insertManifestCover?: boolean;
  overrideUnindexedWarning?: boolean;
  overrideReason?: string;
  authorizedBy?: string;
  allowDuplicates?: boolean;
  markupStyle?: MarkupStyle;
  highlightHits?: SearchHit[];
}

export async function exportWorkPack(
  docId: string,
  selectedPages: number[],
  options: ExportWorkPackOptions = {}
): Promise<ExportResponse> {
  if (!docId || selectedPages.length === 0) {
    throw new Error('Please select at least one sheet to export a work pack.');
  }

  const payload = {
    selected_pages: selectedPages,
    preserve_order: true,
    insert_manifest_cover: options.insertManifestCover ?? true,
    allow_duplicates: options.allowDuplicates ?? false,
    override_unindexed_warning: options.overrideUnindexedWarning ?? false,
    override_reason: options.overrideReason || null,
    authorized_by: options.authorizedBy || null,
    markup_style: options.markupStyle || 'NONE',
    highlight_hits: options.highlightHits || null,
  };

  const res = await apiFetch(`${API_BASE}/documents/${docId}/export`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': createIdempotencyKey('export'),
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let errDetail = 'Work pack export failed';
    try {
      const errJson = await res.json();
      errDetail = extractApiErrorMessage(errJson, errDetail);
    } catch {
      // Not JSON
    }
    const err: ApiError = new Error(errDetail);
    err.status = res.status;
    throw err;
  }

  return await res.json();
}

export async function verifySearchHit(
  docId: string,
  pageNumber: number,
  hitText: string,
  userDecision: 'ACCEPTED' | 'REJECTED' = 'ACCEPTED',
  reviewer: string = 'Lead Engineer',
  notes?: string
): Promise<Record<string, unknown>> {
  const res = await apiFetch(`${API_BASE}/documents/${docId}/verify-hit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hit_text: hitText,
      page_number: pageNumber,
      user_decision: userDecision,
      reviewer,
      notes,
    }),
  });
  return await res.json();
}


export interface DocumentFeatureFlags {
  hash_precheck: boolean;
  tus_upload: boolean;
  semantic_search: boolean;
}

export interface SemanticSearchHit {
  document_id: string;
  filename: string;
  page_number: number;
  score: number;
  snippet: string;
}

export async function searchSemanticPages(
  query: string,
  documentId?: string,
  limit: number = 5
): Promise<SemanticSearchHit[]> {
  try {
    const url = documentId
      ? `${API_BASE}/documents/${documentId}/semantic-search`
      : `${API_BASE}/documents/semantic-search`;
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, limit }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: SemanticSearchHit[] };
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

export interface ExistingHashDocument {
  document_id: string;
  filename: string;
  total_pages: number;
  status: string;
  created_at?: string | null;
}

export interface CheckHashResponse {
  exists: boolean;
  document?: ExistingHashDocument;
}

export async function getDocumentFeatureFlags(): Promise<DocumentFeatureFlags> {
  try {
    const res = await apiFetch(`${API_BASE}/documents/features`);
    if (!res.ok) return { hash_precheck: false, tus_upload: false, semantic_search: false };
    const data = (await res.json()) as Partial<DocumentFeatureFlags>;
    return {
      hash_precheck: Boolean(data.hash_precheck),
      tus_upload: Boolean(data.tus_upload),
      semantic_search: Boolean(data.semantic_search),
    };
  } catch {
    return { hash_precheck: false, tus_upload: false, semantic_search: false };
  }
}

export async function checkDocumentHash(
  sha256: string,
  filename: string,
  size: number
): Promise<CheckHashResponse> {
  try {
    const res = await apiFetch(`${API_BASE}/documents/check-hash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256, filename, size }),
    });
    if (!res.ok) return { exists: false };
    const data = (await res.json()) as CheckHashResponse;
    if (data.exists && data.document) {
      return { exists: true, document: data.document };
    }
    return { exists: false };
  } catch {
    return { exists: false };
  }
}

export interface QuickPreviewPageMeta {
  page: number;
  width: number;
  height: number;
  pdf_rotation: number;
  layout: 'portrait' | 'landscape' | 'square';
}

export interface QuickPreviewMeta {
  page_count: number;
  pages: QuickPreviewPageMeta[];
}

export interface QuickPreviewSession extends QuickPreviewMeta {
  session_id: string;
}

export async function createQuickPreviewSession(file: File): Promise<QuickPreviewSession> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch(`${API_BASE}/documents/quick-preview-session`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to create preview session' }));
    throw new Error(err.detail || 'Failed to create preview session');
  }
  return (await res.json()) as QuickPreviewSession;
}

export function getQuickPreviewSessionPageUrl(
  sessionId: string,
  page: number,
  options?: { thumb?: boolean }
): string {
  const thumbParam = options?.thumb ? '?thumb=true' : '';
  return `${API_BASE}/documents/quick-preview-session/${encodeURIComponent(sessionId)}/page/${Math.max(1, page)}${thumbParam}`;
}

export function deleteQuickPreviewSession(sessionId: string): void {
  const url = `${API_BASE}/documents/quick-preview-session/${encodeURIComponent(sessionId)}`;
  fetch(url, {
    method: 'DELETE',
    credentials: 'include',
    keepalive: true,
    headers: { 'X-Workstation-Session': getWorkstationSessionId() },
  }).catch(() => {
    // Best-effort cleanup; server also sweeps stale sessions by TTL
  });
}

export async function fetchQuickPreviewMeta(file: File): Promise<QuickPreviewMeta> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await apiFetch(`${API_BASE}/documents/quick-preview-meta`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to inspect PDF pages' }));
    throw new Error(err.detail || 'Failed to inspect PDF pages');
  }
  return (await res.json()) as QuickPreviewMeta;
}

export async function generateQuickPreview(file: File, page: number = 1): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const params = new URLSearchParams({ page: Math.max(1, page).toString() });
  const res = await apiFetch(`${API_BASE}/documents/quick-preview?${params.toString()}`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to generate quick preview' }));
    throw new Error(err.detail || 'Failed to generate quick preview');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function loginWithPassword(
  password: string,
  rememberMe: boolean = true
): Promise<{ success: boolean; role: string; message: string }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ password, remember_me: rememberMe }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Authentication failed' }));
    throw new Error(err.detail || 'Authentication failed');
  }

  const data = await res.json();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('pdfpack_session_started_at', String(Date.now()));
    } catch {
      // Ignore storage restrictions
    }
  }
  return data;
}

export async function logoutWorkstation(): Promise<void> {
  try {
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } catch (e) {
    console.error('Logout error', e);
  } finally {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('pdfpack_session_started_at');
        window.sessionStorage.setItem('pdfpack_curtain_close', '1');
      } catch {
        // Ignore storage restrictions
      }
      window.location.href = '/login';
    }
  }
}

export async function checkAuthStatus(): Promise<{ authenticated: boolean; role?: string }> {
  try {
    const res = await fetch(`${API_BASE}/auth/status`, {
      method: 'GET',
      credentials: 'include',
    });
    if (res.ok) {
      return res.json();
    }
  } catch {
    // ignore
  }
  return { authenticated: false };
}



