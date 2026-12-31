'use client';

import { useEffect, useMemo, useState } from 'react';
import { searchDocument } from '../../lib/api';
import { buildStoreSearchRequest } from '../../lib/searchOptions';
import { useWorkstationStore } from '../../store/useWorkstationStore';
import { isSameSearchHit, sameDocId } from '../../store/workstationHelpers';
import type { DocumentMeta, SearchHit, SearchResponse } from '../../types';

export function usePageHits(
  document: DocumentMeta | null,
  searchResponse: SearchResponse | null,
  activePageNumber: number
): SearchHit[] {
  const loadedPageHits = useMemo(
    () =>
      (searchResponse?.hits || []).filter((h) => {
        if (h.document_id && document && !sameDocId(h.document_id, document.document_id)) {
          return false;
        }
        return h.page_number === activePageNumber;
      }),
    [searchResponse?.hits, document, activePageNumber]
  );

  const expectedPageHitCount = useMemo(() => {
    const byPage = searchResponse?.facets?.by_page;
    if (!byPage || !document) return undefined;
    return byPage.find(
      (p) => p.page_number === activePageNumber && sameDocId(p.document_id, document.document_id)
    )?.count;
  }, [searchResponse?.facets?.by_page, document, activePageNumber]);

  const pageFetchKey =
    document && searchResponse?.search_run_id
      ? `${searchResponse.search_run_id}:${document.document_id}:${activePageNumber}`
      : null;

  const [fetchedPageHits, setFetchedPageHits] = useState<{
    key: string;
    hits: SearchHit[];
  } | null>(null);

  useEffect(() => {
    if (!pageFetchKey || !document) return;
    if (!searchResponse?.pagination?.has_more) return;
    if (expectedPageHitCount !== undefined && loadedPageHits.length >= expectedPageHitCount) return;

    const storeState = useWorkstationStore.getState();
    const query = storeState.lastSearchQuery.trim();
    if (!query) return;

    let cancelled = false;
    const { modes, includeFuzzy, caseSensitive, options: reqOptions } = buildStoreSearchRequest(
      storeState,
      {
        includeFacets: false,
        includeContext: false,
      }
    );

    searchDocument(document.document_id, query, modes, includeFuzzy, caseSensitive, {
      ...reqOptions,
      includeAll: true,
      filters: {
        ...reqOptions.filters,
        page_numbers: [activePageNumber],
      },
    })
      .then((res) => {
        if (!cancelled) {
          setFetchedPageHits({ key: pageFetchKey, hits: res.hits });
        }
      })
      .catch(() => {
        // Keep loaded hits if on-demand page fetch fails
      });

    return () => {
      cancelled = true;
    };
  }, [
    pageFetchKey,
    document,
    activePageNumber,
    searchResponse?.pagination?.has_more,
    expectedPageHitCount,
    loadedPageHits.length,
  ]);

  // Highlight all occurrences on the active page, preserving loaded hit object identity
  return useMemo(() => {
    if (
      !pageFetchKey ||
      !fetchedPageHits ||
      fetchedPageHits.key !== pageFetchKey ||
      fetchedPageHits.hits.length <= loadedPageHits.length
    ) {
      return loadedPageHits;
    }
    return fetchedPageHits.hits.map(
      (fh) => loadedPageHits.find((lh) => isSameSearchHit(lh, fh)) ?? fh
    );
  }, [pageFetchKey, fetchedPageHits, loadedPageHits]);
}
