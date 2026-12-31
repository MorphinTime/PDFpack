import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  formatSearchCountSummary,
  resolveCheckedSheetsCount,
  resolveSearchCounts,
} from '../../components/evidence-matrix/matchHelpers.ts';

test('resolveCheckedSheetsCount uses pages_scanned when non-zero', () => {
  assert.equal(
    resolveCheckedSheetsCount(
      { pages_scanned: 4, zero_result_reason: 'NO_MATCH', unindexed_pages: [] },
      { total_pages: 26, unindexed_pages: [] }
    ),
    4
  );
});

test('resolveCheckedSheetsCount falls back to indexed document pages when pruning scanned 0 hydrated pages', () => {
  assert.equal(
    resolveCheckedSheetsCount(
      { pages_scanned: 0, zero_result_reason: 'NO_MATCH', unindexed_pages: [] },
      { total_pages: 26, unindexed_pages: [] }
    ),
    26
  );
});

test('resolveCheckedSheetsCount subtracts unindexed pages on partial coverage', () => {
  assert.equal(
    resolveCheckedSheetsCount(
      { pages_scanned: 0, zero_result_reason: 'PARTIAL_COVERAGE', unindexed_pages: [3, 7, 9] },
      { total_pages: 26, unindexed_pages: [3, 7, 9] }
    ),
    23
  );
});

test('resolveCheckedSheetsCount returns 0 when document has no indexed content or is null', () => {
  assert.equal(
    resolveCheckedSheetsCount(
      { pages_scanned: 0, zero_result_reason: 'NO_INDEXED_CONTENT', unindexed_pages: [] },
      { total_pages: 26, unindexed_pages: [] }
    ),
    0
  );
  assert.equal(
    resolveCheckedSheetsCount(
      { pages_scanned: 0, zero_result_reason: 'NO_MATCH', unindexed_pages: [] },
      null
    ),
    0
  );
});

test('resolveSearchCounts uses complete facets.by_tier over full result set instead of loaded slice math', () => {
  const counts = resolveSearchCounts({
    total_hits: 287,
    hits: [
      ...Array.from({ length: 199 }, () => ({ match_tier: 'EXACT_NATIVE' })),
      { match_tier: 'OCR_CONFUSION' },
    ] as never,
    facets: {
      by_tier: {
        EXACT_NATIVE: 250,
        EXACT_OCR: 20,
        NORMALIZED_VARIANT: 10,
        OCR_CONFUSION: 5,
        FUZZY_CANDIDATE: 2,
      },
      by_source_type: {},
      by_document: [],
      top_pages: [],
    },
  });

  assert.deepEqual(counts, {
    total: 287,
    exact: 270,
    variant: 10,
    lookalike: 7,
    loaded: {
      total: 200,
      exact: 199,
      variant: 0,
      lookalike: 1,
    },
    isPartiallyLoaded: true,
    source: 'facets',
  });
  assert.equal(
    formatSearchCountSummary(counts),
    '270 exact, 10 variant, 7 lookalike (200/287 loaded)'
  );
});

test('resolveSearchCounts never subtracts loaded lookalikes from total_hits when facets are absent', () => {
  const counts = resolveSearchCounts({
    total_hits: 287,
    hits: [
      { match_tier: 'EXACT_NATIVE' },
      { match_tier: 'NORMALIZED_VARIANT' },
      { match_tier: 'OCR_CONFUSION' },
      { match_tier: 'FUZZY_CANDIDATE' },
    ] as never,
    facets: null,
  });

  assert.deepEqual(counts, {
    total: 287,
    exact: 1,
    variant: 1,
    lookalike: 2,
    loaded: {
      total: 4,
      exact: 1,
      variant: 1,
      lookalike: 2,
    },
    isPartiallyLoaded: true,
    source: 'loaded',
  });
  assert.equal(
    formatSearchCountSummary(counts),
    '287 matches (4/287 loaded: 1 exact, 1 variant, 2 lookalike)'
  );
});

test('resolveSearchCounts separates exact, variant, and lookalike when fully loaded without facets', () => {
  const counts = resolveSearchCounts({
    total_hits: 38,
    hits: [
      ...Array.from({ length: 31 }, () => ({ match_tier: 'EXACT_NATIVE' })),
      ...Array.from({ length: 4 }, () => ({ match_tier: 'NORMALIZED_VARIANT' })),
      ...Array.from({ length: 3 }, () => ({ match_tier: 'OCR_CONFUSION' })),
    ] as never,
    facets: null,
  });

  assert.equal(counts.total, 38);
  assert.equal(counts.exact, 31);
  assert.equal(counts.variant, 4);
  assert.equal(counts.lookalike, 3);
  assert.equal(counts.isPartiallyLoaded, false);
  assert.equal(formatSearchCountSummary(counts), '31 exact, 4 variant, 3 lookalike');
});

test('searchSlice does not auto-select first hit / Sheet 1 on exact search', () => {
  const slicePath = path.resolve(process.cwd(), 'src/store/slices/searchSlice.ts');
  const src = fs.readFileSync(slicePath, 'utf8');
  assert.match(src, /const isExactSearch = Boolean\(/);
  assert.match(src, /!preserveActiveHit && !isExactSearch && firstHit/);
  assert.match(src, /let targetHitIdx = -1;/);
});

test('SearchSuggestDropdown labels raw index counts clearly instead of misleading hits', () => {
  const ddPath = path.resolve(process.cwd(), 'src/components/SearchSuggestDropdown.tsx');
  const src = fs.readFileSync(ddPath, 'utf8');
  assert.match(src, /Suggestions in vault/);
  assert.match(src, /Suggestions in this PDF/);
  assert.match(src, /indexed/);
  assert.doesNotMatch(src, /Matches in vault/);
  assert.doesNotMatch(src, /Matches in this PDF/);
});
