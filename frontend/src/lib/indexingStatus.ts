import type { DocumentMeta } from '../types';

export type DocumentHealthState =
  | 'empty'
  | 'uploading'
  | 'indexing'
  | 'stopped'
  | 'bypassed'
  | 'warnings'
  | 'indexed';

export const BUSY_DOCUMENT_STATUSES = new Set([
  'EXTRACTING',
  'INVENTORYING',
  'VALIDATING',
]);

export function isDocumentBusy(
  doc: DocumentMeta | null,
  isBackgroundIndexing: boolean
): boolean {
  if (isBackgroundIndexing) return true;
  if (!doc) return false;
  return BUSY_DOCUMENT_STATUSES.has(doc.status);
}

/**
 * Returns sorted, deduplicated page numbers that are unindexed or carry partial warnings.
 */
export function getDeduplicatedUnindexedPages(doc: DocumentMeta | null): number[] {
  if (!doc) return [];
  const set = new Set<number>(doc.unindexed_pages || []);
  for (const page of doc.pages || []) {
    if (page.status === 'PARTIAL_WARNING') {
      set.add(page.page_number);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function getDocumentPageCounts(doc: DocumentMeta | null) {
  const pages = doc?.pages || [];
  const totalPages = doc?.total_pages || pages.length || 0;
  const indexedCount = pages.filter((p) => p.status === 'INDEXED').length;
  const unindexedPages = getDeduplicatedUnindexedPages(doc);
  const warningCount = unindexedPages.length;
  const nativeCount = pages.filter(
    (p) => p.route === 'NATIVE_DIGITAL' || (p.native_char_count ?? 0) > 50
  ).length;
  const ocrCount = pages.filter(
    (p) =>
      p.route === 'SCANNED_RASTER' ||
      p.route === 'LARGE_DRAWING' ||
      p.route === 'HYBRID_MIXED' ||
      p.route === 'A0_DRAWING'
  ).length;

  return {
    pages,
    totalPages,
    indexedCount,
    unindexedPages,
    warningCount,
    nativeCount,
    ocrCount,
  };
}

export function getDocumentHealthState(params: {
  document: DocumentMeta | null;
  isUploading: boolean;
  isBackgroundIndexing: boolean;
  uploadStage: string;
}): DocumentHealthState {
  const { document, isUploading, isBackgroundIndexing, uploadStage } = params;

  if (isUploading) return 'uploading';
  if (isDocumentBusy(document, isBackgroundIndexing)) return 'indexing';
  if (!document) return 'empty';
  if (uploadStage === 'INDEXING STOPPED') return 'stopped';
  if (document.indexing_bypassed) return 'bypassed';
  if (getDeduplicatedUnindexedPages(document).length > 0) return 'warnings';
  return 'indexed';
}

/**
 * Converts backend/store pipeline enum strings into plain, readable text.
 */
export function formatIndexingStage(
  stage: string,
  indexedCount?: number,
  totalPages?: number
): string {
  const raw = (stage || '').trim();
  const upper = raw.toUpperCase();

  const pagesMatch = upper.match(/INDEXING PAGES\s*\((\d+)\s*\/\s*(\d+)\)/);
  if (pagesMatch) {
    return `Indexing page ${pagesMatch[1]} of ${pagesMatch[2]}`;
  }

  switch (upper) {
    case 'TRANSMITTING':
      return 'Uploading PDF';
    case 'INITIALIZING CHUNKED UPLOAD':
      return 'Preparing upload';
    case 'PAGE INVENTORY':
    case 'INVENTORYING':
      return 'Scanning pages';
    case 'VALIDATING':
      return 'Checking file';
    case 'INDEXING_IN_BACKGROUND':
    case 'INDEXING':
    case 'EXTRACTING':
    case 'PROCESSING':
      if (totalPages && totalPages > 0 && typeof indexedCount === 'number') {
        return `Indexing page ${indexedCount} of ${totalPages}`;
      }
      return 'Indexing pages';
    case 'INDEXING STOPPED':
      return 'Indexing stopped';
    case 'READY_FOR_SEARCH':
    case 'INDEXED':
      return 'Ready to search';
    case 'COMPLETED_WITH_WARNINGS':
      return 'Indexed with warnings';
    case 'FAILED':
      return 'Indexing failed';
    case '':
      return 'Waiting to start';
    default:
      return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase().replace(/_/g, ' ');
  }
}

export function formatPageRouteLabel(route?: string): string {
  switch (route) {
    case 'A0_DRAWING':
      return 'A0 drawing';
    case 'LARGE_DRAWING':
      return 'Large drawing';
    case 'HYBRID_MIXED':
      return 'Mixed text & scan';
    case 'SCANNED_RASTER':
      return 'Scanned image';
    case 'NATIVE_DIGITAL':
    default:
      return 'Text layer';
  }
}
