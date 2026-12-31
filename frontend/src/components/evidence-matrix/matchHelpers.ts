import type { DocumentMeta, MatchTier, SearchResponse } from '../../types';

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

export type MatchCountGroup = 'exact' | 'variant' | 'lookalike';

export interface SearchCountSummary {
  /** Authoritative full-result-set total (equals total_hits). */
  total: number;
  /** Exact matches (EXACT_NATIVE + EXACT_OCR). Uses facets.by_tier when complete, otherwise loaded hits. */
  exact: number;
  /** Normalized variants (NORMALIZED_VARIANT). Uses facets.by_tier when complete, otherwise loaded hits. */
  variant: number;
  /** OCR lookalikes and fuzzy candidates (OCR_CONFUSION + FUZZY_CANDIDATE). */
  lookalike: number;
  /** Counts computed strictly over the currently loaded hits slice. */
  loaded: {
    total: number;
    exact: number;
    variant: number;
    lookalike: number;
  };
  /** True when hits.length < total_hits. */
  isPartiallyLoaded: boolean;
  /** 'facets' when breakdown covers all total_hits; 'loaded' when falling back to the loaded slice. */
  source: 'facets' | 'loaded';
}

export function isExactTier(tier: MatchTier): boolean {
  return tier === 'EXACT_NATIVE' || tier === 'EXACT_OCR';
}

export function isVariantTier(tier: MatchTier): boolean {
  return tier === 'NORMALIZED_VARIANT';
}

export function isLookalikeTier(tier: MatchTier): boolean {
  return tier === 'OCR_CONFUSION' || tier === 'FUZZY_CANDIDATE';
}

export interface GroupedSearchHit<T extends { match_tier: MatchTier }> {
  hit: T;
  hitIndex: number;
}

export interface GroupedSearchHits<T extends { match_tier: MatchTier }> {
  exact: GroupedSearchHit<T>[];
  variant: GroupedSearchHit<T>[];
  lookalike: GroupedSearchHit<T>[];
  showGroupDividers: boolean;
}

/**
 * Separates hits into Exact, Variant, and Lookalike sections without altering
 * each hit's original index in `searchResponse.hits` or relative order within its group.
 */
export function groupSearchHitsByTier<T extends { match_tier: MatchTier }>(
  hits: readonly T[]
): GroupedSearchHits<T> {
  const exact: GroupedSearchHit<T>[] = [];
  const variant: GroupedSearchHit<T>[] = [];
  const lookalike: GroupedSearchHit<T>[] = [];

  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i];
    const group = classifyMatchCountGroup(hit.match_tier);
    if (group === 'exact') {
      exact.push({ hit, hitIndex: i });
    } else if (group === 'variant') {
      variant.push({ hit, hitIndex: i });
    } else {
      lookalike.push({ hit, hitIndex: i });
    }
  }

  const nonEmptyGroupCount =
    (exact.length > 0 ? 1 : 0) +
    (variant.length > 0 ? 1 : 0) +
    (lookalike.length > 0 ? 1 : 0);

  return {
    exact,
    variant,
    lookalike,
    showGroupDividers: nonEmptyGroupCount > 1,
  };
}

export function classifyMatchCountGroup(tier: MatchTier): MatchCountGroup {
  if (isExactTier(tier)) return 'exact';
  if (isVariantTier(tier)) return 'variant';
  return 'lookalike';
}

/**
 * Single source of truth for search match counts across header, collapsed rail,
 * and list section dividers.
 *
 * Uses backend `facets.by_tier` (computed over the full post-NMS result set)
 * whenever present and complete. Never subtracts loaded lookalikes from total_hits.
 */
export function resolveSearchCounts(
  searchResponse: Pick<SearchResponse, 'hits' | 'total_hits' | 'facets'>
): SearchCountSummary {
  const hits = searchResponse.hits ?? [];
  const totalHits = Math.max(0, searchResponse.total_hits ?? hits.length);

  let loadedExact = 0;
  let loadedVariant = 0;
  let loadedLookalike = 0;
  for (const hit of hits) {
    if (isExactTier(hit.match_tier)) {
      loadedExact += 1;
    } else if (isVariantTier(hit.match_tier)) {
      loadedVariant += 1;
    } else {
      loadedLookalike += 1;
    }
  }

  const loaded = {
    total: hits.length,
    exact: loadedExact,
    variant: loadedVariant,
    lookalike: loadedLookalike,
  };
  const isPartiallyLoaded = loaded.total < totalHits;

  const byTier = searchResponse.facets?.by_tier;
  if (byTier) {
    const facetExact = (byTier.EXACT_NATIVE ?? 0) + (byTier.EXACT_OCR ?? 0);
    const facetVariant = byTier.NORMALIZED_VARIANT ?? 0;
    const facetLookalike = (byTier.OCR_CONFUSION ?? 0) + (byTier.FUZZY_CANDIDATE ?? 0);
    const facetTotal = facetExact + facetVariant + facetLookalike;

    if (facetTotal === totalHits && (totalHits === 0 || facetTotal > 0)) {
      return {
        total: totalHits,
        exact: facetExact,
        variant: facetVariant,
        lookalike: facetLookalike,
        loaded,
        isPartiallyLoaded,
        source: 'facets',
      };
    }
  }

  return {
    total: totalHits,
    exact: loadedExact,
    variant: loadedVariant,
    lookalike: loadedLookalike,
    loaded,
    isPartiallyLoaded,
    source: 'loaded',
  };
}

/**
 * Formats a concise, plain-language summary of exact/variant/lookalike/loaded counts
 * for tooltips and aria descriptions.
 */
export function formatSearchCountSummary(counts: SearchCountSummary): string {
  if (counts.total === 0) return '0 matches';
  const hasFullBreakdown = counts.source === 'facets' || !counts.isPartiallyLoaded;
  const parts: string[] = [];

  if (hasFullBreakdown) {
    if (counts.exact > 0) parts.push(`${counts.exact} exact`);
    parts.push(`${counts.variant} variant`);
    if (counts.lookalike > 0) parts.push(`${counts.lookalike} lookalike`);
    const base = parts.length > 0 ? parts.join(', ') : `${counts.total} matches`;
    return counts.isPartiallyLoaded
      ? `${base} (${counts.loaded.total}/${counts.total} loaded)`
      : base;
  }

  if (counts.loaded.exact > 0) parts.push(`${counts.loaded.exact} exact`);
  parts.push(`${counts.loaded.variant} variant`);
  if (counts.loaded.lookalike > 0) parts.push(`${counts.loaded.lookalike} lookalike`);
  const loadedDetail = parts.length > 0 ? `: ${parts.join(', ')}` : '';
  return `${counts.total} matches (${counts.loaded.total}/${counts.total} loaded${loadedDetail})`;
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
