import { create } from 'zustand';
import {
  DocumentMeta,
  SearchResponse,
  ExportResponse,
  MatchTier,
  SearchHit,
  SearchScope,
  MarkupStyle,
  AttachedMarkupRecord,
  WorkPackSheetItem,
  VaultStats,
  CoverPageConfig,
  DEFAULT_COVER_PAGE_CONFIG,
  AuditTableSortBy,
  AuditTableSortOrder,
  AuditTableRowMode,
  inferDocumentType,
  ManualAnnotation,
  CanvasToolMode,
} from '../types';
import {
  EMPTY_SEARCH_RESPONSE,
  searchDocument,
  searchVault,
  exportWorkPack,
  exportMultiDocumentWorkPack,
  uploadDocument,
  UploadCancelledError,
  offloadDocument,
  deleteDocument as apiDeleteDocument,
  cancelDocument,
  abortActivePipeline,
  getDocument,
  listVaultDocuments,
  getVaultStats,
  bulkDeleteVaultDocuments as apiBulkDeleteVaultDocuments,
  emptyVault as apiEmptyVault,
  wipeAllData as apiWipeAllData,
  UploadProgressDetails,
  UploadOptions,
  triggerDocumentIndexing,
} from '../lib/api';

let activeDocumentPollTimer: ReturnType<typeof setInterval> | null = null;
let activeDocumentLoadRequestId = 0;
let activeSearchRequestId = 0;
let batchAbortRequested = false;
let batchWorkerRunning = false;
let batchQueue: { id: string; file: File }[] = [];
let batchActiveItemId: string | null = null;
let batchActiveAbortController: AbortController | null = null;
const batchCancelledItemIds = new Set<string>();

function computeBatchMetrics(items: BatchUploadItem[]) {
  let completedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let effectiveTotalBytes = 0;
  let effectiveUploadedBytes = 0;

  for (const item of items) {
    const size = item.size || 0;
    if (item.status === 'completed') {
      completedCount += 1;
      effectiveTotalBytes += size;
      effectiveUploadedBytes += size;
    } else if (item.status === 'error') {
      failedCount += 1;
      effectiveTotalBytes += size;
      effectiveUploadedBytes += size;
    } else if (item.status === 'cancelled') {
      skippedCount += 1;
    } else if (item.status === 'uploading' || item.status === 'processing') {
      effectiveTotalBytes += size;
      effectiveUploadedBytes += item.uploadedBytes ?? Math.round((item.progressPercent / 100) * size);
    } else {
      effectiveTotalBytes += size;
    }
  }

  const settledCount = completedCount + failedCount + skippedCount;
  const total = items.length;
  let overallPercent = 0;
  if (total === 0) {
    overallPercent = 100;
  } else if (settledCount === total) {
    overallPercent = 100;
  } else if (effectiveTotalBytes > 0) {
    overallPercent = Math.min(99, Math.round((effectiveUploadedBytes / effectiveTotalBytes) * 100));
  } else {
    overallPercent = Math.min(99, Math.round((settledCount / total) * 100));
  }

  return {
    total,
    completedCount,
    failedCount,
    skippedCount,
    totalBytes: effectiveTotalBytes,
    uploadedBytes: effectiveUploadedBytes,
    overallPercent,
  };
}

function sameDocId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function resolveHitIndexForDocPage(
  hits: SearchHit[],
  currentHitIndex: number,
  docId: string | undefined,
  pageNumber: number
): number {
  if (hits.length === 0) return -1;
  const matches = (h: SearchHit) =>
    h.page_number === pageNumber &&
    (!h.document_id || !docId || sameDocId(h.document_id, docId));
  const currentHit = currentHitIndex >= 0 ? hits[currentHitIndex] : undefined;
  if (currentHit && matches(currentHit)) {
    return currentHitIndex;
  }
  return hits.findIndex(matches);
}

function isSameSearchHit(a: SearchHit, b: SearchHit): boolean {
  return (
    (a.document_id || '') === (b.document_id || '') &&
    a.page_number === b.page_number &&
    a.matched_text === b.matched_text &&
    Math.abs(a.bbox.x - b.bbox.x) < 0.01 &&
    Math.abs(a.bbox.y - b.bbox.y) < 0.01 &&
    Math.abs(a.bbox.width - b.bbox.width) < 0.01 &&
    Math.abs(a.bbox.height - b.bbox.height) < 0.01
  );
}

function clearActiveDocumentPoll() {
  if (activeDocumentPollTimer) {
    clearInterval(activeDocumentPollTimer);
    activeDocumentPollTimer = null;
  }
}

function getInitialWorkpackSheets(): WorkPackSheetItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('pdfpack_workpack_sheets');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function getInitialPreviewDpi(): number {
  if (typeof window === 'undefined') return 150;
  try {
    const raw = localStorage.getItem('pdfpack_preview_dpi');
    if (raw) {
      const parsed = parseInt(raw, 10);
      if (parsed >= 36 && parsed <= 300) return parsed;
    }
  } catch {
    return 150;
  }
  return 150;
}

function getInitialAttachedMarkups(): AttachedMarkupRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('pdfpack_attached_markups');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function persistAttachedMarkups(records: AttachedMarkupRecord[]) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('pdfpack_attached_markups', JSON.stringify(records));
    } catch (e) {
      console.warn('Failed to persist attached markups:', e);
    }
  }
}

function makeAttachedMarkupId(
  docId: string,
  hit: SearchHit,
  style: 'CALLOUT_BOX' | 'HIGHLIGHT'
): string {
  const b = hit.bbox;
  const coords = `${b.x.toFixed(1)},${b.y.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}`;
  return `${docId.toLowerCase()}::${hit.page_number}::${hit.matched_text}::${coords}::${style}`;
}

function buildExcludedIndicesFromMarkups(
  hits: SearchHit[],
  activeDocId: string | undefined,
  exportMarkupStyle: MarkupStyle,
  markups: AttachedMarkupRecord[]
): number[] {
  if (hits.length === 0) return [];
  if (exportMarkupStyle === 'NONE') return hits.map((_, i) => i);
  const style = exportMarkupStyle === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX';
  const idSet = new Set(markups.map((m) => m.id));
  const excluded: number[] = [];
  hits.forEach((hit, idx) => {
    const docId = hit.document_id || activeDocId;
    if (!docId || !idSet.has(makeAttachedMarkupId(docId, hit, style))) {
      excluded.push(idx);
    }
  });
  return excluded;
}

function toAttachedMarkupRecord(
  hit: SearchHit,
  docId: string,
  docName: string | undefined,
  style: 'CALLOUT_BOX' | 'HIGHLIGHT',
  query?: string
): AttachedMarkupRecord {
  return {
    id: makeAttachedMarkupId(docId, hit, style),
    documentId: docId,
    documentName: hit.filename || docName,
    pageNumber: hit.page_number,
    matchedText: hit.matched_text,
    matchTier: hit.match_tier,
    confidence: hit.confidence,
    bbox: hit.bbox,
    style,
    query: query?.trim() || undefined,
    createdAt: Date.now(),
    hit: {
      ...hit,
      document_id: docId,
      filename: hit.filename || docName,
      style,
    },
  };
}

function persistWorkpackSheets(sheets: WorkPackSheetItem[]) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('pdfpack_workpack_sheets', JSON.stringify(sheets));
    } catch (e) {
      console.warn('Failed to persist workpack sheets:', e);
    }
  }
}

const PANE_LAYOUT_STORAGE_KEY = 'pdfpack_pane_layout';

interface PaneLayoutState {
  isThumbnailRailCollapsed: boolean;
  isEvidenceMatrixCollapsed: boolean;
  isWorkPackManifestCollapsed: boolean;
}

function persistPaneLayout(layout: PaneLayoutState) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PANE_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    } catch (e) {
      console.warn('Failed to persist pane layout:', e);
    }
  }
}

export type BatchItemStatus = 'pending' | 'uploading' | 'processing' | 'completed' | 'error' | 'cancelled';

export interface BatchUploadItem {
  id: string;
  name: string;
  size: number;
  status: BatchItemStatus;
  progressPercent: number;
  stage: string;
  speedMBps?: number;
  uploadedBytes?: number;
  totalBytes?: number;
  error?: string;
  documentId?: string;
  totalPages?: number;
  unindexedPagesCount?: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface BatchUploadState {
  isActive: boolean;
  total: number;
  current: number;
  currentFilename: string;
  completedCount: number;
  failedCount: number;
  skippedCount?: number;
  overallPercent: number;
  totalBytes: number;
  uploadedBytes: number;
  speedMBps?: number;
  currentStage?: string;
  items: BatchUploadItem[];
  startedAt: number;
  finishedAt?: number;
}

interface WorkstationState {
  document: DocumentMeta | null;
  activePageNumber: number;
  zoom: number; // percentage, e.g. 100, 125
  rotation: number; // 0, 90, 180, 270
  pageOrientations: Record<number, number>; // per-page rotation overrides (1-indexed)
  previewDpi: number; // raster preview DPI, e.g. 72, 100, 150 (default), 200, 300
  searchQuery: string;
  searchScope: SearchScope;
  isSearching: boolean;
  lastSearchQuery: string;
  exactOnly: boolean;
  includeFuzzy: boolean;
  caseSensitive: boolean;
  searchResponse: SearchResponse;
  activeHitIndex: number;
  selectedPages: number[];
  workpackSheets: WorkPackSheetItem[];
  vaultDocuments: DocumentMeta[];
  vaultModalOpen: boolean;
  vaultStats: VaultStats | null;
  batchUploadState: BatchUploadState | null;
  batchModalOpen: boolean;
  warningDrawerOpen: boolean;
  exportModalOpen: boolean;
  indexingModalOpen: boolean;
  aboutModalOpen: boolean;
  tutorialModalOpen: boolean;
  tutorialInitialStep: number;
  coverPageModalOpen: boolean;
  isThumbnailRailCollapsed: boolean;
  isEvidenceMatrixCollapsed: boolean;
  isWorkPackManifestCollapsed: boolean;
  exportResult: ExportResponse | null;
  isExporting: boolean;
  isUploading: boolean;
  uploadProgress: number;
  uploadStage: string;
  uploadError: string | null;
  uploadDetails: UploadProgressDetails | null;
  isBackgroundIndexing: boolean;
  showHighlights: boolean;

