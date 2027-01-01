import type { StateCreator } from 'zustand';
import {
  EMPTY_SEARCH_RESPONSE,
  UploadCancelledError,
  abortActivePipeline,
  bulkDeleteVaultDocuments as apiBulkDeleteVaultDocuments,
  deleteDocument as apiDeleteDocument,
  emptyVault as apiEmptyVault,
  wipeAllData as apiWipeAllData,
  type WipeOptions,
  getVaultStats,
  listVaultDocuments,
  uploadDocument,
} from '../../lib/api';
import {
  clearAllThumbnails,
  invalidateDocumentThumbnails,
} from '../../lib/thumbnailCache';
import {
  buildWorkpackSyncState,
  normalizeDocId,
  reconcileWorkpackWithVault,
  removeDocSheetsFromList,
} from '../selectionHelpers';
import {
  computeBatchMetrics,
  deleteDocumentRotationEntries,
  persistAttachedMarkups,
  persistDocumentRotations,
  persistPaneLayout,
  persistWorkpackSheets,
  sameDocId,
} from '../workstationHelpers';
import type {
  BatchItemStatus,
  BatchUploadItem,
  WorkstationState,
} from '../workstationTypes';
import { clearActiveDocumentPoll, storeRuntime } from './storeRuntime';

let batchAbortRequested = false;
let batchWorkerRunning = false;
let batchQueue: { id: string; file: File }[] = [];
let batchActiveItemId: string | null = null;
let batchActiveAbortController: AbortController | null = null;
const batchCancelledItemIds = new Set<string>();

export type VaultAndBatchSlice = Pick<
  WorkstationState,
  | 'vaultDocuments'
  | 'isVaultLoading'
  | 'hasLoadedVault'
  | 'vaultModalOpen'
  | 'vaultStats'
  | 'batchUploadState'
  | 'batchModalOpen'
  | 'refreshVaultDocuments'
  | 'setVaultModal'
  | 'setBatchModal'
  | 'refreshVaultStats'
  | 'deleteVaultDocument'
  | 'bulkDeleteVaultDocuments'
  | 'emptyEntireVault'
  | 'wipeAllWorkstationData'
  | 'resetWorkstationStateAfterWipe'
  | 'cancelBatchItem'
  | 'cancelBatchUpload'
  | 'clearBatchUploadState'
  | 'batchUploadFiles'
>;

export const createVaultAndBatchSlice: StateCreator<
  WorkstationState,
  [],
  [],
  VaultAndBatchSlice
> = (set, get) => ({
  vaultDocuments: [],
  isVaultLoading: false,
  hasLoadedVault: false,
  vaultModalOpen: false,
  vaultStats: null,
  batchUploadState: null,
  batchModalOpen: false,

  refreshVaultDocuments: async () => {
    const requestId = ++storeRuntime.activeVaultLoadRequestId;
    set({ isVaultLoading: true });
    try {
      const docs = await listVaultDocuments();
      if (requestId !== storeRuntime.activeVaultLoadRequestId) return;
      const currentSheets = get().workpackSheets;
      const reconciledSheets = reconcileWorkpackWithVault(currentSheets, docs);
      if (reconciledSheets !== currentSheets) {
        const synced = buildWorkpackSyncState(reconciledSheets, get().document?.document_id);
        persistWorkpackSheets(synced.workpackSheets);
        set({
          vaultDocuments: docs,
          workpackSheets: synced.workpackSheets,
          selectedPages: synced.selectedPages,
          isVaultLoading: false,
          hasLoadedVault: true,
        });
      } else {
        set({ vaultDocuments: docs, isVaultLoading: false, hasLoadedVault: true });
      }
    } catch {
      if (requestId !== storeRuntime.activeVaultLoadRequestId) return;
      set({ isVaultLoading: false, hasLoadedVault: true });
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
      invalidateDocumentThumbnails(docId);
      if (sameDocId(get().document?.document_id, docId)) {
        get().resetDocument();
      }
      const synced = buildWorkpackSyncState(
        removeDocSheetsFromList(get().workpackSheets, [docId]),
        get().document?.document_id
      );
      const remainingMarkups = get().attachedMarkups.filter(
        (m) => !sameDocId(m.documentId, docId)
      );
      const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, [docId]);
      persistWorkpackSheets(synced.workpackSheets);
      persistAttachedMarkups(remainingMarkups);
      persistDocumentRotations(remainingRotations);
      set((state) => ({
        ...synced,
        attachedMarkups: remainingMarkups,
        documentRotations: remainingRotations,
        vaultDocuments: state.vaultDocuments.filter((d) => !sameDocId(d.document_id, docId)),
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
      docIds.forEach((id) => invalidateDocumentThumbnails(id));
      const normalizedIds = new Set(docIds.map(normalizeDocId));
      if (get().document && normalizedIds.has(normalizeDocId(get().document!.document_id))) {
        get().resetDocument();
      }
      const synced = buildWorkpackSyncState(
        removeDocSheetsFromList(get().workpackSheets, docIds),
        get().document?.document_id
      );
      const remainingMarkups = get().attachedMarkups.filter(
        (m) => !normalizedIds.has(normalizeDocId(m.documentId))
      );
      const remainingRotations = deleteDocumentRotationEntries(get().documentRotations, docIds);
      persistWorkpackSheets(synced.workpackSheets);
      persistAttachedMarkups(remainingMarkups);
      persistDocumentRotations(remainingRotations);
      set((state) => ({
        ...synced,
        attachedMarkups: remainingMarkups,
        documentRotations: remainingRotations,
        vaultDocuments: state.vaultDocuments.filter(
          (d) => !normalizedIds.has(normalizeDocId(d.document_id))
        ),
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
      clearAllThumbnails();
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
        isVaultLoading: false,
        hasLoadedVault: true,
      });
      await get().refreshVaultDocuments();
      await get().refreshVaultStats();
    } catch (err) {
      console.error('Failed to empty vault:', err);
      throw err;
    }
  },

  resetWorkstationStateAfterWipe: () => {
    abortActivePipeline();
    clearActiveDocumentPoll();
    get().cancelBatchUpload();
    clearAllThumbnails();
    storeRuntime.activeDocumentLoadRequestId++;
    storeRuntime.activeSearchRequestId++;
    set({
      document: null,
      isDocumentLoading: false,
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

  wipeAllWorkstationData: async (confirmationPhrase: string, options?: WipeOptions) => {
    abortActivePipeline();
    clearActiveDocumentPoll();
    get().cancelBatchUpload();
    const result = await apiWipeAllData(confirmationPhrase, options);
    get().resetWorkstationStateAfterWipe();
    return result;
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

        if (batchCancelledItemIds.has(itemId)) {
          continue;
        }

        const abortController = new AbortController();
        batchActiveItemId = itemId;
        batchActiveAbortController = abortController;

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

          if (batchCancelledItemIds.has(itemId) || batchAbortRequested) {
            continue;
          }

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

          get().refreshVaultDocuments();
          get().refreshVaultStats();
        } catch (err: unknown) {
          if (
            err instanceof UploadCancelledError ||
            (err instanceof Error && err.name === 'UploadCancelledError') ||
            batchCancelledItemIds.has(itemId) ||
            batchAbortRequested
          ) {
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
        const isClean =
          metrics.failedCount === 0 && metrics.skippedCount === 0 && !batchAbortRequested;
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
});
