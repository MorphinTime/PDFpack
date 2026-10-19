import { create } from 'zustand';
import {
  DocumentMeta,
  SearchResponse,
  ExportResponse,
  MatchTier,
  SearchHit,
} from '../types';
import {
  EMPTY_SEARCH_RESPONSE,
  searchDocument,
  exportWorkPack,
  uploadDocument,
  getDocument,
} from '../lib/api';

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
  exportResult: ExportResponse | null;
  isExporting: boolean;
  isUploading: boolean;
  uploadProgress: number;
  uploadStage: string;
  uploadError: string | null;

  // Actions
  loadDocumentById: (docId: string) => Promise<void>;
  setActivePage: (page: number) => void;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
  rotateClockwise: () => void;
  setSearchQuery: (query: string) => void;
  toggleExactOnly: () => void;
  runSearch: () => Promise<void>;
  uploadFile: (file: File) => Promise<void>;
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
  triggerExport: () => Promise<void>;
  setWarningDrawer: (open: boolean) => void;
  setExportModal: (open: boolean) => void;
  resetDocument: () => void;
}

export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  document: null,
  activePageNumber: 1,
  zoom: 100,
  rotation: 0,
  searchQuery: '',
  exactOnly: false,
  searchResponse: EMPTY_SEARCH_RESPONSE,
  activeHitIndex: -1,
  selectedPages: [],
  warningDrawerOpen: false,
  exportModalOpen: false,
  exportResult: null,
  isExporting: false,
  isUploading: false,
  uploadProgress: 0,
  uploadStage: '',
  uploadError: null,

  loadDocumentById: async (docId: string) => {
    try {
      const doc = await getDocument(docId);
      set({
        document: doc,
        activePageNumber: 1,
        selectedPages: [],
        uploadProgress: 100,
        uploadStage: 'INDEXED',
        uploadError: null,
      });
      if (typeof window !== 'undefined') {
        localStorage.setItem('pdfpack_active_doc_id', docId);
        const url = new URL(window.location.href);
        url.searchParams.set('documentId', docId);
        window.history.replaceState({}, '', url.toString());
      }
      if (get().searchQuery.trim()) {
        await get().runSearch();
      }
    } catch (err: any) {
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

  toggleExactOnly: () => {
    set((state) => ({ exactOnly: !state.exactOnly }));
    get().runSearch();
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

  uploadFile: async (file: File) => {
    set({
      isUploading: true,
      uploadProgress: 5,
      uploadStage: 'TRANSMITTING',
      uploadError: null,
    });
    try {
      const newDoc = await uploadDocument(file, (percent, stage) => {
        set({ uploadProgress: percent, uploadStage: stage });
      });
      set({
        document: newDoc,
        activePageNumber: 1,
        selectedPages: [],
        isUploading: false,
        uploadProgress: 100,
        uploadStage: 'INDEXED',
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
        uploadStage: 'FAILED',
        uploadError: err?.message || 'Upload processing failed. Please verify the PDF format.',
      });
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

  triggerExport: async () => {
    const { document, selectedPages } = get();
    if (!document || selectedPages.length === 0) return;

    set({ isExporting: true });
    try {
      const res = await exportWorkPack(document.document_id, selectedPages);
      set({
        exportResult: res,
        exportModalOpen: true,
        isExporting: false,
      });
    } catch (err) {
      console.error('Work pack export failed:', err);
      set({ isExporting: false });
    }
  },

  setWarningDrawer: (open) => set({ warningDrawerOpen: open }),
  setExportModal: (open) => set({ exportModalOpen: open }),
  resetDocument: () => {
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
    });
  },
}));
