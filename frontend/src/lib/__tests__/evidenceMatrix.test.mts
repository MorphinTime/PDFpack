import test from 'node:test';
import assert from 'node:assert/strict';

import {
  countExactAndLookalike,
  resolveCheckedSheetsCount,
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

test('countExactAndLookalike separates exact and lookalike counts from total hits', () => {
  const counts = countExactAndLookalike(
    [
      { match_tier: 'EXACT_NATIVE' } as never,
      { match_tier: 'OCR_CONFUSION' } as never,
      { match_tier: 'FUZZY_CANDIDATE' } as never,
    ],
    288
  );
  assert.deepEqual(counts, { exact: 286, lookalike: 2 });
});
