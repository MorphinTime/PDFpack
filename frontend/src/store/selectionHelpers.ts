import type { WorkPackSheetItem } from '../types';

export type TriSelectionState = 'unchecked' | 'indeterminate' | 'checked';

export interface SelectionDocRef {
  document_id: string;
  total_pages?: number | null;
}

export interface DocumentSelectionSummary {
  state: TriSelectionState;
  selectedPageNumbers: number[];
  selectedCount: number;
  totalPages: number;
}

export interface GroupSelectionSummary {
  state: TriSelectionState;
  selectedDocIds: string[];
  fullySelectedDocIds: string[];
  partiallySelectedDocIds: string[];
  selectedSheetCount: number;
  totalSheetCount: number;
}

export function normalizeDocId(docId?: string | null): string {
  return docId ? String(docId).trim().toLowerCase() : '';
}

export function makeWorkpackSheetId(docId: string, pageNumber: number): string {
  return `${docId}_p${pageNumber}`;
}

export function makeSheetSelectionKey(docId: string, pageNumber: number): string {
  return `${normalizeDocId(docId)}::${pageNumber}`;
}

/**
 * Deduplicate WorkPack sheets by (normalized docId, pageNumber) and canonicalize
 * legacy `${docId}_pg${p}` IDs to `${docId}_p${p}` while preserving order.
 */
export function normalizeWorkpackSheets(sheets: WorkPackSheetItem[]): WorkPackSheetItem[] {
  if (!Array.isArray(sheets) || sheets.length === 0) return [];
  const seen = new Set<string>();
  const normalized: WorkPackSheetItem[] = [];
  for (const sheet of sheets) {
    if (!sheet || !sheet.documentId || !Number.isFinite(sheet.pageNumber) || sheet.pageNumber < 1) {
      continue;
    }
    const key = makeSheetSelectionKey(sheet.documentId, sheet.pageNumber);
    if (seen.has(key)) continue;
    seen.add(key);
    const canonicalId = makeWorkpackSheetId(sheet.documentId, sheet.pageNumber);
    normalized.push(sheet.id === canonicalId ? sheet : { ...sheet, id: canonicalId });
  }
  return normalized;
}

export function isSheetSelectedInWorkPack(
  sheets: WorkPackSheetItem[],
  docId: string | undefined | null,
  pageNumber: number
): boolean {
  const target = normalizeDocId(docId);
  if (!target) return false;
  return sheets.some(
    (s) => normalizeDocId(s.documentId) === target && s.pageNumber === pageNumber
  );
}

export function buildWorkpackSheetKeySet(sheets: WorkPackSheetItem[]): Set<string> {
  const set = new Set<string>();
  for (const sheet of sheets) {
    if (!sheet.documentId) continue;
    set.add(makeSheetSelectionKey(sheet.documentId, sheet.pageNumber));
  }
  return set;
}

export function deriveSelectedPagesForDoc(
  sheets: WorkPackSheetItem[],
  docId?: string | null
): number[] {
  const target = normalizeDocId(docId);
  if (!target) return [];
  const seen = new Set<number>();
  const pages: number[] = [];
  for (const sheet of sheets) {
    if (normalizeDocId(sheet.documentId) !== target) continue;
    if (seen.has(sheet.pageNumber)) continue;
    seen.add(sheet.pageNumber);
    pages.push(sheet.pageNumber);
  }
  return pages;
}

export function deriveDocumentSelectionState(
  sheets: WorkPackSheetItem[],
  docId: string,
  totalPages?: number | null
): DocumentSelectionSummary {
  const selectedPageNumbers = deriveSelectedPagesForDoc(sheets, docId);
  const selectedCount = selectedPageNumbers.length;
  const knownTotal =
    typeof totalPages === 'number' && Number.isFinite(totalPages) && totalPages > 0
      ? Math.floor(totalPages)
      : 0;

  let state: TriSelectionState;
  if (selectedCount === 0) {
    state = 'unchecked';
  } else if (knownTotal > 0 && selectedCount >= knownTotal) {
    state = 'checked';
  } else {
    state = 'indeterminate';
  }

  return {
    state,
    selectedPageNumbers,
    selectedCount,
    totalPages: knownTotal,
  };
}

