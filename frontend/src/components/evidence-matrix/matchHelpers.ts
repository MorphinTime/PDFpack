import type { DocumentMeta, MatchTier, SearchHit, SearchResponse } from '../../types';

export interface TierBadgeStyle {
  label: string;
  bg: string;
  color: string;
  dotColor: string;
  border: string;
}

export function getTierBadge(tier: MatchTier): TierBadgeStyle {
  switch (tier) {
    case 'EXACT_NATIVE':
      return {
        label: 'Native',
        bg: 'var(--tier-1-surface)',
        color: 'var(--tier-1-text)',
        dotColor: 'var(--tier-1-native)',
        border: '1px solid var(--tier-1-border)',
      };
    case 'EXACT_OCR':
      return {
        label: 'OCR',
        bg: 'var(--tier-2-surface)',
        color: 'var(--tier-2-text)',
        dotColor: 'var(--tier-2-ocr)',
        border: '1px solid var(--tier-2-border)',
      };
    case 'NORMALIZED_VARIANT':
      return {
        label: 'Variant',
        bg: 'var(--tier-3-surface)',
        color: 'var(--tier-3-text)',
        dotColor: 'var(--tier-3-norm)',
        border: '1px solid var(--tier-3-border)',
      };
    case 'OCR_CONFUSION':
      return {
        label: 'Lookalike',
        bg: 'var(--tier-4-surface)',
        color: 'var(--tier-4-text)',
        dotColor: 'var(--tier-4-conf)',
        border: '1px solid var(--tier-4-border)',
      };
    case 'FUZZY_CANDIDATE':
      return {
        label: 'Fuzzy',
        bg: 'var(--tier-5-surface)',
        color: 'var(--tier-5-text)',
        dotColor: 'var(--tier-5-fuzzy)',
        border: '1px solid var(--tier-5-border)',
      };
  }
}

export function isLookalikeTier(tier: MatchTier): boolean {
  return tier === 'OCR_CONFUSION' || tier === 'FUZZY_CANDIDATE';
}

export function countExactAndLookalike(hits: SearchHit[], totalHits: number) {
  const lookalike = hits.filter((h) => isLookalikeTier(h.match_tier)).length;
  const exact = Math.max(0, totalHits - lookalike);
  return { exact, lookalike };
}

/**
 * Returns the number of sheets evaluated for an active-document search.
 * When index pruning proves 0 candidate pages, `pages_scanned` (hydrated pages)
 * is 0 even though every indexed sheet in the open document was checked.
 */
export function resolveCheckedSheetsCount(
  searchResponse: Pick<SearchResponse, 'pages_scanned' | 'zero_result_reason' | 'unindexed_pages'>,
  document: Pick<DocumentMeta, 'total_pages' | 'unindexed_pages'> | null
): number {
  const pagesScanned = searchResponse.pages_scanned ?? 0;
  if (pagesScanned > 0) return pagesScanned;
  if (searchResponse.zero_result_reason === 'NO_INDEXED_CONTENT' || !document) return 0;
  const unindexedCount =
    searchResponse.unindexed_pages?.length ?? document.unindexed_pages?.length ?? 0;
  return Math.max(0, (document.total_pages ?? 0) - unindexedCount);
}
