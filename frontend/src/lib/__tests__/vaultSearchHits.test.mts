import assert from 'node:assert/strict';
import test from 'node:test';
import type { SearchHit, SearchResponse } from '../../types/index.ts';
import {
  countMatchedDocs,
  getDocHitCount,
  resolveVaultSearchHitCounts,
  sumDocHitCounts,
} from '../vaultSearchHits.ts';

function makeHit(documentId: string, pageNumber = 1): SearchHit {
  return {
    document_id: documentId,
    page_number: pageNumber,
    match_tier: 'EXACT_NATIVE',
    matched_text: 'P-101',
    confidence: 1,
    bbox: { x: 0, y: 0, width: 10, height: 10 },
    context_snippet: 'P-101',
  };
}

function makeResponse(overrides: Partial<SearchResponse> = {}): Pick<SearchResponse, 'hits' | 'facets'> {
  return {
    hits: [],
    facets: {
      by_tier: {},
      by_source_type: {},
      by_document: [],
      top_pages: [],
    },
    ...overrides,
  };
}

test('inactive when scope is ACTIVE_DOC, query is empty, or search is running', () => {
  const response = makeResponse({
    facets: {
      by_tier: {},
      by_source_type: {},
      by_document: [{ document_id: 'doc-1', filename: 'a.pdf', count: 5 }],
      top_pages: [],
    },
  });

  assert.equal(
    resolveVaultSearchHitCounts({
      searchScope: 'ACTIVE_DOC',
      lastSearchQuery: 'P-101',
      isSearching: false,
      searchResponse: response,
    }).isActive,
    false
  );

  assert.equal(
    resolveVaultSearchHitCounts({
      searchScope: 'ALL_VAULT',
      lastSearchQuery: '   ',
      isSearching: false,
      searchResponse: response,
    }).isActive,
    false
  );

  assert.equal(
    resolveVaultSearchHitCounts({
      searchScope: 'ALL_VAULT',
      lastSearchQuery: 'P-101',
      isSearching: true,
      searchResponse: response,
    }).isActive,
    false
  );
});

test('uses full facets.by_document counts over paginated hits and normalizes IDs', () => {
  const response = makeResponse({
    hits: [makeHit('doc-a', 1)],
    facets: {
      by_tier: { EXACT_NATIVE: 12 },
      by_source_type: { NATIVE: 12 },
      by_document: [
        { document_id: ' DOC-A ', filename: 'alpha.pdf', count: 9 },
        { document_id: 'doc-b', filename: 'beta.pdf', count: 3 },
        { document_id: 'doc-zero', filename: 'zero.pdf', count: 0 },
      ],
      top_pages: [],
    },
  });

  const summary = resolveVaultSearchHitCounts({
    searchScope: 'ALL_VAULT',
    lastSearchQuery: 'P-101',
    isSearching: false,
    searchResponse: response,
  });

  assert.equal(summary.isActive, true);
  assert.equal(summary.totalMatchedDocs, 2);
  assert.equal(getDocHitCount(summary.countsByDocId, 'DOC-A'), 9);
  assert.equal(getDocHitCount(summary.countsByDocId, 'doc-b'), 3);
  assert.equal(getDocHitCount(summary.countsByDocId, 'doc-zero'), 0);
  assert.equal(getDocHitCount(summary.countsByDocId, 'missing'), 0);
});

test('stays active with zero matched docs when facets.by_document is empty', () => {
  const summary = resolveVaultSearchHitCounts({
    searchScope: 'ALL_VAULT',
    lastSearchQuery: 'missing-tag',
    isSearching: false,
    searchResponse: makeResponse(),
  });

  assert.equal(summary.isActive, true);
  assert.equal(summary.totalMatchedDocs, 0);
  assert.equal(summary.countsByDocId.size, 0);
});

test('falls back to loaded hits only when facets are absent', () => {
  const summary = resolveVaultSearchHitCounts({
    searchScope: 'ALL_VAULT',
    lastSearchQuery: 'P-101',
    isSearching: false,
    searchResponse: makeResponse({
      facets: null,
      hits: [makeHit('doc-1', 1), makeHit('doc-1', 2), makeHit('doc-2', 1)],
    }),
  });

  assert.equal(summary.isActive, true);
  assert.equal(summary.totalMatchedDocs, 2);
  assert.equal(getDocHitCount(summary.countsByDocId, 'doc-1'), 2);
  assert.equal(getDocHitCount(summary.countsByDocId, 'doc-2'), 1);
});

test('countMatchedDocs and sumDocHitCounts aggregate visible lists and duplicate clusters', () => {
  const counts = new Map<string, number>([
    ['d1', 4],
    ['d3', 7],
  ]);
  const docs = [
    { document_id: 'd1' },
    { document_id: 'd2' },
    { document_id: 'd3' },
  ];

  assert.equal(countMatchedDocs(docs, counts), 2);
  assert.equal(sumDocHitCounts(docs, counts), 11);
  assert.equal(sumDocHitCounts([{ document_id: 'd2' }], counts), 0);
});
