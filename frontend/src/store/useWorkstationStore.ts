import { create } from 'zustand';
import type {
  BatchItemStatus,
  BatchUploadItem,
  BatchUploadState,
  WorkstationState,
} from './workstationTypes';
import { createLayoutAndMarkupSlice } from './slices/layoutAndMarkupSlice';
import { createSearchSlice } from './slices/searchSlice';
import { createDocumentAndUploadSlice } from './slices/documentAndUploadSlice';
import { createWorkpackAndExportSlice } from './slices/workpackAndExportSlice';
import { createVaultAndBatchSlice } from './slices/vaultAndBatchSlice';

export type { BatchItemStatus, BatchUploadItem, BatchUploadState };

export const useWorkstationStore = create<WorkstationState>()((...a) => ({
  ...createLayoutAndMarkupSlice(...a),
  ...createSearchSlice(...a),
  ...createDocumentAndUploadSlice(...a),
  ...createWorkpackAndExportSlice(...a),
  ...createVaultAndBatchSlice(...a),
}));