  // Visual Export Markup State & Controls
  exportMarkupStyle: MarkupStyle;
  exportMarkupScope: 'ALL_HITS' | 'VERIFIED_ONLY';
  excludedHitIndicesForExport: number[];
  attachedMarkups: AttachedMarkupRecord[];
  setExportMarkupStyle: (style: MarkupStyle) => void;
  setExportMarkupScope: (scope: 'ALL_HITS' | 'VERIFIED_ONLY') => void;
  toggleHitExclusionForExport: (hitIndex: number) => void;
  removeAttachedMarkup: (id: string) => void;
  clearAttachedMarkupsForSheet: (documentId: string, pageNumber: number) => void;
  markHitVerified: (hitIndex: number) => void;
  includeAllHitsForExport: (targetIndices?: number[]) => void;
  excludeAllHitsForExport: (targetIndices?: number[]) => void;

  // Manual Vector Annotations & Canvas Viewport Tooling (Separated from Search Hits)
  manualAnnotations: ManualAnnotation[];
  selectedAnnotationId: string | null;
  canvasTool: CanvasToolMode;
  activeAnnotationColor: string;
  activeAnnotationStyle: 'BOX' | 'HIGHLIGHT';
  showManualMarkups: boolean;
  setCanvasTool: (tool: CanvasToolMode) => void;
  setSelectedAnnotationId: (id: string | null) => void;
  setActiveAnnotationColor: (color: string) => void;
  setActiveAnnotationStyle: (style: 'BOX' | 'HIGHLIGHT') => void;
  setShowManualMarkups: (show: boolean) => void;
  toggleManualMarkups: () => void;
  addManualAnnotation: (annotation: ManualAnnotation) => void;
  updateManualAnnotation: (id: string, updates: Partial<ManualAnnotation>) => void;
  deleteManualAnnotation: (id: string) => void;
  clearManualAnnotations: (pageNumber?: number) => void;

  // Cover Page Customization
  coverPageConfig: CoverPageConfig;
  setCoverPageConfig: (config: CoverPageConfig) => void;
  resetCoverPageConfig: () => void;

  // Visual Orientation Confirmation
  pendingUploadFile: File | null;
  isOrientationModalOpen: boolean;
  setPendingUploadFile: (file: File | null) => void;
  confirmUploadWithOrientation: (
    orientation: number,
    isEngineeringDrawing: boolean,
    skipIndexing?: boolean,
    pageOrientations?: Record<number, number>
  ) => Promise<void>;
  startIndexingForDocument: () => Promise<void>;
  cancelPendingUpload: () => void;

  // Actions
  loadDocumentById: (
    docId: string,
    options?: { initialPage?: number; preserveSearch?: boolean }
  ) => Promise<void>;
  refreshVaultDocuments: () => Promise<void>;
  setActivePage: (page: number) => void;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
  setPreviewDpi: (dpi: number) => void;
  rotateClockwise: () => void;
  setSearchQuery: (query: string) => void;
  setSearchScope: (scope: SearchScope) => void;
  clearSearch: () => void;
  setIsSearching: (searching: boolean) => void;
  toggleExactOnly: () => void;
  toggleIncludeFuzzy: () => void;
  toggleCaseSensitive: () => void;
  enableFuzzyAndSearch: () => void;
  toggleHighlights: () => void;
  setShowHighlights: (show: boolean) => void;
  runSearch: (
    scopeOverride?: SearchScope,
    options?: { preserveActiveHit?: boolean }
  ) => Promise<void>;
  uploadFile: (file: File, options?: UploadOptions) => Promise<void>;
  setActiveHit: (index: number) => Promise<void> | void;
  jumpToNextHit: () => void;
  jumpToPrevHit: () => void;
  togglePageSelection: (page: number) => void;
  toggleWorkpackSheetForDoc: (
    docId: string,
    pageNumber: number,
    fallback?: { filename?: string; totalPages?: number; sha256?: string }
  ) => Promise<'added' | 'removed' | null>;
  removeSelectedPage: (page: number) => void;
  removeWorkpackSheet: (id: string) => void;
  updateWorkpackSheet: (id: string, patch: Partial<WorkPackSheetItem>) => void;
  setSliceName: (id: string, sliceName: string) => void;
  setDocumentType: (idOrDocId: string, documentType: string) => void;
  clearSelection: () => void;
  clearWorkpack: () => void;
  reorderSelectedPages: (startIndex: number, endIndex: number) => void;
  moveSelectedPage: (index: number, direction: 'up' | 'down') => void;
  sortSelectedPages: (direction?: 'asc' | 'desc') => void;
  sortWorkpackBy: (sortBy: 'idx' | 'doc_type' | 'document_name' | 'slices', direction?: 'asc' | 'desc') => void;
  setAuditTableSort: (sortBy: AuditTableSortBy, order?: AuditTableSortOrder) => void;
  setAuditTableRowMode: (mode: AuditTableRowMode) => void;
  reverseSelectedPages: () => void;
  setSelectedPages: (pages: number[]) => void;
  switchDocumentAndPage: (documentId: string, pageNumber: number) => Promise<void>;
  triggerExport: (overrideOptions?: { reason?: string; authorizedBy?: string }) => Promise<void>;
  setWarningDrawer: (open: boolean) => void;
  setExportModal: (open: boolean) => void;
  updateExportFilename: (filename: string) => void;
  setIndexingModal: (open: boolean) => void;
  setAboutModal: (open: boolean) => void;
  setTutorialModal: (open: boolean, step?: number) => void;
  setVaultModal: (open: boolean) => void;
  setBatchModal: (open: boolean) => void;
  setCoverPageModal: (open: boolean) => void;
  toggleThumbnailRail: () => void;
  toggleEvidenceMatrix: () => void;
  toggleWorkPackManifest: () => void;
  toggleAllSidePanes: () => void;
  hydratePaneLayout: () => void;
  refreshVaultStats: () => Promise<void>;
  deleteVaultDocument: (docId: string) => Promise<void>;
  bulkDeleteVaultDocuments: (docIds: string[]) => Promise<void>;
  emptyEntireVault: () => Promise<void>;
  wipeAllWorkstationData: (confirmationPhrase: string) => Promise<void>;
  batchUploadFiles: (files: File[]) => Promise<void>;
  cancelBatchItem: (itemId: string) => void;
  cancelBatchUpload: () => void;
  clearBatchUploadState: () => void;
  addAllSheetsToWorkPack: (docId: string) => Promise<void>;
  removeAllSheetsFromWorkPack: (docId: string) => void;
  resetDocument: () => void;
  offloadActiveDocument: (purgeVault?: boolean) => Promise<void>;
  cancelIndexing: () => Promise<void>;
}


export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  document: null,
  activePageNumber: 1,
  zoom: 100,
  rotation: 0,
  pageOrientations: {},
  previewDpi: getInitialPreviewDpi(),
  searchQuery: '',
  searchScope: 'ACTIVE_DOC',
  isSearching: false,
  lastSearchQuery: '',
  exactOnly: false,
  includeFuzzy: false,
  caseSensitive: false,
  showHighlights: true,
  searchResponse: EMPTY_SEARCH_RESPONSE,
  activeHitIndex: -1,
  selectedPages: [],
  workpackSheets: getInitialWorkpackSheets(),
  vaultDocuments: [],
  vaultModalOpen: false,
  vaultStats: null,
  batchUploadState: null,
  batchModalOpen: false,
  warningDrawerOpen: false,
  exportModalOpen: false,
  indexingModalOpen: false,
  aboutModalOpen: false,
  tutorialModalOpen: false,
  tutorialInitialStep: 0,
  coverPageModalOpen: false,
  isThumbnailRailCollapsed: false,
  isEvidenceMatrixCollapsed: false,
  isWorkPackManifestCollapsed: false,
  pendingUploadFile: null,
  isOrientationModalOpen: false,

  exportResult: null,
  isExporting: false,
  isUploading: false,
  uploadProgress: 0,
  uploadStage: '',
  uploadError: null,
  uploadDetails: null,
  isBackgroundIndexing: false,

