import { create } from 'zustand';
import {
  DocumentMeta,
  SearchResponse,
  ExportResponse,
  MatchTier,
  SearchHit,
} from '../types';
import {
  INITIAL_DEMO_DOCUMENT,
  INITIAL_DEMO_SEARCH,
  searchDocument,
  exportWorkPack,
  uploadDocument,
} from '../lib/api';

interface WorkstationState {
  document: DocumentMeta;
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

  // Actions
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
  triggerExport: () => Promise<void>;
  setWarningDrawer: (open: boolean) => void;
  setExportModal: (open: boolean) => void;
}

export const useWorkstationStore = create<WorkstationState>((set, get) => ({
  document: INITIAL_DEMO_DOCUMENT,
  activePageNumber: 12, // start on first hit page
  zoom: 125,
  rotation: 0,
  searchQuery: 'PT 001A',
  exactOnly: false,
  searchResponse: INITIAL_DEMO_SEARCH,
  activeHitIndex: 0,
  selectedPages: [12, 45, 88],
  warningDrawerOpen: false,
  exportModalOpen: false,
  exportResult: null,
  isExporting: false,
  isUploading: false,
  uploadProgress: 0,
  uploadStage: '',

  setActivePage: (page) => set({ activePageNumber: page }),

  setZoom: (updater) =>
    set((state) => {
      const nextZoom = typeof updater === 'function' ? updater(state.zoom) : updater;
      return { zoom: Math.max(50, Math.min(300, nextZoom)) };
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
    const modes: MatchTier[] = exactOnly
      ? ['EXACT_NATIVE', 'EXACT_OCR']
      : ['EXACT_NATIVE', 'EXACT_OCR', 'NORMALIZED_VARIANT', 'OCR_CONFUSION'];

    const res = await searchDocument(document.document_id, searchQuery, modes, false);
    set({
      searchResponse: res,
      activeHitIndex: res.hits.length > 0 ? 0 : -1,
      activePageNumber: res.hits.length > 0 ? res.hits[0].page_number : get().activePageNumber,
    });
  },

  uploadFile: async (file: File) => {
    set({ isUploading: true, uploadProgress: 5, uploadStage: 'TRANSMITTING' });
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
      });
      await get().runSearch();
    } catch (err) {
      console.error('Document upload failed:', err);
      set({ isUploading: false, uploadStage: 'FAILED' });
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
          : [...state.selectedPages, page].sort((a, b) => a - b),
      };
    }),

  removeSelectedPage: (page) =>
    set((state) => ({
      selectedPages: state.selectedPages.filter((p) => p !== page),
    })),

  clearSelection: () => set({ selectedPages: [] }),

  triggerExport: async () => {
    const { document, selectedPages } = get();
    if (selectedPages.length === 0) return;

    set({ isExporting: true });
    try {
      const res = await exportWorkPack(document.document_id, selectedPages);
      set({
        exportResult: res,
        exportModalOpen: true,
        isExporting: false,
      });
    } catch (err) {
      console.error(err);
      set({ isExporting: false });
    }
  },

  setWarningDrawer: (open) => set({ warningDrawerOpen: open }),
  setExportModal: (open) => set({ exportModalOpen: open }),
}));
