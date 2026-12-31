import type { StateCreator } from 'zustand';
import {
  EMPTY_SEARCH_RESPONSE,
  UploadOptions,
  abortActivePipeline,
  cancelDocument,
  checkDocumentHash,
  getDocument,
  getDocumentFeatureFlags,
  offloadDocument,
  triggerDocumentIndexing,
  uploadDocument,
  uploadDocumentAsCopy,
} from '../../lib/api';
import { getErrorMessage } from '../../lib/format';
import { computeFileSha256 } from '../../lib/hashFile';
import { invalidateDocumentThumbnails } from '../../lib/thumbnailCache';
import {
  buildWorkpackSyncState,
  deriveSelectedPagesForDoc,
  removeDocSheetsFromList,
} from '../selectionHelpers';
import {
  deleteDocumentRotationEntries,
  getInitialDocumentRotations,
  getInitialPreviewDpi,
  normalizePageOrientations,
  normalizeRotationAngle,
  persistDocumentRotations,
  persistWorkpackSheets,
  resolveDocumentRotation,
  resolveHitIndexForDocPage,
  sameDocId,
  setDocumentRotationEntry,
} from '../workstationHelpers';
import type { WorkstationState } from '../workstationTypes';
import { clearActiveDocumentPoll, storeRuntime } from './storeRuntime';

export type DocumentAndUploadSlice = Pick<
  WorkstationState,
  | 'document'
  | 'isDocumentLoading'
  | 'isInitialDocResolved'
  | 'activePageNumber'
  | 'zoom'
  | 'rotation'
  | 'pageOrientations'
  | 'documentRotations'
  | 'previewDpi'
  | 'pendingUploadFile'
  | 'isOrientationModalOpen'
  | 'duplicateUploadPrompt'
  | 'highlightedVaultDocId'
  | 'isUploading'
  | 'uploadProgress'
  | 'uploadStage'
  | 'uploadError'
  | 'uploadDetails'
  | 'isBackgroundIndexing'
  | 'loadDocumentById'
  | 'setInitialDocResolved'
  | 'setActivePage'
  | 'setZoom'
  | 'setPreviewDpi'
  | 'rotateClockwise'
  | 'setPendingUploadFile'
  | 'setHighlightedVaultDocId'
  | 'confirmUploadWithOrientation'
  | 'startIndexingForDocument'
  | 'cancelPendingUpload'
  | 'cancelDuplicatePrompt'
  | 'resolveDuplicateOpenExisting'
  | 'resolveDuplicateUploadAsCopy'
  | 'uploadFile'
  | 'switchDocumentAndPage'
  | 'resetDocument'
  | 'offloadActiveDocument'
  | 'cancelIndexing'
>;