export function deriveGroupSelectionState(
  sheets: WorkPackSheetItem[],
  docs: SelectionDocRef[]
): GroupSelectionSummary {
  if (docs.length === 0) {
    return {
      state: 'unchecked',
      selectedDocIds: [],
      fullySelectedDocIds: [],
      partiallySelectedDocIds: [],
      selectedSheetCount: 0,
      totalSheetCount: 0,
    };
  }

  const selectedDocIds: string[] = [];
  const fullySelectedDocIds: string[] = [];
  const partiallySelectedDocIds: string[] = [];
  let selectedSheetCount = 0;
  let totalSheetCount = 0;
  let checkedCount = 0;

  for (const doc of docs) {
    const summary = deriveDocumentSelectionState(sheets, doc.document_id, doc.total_pages);
    totalSheetCount += summary.totalPages;
    if (summary.selectedCount > 0) {
      selectedDocIds.push(doc.document_id);
      selectedSheetCount += summary.selectedCount;
    }
    if (summary.state === 'checked') {
      checkedCount += 1;
      fullySelectedDocIds.push(doc.document_id);
    } else if (summary.state === 'indeterminate') {
      partiallySelectedDocIds.push(doc.document_id);
    }
  }

  let state: TriSelectionState;
  if (selectedDocIds.length === 0) {
    state = 'unchecked';
  } else if (checkedCount === docs.length) {
    state = 'checked';
  } else {
    state = 'indeterminate';
  }

  return {
    state,
    selectedDocIds,
    fullySelectedDocIds,
    partiallySelectedDocIds,
    selectedSheetCount,
    totalSheetCount,
  };
}

/**
 * Derive selection across known Vault documents plus any WorkPack sheets whose
 * document metadata has not yet loaded into `vaultDocuments`.
 */
export function deriveAllVaultSelectionState(
  sheets: WorkPackSheetItem[],
  vaultDocuments: SelectionDocRef[],
  activeDocument?: SelectionDocRef | null
): GroupSelectionSummary {
  const seen = new Set<string>();
  const combined: SelectionDocRef[] = [];

  for (const doc of vaultDocuments) {
    const key = normalizeDocId(doc.document_id);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push(doc);
  }
  if (activeDocument) {
    const key = normalizeDocId(activeDocument.document_id);
    if (key && !seen.has(key)) {
      seen.add(key);
      combined.push(activeDocument);
    }
  }
  for (const sheet of sheets) {
    const key = normalizeDocId(sheet.documentId);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push({
      document_id: sheet.documentId,
      total_pages: sheet.totalDocumentPages ?? 0,
    });
  }

  return deriveGroupSelectionState(sheets, combined);
}

/**
 * Drop any WorkPack sheets whose document no longer exists in the current workspace's Vault.
 * Keeps Vault and WorkPack counts consistent after reloads, deletes, or workspace switches.
 */
export function reconcileWorkpackWithVault(
  sheets: WorkPackSheetItem[],
  vaultDocuments: SelectionDocRef[]
): WorkPackSheetItem[] {
  if (sheets.length === 0) return sheets;
  const validDocIds = new Set<string>();
  for (const doc of vaultDocuments) {
    const key = normalizeDocId(doc.document_id);
    if (key) validDocIds.add(key);
  }
  const filtered = sheets.filter((sheet) => validDocIds.has(normalizeDocId(sheet.documentId)));
  return filtered.length === sheets.length ? sheets : filtered;
}

/**
 * Build consistent store state update from candidate WorkPack sheets.
 * `selectedPages` is always derived from `workpackSheets` for `activeDocId`.
 */
export function buildWorkpackSyncState(
  sheets: WorkPackSheetItem[],
  activeDocId: string | undefined
): { workpackSheets: WorkPackSheetItem[]; selectedPages: number[] } {
  const normalized = normalizeWorkpackSheets(sheets);
  return {
    workpackSheets: normalized,
    selectedPages: deriveSelectedPagesForDoc(normalized, activeDocId),
  };
}

