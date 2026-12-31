import type { StateCreator } from 'zustand';
import type { SearchScope } from '../../types';
import { EMPTY_SEARCH_RESPONSE, searchDocument, searchVault } from '../../lib/api';
import { buildStoreSearchRequest, transitionSearchType } from '../../lib/searchOptions';
import { classifyQueryClient } from '../../components/searchGuide';
import {
  buildExcludedIndicesFromMarkups,
  isSameSearchHit,
  sameDocId,
} from '../workstationHelpers';
import type { WorkstationState } from '../workstationTypes';
import { SEARCH_PAGE_SIZE, storeRuntime } from './storeRuntime';

export type SearchSlice = Pick<
  WorkstationState,
  | 'searchQuery'
  | 'searchScope'
  | 'isSearching'
  | 'lastSearchQuery'
  | 'exactOnly'
  | 'includeFuzzy'
  | 'caseSensitive'
  | 'searchType'
  | 'searchSortBy'
  | 'fuzzyMaxDistance'
  | 'proximityDistance'
  | 'proximityMetric'
  | 'sourceFilter'
  | 'tierFilter'
  | 'regionKindFilter'
  | 'minConfidence'
  | 'searchError'
  | 'loadMoreError'
  | 'isLoadingMoreHits'
  | 'showHighlights'
  | 'searchResponse'
  | 'activeHitIndex'
  | 'setSearchQuery'
  | 'setSearchScope'
  | 'setIsSearching'
  | 'clearSearch'
  | 'toggleExactOnly'
  | 'toggleIncludeFuzzy'
  | 'toggleCaseSensitive'
  | 'enableFuzzyAndSearch'
  | 'setSearchType'
  | 'setSearchSortBy'
  | 'setFuzzyMaxDistance'
  | 'setProximityDistance'
  | 'setProximityMetric'
  | 'setSourceFilter'
  | 'setTierFilter'
  | 'toggleRegionKindFilter'
  | 'setMinConfidence'
  | 'resetSearchOptions'
  | 'loadMoreHits'
  | 'loadAllRemainingHits'
  | 'toggleHighlights'
  | 'setShowHighlights'
  | 'runSearch'
  | 'setActiveHit'
  | 'jumpToNextHit'
  | 'jumpToPrevHit'
>;

export const createSearchSlice: StateCreator<
  WorkstationState,
  [],
  [],
  SearchSlice
