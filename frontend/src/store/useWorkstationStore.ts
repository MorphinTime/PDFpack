import { create } from 'zustand';
import {
  SearchHit,
  SearchScope,
  AttachedMarkupRecord,
  WorkPackSheetItem,
  DEFAULT_COVER_PAGE_CONFIG,
  AuditTableSortBy,
  AuditTableSortOrder,
  AuditTableRowMode,
  inferDocumentType,
} from '../types';
import {
  EMPTY_SEARCH_RESPONSE,
  searchDocument,
  searchVault,
  exportMultiDocumentWorkPack,
  type ApiError,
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
  UploadOptions,
  triggerDocumentIndexing,
  getDocumentFeatureFlags,
  checkDocumentHash,
  uploadDocumentAsCopy,
} from '../lib/api';
import { computeFileSha256 } from '../lib/hashFile';
import { getErrorMessage } from '../lib/format';
import { buildStoreSearchRequest, transitionSearchType } from '../lib/searchOptions';
import { classifyQueryClient } from '../components/searchGuide';
import {
  PANE_LAYOUT_STORAGE_KEY,
  buildExcludedIndicesFromMarkups,
  computeBatchMetrics,
  deleteDocumentRotationEntries,
  getInitialAttachedMarkups,
  getInitialDocumentRotations,
  getInitialPreviewDpi,
  getInitialWorkpackSheets,
  isSameSearchHit,
  makeAttachedMarkupId,
  normalizePageOrientations,
  normalizeRotationAngle,
  persistAttachedMarkups,
  persistDocumentRotations,
  persistPaneLayout,
  persistWorkpackSheets,
  resolveDocumentRotation,
  resolveHitIndexForDocPage,
  sameDocId,
  setDocumentRotationEntry,
  toAttachedMarkupRecord,
} from './workstationHelpers';
import type {
  BatchItemStatus,
  BatchUploadItem,
  BatchUploadState,
  PaneLayoutState,
  WorkstationState,
} from './workstationTypes';

export type { BatchItemStatus, BatchUploadItem, BatchUploadState };

let activeDocumentPollTimer: ReturnType<typeof setInterval> | null = null;
let activeDocumentLoadRequestId = 0;
let activeSearchRequestId = 0;
const SEARCH_PAGE_SIZE = 200;
let batchAbortRequested = false;
let batchWorkerRunning = false;
let batchQueue: { id: string; file: File }[] = [];
let batchActiveItemId: string | null = null;
let batchActiveAbortController: AbortController | null = null;
const batchCancelledItemIds = new Set<string>();

function clearActiveDocumentPoll() {
  if (activeDocumentPollTimer) {
    clearInterval(activeDocumentPollTimer);
    activeDocumentPollTimer = null;
  }
}