export function toggleSheetInWorkPack(
  sheets: WorkPackSheetItem[],
  item: Omit<WorkPackSheetItem, 'id' | 'addedAt'> & { addedAt?: number }
): { sheets: WorkPackSheetItem[]; outcome: 'added' | 'removed' } {
  const normalized = normalizeWorkpackSheets(sheets);
  const targetKey = makeSheetSelectionKey(item.documentId, item.pageNumber);
  const exists = normalized.some(
    (s) => makeSheetSelectionKey(s.documentId, s.pageNumber) === targetKey
  );
  if (exists) {
    return {
      sheets: normalized.filter(
        (s) => makeSheetSelectionKey(s.documentId, s.pageNumber) !== targetKey
      ),
      outcome: 'removed',
    };
  }
  return {
    sheets: [
      ...normalized,
      {
        ...item,
        id: makeWorkpackSheetId(item.documentId, item.pageNumber),
        addedAt: item.addedAt ?? Date.now(),
      },
    ],
    outcome: 'added',
  };
}

export function addAllDocSheetsToList(
  sheets: WorkPackSheetItem[],
  doc: {
    document_id: string;
    filename: string;
    total_pages: number;
    sha256?: string;
    documentType?: string;
  },
  addedAt: number = Date.now()
): WorkPackSheetItem[] {
  const normalized = normalizeWorkpackSheets(sheets);
  if (!doc.document_id || !doc.total_pages || doc.total_pages <= 0) {
    return normalized;
  }
  const existingKeys = buildWorkpackSheetKeySet(normalized);
  const additions: WorkPackSheetItem[] = [];
  for (let p = 1; p <= doc.total_pages; p++) {
    const key = makeSheetSelectionKey(doc.document_id, p);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    additions.push({
      id: makeWorkpackSheetId(doc.document_id, p),
      documentId: doc.document_id,
      documentName: doc.filename,
      pageNumber: p,
      totalDocumentPages: doc.total_pages,
      sha256: doc.sha256,
      addedAt,
      documentType: doc.documentType,
    });
  }
  return additions.length > 0 ? [...normalized, ...additions] : normalized;
}

export function removeDocSheetsFromList(
  sheets: WorkPackSheetItem[],
  docIds: string[]
): WorkPackSheetItem[] {
  const normalized = normalizeWorkpackSheets(sheets);
  if (docIds.length === 0) return normalized;
  const targets = new Set(docIds.map(normalizeDocId).filter(Boolean));
  return normalized.filter((s) => !targets.has(normalizeDocId(s.documentId)));
}

export function replaceDocPagesInList(
  sheets: WorkPackSheetItem[],
  doc: {
    document_id: string;
    filename: string;
    total_pages: number;
    sha256?: string;
    documentType?: string;
  },
  pageNumbers: number[],
  addedAt: number = Date.now()
): WorkPackSheetItem[] {
  const normalized = normalizeWorkpackSheets(sheets);
  const targetDoc = normalizeDocId(doc.document_id);
  const desired = new Set(
    pageNumbers.filter(
      (p) => Number.isInteger(p) && p >= 1 && (doc.total_pages <= 0 || p <= doc.total_pages)
    )
  );
  const kept = normalized.filter(
    (s) => normalizeDocId(s.documentId) !== targetDoc || desired.has(s.pageNumber)
  );
  const existingForDoc = new Set(deriveSelectedPagesForDoc(kept, doc.document_id));
  const additions: WorkPackSheetItem[] = [];
  for (const page of desired) {
    if (existingForDoc.has(page)) continue;
    additions.push({
      id: makeWorkpackSheetId(doc.document_id, page),
      documentId: doc.document_id,
      documentName: doc.filename,
      pageNumber: page,
      totalDocumentPages: doc.total_pages,
      sha256: doc.sha256,
      addedAt,
      documentType: doc.documentType,
    });
  }
  return additions.length > 0 ? [...kept, ...additions] : kept;
}
