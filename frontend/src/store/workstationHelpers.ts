import type {
  AttachedMarkupRecord,
  ManualAnnotation,
  MarkupStyle,
  SearchHit,
  WorkPackSheetItem,
} from '../types';
import { normalizeWorkpackSheets } from './selectionHelpers.ts';
import type {
  BatchUploadItem,
  DocumentRotationState,
  PaneLayoutState,
} from './workstationTypes';

export const PANE_LAYOUT_STORAGE_KEY = 'pdfpack_pane_layout';
export const DOCUMENT_ROTATIONS_STORAGE_KEY = 'pdfpack_document_rotations';

const EMPTY_DOCUMENT_ROTATION: DocumentRotationState = {
  rotation: 0,
  pageOrientations: {},
};

export function normalizeRotationAngle(angle: unknown): number {
  const num = typeof angle === 'number' ? angle : Number(angle);
  if (!Number.isFinite(num)) return 0;
  const snapped = Math.round(num / 90) * 90;
  return ((snapped % 360) + 360) % 360;
}

export function normalizePageOrientations(raw: unknown): Record<number, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<number, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const pageNum = Number(key);
    if (!Number.isInteger(pageNum) || pageNum < 1) continue;
    result[pageNum] = normalizeRotationAngle(value);
  }
  return result;
}

export function getInitialDocumentRotations(): Record<string, DocumentRotationState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DOCUMENT_ROTATIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, DocumentRotationState> = {};
    for (const [docId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const normalizedId = docId.trim().toLowerCase();
      if (!normalizedId || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const rotation = normalizeRotationAngle(obj.rotation);
      const pageOrientations = normalizePageOrientations(obj.pageOrientations);
      if (rotation !== 0 || Object.keys(pageOrientations).length > 0) {
        result[normalizedId] = { rotation, pageOrientations };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function persistDocumentRotations(rotations: Record<string, DocumentRotationState>) {
  if (typeof window !== 'undefined') {
    try {
      if (Object.keys(rotations).length === 0) {
        localStorage.removeItem(DOCUMENT_ROTATIONS_STORAGE_KEY);
      } else {
        localStorage.setItem(DOCUMENT_ROTATIONS_STORAGE_KEY, JSON.stringify(rotations));
      }
    } catch (e) {
      console.warn('Failed to persist document rotations:', e);
    }
  }
}

export function resolveDocumentRotation(
  rotations: Record<string, DocumentRotationState>,
  docId?: string | null
): DocumentRotationState {
  if (!docId) return EMPTY_DOCUMENT_ROTATION;
  const entry = rotations[String(docId).trim().toLowerCase()];
  if (!entry) return EMPTY_DOCUMENT_ROTATION;
  return {
    rotation: normalizeRotationAngle(entry.rotation),
    pageOrientations: { ...entry.pageOrientations },
  };
}

export function resolveEffectivePageRotation(
  rotation: number,
  pageOrientations: Record<number, number> | undefined,
  pageNumber: number
): number {
  if (pageOrientations && Object.prototype.hasOwnProperty.call(pageOrientations, pageNumber)) {
    return normalizeRotationAngle(pageOrientations[pageNumber]);
  }
  return normalizeRotationAngle(rotation);
}

export function setDocumentRotationEntry(
  rotations: Record<string, DocumentRotationState>,
  docId: string | null | undefined,
  entry: DocumentRotationState
): Record<string, DocumentRotationState> {
  if (!docId) return rotations;
  const normalizedId = String(docId).trim().toLowerCase();
  if (!normalizedId) return rotations;
  const rotation = normalizeRotationAngle(entry.rotation);
  const pageOrientations = normalizePageOrientations(entry.pageOrientations);
  const next = { ...rotations };
  if (rotation === 0 && Object.keys(pageOrientations).length === 0) {
    delete next[normalizedId];
  } else {
    next[normalizedId] = { rotation, pageOrientations };
  }
  return next;
}

export function deleteDocumentRotationEntries(
  rotations: Record<string, DocumentRotationState>,
  docIds: string[]
): Record<string, DocumentRotationState> {
  if (docIds.length === 0) return rotations;
  const next = { ...rotations };
  let changed = false;
  for (const docId of docIds) {
    const normalizedId = String(docId).trim().toLowerCase();
    if (normalizedId && Object.prototype.hasOwnProperty.call(next, normalizedId)) {
      delete next[normalizedId];
      changed = true;
    }
  }
  return changed ? next : rotations;
}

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
    const parsed = raw ? JSON.parse(raw) : [];
    return normalizeWorkpackSheets(parsed);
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
  query?: string,
  color?: string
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
      color: color || hit.color,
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

export function isPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
}

export function filterPdfFiles(fileList: FileList | Iterable<File> | null | undefined): File[] {
  if (!fileList) return [];
  return Array.from(fileList).filter((file) => isPdfFile(file));
}

export function applyAnnotationColorChange(
  color: string,
  manualAnnotations: ManualAnnotation[],
  selectedAnnotationId: string | null,
  attachedMarkups: AttachedMarkupRecord[]
): {
  activeAnnotationColor: string;
  manualAnnotations: ManualAnnotation[];
  attachedMarkups: AttachedMarkupRecord[];
} {
  const nextAttached = attachedMarkups.map((m) => ({
    ...m,
    hit: {
      ...m.hit,
      color,
    },
  }));
  const nextManual = selectedAnnotationId
    ? manualAnnotations.map((a) => (a.id === selectedAnnotationId ? { ...a, color } : a))
    : manualAnnotations;
  return {
    activeAnnotationColor: color,
    manualAnnotations: nextManual,
    attachedMarkups: nextAttached,
  };
}

export interface BuildWorkPackExportItemsInput {
  workpackSheets: WorkPackSheetItem[];
  attachedMarkups: AttachedMarkupRecord[];
  manualAnnotations: ManualAnnotation[];
  showManualMarkups: boolean;
  exportMarkupScope: 'ALL_HITS' | 'VERIFIED_ONLY';
  activeDocumentId?: string;
  activeAnnotationColor: string;
}

/**
 * Pure builder for WorkPack export item payloads. Ensures attached match hits
 * and manual annotations both carry their resolved colour while preserving style.
 */
export function buildWorkPackExportItems({
  workpackSheets,
  attachedMarkups,
  manualAnnotations,
  showManualMarkups,
  exportMarkupScope,
  activeDocumentId,
  activeAnnotationColor,
}: BuildWorkPackExportItemsInput) {
  return workpackSheets.map((sheet) => {
    const sheetAttachedHits: SearchHit[] = attachedMarkups
      .filter((m) => {
        if (!sameDocId(m.documentId, sheet.documentId)) return false;
        if (m.pageNumber !== sheet.pageNumber) return false;
        if (exportMarkupScope === 'VERIFIED_ONLY') {
          return (
            m.hit.verification_status === 'ACCEPTED' || m.hit.requires_verification === false
          );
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
              ? Boolean(activeDocumentId) && sameDocId(sheet.documentId, activeDocumentId)
              : sameDocId(a.document_id, sheet.documentId))
        )
        .map((a) => ({
          page_number: a.page_number,
          matched_text:
            a.label || (a.style === 'HIGHLIGHT' ? 'Manual Highlight' : 'Manual Callout Box'),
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
}
