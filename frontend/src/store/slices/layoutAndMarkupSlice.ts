import type { StateCreator } from 'zustand';
import { DEFAULT_COVER_PAGE_CONFIG } from '../../types';
import {
  PANE_LAYOUT_STORAGE_KEY,
  applyAnnotationColorChange,
  buildExcludedIndicesFromMarkups,
  getInitialAttachedMarkups,
  makeAttachedMarkupId,
  persistAttachedMarkups,
  persistPaneLayout,
  sameDocId,
  toAttachedMarkupRecord,
} from '../workstationHelpers';
import { dismissTutorialVersion } from '../../lib/tutorialStorage';
import type { AttachedMarkupRecord } from '../../types';
import type { PaneLayoutState, WorkstationState } from '../workstationTypes';

export type LayoutAndMarkupSlice = Pick<
  WorkstationState,
  | 'warningDrawerOpen'
  | 'exportCoverageHazards'
  | 'exportBlockedMessage'
  | 'exportModalOpen'
  | 'indexingModalOpen'
  | 'aboutModalOpen'
  | 'dataPrivacyModalOpen'
  | 'tutorialModalOpen'
  | 'tutorialInitialStep'
  | 'tutorialOpenSeq'
  | 'searchTipsModalOpen'
  | 'searchTipsOpenSeq'
  | 'coverPageModalOpen'
  | 'isVaultPaneCollapsed'
  | 'isThumbnailRailCollapsed'
  | 'isEvidenceMatrixCollapsed'
  | 'isWorkPackManifestCollapsed'
  | 'exportMarkupStyle'
  | 'exportMarkupScope'
  | 'excludedHitIndicesForExport'
  | 'attachedMarkups'
  | 'setExportMarkupStyle'
  | 'setExportMarkupScope'
  | 'manualAnnotations'
  | 'selectedAnnotationId'
  | 'canvasTool'
  | 'activeAnnotationColor'
  | 'activeAnnotationStyle'
  | 'showManualMarkups'
  | 'setCanvasTool'
  | 'setSelectedAnnotationId'
  | 'setActiveAnnotationColor'
  | 'setActiveAnnotationStyle'
  | 'setShowManualMarkups'
  | 'toggleManualMarkups'
  | 'addManualAnnotation'
  | 'updateManualAnnotation'
  | 'deleteManualAnnotation'
  | 'clearManualAnnotations'
  | 'coverPageConfig'
  | 'setCoverPageConfig'
  | 'resetCoverPageConfig'
  | 'setCoverPageModal'
  | 'setAuditTableSort'
  | 'setAuditTableRowMode'
  | 'toggleVaultPane'
  | 'toggleThumbnailRail'
  | 'toggleEvidenceMatrix'
  | 'toggleWorkPackManifest'
  | 'expandSidePane'
  | 'toggleAllSidePanes'
  | 'hydratePaneLayout'
  | 'toggleHitExclusionForExport'
  | 'removeAttachedMarkup'
  | 'clearAttachedMarkupsForSheet'
  | 'markHitVerified'
  | 'includeAllHitsForExport'
  | 'excludeAllHitsForExport'
  | 'setWarningDrawer'
  | 'setExportModal'
  | 'setIndexingModal'
  | 'setAboutModal'
  | 'setDataPrivacyModal'
  | 'setTutorialModal'
  | 'setSearchTipsModal'
>;

function computeExpandedPaneState(
  state: PaneLayoutState,
  target: 'vault' | 'pages' | 'matches' | 'workpack'
): PaneLayoutState {
  let nextVault = state.isVaultPaneCollapsed;
  let nextThumb = state.isThumbnailRailCollapsed;
  let nextMatches = state.isEvidenceMatrixCollapsed;
  let nextWorkPack = state.isWorkPackManifestCollapsed;

  if (target === 'vault') {
    nextVault = false;
    nextThumb = true;
    if (!nextMatches && !nextWorkPack) nextWorkPack = true;
  } else if (target === 'pages') {
    nextThumb = false;
    nextVault = true;
    if (!nextMatches && !nextWorkPack) nextWorkPack = true;
  } else if (target === 'matches') {
    nextMatches = false;
    nextWorkPack = true;
    if (!nextVault && !nextThumb) nextVault = true;
  } else if (target === 'workpack') {
    nextWorkPack = false;
    nextMatches = true;
    if (!nextVault && !nextThumb) nextVault = true;
  }

  return {
    isVaultPaneCollapsed: nextVault,
    isThumbnailRailCollapsed: nextThumb,
    isEvidenceMatrixCollapsed: nextMatches,
    isWorkPackManifestCollapsed: nextWorkPack,
  };
}