export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  document: null,
  activePageNumber: 1,
  zoom: 100,
  rotation: 0,
  pageOrientations: {},
  documentRotations: getInitialDocumentRotations(),
  previewDpi: getInitialPreviewDpi(),
  searchQuery: '',
  searchScope: 'ACTIVE_DOC',
  isSearching: false,
  lastSearchQuery: '',
  exactOnly: false,
  includeFuzzy: false,
  caseSensitive: false,
  searchType: 'AUTO',
  searchSortBy: 'PAGE',
  fuzzyMaxDistance: 1,
  proximityDistance: null,
  proximityMetric: 'CENTER',
  sourceFilter: 'ALL',
  tierFilter: 'ALL',
  regionKindFilter: [],
  minConfidence: null,
  searchError: null,
  loadMoreError: null,
  isLoadingMoreHits: false,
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
  isVaultPaneCollapsed: false,
  isThumbnailRailCollapsed: true,
  isEvidenceMatrixCollapsed: true,
  isWorkPackManifestCollapsed: true,
  pendingUploadFile: null,
  isOrientationModalOpen: false,
  duplicateUploadPrompt: null,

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
  toggleVaultPane: () =>
    set((state) => {
      const nextCollapsed = !state.isVaultPaneCollapsed;
      if (!nextCollapsed) {
        get().refreshVaultDocuments();
        get().refreshVaultStats();
      }
      // Max 2 panes expanded at a time: expanding Vault collapses Pages and WorkPack if needed
      let nextThumb = state.isThumbnailRailCollapsed;
      const nextMatches = state.isEvidenceMatrixCollapsed;
      let nextWorkPack = state.isWorkPackManifestCollapsed;
      if (!nextCollapsed) {
        nextThumb = true;
        if (!nextMatches && !nextWorkPack) {
          nextWorkPack = true;
        }
      }
      const next = {
        isVaultPaneCollapsed: nextCollapsed,
        isThumbnailRailCollapsed: nextThumb,
        isEvidenceMatrixCollapsed: nextMatches,
        isWorkPackManifestCollapsed: nextWorkPack,
      };
      persistPaneLayout(next);
      return next;
    }),

  toggleThumbnailRail: () =>
    set((state) => {
      const nextCollapsed = !state.isThumbnailRailCollapsed;
      let nextVault = state.isVaultPaneCollapsed;
      const nextMatches = state.isEvidenceMatrixCollapsed;
      let nextWorkPack = state.isWorkPackManifestCollapsed;
      if (!nextCollapsed) {
        nextVault = true;
        if (!nextMatches && !nextWorkPack) {
          nextWorkPack = true;
        }
      }
      const next = {
        isVaultPaneCollapsed: nextVault,
        isThumbnailRailCollapsed: nextCollapsed,
        isEvidenceMatrixCollapsed: nextMatches,
        isWorkPackManifestCollapsed: nextWorkPack,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleEvidenceMatrix: () =>
    set((state) => {
      const nextCollapsed = !state.isEvidenceMatrixCollapsed;
      let nextVault = state.isVaultPaneCollapsed;
      const nextThumb = state.isThumbnailRailCollapsed;
      let nextWorkPack = state.isWorkPackManifestCollapsed;
      if (!nextCollapsed) {
        nextWorkPack = true;
        if (!nextVault && !nextThumb) {
          nextVault = true;
        }
      }
      const next = {
        isVaultPaneCollapsed: nextVault,
        isThumbnailRailCollapsed: nextThumb,
        isEvidenceMatrixCollapsed: nextCollapsed,
        isWorkPackManifestCollapsed: nextWorkPack,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleWorkPackManifest: () =>
    set((state) => {
      const nextCollapsed = !state.isWorkPackManifestCollapsed;
      let nextVault = state.isVaultPaneCollapsed;
      const nextThumb = state.isThumbnailRailCollapsed;
      let nextMatches = state.isEvidenceMatrixCollapsed;
      if (!nextCollapsed) {
        nextMatches = true;
        if (!nextVault && !nextThumb) {
          nextVault = true;
        }
      }
      const next = {
        isVaultPaneCollapsed: nextVault,
        isThumbnailRailCollapsed: nextThumb,
        isEvidenceMatrixCollapsed: nextMatches,
        isWorkPackManifestCollapsed: nextCollapsed,
      };
      persistPaneLayout(next);
      return next;
    }),
  toggleAllSidePanes: () =>
    set((state) => {
      const allCollapsed =
        state.isVaultPaneCollapsed &&
        state.isThumbnailRailCollapsed &&
        state.isEvidenceMatrixCollapsed &&
        state.isWorkPackManifestCollapsed;
      // Max 2 panes expanded at a time: expanding opens Vault + Matches
      const next = allCollapsed
        ? {
            isVaultPaneCollapsed: false,
            isThumbnailRailCollapsed: true,
            isEvidenceMatrixCollapsed: false,
            isWorkPackManifestCollapsed: true,
          }
        : {
            isVaultPaneCollapsed: true,
            isThumbnailRailCollapsed: true,
            isEvidenceMatrixCollapsed: true,
            isWorkPackManifestCollapsed: true,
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
      const layout: PaneLayoutState = {
        isVaultPaneCollapsed: Boolean(parsed.isVaultPaneCollapsed),
        isThumbnailRailCollapsed: Boolean(parsed.isThumbnailRailCollapsed),
        isEvidenceMatrixCollapsed: Boolean(parsed.isEvidenceMatrixCollapsed),
        isWorkPackManifestCollapsed: Boolean(parsed.isWorkPackManifestCollapsed),
      };
      // Enforce max 2 expanded panes on restore
      const keys: (keyof PaneLayoutState)[] = [
        'isVaultPaneCollapsed',
        'isEvidenceMatrixCollapsed',
        'isThumbnailRailCollapsed',
        'isWorkPackManifestCollapsed',
      ];
      let openCount = keys.filter((k) => !layout[k]).length;
      if (openCount > 2) {
        for (const k of ['isWorkPackManifestCollapsed', 'isThumbnailRailCollapsed', 'isVaultPaneCollapsed'] as const) {
          if (openCount > 2 && !layout[k]) {
            layout[k] = true;
            openCount--;
          }
        }
      }
      set(layout);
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
      const pagesIndexed = (doc.pages || []).filter((p) => p.status === 'INDEXED').length;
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

      const savedRotation = resolveDocumentRotation(stateBefore.documentRotations, docId);

      set({
        document: doc,
        activePageNumber: targetPage,
        rotation: savedRotation.rotation,
        pageOrientations: savedRotation.pageOrientations,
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
            const donePages = (updated.pages || []).filter((p) => p.status === 'INDEXED').length;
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
          } catch {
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
    } catch (err: unknown) {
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
    set((state) => {
      const activePage = state.activePageNumber;
      const hasPageOverride = Object.prototype.hasOwnProperty.call(
        state.pageOrientations,
        activePage
      );
      const nextRotation = hasPageOverride
        ? state.rotation
        : normalizeRotationAngle(state.rotation + 90);
      const nextPageOrientations = hasPageOverride
        ? {
            ...state.pageOrientations,
            [activePage]: normalizeRotationAngle(state.pageOrientations[activePage] + 90),
          }
        : state.pageOrientations;
      const docId = state.document?.document_id;
      const nextDocumentRotations = docId
        ? setDocumentRotationEntry(state.documentRotations, docId, {
            rotation: nextRotation,
            pageOrientations: nextPageOrientations,
          })
        : state.documentRotations;
      if (docId) {
        persistDocumentRotations(nextDocumentRotations);
      }
      return {
        rotation: nextRotation,
        pageOrientations: nextPageOrientations,
        documentRotations: nextDocumentRotations,
      };
    }),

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
      searchError: null,
      loadMoreError: null,
      isLoadingMoreHits: false,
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

  enableFuzzyAndSearch: (distance?: 1 | 2) => {
    set((state) => ({
      includeFuzzy: true,
      exactOnly: false,
      fuzzyMaxDistance: distance ?? state.fuzzyMaxDistance,
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setSearchType: (searchType) => {
    set((state) => transitionSearchType(state, searchType));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setSearchSortBy: (searchSortBy) => {
    set({ searchSortBy });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setFuzzyMaxDistance: (fuzzyMaxDistance) => {
    set({ fuzzyMaxDistance });
    if (get().searchQuery.trim() && (get().includeFuzzy || get().searchType === 'FUZZY')) {
      get().runSearch();
    }
  },

  setProximityDistance: (proximityDistance) => {
    const normalized =
      typeof proximityDistance === 'number' && Number.isFinite(proximityDistance) && proximityDistance > 0
        ? Math.min(5000, Math.round(proximityDistance))
        : null;
    set({ proximityDistance: normalized });
    const q = get().searchQuery.trim();
    if (q && (get().searchType === 'PROXIMITY' || classifyQueryClient(q).modeId === 'proximity')) {
      get().runSearch();
    }
  },

  setProximityMetric: (proximityMetric) => {
    set({ proximityMetric });
    const q = get().searchQuery.trim();
    if (q && (get().searchType === 'PROXIMITY' || classifyQueryClient(q).modeId === 'proximity')) {
      get().runSearch();
    }
  },

  setSourceFilter: (sourceFilter) => {
    set({ sourceFilter });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setTierFilter: (tierFilter) => {
    set({ tierFilter });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleRegionKindFilter: (kind) => {
    set((state) => {
      const exists = state.regionKindFilter.includes(kind);
      return {
        regionKindFilter: exists
          ? state.regionKindFilter.filter((k) => k !== kind)
          : [...state.regionKindFilter, kind],
      };
    });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setMinConfidence: (minConfidence) => {
    set({ minConfidence });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  resetSearchOptions: () => {
    set({
      exactOnly: false,
      includeFuzzy: false,
      caseSensitive: false,
      searchType: 'AUTO',
      searchSortBy: 'PAGE',
      fuzzyMaxDistance: 1,
      proximityDistance: null,
      proximityMetric: 'CENTER',
      sourceFilter: 'ALL',
      tierFilter: 'ALL',
      regionKindFilter: [],
      minConfidence: null,
      searchError: null,
    });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  loadMoreHits: async () => {
    const state = get();
    const pagination = state.searchResponse.pagination;
    if (!pagination?.has_more || state.isLoadingMoreHits) return 0;
    const q = (state.lastSearchQuery || state.searchQuery).trim();
    if (!q) return 0;
    const scope = state.searchScope;
    if (scope === 'ACTIVE_DOC' && !state.document) return 0;
    const requestId = activeSearchRequestId;
    const { modes, includeFuzzy, caseSensitive, options: opts } = buildStoreSearchRequest(state, {
      limit: pagination.limit || SEARCH_PAGE_SIZE,
      offset: state.searchResponse.hits.length,
      ...(state.searchResponse.search_run_id
        ? { searchRunId: state.searchResponse.search_run_id }
        : {}),
      includeFacets: false,
      includeContext: true,
    });
    set({ isLoadingMoreHits: true, loadMoreError: null });
    try {
      const next =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, opts)
          : await searchDocument(
              state.document!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              opts
            );
      if (requestId !== activeSearchRequestId) return 0;
      let appendedCount = 0;
      set((curr) => {
        const mergedHits = [...curr.searchResponse.hits, ...next.hits];
        appendedCount = next.hits.length;
        const nextExcluded = buildExcludedIndicesFromMarkups(
          mergedHits,
          curr.document?.document_id,
          curr.exportMarkupStyle,
          curr.attachedMarkups
        );
        return {
          isLoadingMoreHits: false,
          loadMoreError: null,
          excludedHitIndicesForExport: nextExcluded,
          searchResponse: {
            ...curr.searchResponse,
            total_hits: next.total_hits ?? curr.searchResponse.total_hits,
            hits: mergedHits,
            pagination: next.pagination ?? curr.searchResponse.pagination,
            truncated: next.truncated,
          },
        };
      });
      return appendedCount;
    } catch (err) {
      if (requestId !== activeSearchRequestId) return 0;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not load more matches. Try again.';
      set({ isLoadingMoreHits: false, loadMoreError: message });
      return 0;
    }
  },

  loadAllRemainingHits: async () => {
    const state = get();
    const pagination = state.searchResponse.pagination;
    if (!pagination?.has_more || state.isLoadingMoreHits) return false;
    const q = (state.lastSearchQuery || state.searchQuery).trim();
    if (!q) return false;
    const scope = state.searchScope;
    if (scope === 'ACTIVE_DOC' && !state.document) return false;
    const requestId = activeSearchRequestId;
    const { modes, includeFuzzy, caseSensitive, options: opts } = buildStoreSearchRequest(state, {
      offset: state.searchResponse.hits.length,
      includeAll: true,
      ...(state.searchResponse.search_run_id
        ? { searchRunId: state.searchResponse.search_run_id }
        : {}),
      includeFacets: false,
      includeContext: true,
    });
    set({ isLoadingMoreHits: true, loadMoreError: null });
    try {
      const next =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, opts)
          : await searchDocument(
              state.document!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              opts
            );
      if (requestId !== activeSearchRequestId) return false;
      set((curr) => {
        const mergedHits = [...curr.searchResponse.hits, ...next.hits];
        const nextExcluded = buildExcludedIndicesFromMarkups(
          mergedHits,
          curr.document?.document_id,
          curr.exportMarkupStyle,
          curr.attachedMarkups
        );
        return {
          isLoadingMoreHits: false,
          loadMoreError: null,
          excludedHitIndicesForExport: nextExcluded,
          searchResponse: {
            ...curr.searchResponse,
            total_hits: next.total_hits ?? curr.searchResponse.total_hits,
            hits: mergedHits,
            pagination: next.pagination ?? {
              limit: Math.max(1, mergedHits.length),
              offset: curr.searchResponse.hits.length,
              total_items: mergedHits.length,
              has_more: false,
            },
            truncated: false,
          },
        };
      });
      return true;
    } catch (err) {
      if (requestId !== activeSearchRequestId) return false;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not load remaining matches. Try again.';
      set({ isLoadingMoreHits: false, loadMoreError: message });
      return false;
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
      searchResponse: prevResponse,
      activeHitIndex: prevActiveHitIndex,
    } = get();
    const scope = scopeOverride || get().searchScope;
    const q = searchQuery.trim();
    const preserveActiveHit = Boolean(options?.preserveActiveHit);
    const prevActiveHit =
      preserveActiveHit && prevActiveHitIndex >= 0
        ? prevResponse.hits[prevActiveHitIndex]
        : undefined;

    if (!q) {
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        searchError: null,
        isLoadingMoreHits: false,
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
        searchError: null,
        isLoadingMoreHits: false,
        lastSearchQuery: '',
      });
      return;
    }

    set({
      isSearching: true,
      searchError: null,
      loadMoreError: null,
      isLoadingMoreHits: false,
      lastSearchQuery: q,
    });

    const { modes, includeFuzzy, caseSensitive, options: reqOptions } = buildStoreSearchRequest(
      get(),
      {
        limit: SEARCH_PAGE_SIZE,
        offset: 0,
        includeFacets: true,
        includeContext: true,
      }
    );

    try {
      const res =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, reqOptions)
          : await searchDocument(
              docAtStart!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              reqOptions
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
        activeHitIndex: shouldSwitchDocForFirstHit ? -1 : targetHitIdx,
        activePageNumber: nextActivePage,
        excludedHitIndicesForExport: nextExcluded,
        isSearching: false,
        lastSearchQuery: q,
      });
    } catch (err) {
      if (requestId !== activeSearchRequestId) return;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Search query failed. Check your pattern and try again.';
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        isLoadingMoreHits: false,
        searchError: message,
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
    const normalizedOrientation = normalizeRotationAngle(orientation);
    const normalizedOverrides = normalizePageOrientations(pageOrientations);
    set({
      pendingUploadFile: null,
      isOrientationModalOpen: false,
      rotation: normalizedOrientation,
      pageOrientations: normalizedOverrides,
    });
    await get().uploadFile(file, {
      orientation: normalizedOrientation,
      isEngineeringDrawing,
      skipIndexing,
      pageOrientations: normalizedOverrides,
    });
  },

  startIndexingForDocument: async () => {
    const doc = get().document;
    if (!doc) return;
    const doneCount = (doc.pages || []).filter((p) => p.status === 'INDEXED').length;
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
          const donePages = (updated.pages || []).filter((p) => p.status === 'INDEXED').length;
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
        } catch {
          clearActiveDocumentPoll();
        }
      }, 800);
    } catch (err: unknown) {
      console.error('Failed to trigger indexing:', err);
      set({
        isBackgroundIndexing: false,
        uploadError: getErrorMessage(err, 'Failed to start indexing'),
      });
    }
  },

  cancelPendingUpload: () => {
    set({ pendingUploadFile: null, isOrientationModalOpen: false });
  },

  cancelDuplicatePrompt: () => {
    set({
      duplicateUploadPrompt: null,
      isUploading: false,
      uploadProgress: 0,
      uploadStage: '',
      uploadDetails: null,
      uploadError: null,
    });
  },

  resolveDuplicateOpenExisting: async () => {
    const prompt = get().duplicateUploadPrompt;
    if (!prompt) return;
    set({
      duplicateUploadPrompt: null,
      isUploading: false,
      uploadProgress: 100,
      uploadStage: 'READY_FOR_SEARCH',
      uploadDetails: null,
      uploadError: null,
    });
    await get().loadDocumentById(prompt.existing.document_id);
  },

  resolveDuplicateUploadAsCopy: async () => {
    const prompt = get().duplicateUploadPrompt;
    if (!prompt) return;
    const { file, options, sha256 } = prompt;
    set({
      duplicateUploadPrompt: null,
      isUploading: true,
      uploadProgress: 60,
      uploadStage: 'SAVING COPY',
      uploadError: null,
    });

    const copied = await uploadDocumentAsCopy(sha256, file.name, file.size);
    if (!copied) {
      // Silently fall back to normal upload if copy/clone fails.
      await get().uploadFile(file, { ...options, skipHashPrecheck: true });
      return;
    }

    const nextDocumentRotations = setDocumentRotationEntry(
      get().documentRotations,
      copied.document_id,
      {
        rotation: normalizeRotationAngle(options.orientation),
        pageOrientations: normalizePageOrientations(options.pageOrientations),
      }
    );
    persistDocumentRotations(nextDocumentRotations);
    const activeRotation = resolveDocumentRotation(nextDocumentRotations, copied.document_id);
    set({
      document: copied,
      activePageNumber: 1,
      rotation: activeRotation.rotation,
      pageOrientations: activeRotation.pageOrientations,
      documentRotations: nextDocumentRotations,
      selectedPages: get().workpackSheets
        .filter((s) => s.documentId === copied.document_id)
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
      localStorage.setItem('pdfpack_active_doc_id', copied.document_id);
      const url = new URL(window.location.href);
      url.searchParams.set('documentId', copied.document_id);
      window.history.replaceState({}, '', url.toString());
    }
    if (get().searchQuery.trim()) {
      await get().runSearch(undefined, {
        preserveActiveHit: get().searchScope === 'ALL_VAULT',
      });
    }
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

    // Optional duplicate check & tus resumable upload behind server-side flags (all default OFF).
    // Any failure, unsupported browser API, or disabled flag silently continues normal upload.
    let effectiveOptions: UploadOptions = options;
    if (!options.skipHashPrecheck || options.useTusUpload === undefined) {
      const flags = await getDocumentFeatureFlags();
      if (flags.tus_upload) {
        effectiveOptions = { ...effectiveOptions, useTusUpload: true };
      }
      if (!options.skipHashPrecheck && flags.hash_precheck) {
        set({
          isUploading: true,
          uploadProgress: 2,
          uploadStage: 'CHECKING FILE',
          uploadError: null,
          uploadDetails: {
            totalBytes: file.size,
            uploadedBytes: 0,
            speedMBps: 0,
            isChunked: false,
          },
          isBackgroundIndexing: false,
        });

        const sha256 = await computeFileSha256(file, (pct) => {
          set({
            uploadProgress: Math.max(2, Math.min(10, Math.round(pct * 0.1))),
            uploadStage: `CHECKING FILE ${pct}%`,
          });
        });

        if (sha256) {
          const check = await checkDocumentHash(sha256, file.name, file.size);
          if (check.exists && check.document) {
            set({
              isUploading: false,
              uploadProgress: 0,
              uploadStage: '',
              uploadDetails: null,
              duplicateUploadPrompt: {
                file,
                options: effectiveOptions,
                sha256,
                existing: check.document,
              },
            });
            return;
          }
        }
      }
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
      let didSeedRotation = false;
      const seededEntry = {
        rotation: normalizeRotationAngle(options.orientation),
        pageOrientations: normalizePageOrientations(options.pageOrientations),
      };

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
          const nextDocumentRotations = setDocumentRotationEntry(
            get().documentRotations,
            earlyMeta.document_id,
            seededEntry
          );
          didSeedRotation = true;
          persistDocumentRotations(nextDocumentRotations);
          set({
            document: earlyMeta,
            activePageNumber: 1,
            rotation: seededEntry.rotation,
            pageOrientations: { ...seededEntry.pageOrientations },
            documentRotations: nextDocumentRotations,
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
        effectiveOptions
      );

      // Full extraction completed
      const nextDocumentRotations = didSeedRotation
        ? get().documentRotations
        : setDocumentRotationEntry(
            get().documentRotations,
            newDoc.document_id,
            seededEntry
          );
      if (!didSeedRotation) {
        persistDocumentRotations(nextDocumentRotations);
      }
      const activeRotation = resolveDocumentRotation(nextDocumentRotations, newDoc.document_id);
      set({
        document: newDoc,
        activePageNumber: get().activePageNumber || 1,
        rotation: activeRotation.rotation,
        pageOrientations: activeRotation.pageOrientations,
        documentRotations: nextDocumentRotations,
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
    } catch (err: unknown) {
      console.error('Document upload failed:', err);
      set({
        isUploading: false,
        isBackgroundIndexing: false,
        uploadStage: 'FAILED',
        uploadError: getErrorMessage(err, 'Upload processing failed. Please verify the PDF format.'),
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
    if (
      activeHitIndex === searchResponse.hits.length - 1 &&
      searchResponse.pagination?.has_more
    ) {
      void get()
        .loadMoreHits()
        .then((added) => {
          if (added > 0) {
            get().setActiveHit(activeHitIndex + 1);
          }
        });
      return;
    }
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
    } catch (err: unknown) {
      console.error('Work pack export failed:', err);
      set({ isExporting: false });
      if ((err as ApiError)?.status === 409) {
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
      rotation: 0,
      pageOrientations: {},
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
      // NOTE: workpackSheets and documentRotations are PRESERVED!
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
        // If purged from vault, purge its constituent sheets and saved rotation
        const remaining = get().workpackSheets.filter((s) => s.documentId !== doc.document_id);
        const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, [
          doc.document_id,
        ]);
        persistWorkpackSheets(remaining);
        persistDocumentRotations(remainingRotations);
        set({ workpackSheets: remaining, documentRotations: remainingRotations });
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
    set((state) => {
      const nextCollapsed = !open;
      let nextThumb = state.isThumbnailRailCollapsed;
      let nextWorkPack = state.isWorkPackManifestCollapsed;
      if (!nextCollapsed) {
        nextThumb = true;
        if (!state.isEvidenceMatrixCollapsed && !nextWorkPack) {
          nextWorkPack = true;
        }
      }
      const next = {
        isVaultPaneCollapsed: nextCollapsed,
        isThumbnailRailCollapsed: nextThumb,
        isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
        isWorkPackManifestCollapsed: nextWorkPack,
      };
      persistPaneLayout(next);
      return {
        vaultModalOpen: open,
        isVaultPaneCollapsed: nextCollapsed,
        isThumbnailRailCollapsed: nextThumb,
        isWorkPackManifestCollapsed: nextWorkPack,
      };
    });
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
      const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, [docId]);
      persistWorkpackSheets(remaining);
      persistAttachedMarkups(remainingMarkups);
      persistDocumentRotations(remainingRotations);
      set((state) => ({
        workpackSheets: remaining,
        attachedMarkups: remainingMarkups,
        documentRotations: remainingRotations,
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
      const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, docIds);
      persistWorkpackSheets(remaining);
      persistAttachedMarkups(remainingMarkups);
      persistDocumentRotations(remainingRotations);
      set((state) => ({
        workpackSheets: remaining,
        attachedMarkups: remainingMarkups,
        documentRotations: remainingRotations,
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
      persistDocumentRotations({});
      set({
        workpackSheets: [],
        attachedMarkups: [],
        documentRotations: {},
        rotation: 0,
        pageOrientations: {},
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
      rotation: 0,
      pageOrientations: {},
      documentRotations: {},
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
