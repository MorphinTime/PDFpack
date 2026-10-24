import { create } from 'zustand';
import {
  DocumentMeta,
  SearchResponse,
  ExportResponse,
  MatchTier,
  SearchHit,
  MarkupStyle,
} from '../types';
import {
  EMPTY_SEARCH_RESPONSE,
  searchDocument,
  exportWorkPack,
  uploadDocument,
  offloadDocument,
  deleteDocument,
  cancelDocument,
  abortActivePipeline,
  getDocument,
  UploadProgressDetails,
  UploadOptions,
} from '../lib/api';

let activeDocumentPollTimer: ReturnType<typeof setInterval> | null = null;

function clearActiveDocumentPoll() {
  if (activeDocumentPollTimer) {
    clearInterval(activeDocumentPollTimer);
    activeDocumentPollTimer = null;
  }
}

interface WorkstationState {
  document: DocumentMeta | null;
  activePageNumber: number;
  zoom: number; // percentage, e.g. 100, 125
  rotation: number; // 0, 90, 180, 270
  searchQuery: string;
  exactOnly: boolean;
  searchResponse: SearchResponse;
  activeHitIndex: number;
  selectedPages: number[];
  warningDrawerOpen: boolean;
  exportModalOpen: boolean;
  indexingModalOpen: boolean;
  aboutModalOpen: boolean;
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
  setExportMarkupStyle: (style: MarkupStyle) => void;
  setExportMarkupScope: (scope: 'ALL_HITS' | 'VERIFIED_ONLY') => void;
  toggleHitExclusionForExport: (hitIndex: number) => void;
  includeAllHitsForExport: (targetIndices?: number[]) => void;
  excludeAllHitsForExport: (targetIndices?: number[]) => void;

  // Visual Orientation Confirmation
  pendingUploadFile: File | null;
  isOrientationModalOpen: boolean;
  setPendingUploadFile: (file: File | null) => void;
  confirmUploadWithOrientation: (orientation: number, isEngineeringDrawing: boolean) => Promise<void>;
  cancelPendingUpload: () => void;

  // Actions
  loadDocumentById: (docId: string) => Promise<void>;
  setActivePage: (page: number) => void;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
  rotateClockwise: () => void;
  setSearchQuery: (query: string) => void;
  clearSearch: () => void;
  toggleExactOnly: () => void;
  toggleHighlights: () => void;
  setShowHighlights: (show: boolean) => void;
  runSearch: () => Promise<void>;
  uploadFile: (file: File, options?: UploadOptions) => Promise<void>;
  setActiveHit: (index: number) => void;
  jumpToNextHit: () => void;
  jumpToPrevHit: () => void;
  togglePageSelection: (page: number) => void;
  removeSelectedPage: (page: number) => void;
  clearSelection: () => void;
  reorderSelectedPages: (startIndex: number, endIndex: number) => void;
  moveSelectedPage: (index: number, direction: 'up' | 'down') => void;
  sortSelectedPages: (direction?: 'asc' | 'desc') => void;
  reverseSelectedPages: () => void;
  setSelectedPages: (pages: number[]) => void;
  triggerExport: (overrideOptions?: { reason?: string; authorizedBy?: string }) => Promise<void>;
  setWarningDrawer: (open: boolean) => void;
  setExportModal: (open: boolean) => void;
  setIndexingModal: (open: boolean) => void;
  setAboutModal: (open: boolean) => void;
  resetDocument: () => void;
  offloadActiveDocument: (purgeVault?: boolean) => Promise<void>;
  cancelIndexing: () => Promise<void>;
}


