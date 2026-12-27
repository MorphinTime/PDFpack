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

const API_BASE = process.env.NEXT_PUBLIC_API_URL || '/api/v1';

/**
 * Retrieves or generates a persistent workstation session ID (SEC-04 Workstation Isolation).
 * Guarantees that multiple engineers accessing the vault from different browsers/machines
 * have completely isolated, private document rosters and cannot view, edit, or purge each other's files.
 */
function createCryptoHex(byteCount: number = 16): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Cryptographically secure random generator is unavailable in this browser.');
}

function createIdempotencyKey(prefix: string): string {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : createCryptoHex(16);
  return `${prefix}_${token}`;
}

function extractApiErrorMessage(errJson: unknown, fallback: string): string {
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

export async function uploadDocumentAsCopy(
  sha256: string,
  filename: string,
  size: number
): Promise<DocumentMeta | null> {
  try {
    const res = await apiFetch(`${API_BASE}/documents/upload-as-copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256, filename, size }),
    });
    if (!res.ok) return null;
    return (await res.json()) as DocumentMeta;
  } catch {
    return null;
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