export const createLayoutAndMarkupSlice: StateCreator<
  WorkstationState,
  [],
  [],
  LayoutAndMarkupSlice
> = (set, get) => ({
  warningDrawerOpen: false,
  exportCoverageHazards: [],
  exportBlockedMessage: null,
  exportModalOpen: false,
  indexingModalOpen: false,
  aboutModalOpen: false,
  dataPrivacyModalOpen: false,
  tutorialModalOpen: false,
  tutorialInitialStep: 0,
  tutorialOpenSeq: 0,
  searchTipsModalOpen: false,
  searchTipsOpenSeq: 0,
  coverPageModalOpen: false,
  isVaultPaneCollapsed: false,
  isThumbnailRailCollapsed: true,
  isEvidenceMatrixCollapsed: true,
  isWorkPackManifestCollapsed: true,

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
      const next = applyAnnotationColorChange(
        color,
        state.manualAnnotations,
        state.selectedAnnotationId,
        state.attachedMarkups
      );
      if (state.attachedMarkups.length > 0) {
        persistAttachedMarkups(next.attachedMarkups);
      }
      return next;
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

  coverPageConfig: DEFAULT_COVER_PAGE_CONFIG,
  setCoverPageConfig: (config) => set({ coverPageConfig: config }),
  resetCoverPageConfig: () => set({ coverPageConfig: DEFAULT_COVER_PAGE_CONFIG }),
  setCoverPageModal: (open) => set({ coverPageModalOpen: open }),
  setAuditTableSort: (sortBy, order = 'asc') =>
    set((state) => ({
      coverPageConfig: {
        ...state.coverPageConfig,
        audit_table_sort_by: sortBy,
        audit_table_sort_order: order,
      },
    })),
  setAuditTableRowMode: (mode) =>
    set((state) => ({
      coverPageConfig: {
        ...state.coverPageConfig,
        audit_table_row_mode: mode,
      },
    })),

  expandSidePane: (pane) =>
    set((state) => {
      if (pane === 'vault') {
        get().refreshVaultDocuments();
        get().refreshVaultStats();
      }
      const next = computeExpandedPaneState(state, pane);
      if (
        next.isVaultPaneCollapsed === state.isVaultPaneCollapsed &&
        next.isThumbnailRailCollapsed === state.isThumbnailRailCollapsed &&
        next.isEvidenceMatrixCollapsed === state.isEvidenceMatrixCollapsed &&
        next.isWorkPackManifestCollapsed === state.isWorkPackManifestCollapsed
      ) {
        return state;
      }
      persistPaneLayout(next);
      return next;
    }),

  toggleVaultPane: () =>
    set((state) => {
      const nextCollapsed = !state.isVaultPaneCollapsed;
      if (!nextCollapsed) {
        get().refreshVaultDocuments();
        get().refreshVaultStats();
      }
      const next = nextCollapsed
        ? {
            isVaultPaneCollapsed: true,
            isThumbnailRailCollapsed: state.isThumbnailRailCollapsed,
            isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
            isWorkPackManifestCollapsed: state.isWorkPackManifestCollapsed,
          }
        : computeExpandedPaneState(state, 'vault');
      persistPaneLayout(next);
      return next;
    }),

  toggleThumbnailRail: () =>
    set((state) => {
      const nextCollapsed = !state.isThumbnailRailCollapsed;
      const next = nextCollapsed
        ? {
            isVaultPaneCollapsed: state.isVaultPaneCollapsed,
            isThumbnailRailCollapsed: true,
            isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
            isWorkPackManifestCollapsed: state.isWorkPackManifestCollapsed,
          }
        : computeExpandedPaneState(state, 'pages');
      persistPaneLayout(next);
      return next;
    }),

  toggleEvidenceMatrix: () =>
    set((state) => {
      const nextCollapsed = !state.isEvidenceMatrixCollapsed;
      const next = nextCollapsed
        ? {
            isVaultPaneCollapsed: state.isVaultPaneCollapsed,
            isThumbnailRailCollapsed: state.isThumbnailRailCollapsed,
            isEvidenceMatrixCollapsed: true,
            isWorkPackManifestCollapsed: state.isWorkPackManifestCollapsed,
          }
        : computeExpandedPaneState(state, 'matches');
      persistPaneLayout(next);
      return next;
    }),

  toggleWorkPackManifest: () =>
    set((state) => {
      const nextCollapsed = !state.isWorkPackManifestCollapsed;
      const next = nextCollapsed
        ? {
            isVaultPaneCollapsed: state.isVaultPaneCollapsed,
            isThumbnailRailCollapsed: state.isThumbnailRailCollapsed,
            isEvidenceMatrixCollapsed: state.isEvidenceMatrixCollapsed,
            isWorkPackManifestCollapsed: true,
          }
        : computeExpandedPaneState(state, 'workpack');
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
              state.lastSearchQuery || state.searchQuery,
              state.activeAnnotationColor
            ),
          ];
          persistAttachedMarkups(nextMarkups);
        }
      } else {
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
      const indices = targetIndices ?? state.searchResponse.hits.map((_, i) => i);
      const existingIds = new Set(state.attachedMarkups.map((m) => m.id));
      const additions: AttachedMarkupRecord[] = [];

      for (const idx of indices) {
        const hit = state.searchResponse.hits[idx];
        if (!hit) continue;
        const docId = hit.document_id || state.document?.document_id;
        if (!docId) continue;
        const rec = toAttachedMarkupRecord(
          hit,
          docId,
          hit.filename ||
            (sameDocId(docId, state.document?.document_id)
              ? state.document?.filename
              : state.vaultDocuments.find((d) => sameDocId(d.document_id, docId))?.filename),
          style,
          state.lastSearchQuery || state.searchQuery,
          state.activeAnnotationColor
        );
        if (!existingIds.has(rec.id)) {
          existingIds.add(rec.id);
          additions.push(rec);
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
      const indices = targetIndices ?? state.searchResponse.hits.map((_, i) => i);
      const idsToRemove = new Set<string>();
      for (const idx of indices) {
        const hit = state.searchResponse.hits[idx];
        if (!hit) continue;
        const docId = hit.document_id || state.document?.document_id;
        if (!docId) continue;
        idsToRemove.add(
          toAttachedMarkupRecord(hit, docId, undefined, style, '').id
        );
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

  setWarningDrawer: (open) =>
    set(
      open
        ? { warningDrawerOpen: true }
        : { warningDrawerOpen: false, exportCoverageHazards: [], exportBlockedMessage: null }
    ),
  setExportModal: (open) => set({ exportModalOpen: open }),
  setIndexingModal: (open) => set({ indexingModalOpen: open }),
  setAboutModal: (open) => set({ aboutModalOpen: open }),
  setDataPrivacyModal: (open) => set({ dataPrivacyModalOpen: open }),
  setTutorialModal: (open, step) => {
    if (!open && get().tutorialModalOpen) {
      dismissTutorialVersion();
    }
    set((state) => {
      if (open) {
        const nextStep = typeof step === 'number' ? step : state.tutorialInitialStep;
        const unchanged =
          state.tutorialModalOpen && nextStep === state.tutorialInitialStep;
        return {
          tutorialModalOpen: true,
          tutorialInitialStep: nextStep,
          tutorialOpenSeq: unchanged ? state.tutorialOpenSeq : state.tutorialOpenSeq + 1,
        };
      }
      return {
        tutorialModalOpen: false,
      };
    });
  },
  setSearchTipsModal: (open) => {
    set((state) => {
      if (open) {
        return {
          searchTipsModalOpen: true,
          searchTipsOpenSeq: state.searchTipsModalOpen
            ? state.searchTipsOpenSeq
            : state.searchTipsOpenSeq + 1,
        };
      }
      return {
        searchTipsModalOpen: false,
      };
    });
  },
});
