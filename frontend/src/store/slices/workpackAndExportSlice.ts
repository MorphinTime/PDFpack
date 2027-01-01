import type { StateCreator } from 'zustand';
import {
  SearchHit,
  WorkPackSheetItem,
  inferDocumentType,
} from '../../types';
import {
  type ApiError,
  exportMultiDocumentWorkPack,
  getDocument,
} from '../../lib/api';
import {
  addAllDocSheetsToList,
  buildWorkpackSyncState,
  removeDocSheetsFromList,
  replaceDocPagesInList,
  toggleSheetInWorkPack,
} from '../selectionHelpers';
import {
  getInitialWorkpackSheets,
  persistWorkpackSheets,
  sameDocId,
} from '../workstationHelpers';
import type { WorkstationState } from '../workstationTypes';

export type WorkpackAndExportSlice = Pick<
  WorkstationState,
  | 'selectedPages'
  | 'workpackSheets'
  | 'exportResult'
  | 'isExporting'
  | 'togglePageSelection'
  | 'removeSelectedPage'
  | 'toggleWorkpackSheetForDoc'
  | 'removeWorkpackSheet'
  | 'updateWorkpackSheet'
  | 'setSliceName'
  | 'setDocumentType'
  | 'clearWorkpack'
  | 'clearSelection'
  | 'reorderSelectedPages'
  | 'moveSelectedPage'
  | 'sortSelectedPages'
  | 'sortWorkpackBy'
  | 'reverseSelectedPages'
  | 'setSelectedPages'
  | 'addAllSheetsToWorkPack'
  | 'removeAllSheetsFromWorkPack'
  | 'addMultipleDocsToWorkPack'
  | 'removeMultipleDocsFromWorkPack'
  | 'triggerExport'
  | 'updateExportFilename'
>;

function syncWorkpackState(sheets: WorkPackSheetItem[], activeDocId: string | undefined) {
  const synced = buildWorkpackSyncState(sheets, activeDocId);
  persistWorkpackSheets(synced.workpackSheets);
  return synced;
}

export const createWorkpackAndExportSlice: StateCreator<
  WorkstationState,
  [],
  [],
  WorkpackAndExportSlice