function startDocumentIndexingPoll(
  docId: string,
  set: Parameters<StateCreator<WorkstationState>>[0],
  get: Parameters<StateCreator<WorkstationState>>[1],
  checkActiveDocMatch: boolean
) {
  clearActiveDocumentPoll();
  storeRuntime.activeDocumentPollTimer = setInterval(async () => {
    try {
      if (checkActiveDocMatch && get().document?.document_id !== docId) {
        clearActiveDocumentPoll();
        return;
      }
      const updated = await getDocument(docId);
      if (checkActiveDocMatch && get().document?.document_id !== docId) {
        clearActiveDocumentPoll();
        return;
      }
      const stillBusy =
        updated.status === 'EXTRACTING' ||
        updated.status === 'INVENTORYING' ||
        updated.status === 'VALIDATING';
      const donePages = (updated.pages || []).filter((p) => p.status === 'INDEXED').length;
      const pct =
        updated.total_pages > 0
          ? Math.min(99, Math.round((donePages / updated.total_pages) * 100))
          : 50;

      set({
        document: updated,
        uploadProgress: pct,
        uploadStage: stillBusy
          ? `INDEXING PAGES (${donePages}/${updated.total_pages})`
          : 'INDEXED',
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
}

let highlightClearTimer: ReturnType<typeof setTimeout> | null = null;

export const createDocumentAndUploadSlice: StateCreator<
  WorkstationState,
  [],
  [],
  DocumentAndUploadSlice
> = (set, get) => ({
  document: null,
  isDocumentLoading: false,
  isInitialDocResolved: false,
  activePageNumber: 1,
  zoom: 100,
  rotation: 0,
  pageOrientations: {},
  documentRotations: getInitialDocumentRotations(),
  previewDpi: getInitialPreviewDpi(),
  pendingUploadFile: null,
  isOrientationModalOpen: false,
  duplicateUploadPrompt: null,
  highlightedVaultDocId: null,
  isUploading: false,
  uploadProgress: 0,
  uploadStage: '',
  uploadError: null,
  uploadDetails: null,
  isBackgroundIndexing: false,

  setInitialDocResolved: (resolved: boolean) => set({ isInitialDocResolved: resolved }),

  loadDocumentById: async (
    docId: string,
    options?: { initialPage?: number; preserveSearch?: boolean }
  ) => {
    const requestId = ++storeRuntime.activeDocumentLoadRequestId;
    clearActiveDocumentPoll();
    set({ isDocumentLoading: true, isInitialDocResolved: true });
    try {
      const doc = await getDocument(docId);
      if (requestId !== storeRuntime.activeDocumentLoadRequestId) return;

      const isExtracting =
        doc.status === 'EXTRACTING' ||
        doc.status === 'INVENTORYING' ||
        doc.status === 'VALIDATING';
      const pagesIndexed = (doc.pages || []).filter((p) => p.status === 'INDEXED').length;
      const initialPct =
        doc.total_pages > 0
          ? Math.min(99, Math.round((pagesIndexed / doc.total_pages) * 100))
          : 50;

      const stateBefore = get();
      const targetPage = options?.initialPage ?? 1;
      const matchingPages = deriveSelectedPagesForDoc(stateBefore.workpackSheets, docId);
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
        isDocumentLoading: false,
        isInitialDocResolved: true,
        activePageNumber: targetPage,
        rotation: savedRotation.rotation,
        pageOrientations: savedRotation.pageOrientations,
        activeHitIndex: nextActiveHitIndex,
        selectedPages: matchingPages,
        uploadProgress: isExtracting ? initialPct : 100,
        uploadStage: isExtracting
          ? `INDEXING PAGES (${pagesIndexed}/${doc.total_pages})`
          : 'INDEXED',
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
        startDocumentIndexingPoll(docId, set, get, true);
      } else if (
        !options?.preserveSearch &&
        get().searchScope === 'ACTIVE_DOC' &&
        get().searchQuery.trim()
      ) {
        await get().runSearch();
      }
    } catch (err: unknown) {
      if (requestId !== storeRuntime.activeDocumentLoadRequestId) return;
      clearActiveDocumentPoll();
      set({ isDocumentLoading: false, isInitialDocResolved: true });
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
      startDocumentIndexingPoll(doc.document_id, set, get, false);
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

  setHighlightedVaultDocId: (docId: string | null) => {
    if (highlightClearTimer) {
      clearTimeout(highlightClearTimer);
      highlightClearTimer = null;
    }
    set({ highlightedVaultDocId: docId });
    if (docId) {
      highlightClearTimer = setTimeout(() => {
        highlightClearTimer = null;
        if (get().highlightedVaultDocId === docId) {
          set({ highlightedVaultDocId: null });
        }
      }, 2800);
    }
  },

  resolveDuplicateOpenExisting: async () => {
    const prompt = get().duplicateUploadPrompt;
    if (!prompt) return;
    const existingId = prompt.existing.document_id;
    set({
      duplicateUploadPrompt: null,
      isUploading: false,
      uploadProgress: 100,
      uploadStage: 'READY_FOR_SEARCH',
      uploadDetails: null,
      uploadError: null,
    });
    if (get().isVaultPaneCollapsed) {
      get().expandSidePane('vault');
    }
    get().setHighlightedVaultDocId(existingId);
    await get().loadDocumentById(existingId);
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

    const copied = await uploadDocumentAsCopy(sha256, file.name, file.size, options);
    if (!copied) {
      await get().uploadFile(file, { ...options, skipHashPrecheck: true });
      return;
    }

    const isStillIndexing =
      copied.status === 'VALIDATING' ||
      copied.status === 'INVENTORYING' ||
      copied.status === 'EXTRACTING' ||
      copied.status === 'CREATED';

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
      selectedPages: deriveSelectedPagesForDoc(get().workpackSheets, copied.document_id),
      isUploading: false,
      isBackgroundIndexing: isStillIndexing,
      uploadProgress: isStillIndexing ? 25 : 100,
      uploadStage: isStillIndexing ? 'INDEXING_IN_BACKGROUND' : 'READY_FOR_SEARCH',
      uploadDetails: null,
      uploadError: null,
    });
    get().setHighlightedVaultDocId(copied.document_id);
    get().refreshVaultDocuments();
    get().refreshVaultStats();
    if (typeof window !== 'undefined') {
      localStorage.setItem('pdfpack_active_doc_id', copied.document_id);
      const url = new URL(window.location.href);
      url.searchParams.set('documentId', copied.document_id);
      window.history.replaceState({}, '', url.toString());
    }
    if (isStillIndexing) {
      startDocumentIndexingPoll(copied.document_id, set, get, true);
    } else if (get().searchQuery.trim()) {
      await get().runSearch(undefined, {
        preserveActiveHit: get().searchScope === 'ALL_VAULT',
      });
    }
  },

  uploadFile: async (file: File, options?: UploadOptions) => {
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

    if (!options) {
      set({
        pendingUploadFile: file,
        isOrientationModalOpen: true,
        uploadError: null,
      });
      return;
    }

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
        selectedPages: deriveSelectedPagesForDoc(get().workpackSheets, newDoc.document_id),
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

  switchDocumentAndPage: async (documentId: string, pageNumber: number) => {
    const state = get();
    const nextHitIndex = resolveHitIndexForDocPage(
      state.searchResponse.hits,
      state.activeHitIndex,
      documentId,
      pageNumber
    );

    if (sameDocId(state.document?.document_id, documentId)) {
      storeRuntime.activeDocumentLoadRequestId++;
      if (state.activePageNumber !== pageNumber || state.activeHitIndex !== nextHitIndex) {
        set({
          activePageNumber: pageNumber,
          activeHitIndex: nextHitIndex,
        });
      }
      return;
    }

    const hasCrossDocHits = state.searchResponse.hits.some(
      (h) => h.document_id && !sameDocId(h.document_id, documentId)
    );
    const preserveSearch = state.searchScope === 'ALL_VAULT' || hasCrossDocHits;

    if (preserveSearch && state.activeHitIndex !== nextHitIndex) {
      set({ activeHitIndex: nextHitIndex });
    }

    await get().loadDocumentById(documentId, {
      initialPage: pageNumber,
      preserveSearch,
    });
  },

  resetDocument: () => {
    storeRuntime.activeDocumentLoadRequestId++;
    storeRuntime.activeSearchRequestId++;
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
      isDocumentLoading: false,
      isInitialDocResolved: true,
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
    });
  },

  offloadActiveDocument: async (purgeVault: boolean = false) => {
    const doc = get().document;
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
        invalidateDocumentThumbnails(doc.document_id);
        const synced = buildWorkpackSyncState(
          removeDocSheetsFromList(get().workpackSheets, [doc.document_id]),
          undefined
        );
        const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, [
          doc.document_id,
        ]);
        persistWorkpackSheets(synced.workpackSheets);
        persistDocumentRotations(remainingRotations);
        set({ ...synced, documentRotations: remainingRotations });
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
});
