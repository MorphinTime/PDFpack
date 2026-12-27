import type {
  MatchTier,
  ProximityMetric,
  SearchFilters,
  SearchHit,
  SearchRequestOptions,
  SearchScope,
  SearchSortBy,
  SearchType,
} from '../types';

export const SEARCH_MODE_OPTIONS: ReadonlyArray<{ value: SearchType; label: string }> = [
  { value: 'AUTO', label: 'Auto' },
  { value: 'WORD', label: 'Word' },
  { value: 'TAG', label: 'Tag' },
  { value: 'PHRASE', label: 'Phrase' },
  { value: 'EXACT', label: 'Exact' },
  { value: 'WILDCARD', label: 'Wildcard' },
  { value: 'BOOLEAN', label: 'Boolean' },
  { value: 'PROXIMITY', label: 'Proximity' },
  { value: 'FUZZY', label: 'Fuzzy' },
  { value: 'SPEC_RANGE', label: 'Spec' },
  { value: 'REGEX', label: 'Regex' },
];

export const REGION_KIND_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'BUBBLE', label: 'Bubble' },
  { value: 'TAG_STITCHED', label: 'Split tag' },
  { value: 'TABLE_CELL', label: 'Table cell' },
  { value: 'ANNOTATION', label: 'Annotation' },
  { value: 'WORD', label: 'Word' },
  { value: 'OCR_WORD', label: 'OCR word' },
];

export const MIN_CONFIDENCE_OPTIONS: ReadonlyArray<{ value: number | null; label: string }> = [
  { value: null, label: 'Any' },
  { value: 0.5, label: '50%+' },
  { value: 0.75, label: '75%+' },
  { value: 0.9, label: '90%+' },
  { value: 0.95, label: '95%+' },
];

export interface SearchOptionsSlice {
  exactOnly: boolean;
  includeFuzzy: boolean;
  caseSensitive: boolean;
  searchType: SearchType;
  searchSortBy: SearchSortBy;
  fuzzyMaxDistance: 1 | 2;
  proximityDistance: number | null;
  proximityMetric: ProximityMetric;
  sourceFilter: 'ALL' | 'NATIVE' | 'OCR';
  tierFilter: MatchTier | 'ALL';
  regionKindFilter: string[];
  minConfidence: number | null;
}

/**
 * Computes the next mode flags when switching SearchType.
 * Clears mode-forced flags (exactOnly / includeFuzzy) when leaving EXACT or FUZZY
 * so returning to Auto never leaves an old restriction silently active.
 */
export function transitionSearchType(
  current: Pick<SearchOptionsSlice, 'searchType' | 'exactOnly' | 'includeFuzzy'>,
  nextType: SearchType
): Pick<SearchOptionsSlice, 'searchType' | 'exactOnly' | 'includeFuzzy'> {
  if (nextType === 'EXACT') {
    return { searchType: 'EXACT', exactOnly: true, includeFuzzy: false };
  }
  if (nextType === 'FUZZY') {
    return { searchType: 'FUZZY', includeFuzzy: true, exactOnly: false };
  }
  return {
    searchType: nextType,
    exactOnly: current.searchType === 'EXACT' ? false : current.exactOnly,
    includeFuzzy: current.searchType === 'FUZZY' ? false : current.includeFuzzy,
  };
}

/**
 * True when the active SearchType executes fuzzy edit-distance matching.
 * WILDCARD, REGEX, and SPEC_RANGE use exact pattern/unit matchers only.
 */
export function doesModeSupportFuzzy(searchType: SearchType): boolean {
  return searchType !== 'WILDCARD' && searchType !== 'REGEX' && searchType !== 'SPEC_RANGE';
}

/**
 * Extracts explicit N from NEAR/N in a search query, or null when absent/bare NEAR.
 * Explicit NEAR/N in the query overrides the popover's default proximity_distance.
 */