export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  document: null,
  activePageNumber: 1,
  zoom: 100,
  rotation: 0,
  searchQuery: '',
  exactOnly: false,
  showHighlights: true,
  searchResponse: EMPTY_SEARCH_RESPONSE,
  activeHitIndex: -1,
  selectedPages: [],
  warningDrawerOpen: false,
  exportModalOpen: false,
  indexingModalOpen: false,
  aboutModalOpen: false,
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
  setExportMarkupStyle: (style) => set({ exportMarkupStyle: style }),
  setExportMarkupScope: (scope) => set({ exportMarkupScope: scope }),
  toggleHitExclusionForExport: (hitIndex) =>
    set((state) => {
      const exists = state.excludedHitIndicesForExport.includes(hitIndex);
      return {
        excludedHitIndicesForExport: exists
          ? state.excludedHitIndicesForExport.filter((idx) => idx !== hitIndex)
          : [...state.excludedHitIndicesForExport, hitIndex],
      };
    }),
  includeAllHitsForExport: (targetIndices?: number[]) =>
    set((state) => {
      if (!targetIndices) {
        return { excludedHitIndicesForExport: [] };
      }
      return {
        excludedHitIndicesForExport: state.excludedHitIndicesForExport.filter(
          (idx) => !targetIndices.includes(idx)
        ),
      };
    }),
  excludeAllHitsForExport: (targetIndices?: number[]) =>
    set((state) => {
      if (!targetIndices) {
        return {
          excludedHitIndicesForExport: state.searchResponse.hits.map((_, i) => i),
        };
      }
      return {
        excludedHitIndicesForExport: Array.from(
          new Set([...state.excludedHitIndicesForExport, ...targetIndices])
        ),
      };
    }),

  loadDocumentById: async (docId: string) => {
    clearActiveDocumentPoll();
    try {
      const doc = await getDocument(docId);
      const isExtracting = doc.status === 'EXTRACTING' || doc.status === 'INVENTORYING' || doc.status === 'VALIDATING';
      const pagesIndexed = (doc.pages || []).filter((p: any) => p.status === 'INDEXED').length;
      const initialPct = doc.total_pages > 0 ? Math.min(99, Math.round((pagesIndexed / doc.total_pages) * 100)) : 50;

      set({
        document: doc,
        activePageNumber: 1,
        selectedPages: [],
        uploadProgress: isExtracting ? initialPct : 100,
        uploadStage: isExtracting ? `INDEXING PAGES (${pagesIndexed}/${doc.total_pages})` : 'INDEXED',
        isBackgroundIndexing: isExtracting,
        uploadError: null,
      });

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
            const updated = await getDocument(docId);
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
                await get().runSearch();
              }
            }
          } catch (_) {
            clearActiveDocumentPoll();
          }
        }, 800);
      } else {
        if (get().searchQuery.trim()) {
          await get().runSearch();
        }
      }
    } catch (err: any) {
      clearActiveDocumentPoll();
      console.warn(`Failed to auto-restore document ${docId}:`, err);

      if (typeof window !== 'undefined') {
        localStorage.removeItem('pdfpack_active_doc_id');
      }
    }
  },

  setActivePage: (page) => set({ activePageNumber: page }),

  setZoom: (updater) =>
    set((state) => {
      const nextZoom = typeof updater === 'function' ? updater(state.zoom) : updater;
      return { zoom: Math.max(25, Math.min(500, Math.round(nextZoom))) };
    }),

  rotateClockwise: () =>
    set((state) => ({
      rotation: (state.rotation + 90) % 360,
    })),

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  clearSearch: () => {
    set({
      searchQuery: '',
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
    });
  },

  toggleExactOnly: () => {
    set((state) => ({ exactOnly: !state.exactOnly }));
    get().runSearch();
  },

  toggleHighlights: () => {
    set((state) => ({ showHighlights: !state.showHighlights }));
  },

  setShowHighlights: (show) => {
    set({ showHighlights: show });
  },


  runSearch: async () => {
    const { document, searchQuery, exactOnly } = get();
    if (!document || !searchQuery.trim()) {
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
      });
      return;
    }

    const modes: MatchTier[] = exactOnly
      ? ['EXACT_NATIVE', 'EXACT_OCR']
      : ['EXACT_NATIVE', 'EXACT_OCR', 'NORMALIZED_VARIANT', 'OCR_CONFUSION'];

    try {
      const res = await searchDocument(document.document_id, searchQuery, modes, false);
      set({
        searchResponse: res,
        activeHitIndex: res.hits.length > 0 ? 0 : -1,
        activePageNumber: res.hits.length > 0 ? res.hits[0].page_number : get().activePageNumber,
      });
    } catch (err) {
      console.error('Search query failed:', err);
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
      });
    }
  },

  setPendingUploadFile: (file: File | null) => {
    set({ pendingUploadFile: file, isOrientationModalOpen: !!file });
  },

  confirmUploadWithOrientation: async (orientation: number, isEngineeringDrawing: boolean) => {
    const file = get().pendingUploadFile;
    if (!file) return;
    set({ pendingUploadFile: null, isOrientationModalOpen: false });
    await get().uploadFile(file, { orientation, isEngineeringDrawing });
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
        selectedPages: get().selectedPages || [],
        isUploading: false,
        isBackgroundIndexing: false,
        uploadProgress: 100,
        uploadStage: 'READY_FOR_SEARCH',
        uploadDetails: null,
        uploadError: null,
      });

      if (typeof window !== 'undefined') {
        localStorage.setItem('pdfpack_active_doc_id', newDoc.document_id);
        const url = new URL(window.location.href);
        url.searchParams.set('documentId', newDoc.document_id);
        window.history.replaceState({}, '', url.toString());
      }

      if (get().searchQuery.trim()) {
        await get().runSearch();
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

  setActiveHit: (index) => {
    const { searchResponse } = get();
    if (index >= 0 && index < searchResponse.hits.length) {
      const hit = searchResponse.hits[index];
      set({
        activeHitIndex: index,
        activePageNumber: hit.page_number,
      });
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

  togglePageSelection: (page) =>
    set((state) => {
      const exists = state.selectedPages.includes(page);
      return {
        selectedPages: exists
          ? state.selectedPages.filter((p) => p !== page)
          : [...state.selectedPages, page],
      };
    }),

  removeSelectedPage: (page) =>
    set((state) => ({
      selectedPages: state.selectedPages.filter((p) => p !== page),
    })),

  clearSelection: () => set({ selectedPages: [] }),

  reorderSelectedPages: (startIndex: number, endIndex: number) =>
    set((state) => {
      if (
        startIndex < 0 ||
        startIndex >= state.selectedPages.length ||
        endIndex < 0 ||
        endIndex >= state.selectedPages.length ||
        startIndex === endIndex
      ) {
        return state;
      }
      const updated = [...state.selectedPages];
      const [movedItem] = updated.splice(startIndex, 1);
      updated.splice(endIndex, 0, movedItem);
      return { selectedPages: updated };
    }),

  moveSelectedPage: (index: number, direction: 'up' | 'down') =>
    set((state) => {
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= state.selectedPages.length) {
        return state;
      }
      const updated = [...state.selectedPages];
      const temp = updated[index];
      updated[index] = updated[targetIndex];
      updated[targetIndex] = temp;
      return { selectedPages: updated };
    }),

  sortSelectedPages: (direction = 'asc') =>
    set((state) => {
      const sorted = [...state.selectedPages].sort((a, b) =>
        direction === 'asc' ? a - b : b - a
      );
      return { selectedPages: sorted };
    }),

  reverseSelectedPages: () =>
    set((state) => ({
      selectedPages: [...state.selectedPages].reverse(),
    })),

  setSelectedPages: (pages: number[]) => set({ selectedPages: pages }),

  triggerExport: async (overrideOptions?: { reason?: string; authorizedBy?: string }) => {
    const {
      document,
      selectedPages,
      exportMarkupStyle,
      exportMarkupScope,
      searchResponse,
      excludedHitIndicesForExport,
    } = get();
    if (!document || selectedPages.length === 0) return;

    // Filter hits matching selected pages, scope and exclusions
    let hitsToExport: SearchHit[] | undefined = undefined;
    if (exportMarkupStyle !== 'NONE' && searchResponse?.hits?.length) {
      hitsToExport = searchResponse.hits.filter((hit, index) => {
        if (!selectedPages.includes(hit.page_number)) return false;
        if (excludedHitIndicesForExport.includes(index)) return false;
        if (exportMarkupScope === 'VERIFIED_ONLY') {
          return hit.verification_status === 'ACCEPTED' || hit.requires_verification === false;
        }
        return true;
      });
    }

    set({ isExporting: true });
    try {
      const res = await exportWorkPack(document.document_id, selectedPages, {
        insertManifestCover: true,
        allowDuplicates: false,
        overrideUnindexedWarning: Boolean(overrideOptions?.reason),
        overrideReason: overrideOptions?.reason,
        authorizedBy: overrideOptions?.authorizedBy,
        markupStyle: exportMarkupStyle,
        highlightHits: hitsToExport,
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
  setIndexingModal: (open) => set({ indexingModalOpen: open }),
  setAboutModal: (open) => set({ aboutModalOpen: open }),
  resetDocument: () => {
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
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
      exportResult: null,
      uploadError: null,
      isUploading: false,
      isBackgroundIndexing: false,
      uploadProgress: 0,
      uploadStage: '',
      uploadDetails: null,
      indexingModalOpen: false,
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
    } catch (err) {
      console.warn('Offload error:', err);
    } finally {
      get().resetDocument();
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

}));