> = (set, get) => ({
  searchQuery: '',
  searchScope: 'ACTIVE_DOC',
  isSearching: false,
  lastSearchQuery: '',
  exactOnly: false,
  includeFuzzy: false,
  caseSensitive: false,
  searchType: 'AUTO',
  searchSortBy: 'PAGE',
  fuzzyMaxDistance: 1,
  proximityDistance: null,
  proximityMetric: 'CENTER',
  sourceFilter: 'ALL',
  tierFilter: 'ALL',
  regionKindFilter: [],
  minConfidence: null,
  searchError: null,
  loadMoreError: null,
  isLoadingMoreHits: false,
  showHighlights: true,
  searchResponse: EMPTY_SEARCH_RESPONSE,
  activeHitIndex: -1,

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSearchScope: (scope) => {
    set({ searchScope: scope });
    if (get().searchQuery.trim()) {
      get().runSearch(scope);
    }
  },
  setIsSearching: (searching) => set({ isSearching: searching }),

  clearSearch: () => {
    storeRuntime.activeSearchRequestId++;
    set({
      searchQuery: '',
      searchResponse: EMPTY_SEARCH_RESPONSE,
      activeHitIndex: -1,
      excludedHitIndicesForExport: [],
      isSearching: false,
      searchError: null,
      loadMoreError: null,
      isLoadingMoreHits: false,
      lastSearchQuery: '',
    });
  },

  toggleExactOnly: () => {
    set((state) => ({
      exactOnly: !state.exactOnly,
      ...(!state.exactOnly ? { includeFuzzy: false } : {}),
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleIncludeFuzzy: () => {
    set((state) => ({
      includeFuzzy: !state.includeFuzzy,
      ...(!state.includeFuzzy ? { exactOnly: false } : {}),
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleCaseSensitive: () => {
    set((state) => ({ caseSensitive: !state.caseSensitive }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  enableFuzzyAndSearch: (distance?: 1 | 2) => {
    set((state) => ({
      includeFuzzy: true,
      exactOnly: false,
      fuzzyMaxDistance: distance ?? state.fuzzyMaxDistance,
    }));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setSearchType: (searchType) => {
    set((state) => transitionSearchType(state, searchType));
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setSearchSortBy: (searchSortBy) => {
    set({ searchSortBy });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setFuzzyMaxDistance: (fuzzyMaxDistance) => {
    set({ fuzzyMaxDistance });
    if (get().searchQuery.trim() && (get().includeFuzzy || get().searchType === 'FUZZY')) {
      get().runSearch();
    }
  },

  setProximityDistance: (proximityDistance) => {
    const normalized =
      typeof proximityDistance === 'number' && Number.isFinite(proximityDistance) && proximityDistance > 0
        ? Math.min(5000, Math.round(proximityDistance))
        : null;
    set({ proximityDistance: normalized });
    const q = get().searchQuery.trim();
    if (q && (get().searchType === 'PROXIMITY' || classifyQueryClient(q).modeId === 'proximity')) {
      get().runSearch();
    }
  },

  setProximityMetric: (proximityMetric) => {
    set({ proximityMetric });
    const q = get().searchQuery.trim();
    if (q && (get().searchType === 'PROXIMITY' || classifyQueryClient(q).modeId === 'proximity')) {
      get().runSearch();
    }
  },

  setSourceFilter: (sourceFilter) => {
    set({ sourceFilter });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setTierFilter: (tierFilter) => {
    set({ tierFilter });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  toggleRegionKindFilter: (kind) => {
    set((state) => {
      const exists = state.regionKindFilter.includes(kind);
      return {
        regionKindFilter: exists
          ? state.regionKindFilter.filter((k) => k !== kind)
          : [...state.regionKindFilter, kind],
      };
    });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  setMinConfidence: (minConfidence) => {
    set({ minConfidence });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  resetSearchOptions: () => {
    set({
      exactOnly: false,
      includeFuzzy: false,
      caseSensitive: false,
      searchType: 'AUTO',
      searchSortBy: 'PAGE',
      fuzzyMaxDistance: 1,
      proximityDistance: null,
      proximityMetric: 'CENTER',
      sourceFilter: 'ALL',
      tierFilter: 'ALL',
      regionKindFilter: [],
      minConfidence: null,
      searchError: null,
    });
    if (get().searchQuery.trim()) {
      get().runSearch();
    }
  },

  loadMoreHits: async () => {
    const state = get();
    const pagination = state.searchResponse.pagination;
    if (!pagination?.has_more || state.isLoadingMoreHits) return 0;
    const q = (state.lastSearchQuery || state.searchQuery).trim();
    if (!q) return 0;
    const scope = state.searchScope;
    if (scope === 'ACTIVE_DOC' && !state.document) return 0;
    const requestId = storeRuntime.activeSearchRequestId;
    const { modes, includeFuzzy, caseSensitive, options: opts } = buildStoreSearchRequest(state, {
      limit: pagination.limit || SEARCH_PAGE_SIZE,
      offset: state.searchResponse.hits.length,
      ...(state.searchResponse.search_run_id
        ? { searchRunId: state.searchResponse.search_run_id }
        : {}),
      includeFacets: false,
      includeContext: true,
    });
    set({ isLoadingMoreHits: true, loadMoreError: null });
    try {
      const next =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, opts)
          : await searchDocument(
              state.document!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              opts
            );
      if (requestId !== storeRuntime.activeSearchRequestId) return 0;
      let appendedCount = 0;
      set((curr) => {
        const mergedHits = [...curr.searchResponse.hits, ...next.hits];
        appendedCount = next.hits.length;
        const nextExcluded = buildExcludedIndicesFromMarkups(
          mergedHits,
          curr.document?.document_id,
          curr.exportMarkupStyle,
          curr.attachedMarkups
        );
        return {
          isLoadingMoreHits: false,
          loadMoreError: null,
          excludedHitIndicesForExport: nextExcluded,
          searchResponse: {
            ...curr.searchResponse,
            total_hits: next.total_hits ?? curr.searchResponse.total_hits,
            hits: mergedHits,
            pagination: next.pagination ?? curr.searchResponse.pagination,
            truncated: next.truncated,
          },
        };
      });
      return appendedCount;
    } catch (err) {
      if (requestId !== storeRuntime.activeSearchRequestId) return 0;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not load more matches. Try again.';
      set({ isLoadingMoreHits: false, loadMoreError: message });
      return 0;
    }
  },

  loadAllRemainingHits: async () => {
    const state = get();
    const pagination = state.searchResponse.pagination;
    if (!pagination?.has_more || state.isLoadingMoreHits) return false;
    const q = (state.lastSearchQuery || state.searchQuery).trim();
    if (!q) return false;
    const scope = state.searchScope;
    if (scope === 'ACTIVE_DOC' && !state.document) return false;
    const requestId = storeRuntime.activeSearchRequestId;
    const { modes, includeFuzzy, caseSensitive, options: opts } = buildStoreSearchRequest(state, {
      offset: state.searchResponse.hits.length,
      includeAll: true,
      ...(state.searchResponse.search_run_id
        ? { searchRunId: state.searchResponse.search_run_id }
        : {}),
      includeFacets: false,
      includeContext: true,
    });
    set({ isLoadingMoreHits: true, loadMoreError: null });
    try {
      const next =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, opts)
          : await searchDocument(
              state.document!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              opts
            );
      if (requestId !== storeRuntime.activeSearchRequestId) return false;
      set((curr) => {
        const mergedHits = [...curr.searchResponse.hits, ...next.hits];
        const nextExcluded = buildExcludedIndicesFromMarkups(
          mergedHits,
          curr.document?.document_id,
          curr.exportMarkupStyle,
          curr.attachedMarkups
        );
        return {
          isLoadingMoreHits: false,
          loadMoreError: null,
          excludedHitIndicesForExport: nextExcluded,
          searchResponse: {
            ...curr.searchResponse,
            total_hits: next.total_hits ?? curr.searchResponse.total_hits,
            hits: mergedHits,
            pagination: next.pagination ?? {
              limit: Math.max(1, mergedHits.length),
              offset: curr.searchResponse.hits.length,
              total_items: mergedHits.length,
              has_more: false,
            },
            truncated: false,
          },
        };
      });
      return true;
    } catch (err) {
      if (requestId !== storeRuntime.activeSearchRequestId) return false;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not load remaining matches. Try again.';
      set({ isLoadingMoreHits: false, loadMoreError: message });
      return false;
    }
  },

  toggleHighlights: () => {
    set((state) => ({ showHighlights: !state.showHighlights }));
  },

  setShowHighlights: (show) => {
    set({ showHighlights: show });
  },

  runSearch: async (
    scopeOverride?: SearchScope,
    options?: { preserveActiveHit?: boolean }
  ) => {
    const requestId = ++storeRuntime.activeSearchRequestId;
    const {
      document: docAtStart,
      searchQuery,
      searchResponse: prevResponse,
      activeHitIndex: prevActiveHitIndex,
    } = get();
    const scope = scopeOverride || get().searchScope;
    const q = searchQuery.trim();
    const preserveActiveHit = Boolean(options?.preserveActiveHit);
    const prevActiveHit =
      preserveActiveHit && prevActiveHitIndex >= 0
        ? prevResponse.hits[prevActiveHitIndex]
        : undefined;

    if (!q || (scope === 'ACTIVE_DOC' && !docAtStart)) {
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        searchError: null,
        isLoadingMoreHits: false,
        lastSearchQuery: '',
      });
      return;
    }

    set({
      isSearching: true,
      searchError: null,
      loadMoreError: null,
      isLoadingMoreHits: false,
      lastSearchQuery: q,
    });

    const { modes, includeFuzzy, caseSensitive, options: reqOptions } = buildStoreSearchRequest(
      get(),
      {
        limit: SEARCH_PAGE_SIZE,
        offset: 0,
        includeFacets: true,
        includeContext: true,
      }
    );

    try {
      const res =
        scope === 'ALL_VAULT'
          ? await searchVault(q, modes, includeFuzzy, caseSensitive, reqOptions)
          : await searchDocument(
              docAtStart!.document_id,
              q,
              modes,
              includeFuzzy,
              caseSensitive,
              reqOptions
            );

      if (requestId !== storeRuntime.activeSearchRequestId) return;

      const currentDoc = get().document;
      let targetHitIdx = -1;
      let nextActivePage = get().activePageNumber;
      const nextExcluded = buildExcludedIndicesFromMarkups(
        res.hits,
        currentDoc?.document_id,
        get().exportMarkupStyle,
        get().attachedMarkups
      );

      const isExactSearch = Boolean(
        get().exactOnly ||
          get().searchType === 'EXACT' ||
          res.search_type_applied?.toUpperCase() === 'EXACT'
      );

      const firstHit = res.hits.length > 0 ? res.hits[0] : undefined;
      const shouldAutoSelectFirstHit = Boolean(!preserveActiveHit && !isExactSearch && firstHit);
      const shouldSwitchDocForFirstHit = Boolean(
        shouldAutoSelectFirstHit &&
          firstHit?.document_id &&
          !sameDocId(firstHit.document_id, currentDoc?.document_id)
      );

      if (preserveActiveHit && prevActiveHit) {
        const matchedIdx = res.hits.findIndex((h) => isSameSearchHit(h, prevActiveHit));
        if (matchedIdx >= 0) {
          targetHitIdx = matchedIdx;
        }
      } else if (shouldAutoSelectFirstHit && firstHit && !shouldSwitchDocForFirstHit) {
        storeRuntime.activeDocumentLoadRequestId++;
        targetHitIdx = 0;
        nextActivePage = firstHit.page_number;
      }

      set({
        searchResponse: res,
        activeHitIndex: shouldSwitchDocForFirstHit ? -1 : targetHitIdx,
        activePageNumber: nextActivePage,
        excludedHitIndicesForExport: nextExcluded,
        isSearching: false,
        lastSearchQuery: q,
      });
    } catch (err) {
      if (requestId !== storeRuntime.activeSearchRequestId) return;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Search query failed. Check your pattern and try again.';
      set({
        searchResponse: EMPTY_SEARCH_RESPONSE,
        activeHitIndex: -1,
        excludedHitIndicesForExport: [],
        isSearching: false,
        isLoadingMoreHits: false,
        searchError: message,
        lastSearchQuery: q,
      });
    }
  },

  setActiveHit: async (index) => {
    const { searchResponse, document } = get();
    if (index >= 0 && index < searchResponse.hits.length) {
      const hit = searchResponse.hits[index];

      if (hit.document_id && (!document || hit.document_id !== document.document_id)) {
        set({ activeHitIndex: index });
        await get().switchDocumentAndPage(hit.document_id, hit.page_number);
      } else {
        storeRuntime.activeDocumentLoadRequestId++;
        set({
          activeHitIndex: index,
          activePageNumber: hit.page_number,
        });
      }
    }
  },

  jumpToNextHit: () => {
    const { activeHitIndex, searchResponse } = get();
    if (searchResponse.hits.length === 0) return;
    if (
      activeHitIndex === searchResponse.hits.length - 1 &&
      searchResponse.pagination?.has_more
    ) {
      void get()
        .loadMoreHits()
        .then((added) => {
          if (added > 0) {
            get().setActiveHit(activeHitIndex + 1);
          }
        });
      return;
    }
    const nextIdx = (activeHitIndex + 1) % searchResponse.hits.length;
    get().setActiveHit(nextIdx);
  },

  jumpToPrevHit: () => {
    const { activeHitIndex, searchResponse } = get();
    if (searchResponse.hits.length === 0) return;
    const prevIdx =
      (activeHitIndex - 1 + searchResponse.hits.length) % searchResponse.hits.length;
    get().setActiveHit(prevIdx);
  },
});
