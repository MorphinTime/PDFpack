import type { DocumentMeta } from '../types';
import {
  BUSY_DOCUMENT_STATUSES,
  getDeduplicatedUnindexedPages,
} from './indexingStatus.ts';

export type WorkPackScopeMode = 'ACTIVE_DOC' | 'ALL_VAULT';

export type IndexedFileStatusKind =
  | 'indexed'
  | 'warnings'
  | 'indexing'
  | 'bypassed'
  | 'failed'
  | 'pending';

export interface IndexedFileStatusMeta {
  kind: IndexedFileStatusKind;
  label: string;
  detail: string;
}

export interface WorkPackStripState {
  scope: WorkPackScopeMode;
  selectedDocId: string | null;
}

export interface StripStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export const WORKPACK_STRIP_STORAGE_KEY = 'pdfpack_workpack_strip_state';

const DEFAULT_STRIP_STATE: WorkPackStripState = {
  scope: 'ACTIVE_DOC',
  selectedDocId: null,
};

function getBrowserStorage(storage?: StripStorageLike | null): StripStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeId(id?: string | null): string {
  return id ? id.trim().toLowerCase() : '';
}

export function getIndexedFileStatus(doc: DocumentMeta | null | undefined): IndexedFileStatusMeta {
  if (!doc) {
    return {
      kind: 'pending',
      label: 'No PDF',
      detail: 'Open a PDF from the vault',
    };
  }

  const rawStatus = (doc.status || '').trim().toUpperCase();
  if (rawStatus === 'FAILED') {
    return {
      kind: 'failed',
      label: 'Failed',
      detail: 'Indexing failed for this file',
    };
  }

  if (doc.indexing_bypassed) {
    return {
      kind: 'bypassed',
      label: 'Not indexed',
      detail: 'Indexing was skipped for this file',
    };
  }

  if (
    BUSY_DOCUMENT_STATUSES.has(rawStatus) ||
    rawStatus === 'INDEXING' ||
    rawStatus === 'PROCESSING'
  ) {
    return {
      kind: 'indexing',
      label: 'Indexing',
      detail: 'Indexing in progress',
    };
  }

  const unindexedPages = getDeduplicatedUnindexedPages(doc);
  if (
    rawStatus === 'PARTIAL_WARNING' ||
    rawStatus === 'COMPLETED_WITH_WARNINGS' ||
    unindexedPages.length > 0
  ) {
    const count = unindexedPages.length;
    return {
      kind: 'warnings',
      label: 'Warnings',
      detail:
        count > 0
          ? `${count} unindexed ${count === 1 ? 'page' : 'pages'}`
          : 'Indexed with warnings',
    };
  }

  if (rawStatus === 'READY_FOR_SEARCH' || rawStatus === 'INDEXED') {
    return {
      kind: 'indexed',
      label: 'Indexed',
      detail: 'Ready to search',
    };
  }

  return {
    kind: 'pending',
    label: 'Pending',
    detail: 'Waiting to be indexed',
  };
}

export function readWorkPackStripState(
  storage?: StripStorageLike | null
): WorkPackStripState {
  const target = getBrowserStorage(storage);
  if (!target) return { ...DEFAULT_STRIP_STATE };
  try {
    const raw = target.getItem(WORKPACK_STRIP_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STRIP_STATE };
    const parsed = JSON.parse(raw) as Partial<WorkPackStripState>;
    const scope: WorkPackScopeMode =
      parsed.scope === 'ALL_VAULT' ? 'ALL_VAULT' : 'ACTIVE_DOC';
    const selectedDocId =
      typeof parsed.selectedDocId === 'string' && parsed.selectedDocId.trim()
        ? parsed.selectedDocId.trim()
        : null;
    return { scope, selectedDocId };
  } catch {
    return { ...DEFAULT_STRIP_STATE };
  }
}

export function writeWorkPackStripState(
  state: WorkPackStripState,
  storage?: StripStorageLike | null
): void {
  const target = getBrowserStorage(storage);
  if (!target) return;
  try {
    target.setItem(WORKPACK_STRIP_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage write errors (private mode / quota)
  }
}

export function resolveWorkPackStripSelection(
  saved: WorkPackStripState,
  activeDocId: string | null | undefined,
  vaultDocs: Array<Pick<DocumentMeta, 'document_id'>>
): WorkPackStripState {
  if (saved.scope === 'ALL_VAULT' && vaultDocs.length > 0) {
    return {
      scope: 'ALL_VAULT',
      selectedDocId: saved.selectedDocId ?? activeDocId ?? null,
    };
  }

  const savedNorm = normalizeId(saved.selectedDocId);
  if (savedNorm) {
    const matched = vaultDocs.find((d) => normalizeId(d.document_id) === savedNorm);
    if (matched) {
      return {
        scope: 'ACTIVE_DOC',
        selectedDocId: matched.document_id,
      };
    }
    if (activeDocId && normalizeId(activeDocId) === savedNorm) {
      return {
        scope: 'ACTIVE_DOC',
        selectedDocId: activeDocId,
      };
    }
  }

  return {
    scope: 'ACTIVE_DOC',
    selectedDocId: activeDocId ?? vaultDocs[0]?.document_id ?? null,
  };
}
