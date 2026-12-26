import type {
  AttachedMarkupRecord,
  MarkupStyle,
  SearchHit,
  WorkPackSheetItem,
} from '../types';
import type { BatchUploadItem, PaneLayoutState } from './workstationTypes';

export const PANE_LAYOUT_STORAGE_KEY = 'pdfpack_pane_layout';

export function computeBatchMetrics(items: BatchUploadItem[]) {
  let completedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let effectiveTotalBytes = 0;
  let effectiveUploadedBytes = 0;

  for (const item of items) {
    const size = item.size || 0;
    if (item.status === 'completed') {
      completedCount += 1;
      effectiveTotalBytes += size;
      effectiveUploadedBytes += size;
    } else if (item.status === 'error') {
      failedCount += 1;
      effectiveTotalBytes += size;
      effectiveUploadedBytes += size;
    } else if (item.status === 'cancelled') {
      skippedCount += 1;
    } else if (item.status === 'uploading' || item.status === 'processing') {
      effectiveTotalBytes += size;
      effectiveUploadedBytes += item.uploadedBytes ?? Math.round((item.progressPercent / 100) * size);
    } else {
      effectiveTotalBytes += size;
    }
  }

  const settledCount = completedCount + failedCount + skippedCount;
  const total = items.length;
  let overallPercent = 0;
  if (total === 0) {
    overallPercent = 100;
  } else if (settledCount === total) {
    overallPercent = 100;
  } else if (effectiveTotalBytes > 0) {
    overallPercent = Math.min(99, Math.round((effectiveUploadedBytes / effectiveTotalBytes) * 100));
  } else {
    overallPercent = Math.min(99, Math.round((settledCount / total) * 100));
  }

  return {
    total,
    completedCount,
    failedCount,
    skippedCount,
    totalBytes: effectiveTotalBytes,
    uploadedBytes: effectiveUploadedBytes,
    overallPercent,
  };
}

export function sameDocId(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

export function resolveHitIndexForDocPage(
  hits: SearchHit[],
  currentHitIndex: number,
  docId: string | undefined,
  pageNumber: number
): number {
  if (hits.length === 0) return -1;
  const matches = (h: SearchHit) =>
    h.page_number === pageNumber &&
    (!h.document_id || !docId || sameDocId(h.document_id, docId));
  const currentHit = currentHitIndex >= 0 ? hits[currentHitIndex] : undefined;
  if (currentHit && matches(currentHit)) {
    return currentHitIndex;
  }
  return hits.findIndex(matches);
}

export function isSameSearchHit(a: SearchHit, b: SearchHit): boolean {
  return (
    (a.document_id || '') === (b.document_id || '') &&
    a.page_number === b.page_number &&
    a.matched_text === b.matched_text &&
    Math.abs(a.bbox.x - b.bbox.x) < 0.01 &&
    Math.abs(a.bbox.y - b.bbox.y) < 0.01 &&
    Math.abs(a.bbox.width - b.bbox.width) < 0.01 &&
    Math.abs(a.bbox.height - b.bbox.height) < 0.01
  );
}

export function getInitialWorkpackSheets(): WorkPackSheetItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('pdfpack_workpack_sheets');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function getInitialPreviewDpi(): number {
  if (typeof window === 'undefined') return 150;
  try {
    const raw = localStorage.getItem('pdfpack_preview_dpi');
    if (raw) {
      const parsed = parseInt(raw, 10);
      if (parsed >= 36 && parsed <= 300) return parsed;
    }
  } catch {
    return 150;
  }
  return 150;
}

export function getInitialAttachedMarkups(): AttachedMarkupRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('pdfpack_attached_markups');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function persistAttachedMarkups(records: AttachedMarkupRecord[]) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('pdfpack_attached_markups', JSON.stringify(records));
    } catch (e) {
      console.warn('Failed to persist attached markups:', e);
    }
  }
}

export function makeAttachedMarkupId(
  docId: string,
  hit: SearchHit,
  style: 'CALLOUT_BOX' | 'HIGHLIGHT'
): string {
  const b = hit.bbox;
  const coords = `${b.x.toFixed(1)},${b.y.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}`;
  return `${docId.toLowerCase()}::${hit.page_number}::${hit.matched_text}::${coords}::${style}`;
}

export function buildExcludedIndicesFromMarkups(
  hits: SearchHit[],
  activeDocId: string | undefined,
  exportMarkupStyle: MarkupStyle,
  markups: AttachedMarkupRecord[]
): number[] {
  if (hits.length === 0) return [];
  if (exportMarkupStyle === 'NONE') return hits.map((_, i) => i);
  const style = exportMarkupStyle === 'HIGHLIGHT' ? 'HIGHLIGHT' : 'CALLOUT_BOX';
  const idSet = new Set(markups.map((m) => m.id));
  const excluded: number[] = [];
  hits.forEach((hit, idx) => {
    const docId = hit.document_id || activeDocId;
    if (!docId || !idSet.has(makeAttachedMarkupId(docId, hit, style))) {
      excluded.push(idx);
    }
  });
  return excluded;
}

export function toAttachedMarkupRecord(
  hit: SearchHit,
  docId: string,
  docName: string | undefined,
  style: 'CALLOUT_BOX' | 'HIGHLIGHT',
  query?: string
): AttachedMarkupRecord {
  return {
    id: makeAttachedMarkupId(docId, hit, style),
    documentId: docId,
    documentName: hit.filename || docName,
    pageNumber: hit.page_number,
    matchedText: hit.matched_text,
    matchTier: hit.match_tier,
    confidence: hit.confidence,
    bbox: hit.bbox,
    style,
    query: query?.trim() || undefined,
    createdAt: Date.now(),
    hit: {
      ...hit,
      document_id: docId,
      filename: hit.filename || docName,
      style,
    },
  };
}

export function persistWorkpackSheets(sheets: WorkPackSheetItem[]) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('pdfpack_workpack_sheets', JSON.stringify(sheets));
    } catch (e) {
      console.warn('Failed to persist workpack sheets:', e);
    }
  }
}

export function persistPaneLayout(layout: PaneLayoutState) {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PANE_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    } catch (e) {
      console.warn('Failed to persist pane layout:', e);
    }
  }
}