export function extractExplicitNearDistance(query: string): number | null {
  const match = /\bNEAR\/(\d+(?:\.\d+)?)\b/i.exec(query);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function countActiveSearchFilters(
  state: SearchOptionsSlice,
  queryIsProximity = false,
  queryHasExplicitNear = false
): number {
  const showFuzzyDistance =
    (state.includeFuzzy || state.searchType === 'FUZZY') &&
    doesModeSupportFuzzy(state.searchType);
  const showProximity = state.searchType === 'PROXIMITY' || queryIsProximity;
  return (
    (state.exactOnly ? 1 : 0) +
    (state.includeFuzzy ? 1 : 0) +
    (state.caseSensitive ? 1 : 0) +
    (state.searchType !== 'AUTO' ? 1 : 0) +
    (state.searchSortBy !== 'PAGE' ? 1 : 0) +
    (showFuzzyDistance && state.fuzzyMaxDistance === 2 ? 1 : 0) +
    (showProximity && !queryHasExplicitNear && state.proximityDistance !== null ? 1 : 0) +
    (showProximity && state.proximityMetric !== 'CENTER' ? 1 : 0) +
    (state.sourceFilter !== 'ALL' ? 1 : 0) +
    (state.tierFilter !== 'ALL' ? 1 : 0) +
    (state.regionKindFilter.length > 0 ? 1 : 0) +
    (state.minConfidence !== null ? 1 : 0)
  );
}

/**
 * Shared request option builder used by runSearch, loadMoreHits, and loadAllRemainingHits
 * so initial searches and pagination always carry identical filter state.
 */
export function buildStoreSearchRequest(
  state: SearchOptionsSlice,
  overrides: Pick<
    SearchRequestOptions,
    'limit' | 'offset' | 'searchRunId' | 'includeAll' | 'includeFacets' | 'includeContext'
  >
): { modes: MatchTier[]; includeFuzzy: boolean; caseSensitive: boolean; options: SearchRequestOptions } {
  const baseModes: MatchTier[] = state.exactOnly
    ? ['EXACT_NATIVE', 'EXACT_OCR']
    : ['EXACT_NATIVE', 'EXACT_OCR', 'NORMALIZED_VARIANT', 'OCR_CONFUSION'];
  const modes: MatchTier[] = state.tierFilter !== 'ALL' ? [state.tierFilter] : baseModes;

  const filters: SearchFilters = {};
  if (state.sourceFilter !== 'ALL') {
    filters.source_types = [state.sourceFilter];
  }
  if (state.regionKindFilter.length > 0) {
    filters.region_kinds = [...state.regionKindFilter];
  }
  if (typeof state.minConfidence === 'number' && state.minConfidence > 0) {
    filters.min_confidence = state.minConfidence;
  }

  const options: SearchRequestOptions = {
    searchType: state.searchType,
    fuzzyMaxDistance: state.fuzzyMaxDistance,
    sortBy: state.searchSortBy,
    ...(typeof state.proximityDistance === 'number' && state.proximityDistance > 0
      ? { proximityDistance: state.proximityDistance }
      : {}),
    ...(state.proximityMetric !== 'CENTER' ? { proximityMetric: state.proximityMetric } : {}),
    ...(Object.keys(filters).length > 0 ? { filters } : {}),
    ...overrides,
  };

  return {
    modes,
    includeFuzzy: state.includeFuzzy,
    caseSensitive: state.caseSensitive,
    options,
  };
}

export function buildSuggestUrl(
  apiBase: string,
  scope: SearchScope,
  query: string,
  docId?: string,
  limit?: number,
  sourceFilter: 'ALL' | 'NATIVE' | 'OCR' = 'ALL'
): string {
  const params = new URLSearchParams({ q: query });
  if (typeof limit === 'number' && limit > 0) {
    params.set('limit', String(limit));
  }
  if (sourceFilter !== 'ALL') {
    params.set('source_types', sourceFilter);
  }
  return scope === 'ALL_VAULT'
    ? `${apiBase}/vault/suggest?${params.toString()}`
    : `${apiBase}/documents/${docId}/suggest?${params.toString()}`;
}

export function formatSearchTypeLabel(value?: string): string {
  if (!value) return 'Auto';
  const map: Record<string, string> = {
    AUTO: 'Auto',
    WORD: 'Word',
    TAG: 'Tag',
    EXACT: 'Exact',
    NUMBER: 'Number',
    'SPEC / SYMBOL': 'Spec / symbol',
    SPEC_RANGE: 'Spec range',
    PHRASE: 'Phrase',
    REGEX: 'Regex',
    FUZZY: 'Fuzzy',
    BOOLEAN: 'Boolean',
    PROXIMITY: 'Proximity',
    WILDCARD: 'Wildcard',
  };
  const key = value.toUpperCase();
  return map[key] ?? value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ');
}

export function formatHitOriginLabel(
  hit: Pick<SearchHit, 'is_phrase' | 'region_kind' | 'matched_spec' | 'context_snippet'>
): string {
  if (hit.matched_spec) return 'Spec';
  if (hit.context_snippet?.startsWith('PROXIMITY ')) return 'Nearby';
  switch ((hit.region_kind || '').toUpperCase()) {
    case 'BUBBLE':
      return 'Bubble tag';
    case 'TAG_STITCHED':
      return 'Split tag';
    case 'TABLE_CELL':
      return 'Table cell';
    case 'TABLE_ROW':
      return 'Table row';
    case 'ANNOTATION':
      return 'Annotation';
    default:
      break;
  }
  if (hit.is_phrase) return 'Phrase';
  if ((hit.region_kind || '').toUpperCase() === 'BLOCK') return 'Text block';
  return 'Word';
}

export function formatHitSourceLabel(hit: Pick<SearchHit, 'source_type' | 'match_tier'>): string {
  if (hit.source_type?.toUpperCase() === 'OCR' || hit.match_tier === 'EXACT_OCR') {
    return 'OCR';
  }
  return 'Native';
}

export function getMatchTierExplanation(tier: MatchTier, confidencePct: number): string {
  switch (tier) {
    case 'EXACT_NATIVE':
      return `Exact match in PDF digital text (capped at ${confidencePct}%).`;
    case 'EXACT_OCR':
      return 'Exact match read from a scanned page by OCR (capped at 95%).';
    case 'NORMALIZED_VARIANT':
      return 'Matched after normalizing case, spaces, or punctuation (capped at 90%).';
    case 'OCR_CONFUSION':
      return 'Matched using OCR lookalikes like O/0 or I/1 (capped at 75%). Check before relying on it.';
    case 'FUZZY_CANDIDATE':
      return 'Near spelling match from noisy text or typos (capped at 50%). Check before relying on it.';
  }
}