  // Export Visual Markup State
  exportMarkupStyle: 'CALLOUT_BOX',
  exportMarkupScope: 'ALL_HITS',
  excludedHitIndicesForExport: [],
  attachedMarkups: getInitialAttachedMarkups(),
  setExportMarkupStyle: (style) =>
    set((state) => ({
      exportMarkupStyle: style,
      excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
        state.searchResponse.hits,
        state.document?.document_id,
        style,
        state.attachedMarkups
      ),
    })),
  setExportMarkupScope: (scope) => set({ exportMarkupScope: scope }),

  // Manual Vector Annotations & Canvas Viewport Tooling State
  manualAnnotations: [],
  selectedAnnotationId: null,
  canvasTool: 'pan',
  activeAnnotationColor: '#DC2626',
  activeAnnotationStyle: 'BOX',
  showManualMarkups: true,
  setCanvasTool: (tool) => set({ canvasTool: tool }),
  setSelectedAnnotationId: (id) => set({ selectedAnnotationId: id }),
  setActiveAnnotationColor: (color) =>
    set((state) => {
      if (state.selectedAnnotationId) {
        return {
          activeAnnotationColor: color,
          manualAnnotations: state.manualAnnotations.map((a) =>
            a.id === state.selectedAnnotationId ? { ...a, color } : a
          ),
        };
      }
      return { activeAnnotationColor: color };
    }),
  setActiveAnnotationStyle: (style) =>
    set((state) => {
      if (state.selectedAnnotationId) {
        return {
          activeAnnotationStyle: style,
          manualAnnotations: state.manualAnnotations.map((a) =>
            a.id === state.selectedAnnotationId ? { ...a, style } : a
          ),
        };
      }
      return { activeAnnotationStyle: style };
    }),
  setShowManualMarkups: (show) => set({ showManualMarkups: show }),
  toggleManualMarkups: () => set((state) => ({ showManualMarkups: !state.showManualMarkups })),
  addManualAnnotation: (annotation) =>
    set((state) => ({
      manualAnnotations: [...state.manualAnnotations, annotation],
      selectedAnnotationId: annotation.id,
      canvasTool: 'select',
    })),
  updateManualAnnotation: (id, updates) =>
    set((state) => ({
      manualAnnotations: state.manualAnnotations.map((a) =>
        a.id === id ? { ...a, ...updates } : a
      ),
    })),
  deleteManualAnnotation: (id) =>
    set((state) => ({
      manualAnnotations: state.manualAnnotations.filter((a) => a.id !== id),
      selectedAnnotationId: state.selectedAnnotationId === id ? null : state.selectedAnnotationId,
    })),
  clearManualAnnotations: (pageNumber?: number) =>
    set((state) => ({
      manualAnnotations:
        pageNumber !== undefined
          ? state.manualAnnotations.filter((a) => a.page_number !== pageNumber)
          : [],
      selectedAnnotationId: null,
    })),

  // Cover Page Customization State
  coverPageConfig: DEFAULT_COVER_PAGE_CONFIG,
  setCoverPageConfig: (config) => set({ coverPageConfig: config }),
  resetCoverPageConfig: () => set({ coverPageConfig: DEFAULT_COVER_PAGE_CONFIG }),
  setCoverPageModal: (open) => set({ coverPageModalOpen: open }),
  toggleThumbnailRail: () =>
    set((state) => {
      const next = {
        isThumbnailRailCollapsed: !state.isThumbnailRailCollapsed,
        isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
        isWorkPackManifestCollapsed: state.isWorkPackManifestCollapsed,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleEvidenceMatrix: () =>
    set((state) => {
      const next = {
        isThumbnailRailCollapsed: state.isThumbnailRailCollapsed,
        isEvidenceMatrixCollapsed: !state.isEvidenceMatrixCollapsed,
        isWorkPackManifestCollapsed: state.isWorkPackManifestCollapsed,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleWorkPackManifest: () =>
    set((state) => {
      const next = {
        isThumbnailRailCollapsed: state.isThumbnailRailCollapsed,
        isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
        isWorkPackManifestCollapsed: !state.isWorkPackManifestCollapsed,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleAllSidePanes: () =>
    set((state) => {
      const allCollapsed =
        state.isThumbnailRailCollapsed &&
        state.isEvidenceMatrixCollapsed &&
        state.isWorkPackManifestCollapsed;
      const nextValue = !allCollapsed;
      const next = {
        isThumbnailRailCollapsed: nextValue,
        isEvidenceMatrixCollapsed: nextValue,
        isWorkPackManifestCollapsed: nextValue,
      };
      persistPaneLayout(next);
      return next;
    }),
  hydratePaneLayout: () => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(PANE_LAYOUT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PaneLayoutState>;
      set({
        isThumbnailRailCollapsed: Boolean(parsed.isThumbnailRailCollapsed),
        isEvidenceMatrixCollapsed: Boolean(parsed.isEvidenceMatrixCollapsed),
        isWorkPackManifestCollapsed: Boolean(parsed.isWorkPackManifestCollapsed),
      });
    } catch {
      // Ignore malformed stored preferences
    }
  },
  toggleHitExclusionForExport: (hitIndex) =>
    set((state) => {
      const hit = state.searchResponse.hits[hitIndex];
      const existsInExcluded = state.excludedHitIndicesForExport.includes(hitIndex);
      const nextExcluded = existsInExcluded
        ? state.excludedHitIndicesForExport.filter((idx) => idx !== hitIndex)
        : [...state.excludedHitIndicesForExport, hitIndex];

      if (!hit || state.exportMarkupStyle === 'NONE') {
        return { excludedHitIndicesForExport: nextExcluded };
      }

      const docId = hit.document_id || state.document?.document_id;
      if (!docId) {
        return { excludedHitIndicesForExport: nextExcluded };
      }

      const style: 'CALLOUT_BOX' | 'HIGHLIGHT' =
        state.exportMarkupStyle === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX';
      const id = makeAttachedMarkupId(docId, hit, style);
      let nextMarkups = state.attachedMarkups;

      if (existsInExcluded) {
        // User is APPLYING markup -> persist record
        if (!nextMarkups.some((m) => m.id === id)) {
          const docName =
            hit.filename ||
            (sameDocId(docId, state.document?.document_id)
              ? state.document?.filename
              : state.vaultDocuments.find((d) => sameDocId(d.document_id, docId))?.filename);
          nextMarkups = [
            ...nextMarkups,
            toAttachedMarkupRecord(
              hit,
              docId,
              docName,
              style,
              state.lastSearchQuery || state.searchQuery
            ),
          ];
          persistAttachedMarkups(nextMarkups);
        }
      } else {
        // User is REMOVING markup -> remove persisted record
        nextMarkups = nextMarkups.filter((m) => m.id !== id);
        persistAttachedMarkups(nextMarkups);
      }

      return {
        attachedMarkups: nextMarkups,
        excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
          state.searchResponse.hits,
          state.document?.document_id,
          state.exportMarkupStyle,
          nextMarkups
        ),
      };
    }),
  removeAttachedMarkup: (id) =>
    set((state) => {
      const nextMarkups = state.attachedMarkups.filter((m) => m.id !== id);
      persistAttachedMarkups(nextMarkups);
      return {
        attachedMarkups: nextMarkups,
        excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
          state.searchResponse.hits,
          state.document?.document_id,
          state.exportMarkupStyle,
          nextMarkups
        ),
      };
    }),
  clearAttachedMarkupsForSheet: (documentId, pageNumber) =>
    set((state) => {
      const nextMarkups = state.attachedMarkups.filter(
        (m) => !(sameDocId(m.documentId, documentId) && m.pageNumber === pageNumber)
      );
      persistAttachedMarkups(nextMarkups);
      return {
        attachedMarkups: nextMarkups,
        excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
          state.searchResponse.hits,
          state.document?.document_id,
          state.exportMarkupStyle,
          nextMarkups
        ),
      };
    }),
  markHitVerified: (hitIndex) =>
    set((state) => ({
      searchResponse: {
        ...state.searchResponse,
        hits: state.searchResponse.hits.map((hit, idx) =>
          idx === hitIndex
            ? { ...hit, requires_verification: false, verification_status: 'ACCEPTED' }
            : hit
        ),
      },
    })),
  includeAllHitsForExport: (targetIndices?: number[]) =>
    set((state) => {
      if (state.exportMarkupStyle === 'NONE') {
        return { excludedHitIndicesForExport: state.searchResponse.hits.map((_, i) => i) };
      }
      const style: 'CALLOUT_BOX' | 'HIGHLIGHT' =
        state.exportMarkupStyle === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX';
      const indices =
        targetIndices ?? state.searchResponse.hits.map((_, i) => i);
      const existingIds = new Set(state.attachedMarkups.map((m) => m.id));
      const additions: AttachedMarkupRecord[] = [];

      for (const idx of indices) {
        const hit = state.searchResponse.hits[idx];
        if (!hit) continue;
        const docId = hit.document_id || state.document?.document_id;
        if (!docId) continue;
        const id = makeAttachedMarkupId(docId, hit, style);
        if (!existingIds.has(id)) {
          existingIds.add(id);
          const docName =
            hit.filename ||
            (sameDocId(docId, state.document?.document_id)
              ? state.document?.filename
              : state.vaultDocuments.find((d) => sameDocId(d.document_id, docId))?.filename);
          additions.push(
            toAttachedMarkupRecord(
              hit,
              docId,
              docName,
              style,
              state.lastSearchQuery || state.searchQuery
            )
          );
        }
      }

      const nextMarkups =
        additions.length > 0 ? [...state.attachedMarkups, ...additions] : state.attachedMarkups;
      if (additions.length > 0) {
        persistAttachedMarkups(nextMarkups);
      }

      return {
        attachedMarkups: nextMarkups,
        excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
          state.searchResponse.hits,
          state.document?.document_id,
          state.exportMarkupStyle,
          nextMarkups
        ),
      };
    }),
  excludeAllHitsForExport: (targetIndices?: number[]) =>
    set((state) => {
      if (state.exportMarkupStyle === 'NONE') {
        return { excludedHitIndicesForExport: state.searchResponse.hits.map((_, i) => i) };
      }
      const style: 'CALLOUT_BOX' | 'HIGHLIGHT' =
        state.exportMarkupStyle === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX';
      const indices =
        targetIndices ?? state.searchResponse.hits.map((_, i) => i);
      const idsToRemove = new Set<string>();
      for (const idx of indices) {
        const hit = state.searchResponse.hits[idx];
        if (!hit) continue;
        const docId = hit.document_id || state.document?.document_id;
        if (!docId) continue;
        idsToRemove.add(makeAttachedMarkupId(docId, hit, style));
      }

      const nextMarkups = state.attachedMarkups.filter((m) => !idsToRemove.has(m.id));
      if (nextMarkups.length !== state.attachedMarkups.length) {
        persistAttachedMarkups(nextMarkups);
      }

      return {
        attachedMarkups: nextMarkups,
        excludedHitIndicesForExport: buildExcludedIndicesFromMarkups(
          state.searchResponse.hits,
          state.document?.document_id,
          state.exportMarkupStyle,
          nextMarkups
        ),
      };
    }),

  refreshVaultDocuments: async () => {
    try {
      const docs = await listVaultDocuments();
      set({ vaultDocuments: docs });
    } catch {
      // non-critical
    }
  },

  loadDocumentById: async (
    docId: string,
    options?: { initialPage?: number; preserveSearch?: boolean }
  ) => {
    const requestId = ++activeDocumentLoadRequestId;
    clearActiveDocumentPoll();
    try {
      const doc = await getDocument(docId);
      if (requestId !== activeDocumentLoadRequestId) return;

      const isExtracting = doc.status === 'EXTRACTING' || doc.status === 'INVENTORYING' || doc.status === 'VALIDATING';
      const pagesIndexed = (doc.pages || []).filter((p: any) => p.status === 'INDEXED').length;
      const initialPct = doc.total_pages > 0 ? Math.min(99, Math.round((pagesIndexed / doc.total_pages) * 100)) : 50;

      // Sync active selection for this specific document from workpackSheets
      const stateBefore = get();
      const targetPage = options?.initialPage ?? 1;
      const matchingPages = stateBefore.workpackSheets
        .filter((s) => sameDocId(s.documentId, docId))
        .map((s) => s.pageNumber);
      const shouldPreserveSearch = Boolean(
        options?.preserveSearch ||
          stateBefore.searchScope === 'ALL_VAULT' ||
          stateBefore.searchResponse.hits.some(
            (h) => h.document_id && !sameDocId(h.document_id, docId)
          )
      );
      const nextActiveHitIndex = shouldPreserveSearch
        ? resolveHitIndexForDocPage(
            stateBefore.searchResponse.hits,
            stateBefore.activeHitIndex,
            docId,
            targetPage
          )
        : stateBefore.activeHitIndex;

      set({
        document: doc,
        activePageNumber: targetPage,
        activeHitIndex: nextActiveHitIndex,
        selectedPages: matchingPages,
        uploadProgress: isExtracting ? initialPct : 100,
        uploadStage: isExtracting ? `INDEXING PAGES (${pagesIndexed}/${doc.total_pages})` : 'INDEXED',
        isBackgroundIndexing: isExtracting,
        uploadError: null,
      });
      get().refreshVaultDocuments();

      if (typeof window !== 'undefined') {
        localStorage.setItem('pdfpack_active_doc_id', docId);
        const url = new URL(window.location.href);
        url.searchParams.set('documentId', docId);
        window.history.replaceState({}, '', url.toString());
      }

      if (isExtracting) {
        // Poll status until pipeline completes
        activeDocumentPollTimer = setInterval(async () => {
          try {
            if (get().document?.document_id !== docId) {
              clearActiveDocumentPoll();
              return;
            }
            const updated = await getDocument(docId);
            if (get().document?.document_id !== docId) {
              clearActiveDocumentPoll();
              return;
            }
            const stillBusy = updated.status === 'EXTRACTING' || updated.status === 'INVENTORYING' || updated.status === 'VALIDATING';
            const donePages = (updated.pages || []).filter((p: any) => p.status === 'INDEXED').length;
            const pct = updated.total_pages > 0 ? Math.min(99, Math.round((donePages / updated.total_pages) * 100)) : 50;

            set({
              document: updated,
              uploadProgress: pct,
              uploadStage: stillBusy ? `INDEXING PAGES (${donePages}/${updated.total_pages})` : 'INDEXED',
              isBackgroundIndexing: stillBusy,
            });

            if (!stillBusy) {
              clearActiveDocumentPoll();
              if (get().searchQuery.trim()) {
                await get().runSearch(undefined, { preserveActiveHit: true });
              }
            }
          } catch (_) {
            clearActiveDocumentPoll();
          }
        }, 800);
      } else {
        // In ALL_VAULT mode (or when preserveSearch is requested), switching the viewer PDF
        // must not re-run search and reset activeHitIndex / activePageNumber.
        if (
          !options?.preserveSearch &&
          get().searchScope === 'ACTIVE_DOC' &&
          get().searchQuery.trim()
        ) {
          await get().runSearch();
        }
      }
    } catch (err: any) {
      if (requestId !== activeDocumentLoadRequestId) return;
      clearActiveDocumentPoll();
      console.warn(`Failed to auto-restore document ${docId}:`, err);

      if (typeof window !== 'undefined') {
        localStorage.removeItem('pdfpack_active_doc_id');
        const url = new URL(window.location.href);
        if (url.searchParams.get('documentId') === docId) {
          url.searchParams.delete('documentId');
          window.history.replaceState({}, '', url.toString());
        }
      }
    }
  },

  setActivePage: (page) =>
    set((state) => ({
      activePageNumber: page,
      activeHitIndex: resolveHitIndexForDocPage(
        state.searchResponse.hits,
        state.activeHitIndex,
        state.document?.document_id,
        page
      ),
    })),

  setZoom: (updater) =>
    set((state) => {
      const nextZoom = typeof updater === 'function' ? updater(state.zoom) : updater;
      return { zoom: Math.max(25, Math.min(500, Math.round(nextZoom))) };
    }),

  setPreviewDpi: (dpi) => {
    const safeDpi = Math.max(36, Math.min(300, Math.round(dpi)));
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('pdfpack_preview_dpi', String(safeDpi));
      } catch {}
    }
    set({ previewDpi: safeDpi });
  },

  rotateClockwise: () =>
    set((state) => ({
      rotation: (state.rotation + 90) % 360,
    })),

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSearchScope: (scope) => {
    set({ searchScope: scope });
    if (get().searchQuery.trim()) {
      get().runSearch(scope);
    }
  },
  setIsSearching: (searching) => set({ isSearching: searching }),

  clearSearch: () => {
    activeSearchRequestId++;
    set({
      searchQuery: '',
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
      excludedHitIndicesForExport: [],
      isSearching: false,
      lastSearchQuery: '',
    });
  },

  toggleExactOnly: () => {
    set((state) => ({
      exactOnly: !state.exactOnly,
      ...(!state.exactOnly ? { includeFuzzy: false } : {}),
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleIncludeFuzzy: () => {
    set((state) => ({
      includeFuzzy: !state.includeFuzzy,
      ...(!state.includeFuzzy ? { exactOnly: false } : {}),
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleCaseSensitive: () => {
    set((state) => ({ caseSensitive: !state.caseSensitive }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  enableFuzzyAndSearch: () => {
    set({ includeFuzzy: true, exactOnly: false });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleHighlights: () => {
    set((state) => ({ showHighlights: !state.showHighlights }));
  },

  setShowHighlights: (show) => {
    set({ showHighlights: show });
  },

  runSearch: async (
    scopeOverride?: SearchScope,
    options?: { preserveActiveHit?: boolean }
  ) => {
    const requestId = ++activeSearchRequestId;
    const {
      document: docAtStart,
      searchQuery,
      exactOnly,
      includeFuzzy,
      caseSensitive,
      searchResponse: prevResponse,
      activeHitIndex: prevActiveHitIndex,
      excludedHitIndicesForExport: prevExcluded,
    } = get();
    const scope = scopeOverride || get().searchScope;
    const q = searchQuery.trim();
    const preserveActiveHit = Boolean(options?.preserveActiveHit);
    const prevActiveHit =
      preserveActiveHit && prevActiveHitIndex >= 0
        ? prevResponse.hits[prevActiveHitIndex]
        : undefined;
    const prevIncludedHits = preserveActiveHit
      ? prevResponse.hits.filter((_, i) => !prevExcluded.includes(i))
      : [];

    if (!q) {
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        lastSearchQuery: '',
      });
      return;
    }

    if (scope === 'ACTIVE_DOC' && !docAtStart) {
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        lastSearchQuery: '',
      });
      return;
    }

    set({
      isSearching: true,
      lastSearchQuery: q,
      ...(preserveActiveHit ? {} : { excludedHitIndicesForExport: [] }),
    });

    const modes: MatchTier[] = exactOnly
      ? ['EXACT_NATIVE', 'EXACT_OCR']
      : ['EXACT_NATIVE', 'EXACT_OCR', 'NORMALIZED_VARIANT', 'OCR_CONFUSION'];

    try {
      const res =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive)
          : await searchDocument(
              docAtStart!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive
            );

      if (requestId !== activeSearchRequestId) return;

      const currentDoc = get().document;
      let targetHitIdx = res.hits.length > 0 ? 0 : -1;
      let nextActivePage = get().activePageNumber;
      // Reconcile hit check state against durable attachedMarkups so previously
      // stamped CAD Boxes / Highlights stay checked across searches and file switches!
      const nextExcluded = buildExcludedIndicesFromMarkups(
        res.hits,
        currentDoc?.document_id,
        get().exportMarkupStyle,
        get().attachedMarkups
      );

      const firstHit = res.hits.length > 0 ? res.hits[0] : undefined;
      const shouldAutoSelectFirstHit = Boolean(!preserveActiveHit && firstHit);
      const shouldSwitchDocForFirstHit = Boolean(
        shouldAutoSelectFirstHit &&
          firstHit?.document_id &&
          !sameDocId(firstHit.document_id, currentDoc?.document_id)
      );

      if (preserveActiveHit && prevActiveHit) {
        const matchedIdx = res.hits.findIndex((h) => isSameSearchHit(h, prevActiveHit));
        if (matchedIdx >= 0) {
          targetHitIdx = matchedIdx;
        } else if (scope === 'ALL_VAULT') {
          targetHitIdx = -1;
        }
      } else if (shouldAutoSelectFirstHit && firstHit && !shouldSwitchDocForFirstHit) {
        // Cancel any stale in-flight load from a previous vault card click
        activeDocumentLoadRequestId++;
        nextActivePage = firstHit.page_number;
      }

      set({
        searchResponse: res,
        activeHitIndex: targetHitIdx,
        activePageNumber: nextActivePage,
        excludedHitIndicesForExport: nextExcluded,
        isSearching: false,
        lastSearchQuery: q,
      });

      if (shouldSwitchDocForFirstHit && firstHit?.document_id) {
        await get().switchDocumentAndPage(firstHit.document_id, firstHit.page_number);
      }
    } catch (err) {
      if (requestId !== activeSearchRequestId) return;
      console.error('Search query failed:', err);
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        lastSearchQuery: q,
      });
    }
  },

  setPendingUploadFile: (file: File | null) => {
    set({ pendingUploadFile: file, isOrientationModalOpen: !!file });
  },

  confirmUploadWithOrientation: async (
    orientation: number,
    isEngineeringDrawing: boolean,
    skipIndexing: boolean = false,
    pageOrientations: Record<number, number> = {}
  ) => {
    const file = get().pendingUploadFile;
    if (!file) return;
    set({
      pendingUploadFile: null,
      isOrientationModalOpen: false,
      rotation: orientation,
      pageOrientations: { ...pageOrientations },
    });
    await get().uploadFile(file, {
      orientation,
      isEngineeringDrawing,
      skipIndexing,
      pageOrientations,
    });
  },

  startIndexingForDocument: async () => {
    const doc = get().document;
    if (!doc) return;
    const doneCount = (doc.pages || []).filter((p: any) => p.status === 'INDEXED').length;
    const initialPct =
      doc.total_pages > 0 ? Math.min(99, Math.round((doneCount / doc.total_pages) * 100)) : 5;
    set({
      isBackgroundIndexing: true,
      uploadStage: 'INDEXING_IN_BACKGROUND',
      uploadProgress: initialPct,
      uploadError: null,
    });
    try {
      await triggerDocumentIndexing(doc.document_id, get().rotation, false);
      clearActiveDocumentPoll();
      activeDocumentPollTimer = setInterval(async () => {
        try {
          const updated = await getDocument(doc.document_id);
          const stillBusy = updated.status === 'EXTRACTING' || updated.status === 'INVENTORYING' || updated.status === 'VALIDATING';
          const donePages = (updated.pages || []).filter((p: any) => p.status === 'INDEXED').length;
          const pct = updated.total_pages > 0 ? Math.min(99, Math.round((donePages / updated.total_pages) * 100)) : 50;
          set({
            document: updated,
            uploadProgress: pct,
            uploadStage: stillBusy ? `INDEXING PAGES (${donePages}/${updated.total_pages})` : 'INDEXED',
            isBackgroundIndexing: stillBusy,
          });
          if (!stillBusy) {
            clearActiveDocumentPoll();
            if (get().searchQuery.trim()) {
              await get().runSearch(undefined, { preserveActiveHit: true });
            }
          }
        } catch (_) {
          clearActiveDocumentPoll();
        }
      }, 800);
    } catch (err: any) {
      console.error('Failed to trigger indexing:', err);
      set({
        isBackgroundIndexing: false,
        uploadError: err.message || 'Failed to start indexing',
      });
    }
  },

  cancelPendingUpload: () => {
    set({ pendingUploadFile: null, isOrientationModalOpen: false });
  },

  uploadFile: async (file: File, options?: UploadOptions) => {
    // Client-side validation to prevent human errors immediately
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      set({
        uploadError: 'Selected file is not a valid PDF document. Only .pdf files are supported.',
        uploadStage: 'FAILED',
        isUploading: false,
      });
      return;
    }

    if (file.size > 524288000) {
      set({
        uploadError: 'File exceeds maximum limit of 500 MB.',
        uploadStage: 'FAILED',
        isUploading: false,
      });
      return;
    }

    // If options are not provided, open visual orientation confirmation first
    if (!options) {
      set({
        pendingUploadFile: file,
        isOrientationModalOpen: true,
        uploadError: null,
      });
      return;
    }

    // Safety guard against accidental window closure during active file transfer
    const beforeUnloadHandler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'Upload in progress. Leaving this page will cancel the upload.';
      return e.returnValue;
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', beforeUnloadHandler);
    }

    set({
      isUploading: true,
      uploadProgress: 2,
      uploadStage: file.size > 5 * 1024 * 1024 ? 'INITIALIZING CHUNKED UPLOAD' : 'TRANSMITTING',
      uploadError: null,
      uploadDetails: {
        totalBytes: file.size,
        uploadedBytes: 0,
        speedMBps: 0,
        isChunked: file.size > 5 * 1024 * 1024,
      },
      isBackgroundIndexing: false,
    });

    try {
      const newDoc = await uploadDocument(
        file,
        (percent, stage, details) => {
          set({
            uploadProgress: percent,
            uploadStage: stage,
            uploadDetails: details || get().uploadDetails,
          });
        },
        (earlyMeta) => {
          // Method 2: Progressive Viewer Unlock!
          // As soon as inventory completes (~300ms), unlock viewer and let user work immediately!
          set({
            document: earlyMeta,
            activePageNumber: 1,
            isUploading: false,
            isBackgroundIndexing: true,
            uploadStage: 'INDEXING_IN_BACKGROUND',
            uploadError: null,
          });
          if (typeof window !== 'undefined') {
            localStorage.setItem('pdfpack_active_doc_id', earlyMeta.document_id);
            const url = new URL(window.location.href);
            url.searchParams.set('documentId', earlyMeta.document_id);
            window.history.replaceState({}, '', url.toString());
          }
        },
        options
      );

      // Full extraction completed
      set({
        document: newDoc,
        activePageNumber: get().activePageNumber || 1,
        selectedPages: get().workpackSheets
          .filter((s) => s.documentId === newDoc.document_id)
          .map((s) => s.pageNumber),
        isUploading: false,
        isBackgroundIndexing: false,
        uploadProgress: 100,
        uploadStage: 'READY_FOR_SEARCH',
        uploadDetails: null,
        uploadError: null,
      });

      get().refreshVaultDocuments();
      get().refreshVaultStats();

      if (typeof window !== 'undefined') {
        localStorage.setItem('pdfpack_active_doc_id', newDoc.document_id);
        const url = new URL(window.location.href);
        url.searchParams.set('documentId', newDoc.document_id);
        window.history.replaceState({}, '', url.toString());
      }

      if (get().searchQuery.trim()) {
        await get().runSearch(undefined, {
          preserveActiveHit: get().searchScope === 'ALL_VAULT',
        });
      }
    } catch (err: any) {
      console.error('Document upload failed:', err);
      set({
        isUploading: false,
        isBackgroundIndexing: false,
        uploadStage: 'FAILED',
        uploadError: err?.message || 'Upload processing failed. Please verify the PDF format.',
      });
    } finally {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', beforeUnloadHandler);
      }
    }
  },

  setActiveHit: async (index) => {
    const { searchResponse, document } = get();
    if (index >= 0 && index < searchResponse.hits.length) {
      const hit = searchResponse.hits[index];

      if (hit.document_id && (!document || hit.document_id !== document.document_id)) {
        set({ activeHitIndex: index });
        await get().switchDocumentAndPage(hit.document_id, hit.page_number);
      } else {
        // Cancel any stale in-flight load from a previous vault card click
        activeDocumentLoadRequestId++;
        set({
          activeHitIndex: index,
          activePageNumber: hit.page_number,
        });
      }
    }
  },

  jumpToNextHit: () => {
    const { activeHitIndex, searchResponse } = get();
    if (searchResponse.hits.length === 0) return;
    const nextIdx = (activeHitIndex + 1) % searchResponse.hits.length;
    get().setActiveHit(nextIdx);
  },

  jumpToPrevHit: () => {
    const { activeHitIndex, searchResponse } = get();
    if (searchResponse.hits.length === 0) return;
    const prevIdx =
      (activeHitIndex - 1 + searchResponse.hits.length) % searchResponse.hits.length;
    get().setActiveHit(prevIdx);
  },

  togglePageSelection: (page) => {
    const doc = get().document;
    if (!doc) return;
    const currentSheets = get().workpackSheets;
    const itemId = `${doc.document_id}_p${page}`;
    const exists = currentSheets.some((s) => s.id === itemId);

    let nextSheets: WorkPackSheetItem[];
    if (exists) {
      nextSheets = currentSheets.filter((s) => s.id !== itemId);
    } else {
      // Capture hits on this page if search is active
      const pageHits = (get().searchResponse?.hits || []).filter((h) => h.page_number === page);
      const newItem: WorkPackSheetItem = {
        id: itemId,
        documentId: doc.document_id,
        documentName: doc.filename,
        pageNumber: page,
        totalDocumentPages: doc.total_pages,
        sha256: doc.sha256,
        addedAt: Date.now(),
        highlightHits: pageHits.length > 0 ? pageHits : undefined,
        documentType: inferDocumentType(doc.filename),
      };
      nextSheets = [...currentSheets, newItem];
    }

    persistWorkpackSheets(nextSheets);
    set({
      workpackSheets: nextSheets,
      selectedPages: nextSheets
        .filter((s) => s.documentId === doc.document_id)
        .map((s) => s.pageNumber),
    });
  },

  removeSelectedPage: (page) => {
    const doc = get().document;
    if (!doc) return;
    const itemId = `${doc.document_id}_p${page}`;
    const nextSheets = get().workpackSheets.filter((s) => s.id !== itemId);
    persistWorkpackSheets(nextSheets);
    set({
      workpackSheets: nextSheets,
      selectedPages: nextSheets
        .filter((s) => s.documentId === doc.document_id)
        .map((s) => s.pageNumber),
    });
  },

  toggleWorkpackSheetForDoc: async (docId, pageNumber, fallback) => {
    const currentSheets = get().workpackSheets;
    const exists = currentSheets.some(
      (s) => s.documentId === docId && s.pageNumber === pageNumber
    );

    let nextSheets: WorkPackSheetItem[];
    let outcome: 'added' | 'removed';

    if (exists) {
      nextSheets = currentSheets.filter(
        (s) => !(s.documentId === docId && s.pageNumber === pageNumber)
      );
      outcome = 'removed';
    } else {
      const activeDoc = get().document;
      let docMeta =
        activeDoc && activeDoc.document_id === docId
          ? activeDoc
          : get().vaultDocuments.find((d) => d.document_id === docId);

      if (!docMeta || !docMeta.total_pages) {
        try {
          docMeta = await getDocument(docId);
        } catch {
          // Fall back to caller-supplied metadata if document lookup fails
        }
      }

      const documentName = docMeta?.filename || fallback?.filename;
      if (!documentName) return null;

      const pageHits = (get().searchResponse?.hits || []).filter(
        (h) =>
          (h.document_id || activeDoc?.document_id) === docId &&
          h.page_number === pageNumber
      );

      const newItem: WorkPackSheetItem = {
        id: `${docId}_p${pageNumber}`,
        documentId: docId,
        documentName,
        pageNumber,
        totalDocumentPages: docMeta?.total_pages || fallback?.totalPages || pageNumber,
        sha256: docMeta?.sha256 || fallback?.sha256,
        addedAt: Date.now(),
        highlightHits: pageHits.length > 0 ? pageHits : undefined,
        documentType: inferDocumentType(documentName),
      };
      nextSheets = [...currentSheets, newItem];
      outcome = 'added';
    }

    persistWorkpackSheets(nextSheets);
    const activeDocId = get().document?.document_id;
    set({
      workpackSheets: nextSheets,
      selectedPages: activeDocId
        ? nextSheets
            .filter((s) => s.documentId === activeDocId)
            .map((s) => s.pageNumber)
        : [],
    });
    return outcome;
  },

  removeWorkpackSheet: (id: string) => {
    const doc = get().document;
    const nextSheets = get().workpackSheets.filter((s) => s.id !== id);
    persistWorkpackSheets(nextSheets);
    set({
      workpackSheets: nextSheets,
      selectedPages: doc
        ? nextSheets.filter((s) => s.documentId === doc.document_id).map((s) => s.pageNumber)
        : [],
    });
  },

  updateWorkpackSheet: (id: string, patch: Partial<WorkPackSheetItem>) =>
    set((state) => {
      const updated = state.workpackSheets.map((s) => (s.id === id ? { ...s, ...patch } : s));
      persistWorkpackSheets(updated);
      return { workpackSheets: updated };
    }),

  setSliceName: (id: string, sliceName: string) => {
    get().updateWorkpackSheet(id, { sliceName });
  },

  setDocumentType: (idOrDocId: string, documentType: string) =>
    set((state) => {
      const updated = state.workpackSheets.map((s) =>
        s.id === idOrDocId || s.documentId === idOrDocId ? { ...s, documentType } : s
      );
      persistWorkpackSheets(updated);
      return { workpackSheets: updated };
    }),

  setAuditTableSort: (sortBy: AuditTableSortBy, order: AuditTableSortOrder = 'asc') =>
    set((state) => ({
      coverPageConfig: {
        ...state.coverPageConfig,
        audit_table_sort_by: sortBy,
        audit_table_sort_order: order,
      },
    })),

  setAuditTableRowMode: (mode: AuditTableRowMode) =>
    set((state) => ({
      coverPageConfig: {
        ...state.coverPageConfig,
        audit_table_row_mode: mode,
      },
    })),

  clearWorkpack: () => {
    persistWorkpackSheets([]);
    set({
      workpackSheets: [],
      selectedPages: [],
    });
  },

  clearSelection: () => {
    get().clearWorkpack();
  },

  reorderSelectedPages: (startIndex: number, endIndex: number) =>
    set((state) => {
      if (
        startIndex < 0 ||
        startIndex >= state.workpackSheets.length ||
        endIndex < 0 ||
        endIndex >= state.workpackSheets.length ||
        startIndex === endIndex
      ) {
        return state;
      }
      const updated = [...state.workpackSheets];
      const [movedItem] = updated.splice(startIndex, 1);
      updated.splice(endIndex, 0, movedItem);
      persistWorkpackSheets(updated);
      const currentDocId = state.document?.document_id;
      return {
        workpackSheets: updated,
        selectedPages: currentDocId
          ? updated.filter((s) => s.documentId === currentDocId).map((s) => s.pageNumber)
          : [],
      };
    }),

  moveSelectedPage: (index: number, direction: 'up' | 'down') =>
    set((state) => {
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= state.workpackSheets.length) {
        return state;
      }
      const updated = [...state.workpackSheets];
      const temp = updated[index];
      updated[index] = updated[targetIndex];
      updated[targetIndex] = temp;
      persistWorkpackSheets(updated);
      const currentDocId = state.document?.document_id;
      return {
        workpackSheets: updated,
        selectedPages: currentDocId
          ? updated.filter((s) => s.documentId === currentDocId).map((s) => s.pageNumber)
          : [],
      };
    }),

  sortSelectedPages: (direction = 'asc') =>
    set((state) => {
      const sorted = [...state.workpackSheets].sort((a, b) => {
        if (a.documentName !== b.documentName) {
          return direction === 'asc'
            ? a.documentName.localeCompare(b.documentName)
            : b.documentName.localeCompare(a.documentName);
        }
        return direction === 'asc' ? a.pageNumber - b.pageNumber : b.pageNumber - a.pageNumber;
      });
      persistWorkpackSheets(sorted);
      const currentDocId = state.document?.document_id;
      return {
        workpackSheets: sorted,
        selectedPages: currentDocId
          ? sorted.filter((s) => s.documentId === currentDocId).map((s) => s.pageNumber)
          : [],
      };
    }),

  sortWorkpackBy: (sortBy: 'idx' | 'doc_type' | 'document_name' | 'slices', direction: 'asc' | 'desc' = 'asc') =>
    set((state) => {
      const sorted = [...state.workpackSheets].sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'doc_type') {
          const typeA = (a.documentType || inferDocumentType(a.documentName)).toLowerCase();
          const typeB = (b.documentType || inferDocumentType(b.documentName)).toLowerCase();
          cmp = typeA.localeCompare(typeB);
          if (cmp === 0) cmp = a.documentName.localeCompare(b.documentName);
          if (cmp === 0) cmp = a.pageNumber - b.pageNumber;
        } else if (sortBy === 'document_name') {
          cmp = a.documentName.localeCompare(b.documentName);
          if (cmp === 0) cmp = a.pageNumber - b.pageNumber;
        } else if (sortBy === 'slices') {
          if (a.sliceName || b.sliceName) {
            cmp = (a.sliceName || '').localeCompare(b.sliceName || '');
          }
          if (cmp === 0) cmp = a.pageNumber - b.pageNumber;
        } else {
          // 'idx' - natural creation sequence
          cmp = a.addedAt - b.addedAt;
        }
        return direction === 'asc' ? cmp : -cmp;
      });
      persistWorkpackSheets(sorted);
      const currentDocId = state.document?.document_id;
      return {
        workpackSheets: sorted,
        selectedPages: currentDocId
          ? sorted.filter((s) => s.documentId === currentDocId).map((s) => s.pageNumber)
          : [],
      };
    }),

  reverseSelectedPages: () =>
    set((state) => {
      const reversed = [...state.workpackSheets].reverse();
      persistWorkpackSheets(reversed);
      const currentDocId = state.document?.document_id;
      return {
        workpackSheets: reversed,
        selectedPages: currentDocId
          ? reversed.filter((s) => s.documentId === currentDocId).map((s) => s.pageNumber)
          : [],
      };
    }),

  setSelectedPages: (pages: number[]) => set({ selectedPages: pages }),

  switchDocumentAndPage: async (documentId: string, pageNumber: number) => {
    const state = get();
    const nextHitIndex = resolveHitIndexForDocPage(
      state.searchResponse.hits,
      state.activeHitIndex,
      documentId,
      pageNumber
    );

    if (sameDocId(state.document?.document_id, documentId)) {
      activeDocumentLoadRequestId++;
      if (state.activePageNumber !== pageNumber || state.activeHitIndex !== nextHitIndex) {
        set({
          activePageNumber: pageNumber,
          activeHitIndex: nextHitIndex,
        });
      }
      return;
    }

    // Preserve search results when in ALL_VAULT mode or when hits span multiple documents
    const hasCrossDocHits = state.searchResponse.hits.some(
      (h) => h.document_id && !sameDocId(h.document_id, documentId)
    );
    const preserveSearch = state.searchScope === 'ALL_VAULT' || hasCrossDocHits;

    // Immediately sync Evidence Matrix selection so it scrolls/expands in parallel
    // with the async document fetch instead of staying stuck on the previous active file.
    if (preserveSearch && state.activeHitIndex !== nextHitIndex) {
      set({ activeHitIndex: nextHitIndex });
    }

    await get().loadDocumentById(documentId, {
      initialPage: pageNumber,
      preserveSearch,
    });
  },

  triggerExport: async (overrideOptions?: { reason?: string; authorizedBy?: string }) => {
    const {
      workpackSheets,
      exportMarkupStyle,
      exportMarkupScope,
      attachedMarkups,
      document,
      coverPageConfig,
    } = get();
    if (workpackSheets.length === 0) return;

    // Export strictly from the durable attachedMarkups ledger (+ manual annotations),
    // so stamped CAD Boxes / Highlights survive file switches, new searches, and clearing search.
    const exportItems = workpackSheets.map((sheet) => {
      const sheetAttachedHits: SearchHit[] = attachedMarkups
        .filter((m) => {
          if (!sameDocId(m.documentId, sheet.documentId)) return false;
          if (m.pageNumber !== sheet.pageNumber) return false;
          if (exportMarkupScope === 'VERIFIED_ONLY') {
            return m.hit.verification_status === 'ACCEPTED' || m.hit.requires_verification === false;
          }
          return true;
        })
        .map((m) => ({
          ...m.hit,
          style: m.style,
        }));

      let hits: SearchHit[] | undefined =
        sheetAttachedHits.length > 0 ? sheetAttachedHits : undefined;

      // Merge manual vector annotations if active and showManualMarkups is true
      if (get().showManualMarkups) {
        const pageManualHits: SearchHit[] = (get().manualAnnotations || [])
          .filter(
            (a) =>
              a.page_number === sheet.pageNumber &&
              (!a.document_id
                ? document && sameDocId(sheet.documentId, document.document_id)
                : sameDocId(a.document_id, sheet.documentId))
          )
          .map((a) => ({
            page_number: a.page_number,
            matched_text: a.label || (a.style === 'HIGHLIGHT' ? 'Manual Highlight' : 'Manual Callout Box'),
            confidence: 1.0,
            match_tier: 'EXACT_NATIVE' as const,
            bbox: a.bbox,
            context_snippet: a.label || 'Manual User Markup',
            color: a.color,
            style: a.style === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX',
          }));
        if (pageManualHits.length > 0) {
          hits = [...(hits || []), ...pageManualHits];
        }
      }

      return {
        document_id: sheet.documentId,
        page_number: sheet.pageNumber,
        slice_name: sheet.sliceName || undefined,
        document_type: sheet.documentType || undefined,
        highlight_hits: hits,
      };
    });

    const hasAnyManualHits = exportItems.some((item) => (item.highlight_hits?.length || 0) > 0);
    const effectiveMarkupStyle =
      exportMarkupStyle !== 'NONE'
        ? exportMarkupStyle
        : hasAnyManualHits
          ? 'CALLOUT_BOX'
          : 'NONE';

    set({ isExporting: true });
    try {
      const res = await exportMultiDocumentWorkPack({
        title: workpackSheets.length === 1 ? `${workpackSheets[0].documentName} Pack` : 'Multi-Source WorkPack',
        items: exportItems,
        insert_manifest_cover: coverPageConfig.enabled,
        allow_duplicates: false,
        override_unindexed_warning: Boolean(overrideOptions?.reason),
        override_reason: overrideOptions?.reason,
        authorized_by: overrideOptions?.authorizedBy,
        markup_style: effectiveMarkupStyle,
        cover_page_config: coverPageConfig.enabled ? coverPageConfig : null,
      });
      set({
        exportResult: res,
        exportModalOpen: true,
        isExporting: false,
      });
    } catch (err: any) {
      console.error('Work pack export failed:', err);
      set({ isExporting: false });
      if (err.status === 409) {
        set({ warningDrawerOpen: true });
      }
      throw err;
    }
  },

  setWarningDrawer: (open) => set({ warningDrawerOpen: open }),
  setExportModal: (open) => set({ exportModalOpen: open }),
  updateExportFilename: (filename) => {
    const cur = get().exportResult;
    if (!cur) return;
    const cleanFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
    const downloadUrl = `/api/v1/exports/${cur.export_id}/download/${encodeURIComponent(cleanFilename)}`;
    set({
      exportResult: {
        ...cur,
        filename: cleanFilename,
        download_url: downloadUrl,
      },
    });
  },
  setIndexingModal: (open) => set({ indexingModalOpen: open }),
  setAboutModal: (open) => set({ aboutModalOpen: open }),
  setTutorialModal: (open, step) =>
    set((state) => ({
      tutorialModalOpen: open,
      tutorialInitialStep: typeof step === 'number' ? step : open ? state.tutorialInitialStep : 0,
    })),
  resetDocument: () => {
    activeDocumentLoadRequestId++;
    activeSearchRequestId++;
    clearActiveDocumentPoll();
    abortActivePipeline();
    if (typeof window !== 'undefined') {
      localStorage.removeItem('pdfpack_active_doc_id');
      const url = new URL(window.location.href);
      url.searchParams.delete('documentId');
      window.history.replaceState({}, '', url.toString());
    }
    set({
      document: null,
      activePageNumber: 1,
      selectedPages: [],
      searchQuery: '',
      lastSearchQuery: '',
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
      excludedHitIndicesForExport: [],
      exportResult: null,
      uploadError: null,
      isUploading: false,
      isBackgroundIndexing: false,
      uploadProgress: 0,
      uploadStage: '',
      uploadDetails: null,
      indexingModalOpen: false,
      // NOTE: workpackSheets is PRESERVED! User workpack is never wiped on file close.
    });
  },
  offloadActiveDocument: async (purgeVault: boolean = false) => {
    const doc = get().document;
    // Halt all client-side indexing activities and close modal immediately
    clearActiveDocumentPoll();
    abortActivePipeline(doc?.document_id);
    set({
      isUploading: false,
      isBackgroundIndexing: false,
      uploadProgress: 0,
      uploadStage: '',
      indexingModalOpen: false,
    });
    if (!doc) return;
    try {
      await offloadDocument(doc.document_id, purgeVault);
      if (purgeVault) {
        // If purged from vault, purge its constituent sheets from workpackSheets
        const remaining = get().workpackSheets.filter((s) => s.documentId !== doc.document_id);
        persistWorkpackSheets(remaining);
        set({ workpackSheets: remaining });
      }
    } catch (err) {
      console.warn('Offload error:', err);
    } finally {
      get().resetDocument();
      get().refreshVaultDocuments();
    }
  },
  cancelIndexing: async () => {
    const doc = get().document;
    clearActiveDocumentPoll();
    abortActivePipeline(doc?.document_id);
    set({
      isUploading: false,
      isBackgroundIndexing: false,
      uploadStage: 'INDEXING STOPPED',
    });
    if (doc?.document_id) {
      try {
        await cancelDocument(doc.document_id);
      } catch (err) {
        console.warn('Failed to notify backend of indexing cancellation:', err);
      }
    }
  },

  setVaultModal: (open: boolean) => {
    set({ vaultModalOpen: open });
    if (open) {
      get().refreshVaultDocuments();
      get().refreshVaultStats();
    }
  },

  setBatchModal: (open: boolean) => {
    set({ batchModalOpen: open });
  },

  refreshVaultStats: async () => {
    try {
      const stats = await getVaultStats();
      set({ vaultStats: stats });
    } catch (err) {
      console.warn('Failed to fetch vault stats:', err);
    }
  },

  deleteVaultDocument: async (docId: string) => {
    try {
      abortActivePipeline(docId);
      await apiDeleteDocument(docId);
      if (get().document?.document_id === docId) {
        get().resetDocument();
      }
      const remaining = get().workpackSheets.filter((s) => s.documentId !== docId);
      const remainingMarkups = get().attachedMarkups.filter(
        (m) => !sameDocId(m.documentId, docId)
      );
      persistWorkpackSheets(remaining);
      persistAttachedMarkups(remainingMarkups);
      set((state) => ({
        workpackSheets: remaining,
        attachedMarkups: remainingMarkups,
        vaultDocuments: state.vaultDocuments.filter((d) => d.document_id !== docId),
      }));
      if (get().searchScope === 'ALL_VAULT' && get().searchQuery.trim()) {
        await get().runSearch(undefined, { preserveActiveHit: true });
      }
      await get().refreshVaultDocuments();
      await get().refreshVaultStats();
    } catch (err) {
      console.error('Failed to delete document:', err);
      throw err;
    }
  },

  bulkDeleteVaultDocuments: async (docIds: string[]) => {
    try {
      docIds.forEach((id) => abortActivePipeline(id));
      await apiBulkDeleteVaultDocuments(docIds);
      if (get().document && docIds.includes(get().document!.document_id)) {
        get().resetDocument();
      }
      const remaining = get().workpackSheets.filter((s) => !docIds.includes(s.documentId));
      const remainingMarkups = get().attachedMarkups.filter(
        (m) => !docIds.some((id) => sameDocId(m.documentId, id))
      );
      persistWorkpackSheets(remaining);
      persistAttachedMarkups(remainingMarkups);
      set((state) => ({
        workpackSheets: remaining,
        attachedMarkups: remainingMarkups,
        vaultDocuments: state.vaultDocuments.filter((d) => !docIds.includes(d.document_id)),
      }));
      if (get().searchScope === 'ALL_VAULT' && get().searchQuery.trim()) {
        await get().runSearch(undefined, { preserveActiveHit: true });
      }
      await get().refreshVaultDocuments();
      await get().refreshVaultStats();
    } catch (err) {
      console.error('Failed to bulk delete documents:', err);
      throw err;
    }
  },

  emptyEntireVault: async () => {
    try {
      abortActivePipeline();
      get().cancelBatchUpload();
      await apiEmptyVault();
      get().resetDocument();
      persistWorkpackSheets([]);
      persistAttachedMarkups([]);
      set({
        workpackSheets: [],
        attachedMarkups: [],
        selectedPages: [],
        vaultDocuments: [],
      });
      await get().refreshVaultDocuments();
      await get().refreshVaultStats();
    } catch (err) {
      console.error('Failed to empty vault:', err);
      throw err;
    }
  },

  wipeAllWorkstationData: async (confirmationPhrase: string) => {
    abortActivePipeline();
    clearActiveDocumentPoll();
    get().cancelBatchUpload();
    await apiWipeAllData(confirmationPhrase);
    // Reset in-memory state only — do NOT write empty keys back to localStorage.
    activeDocumentLoadRequestId++;
    activeSearchRequestId++;
    set({
      document: null,
      activePageNumber: 1,
      selectedPages: [],
      searchQuery: '',
      lastSearchQuery: '',
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
      excludedHitIndicesForExport: [],
      exportResult: null,
      uploadError: null,
      isUploading: false,
      isBackgroundIndexing: false,
      uploadProgress: 0,
      uploadStage: '',
      uploadDetails: null,
      indexingModalOpen: false,
      vaultModalOpen: false,
      batchModalOpen: false,
      coverPageModalOpen: false,
      workpackSheets: [],
      attachedMarkups: [],
      vaultDocuments: [],
      vaultStats: null,
      batchUploadState: null,
    });
  },

  cancelBatchItem: (itemId: string) => {
    const curr = get().batchUploadState;
    if (!curr || !curr.isActive) return;

    const target = curr.items.find((i) => i.id === itemId);
    if (!target) return;
    if (target.status === 'completed' || target.status === 'error' || target.status === 'cancelled') {
      return;
    }

    batchCancelledItemIds.add(itemId);

    const isActiveTarget = batchActiveItemId === itemId;
    const now = Date.now();
    const updatedItems = curr.items.map((item) =>
      item.id === itemId
        ? {
            ...item,
            status: 'cancelled' as BatchItemStatus,
            stage: isActiveTarget ? 'Skipped — moving to next' : 'Skipped',
            speedMBps: undefined,
            finishedAt: now,
          }
        : item
    );

    const metrics = computeBatchMetrics(updatedItems);
    set({
      batchUploadState: {
        ...curr,
        ...metrics,
        currentStage: isActiveTarget ? 'Skipping file...' : curr.currentStage,
        speedMBps: isActiveTarget ? undefined : curr.speedMBps,
        items: updatedItems,
      },
    });

    // Abort in-flight upload or indexing stream immediately (triggers backend cancel too)
    if (isActiveTarget && batchActiveAbortController) {
      try {
        batchActiveAbortController.abort();
      } catch {
        // Ignore double-abort
      }
    }
  },

  cancelBatchUpload: () => {
    batchAbortRequested = true;
    const curr = get().batchUploadState;
    const now = Date.now();

    if (batchActiveItemId) {
      batchCancelledItemIds.add(batchActiveItemId);
    }

    if (curr && curr.isActive) {
      const updatedItems = curr.items.map((item) =>
        item.status === 'pending' || item.status === 'uploading' || item.status === 'processing'
          ? {
              ...item,
              status: 'cancelled' as BatchItemStatus,
              stage: 'Stopped',
              speedMBps: undefined,
              finishedAt: now,
            }
          : item
      );
      const metrics = computeBatchMetrics(updatedItems);
      set({
        batchUploadState: {
          ...curr,
          ...metrics,
          isActive: false,
          currentStage: 'Batch stopped',
          speedMBps: undefined,
          finishedAt: now,
          items: updatedItems,
        },
      });
    }

    if (batchActiveAbortController) {
      try {
        batchActiveAbortController.abort();
      } catch {
        // Ignore double-abort
      }
    }
  },

  clearBatchUploadState: () => {
    if (!batchWorkerRunning) {
      batchQueue = [];
      batchCancelledItemIds.clear();
      batchActiveItemId = null;
      batchActiveAbortController = null;
    }
    set({ batchUploadState: null, batchModalOpen: false });
  },

  batchUploadFiles: async (files: File[]) => {
    if (!files || files.length === 0) return;

    const batchStamp = Date.now();
    const newEntries = files.map((f, idx) => ({
      id: `${f.name}_${f.size}_${batchQueue.length + idx}_${batchStamp}_${Math.random().toString(36).slice(2, 6)}`,
      file: f,
    }));

    const newItems: BatchUploadItem[] = newEntries.map(({ id, file: f }) => ({
      id,
      name: f.name,
      size: f.size,
      status: 'pending',
      progressPercent: 0,
      stage: 'Queued',
      totalBytes: f.size,
      uploadedBytes: 0,
    }));

    // If a batch is already running, seamlessly append the new files to the live queue
    if (batchWorkerRunning && get().batchUploadState?.isActive && !batchAbortRequested) {
      batchQueue.push(...newEntries);
      set((state) => {
        if (!state.batchUploadState) return state;
        const combinedItems = [...state.batchUploadState.items, ...newItems];
        const metrics = computeBatchMetrics(combinedItems);
        return {
          batchModalOpen: true,
          batchUploadState: {
            ...state.batchUploadState,
            ...metrics,
            items: combinedItems,
          },
        };
      });
      return;
    }

    // Start a fresh batch
    batchAbortRequested = false;
    batchWorkerRunning = true;
    batchCancelledItemIds.clear();
    batchQueue = [...newEntries];
    batchActiveItemId = null;
    batchActiveAbortController = null;

    const initialMetrics = computeBatchMetrics(newItems);
    set({
      batchModalOpen: true,
      batchUploadState: {
        isActive: true,
        ...initialMetrics,
        current: 1,
        currentFilename: files[0].name,
        currentStage: 'Starting upload...',
        items: newItems,
        startedAt: Date.now(),
      },
    });

    try {
      for (let i = 0; i < batchQueue.length; i++) {
        if (batchAbortRequested) {
          break;
        }

        const entry = batchQueue[i];
        const { id: itemId, file: f } = entry;

        // Skip items already cancelled while sitting in the queue
        if (batchCancelledItemIds.has(itemId)) {
          continue;
        }

        const abortController = new AbortController();
        batchActiveItemId = itemId;
        batchActiveAbortController = abortController;

        // Mark active file as uploading
        set((state) => {
          if (!state.batchUploadState) return state;
          const updatedItems = state.batchUploadState.items.map((item) =>
            item.id === itemId
              ? {
                  ...item,
                  status: 'uploading' as BatchItemStatus,
                  stage: 'Uploading',
                  progressPercent: 0,
                  startedAt: Date.now(),
                }
              : item
          );
          const metrics = computeBatchMetrics(updatedItems);
          return {
            batchUploadState: {
              ...state.batchUploadState,
              ...metrics,
              current: i + 1,
              currentFilename: f.name,
              currentStage: 'Uploading',
              items: updatedItems,
            },
          };
        });

        try {
          const meta = await uploadDocument(
            f,
            (percent, stage, details) => {
              if (batchCancelledItemIds.has(itemId) || batchAbortRequested) return;
              const currentItemUploaded =
                details?.uploadedBytes ?? Math.round((percent / 100) * f.size);

              set((state) => {
                if (!state.batchUploadState) return state;
                const updatedItems = state.batchUploadState.items.map((item) =>
                  item.id === itemId
                    ? {
                        ...item,
                        status: (percent >= 88 ? 'processing' : 'uploading') as BatchItemStatus,
                        progressPercent: Math.round(percent),
                        stage,
                        speedMBps: details?.speedMBps,
                        uploadedBytes: currentItemUploaded,
                        totalBytes: f.size,
                      }
                    : item
                );
                const metrics = computeBatchMetrics(updatedItems);
                return {
                  batchUploadState: {
                    ...state.batchUploadState,
                    ...metrics,
                    speedMBps: details?.speedMBps,
                    currentStage: stage,
                    items: updatedItems,
                  },
                };
              });
            },
            undefined,
            undefined,
            {
              signal: abortController.signal,
              onDocumentCreated: (docId) => {
                set((state) => {
                  if (!state.batchUploadState) return state;
                  const updatedItems = state.batchUploadState.items.map((item) =>
                    item.id === itemId ? { ...item, documentId: docId } : item
                  );
                  return {
                    batchUploadState: {
                      ...state.batchUploadState,
                      items: updatedItems,
                    },
                  };
                });
              },
            }
          );

          // If cancelled right at the finish line, keep it cancelled
          if (batchCancelledItemIds.has(itemId) || batchAbortRequested) {
            continue;
          }

          // Mark item as completed
          set((state) => {
            if (!state.batchUploadState) return state;
            const updatedItems = state.batchUploadState.items.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    status: 'completed' as BatchItemStatus,
                    progressPercent: 100,
                    stage: 'Ready',
                    uploadedBytes: f.size,
                    speedMBps: undefined,
                    documentId: meta.document_id,
                    totalPages: meta.total_pages,
                    unindexedPagesCount: meta.unindexed_pages?.length || 0,
                    finishedAt: Date.now(),
                  }
                : item
            );
            const metrics = computeBatchMetrics(updatedItems);
            return {
              batchUploadState: {
                ...state.batchUploadState,
                ...metrics,
                items: updatedItems,
              },
            };
          });

          // Incremental live refresh so new document appears in the vault immediately
          get().refreshVaultDocuments();
          get().refreshVaultStats();
        } catch (err: unknown) {
          if (
            err instanceof UploadCancelledError ||
            (err instanceof Error && err.name === 'UploadCancelledError') ||
            batchCancelledItemIds.has(itemId) ||
            batchAbortRequested
          ) {
            // Item was skipped by user or batch was stopped — ensure clean cancelled state
            set((state) => {
              if (!state.batchUploadState) return state;
              const updatedItems = state.batchUploadState.items.map((item) =>
                item.id === itemId
                  ? {
                      ...item,
                      status: 'cancelled' as BatchItemStatus,
                      stage: batchAbortRequested ? 'Stopped' : 'Skipped',
                      speedMBps: undefined,
                      finishedAt: item.finishedAt ?? Date.now(),
                    }
                  : item
              );
              const metrics = computeBatchMetrics(updatedItems);
              return {
                batchUploadState: {
                  ...state.batchUploadState,
                  ...metrics,
                  speedMBps: undefined,
                  items: updatedItems,
                },
              };
            });
            continue;
          }

          console.error(`Batch upload failed for ${f.name}:`, err);
          const errorMessage = err instanceof Error ? err.message : 'Upload or indexing failed';

          set((state) => {
            if (!state.batchUploadState) return state;
            const updatedItems = state.batchUploadState.items.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    status: 'error' as BatchItemStatus,
                    stage: 'Failed',
                    speedMBps: undefined,
                    error: errorMessage,
                    finishedAt: Date.now(),
                  }
                : item
            );
            const metrics = computeBatchMetrics(updatedItems);
            return {
              batchUploadState: {
                ...state.batchUploadState,
                ...metrics,
                items: updatedItems,
              },
            };
          });
        } finally {
          if (batchActiveItemId === itemId) {
            batchActiveItemId = null;
            batchActiveAbortController = null;
          }
        }
      }

      // Mark completion
      set((state) => {
        if (!state.batchUploadState) return state;
        const now = Date.now();
        const updatedItems = state.batchUploadState.items.map((item) =>
          item.status === 'pending'
            ? {
                ...item,
                status: 'cancelled' as BatchItemStatus,
                stage: batchAbortRequested ? 'Stopped' : 'Skipped',
                finishedAt: now,
              }
            : item
        );
        const metrics = computeBatchMetrics(updatedItems);
        const isClean = metrics.failedCount === 0 && metrics.skippedCount === 0 && !batchAbortRequested;
        let finalStage = '';
        if (isClean) {
          finalStage =
            metrics.completedCount === 1
              ? '1 file ready to search'
              : `All ${metrics.completedCount} files ready to search`;
        } else {
          const parts: string[] = [];
          if (metrics.completedCount > 0) parts.push(`${metrics.completedCount} ready`);
          if (metrics.skippedCount > 0) parts.push(`${metrics.skippedCount} skipped`);
          if (metrics.failedCount > 0) parts.push(`${metrics.failedCount} failed`);
          finalStage = parts.join(' · ') || 'No files processed';
        }
        return {
          batchUploadState: {
            ...state.batchUploadState,
            ...metrics,
            isActive: false,
            overallPercent: 100,
            speedMBps: undefined,
            currentStage: finalStage,
            finishedAt: now,
            items: updatedItems,
          },
        };
      });
    } finally {
      batchWorkerRunning = false;
      batchActiveItemId = null;
      batchActiveAbortController = null;
    }

    await get().refreshVaultDocuments();
    await get().refreshVaultStats();
  },

  addAllSheetsToWorkPack: async (docId: string) => {
    try {
      let doc = get().vaultDocuments.find((d) => d.document_id === docId);
      if (!doc || !doc.total_pages) {
        doc = await getDocument(docId);
      }
      if (!doc || !doc.total_pages) return;

      const currentSheets = [...get().workpackSheets];
      for (let p = 1; p <= doc.total_pages; p++) {
        const alreadyIn = currentSheets.some((s) => s.documentId === docId && s.pageNumber === p);
        if (!alreadyIn) {
          currentSheets.push({
            id: `${docId}_pg${p}`,
            documentId: docId,
            documentName: doc.filename,
            pageNumber: p,
            totalDocumentPages: doc.total_pages,
            sha256: doc.sha256,
            addedAt: Date.now(),
            documentType: inferDocumentType(doc.filename),
          });
        }
      }
      persistWorkpackSheets(currentSheets);
      const activeDocId = get().document?.document_id;
      const matching = currentSheets.filter((s) => s.documentId === activeDocId).map((s) => s.pageNumber);
      set({
        workpackSheets: currentSheets,
        selectedPages: matching,
      });
    } catch (err) {
      console.error('Failed to add all sheets to pack:', err);
    }
  },

  removeAllSheetsFromWorkPack: (docId: string) => {
    const nextSheets = get().workpackSheets.filter((s) => s.documentId !== docId);
    persistWorkpackSheets(nextSheets);
    const activeDocId = get().document?.document_id;
    const matching = activeDocId
      ? nextSheets.filter((s) => s.documentId === activeDocId).map((s) => s.pageNumber)
      : [];
    set({
      workpackSheets: nextSheets,
      selectedPages: matching,
    });
  },

}));