> = (set, get) => ({
  selectedPages: [],
  workpackSheets: getInitialWorkpackSheets(),
  exportResult: null,
  isExporting: false,

  togglePageSelection: (page) => {
    const doc = get().document;
    if (!doc) return;
    const pageHits = (get().searchResponse?.hits || []).filter(
      (h) =>
        sameDocId(h.document_id || doc.document_id, doc.document_id) &&
        h.page_number === page
    );
    const { sheets: nextSheets } = toggleSheetInWorkPack(get().workpackSheets, {
      documentId: doc.document_id,
      documentName: doc.filename,
      pageNumber: page,
      totalDocumentPages: doc.total_pages,
      sha256: doc.sha256,
      highlightHits: pageHits.length > 0 ? pageHits : undefined,
      documentType: inferDocumentType(doc.filename),
    });

    set(syncWorkpackState(nextSheets, doc.document_id));
  },

  removeSelectedPage: (page) => {
    const doc = get().document;
    if (!doc) return;
    const nextSheets = get().workpackSheets.filter(
      (s) => !(sameDocId(s.documentId, doc.document_id) && s.pageNumber === page)
    );
    set(syncWorkpackState(nextSheets, doc.document_id));
  },

  toggleWorkpackSheetForDoc: async (docId, pageNumber, fallback) => {
    const currentSheets = get().workpackSheets;
    const exists = currentSheets.some(
      (s) => sameDocId(s.documentId, docId) && s.pageNumber === pageNumber
    );

    let nextSheets: WorkPackSheetItem[];
    let outcome: 'added' | 'removed';

    if (exists) {
      nextSheets = currentSheets.filter(
        (s) => !(sameDocId(s.documentId, docId) && s.pageNumber === pageNumber)
      );
      outcome = 'removed';
    } else {
      const activeDoc = get().document;
      let docMeta =
        activeDoc && sameDocId(activeDoc.document_id, docId)
          ? activeDoc
          : get().vaultDocuments.find((d) => sameDocId(d.document_id, docId));

      if (!docMeta || !docMeta.total_pages) {
        try {
          docMeta = await getDocument(docId);
        } catch {
          // Fall back to caller-supplied metadata if document lookup fails
        }
      }

      const documentName = docMeta?.filename || fallback?.filename;
      if (!documentName) return null;

      const resolvedDocId = docMeta?.document_id || docId;
      const pageHits = (get().searchResponse?.hits || []).filter(
        (h) =>
          sameDocId(h.document_id || activeDoc?.document_id, resolvedDocId) &&
          h.page_number === pageNumber
      );

      const toggled = toggleSheetInWorkPack(get().workpackSheets, {
        documentId: resolvedDocId,
        documentName,
        pageNumber,
        totalDocumentPages: docMeta?.total_pages || fallback?.totalPages || pageNumber,
        sha256: docMeta?.sha256 || fallback?.sha256,
        highlightHits: pageHits.length > 0 ? pageHits : undefined,
        documentType: inferDocumentType(documentName),
      });
      nextSheets = toggled.sheets;
      outcome = toggled.outcome;
    }

    set(syncWorkpackState(nextSheets, get().document?.document_id));
    return outcome;
  },

  removeWorkpackSheet: (id: string) => {
    const nextSheets = get().workpackSheets.filter((s) => s.id !== id);
    set(syncWorkpackState(nextSheets, get().document?.document_id));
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
        s.id === idOrDocId || sameDocId(s.documentId, idOrDocId) ? { ...s, documentType } : s
      );
      persistWorkpackSheets(updated);
      return { workpackSheets: updated };
    }),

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
      return syncWorkpackState(updated, state.document?.document_id);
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
      return syncWorkpackState(updated, state.document?.document_id);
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
      return syncWorkpackState(sorted, state.document?.document_id);
    }),

  sortWorkpackBy: (sortBy, direction = 'asc') =>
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
          cmp = a.addedAt - b.addedAt;
        }
        return direction === 'asc' ? cmp : -cmp;
      });
      return syncWorkpackState(sorted, state.document?.document_id);
    }),

  reverseSelectedPages: () =>
    set((state) => {
      const reversed = [...state.workpackSheets].reverse();
      return syncWorkpackState(reversed, state.document?.document_id);
    }),

  setSelectedPages: (pages: number[]) => {
    const doc = get().document;
    if (!doc) {
      set({ selectedPages: [] });
      return;
    }
    const nextSheets = replaceDocPagesInList(
      get().workpackSheets,
      {
        document_id: doc.document_id,
        filename: doc.filename,
        total_pages: doc.total_pages,
        sha256: doc.sha256,
        documentType: inferDocumentType(doc.filename),
      },
      pages
    );
    set(syncWorkpackState(nextSheets, doc.document_id));
  },

  addAllSheetsToWorkPack: async (docId: string) => {
    await get().addMultipleDocsToWorkPack([docId]);
  },

  addMultipleDocsToWorkPack: async (docIds: string[]) => {
    if (docIds.length === 0) return;
    try {
      const activeDoc = get().document;
      const vaultDocs = get().vaultDocuments;
      const resolvedDocs = [];

      for (const docId of docIds) {
        let doc =
          activeDoc && sameDocId(activeDoc.document_id, docId)
            ? activeDoc
            : vaultDocs.find((d) => sameDocId(d.document_id, docId));
        if (!doc || !doc.total_pages) {
          doc = await getDocument(docId);
        }
        if (doc && doc.total_pages > 0) {
          resolvedDocs.push(doc);
        }
      }

      if (resolvedDocs.length === 0) return;
      const now = Date.now();
      let nextSheets = get().workpackSheets;
      for (const doc of resolvedDocs) {
        nextSheets = addAllDocSheetsToList(
          nextSheets,
          {
            document_id: doc.document_id,
            filename: doc.filename,
            total_pages: doc.total_pages,
            sha256: doc.sha256,
            documentType: inferDocumentType(doc.filename),
          },
          now
        );
      }
      set(syncWorkpackState(nextSheets, get().document?.document_id));
    } catch (err) {
      console.error('Failed to add sheets to pack:', err);
    }
  },

  removeAllSheetsFromWorkPack: (docId: string) => {
    get().removeMultipleDocsFromWorkPack([docId]);
  },

  removeMultipleDocsFromWorkPack: (docIds: string[]) => {
    if (docIds.length === 0) return;
    const nextSheets = removeDocSheetsFromList(get().workpackSheets, docIds);
    set(syncWorkpackState(nextSheets, get().document?.document_id));
  },

  triggerExport: async (overrideOptions?: { reason?: string; authorizedBy?: string }) => {
    const {
      workpackSheets,
      exportMarkupStyle,
      exportMarkupScope,
      attachedMarkups,
      document,
      coverPageConfig,
      activeAnnotationColor,
      manualAnnotations,
      showManualMarkups,
    } = get();
    if (workpackSheets.length === 0) return;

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
          color: m.hit.color || activeAnnotationColor,
        }));

      let hits: SearchHit[] | undefined =
        sheetAttachedHits.length > 0 ? sheetAttachedHits : undefined;

      if (showManualMarkups) {
        const pageManualHits: SearchHit[] = (manualAnnotations || [])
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
            color: a.color || activeAnnotationColor,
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
});
