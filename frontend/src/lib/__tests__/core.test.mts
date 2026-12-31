import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifySessionToken } from '../auth-token.ts';
import { formatBytes, getErrorMessage } from '../format.ts';
import {
  formatIndexingStage,
  formatPageRouteLabel,
  getDeduplicatedUnindexedPages,
  getDocumentHealthState,
  getDocumentPageCounts,
  isDocumentBusy,
} from '../indexingStatus.ts';
import {
  buildStoreSearchRequest,
  buildSuggestUrl,
  countActiveSearchFilters,
  doesModeSupportFuzzy,
  extractExplicitNearDistance,
  formatHitOriginLabel,
  formatHitSourceLabel,
  formatSearchTypeLabel,
  getMatchTierExplanation,
  SEARCH_MODE_OPTIONS,
  transitionSearchType,
} from '../searchOptions.ts';
import {
  deleteDocumentRotationEntries,
  filterPdfFiles,
  isPdfFile,
  normalizePageOrientations,
  normalizeRotationAngle,
  resolveDocumentRotation,
  resolveEffectivePageRotation,
  setDocumentRotationEntry,
} from '../../store/workstationHelpers.ts';
import {
  cycleSortDirection,
  getNextRovingIndex,
  getSelectAllState,
} from '../../components/ui/helpers.ts';
import type { DocumentMeta } from '../../types/index.ts';

function toBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signJwt(payload: Record<string, unknown>, secret: string, alg = 'HS256'): Promise<string> {
  const headerB64 = toBase64Url(JSON.stringify({ alg, typ: 'JWT' }));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const data = `${headerB64}.${payloadB64}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

function makeDoc(overrides: Partial<DocumentMeta> = {}): DocumentMeta {
  return {
    document_id: 'doc-1',
    filename: 'sample.pdf',
    status: 'READY_FOR_SEARCH',
    sha256: 'abc123',
    total_pages: 3,
    pages: [
      {
        page_number: 1,
        width_points: 612,
        height_points: 792,
        rotation_degrees: 0,
        route: 'NATIVE_DIGITAL',
        status: 'INDEXED',
        native_char_count: 120,
      },
      {
        page_number: 2,
        width_points: 1224,
        height_points: 1584,
        rotation_degrees: 0,
        route: 'LARGE_DRAWING',
        status: 'PARTIAL_WARNING',
        native_char_count: 0,
      },
      {
        page_number: 3,
        width_points: 612,
        height_points: 792,
        rotation_degrees: 0,
        route: 'SCANNED_RASTER',
        status: 'INDEXED',
        native_char_count: 0,
      },
    ],
    unindexed_pages: [2],
    ...overrides,
  };
}

describe('verifySessionToken', () => {
  const newSecret = 'new_secret_key_for_unit_tests_at_least_32_chars';
  const oldSecret = 'old_secret_key_for_unit_tests_at_least_32_chars';

  it('accepts a valid HS256 JWT', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signJwt(
      { sub: 'u1', role: 'engineer', iss: 'pdfpack-api', aud: 'pdfpack-api', iat: now, exp: now + 3600 },
      newSecret
    );
    const payload = await verifySessionToken(token, newSecret);
    assert.equal(payload?.sub, 'u1');
    assert.equal(payload?.role, 'engineer');
  });

  it('accepts tokens signed with previousSecret during key rotation', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signJwt(
      { sub: 'u2', role: 'engineer', iss: 'pdfpack-api', aud: 'pdfpack-api', iat: now, exp: now + 3600 },
      oldSecret
    );
    assert.equal(await verifySessionToken(token, newSecret), null);
    const rotated = await verifySessionToken(token, newSecret, oldSecret);
    assert.equal(rotated?.sub, 'u2');
  });

  it('rejects expired tokens, wrong issuer/audience, and non-HS256 headers', async () => {
    const now = Math.floor(Date.now() / 1000);
    const expired = await signJwt(
      { sub: 'u1', role: 'engineer', iss: 'pdfpack-api', aud: 'pdfpack-api', iat: now - 7200, exp: now - 10 },
      newSecret
    );
    const badIss = await signJwt(
      { sub: 'u1', role: 'engineer', iss: 'other', aud: 'pdfpack-api', iat: now, exp: now + 3600 },
      newSecret
    );
    const badAlg = await signJwt(
      { sub: 'u1', role: 'engineer', iss: 'pdfpack-api', aud: 'pdfpack-api', iat: now, exp: now + 3600 },
      newSecret,
      'none'
    );
    assert.equal(await verifySessionToken(expired, newSecret), null);
    assert.equal(await verifySessionToken(badIss, newSecret), null);
    assert.equal(await verifySessionToken(badAlg, newSecret), null);
    assert.equal(await verifySessionToken(undefined, newSecret), null);
  });
});

describe('format helpers', () => {
  it('formats byte sizes cleanly', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(-50), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(1024 * 1024 * 120), '120 MB');
  });

  it('prefers canonical error.message over legacy detail', () => {
    assert.equal(
      getErrorMessage({ error: { message: 'Session storage is full.' }, detail: 'Old detail' }),
      'Session storage is full.'
    );
    assert.equal(getErrorMessage({ detail: 'Legacy error' }), 'Legacy error');
    assert.equal(getErrorMessage(new Error('Boom')), 'Boom');
    assert.equal(getErrorMessage('Plain string'), 'Plain string');
    assert.equal(getErrorMessage(null, 'Fallback'), 'Fallback');
  });
});

describe('indexingStatus helpers', () => {
  it('tracks busy state, deduplicated unindexed pages, and counts', () => {
    const doc = makeDoc({ status: 'EXTRACTING' });
    assert.equal(isDocumentBusy(doc, false), true);
    assert.equal(isDocumentBusy(null, true), true);
    assert.equal(isDocumentBusy(makeDoc(), false), false);

    assert.deepEqual(getDeduplicatedUnindexedPages(doc), [2]);
    const counts = getDocumentPageCounts(doc);
    assert.equal(counts.totalPages, 3);
    assert.equal(counts.indexedCount, 2);
    assert.equal(counts.warningCount, 1);
    assert.equal(counts.nativeCount, 1);
    assert.equal(counts.ocrCount, 2);
  });

  it('computes health state and plain-English labels', () => {
    assert.equal(
      getDocumentHealthState({
        document: makeDoc(),
        isUploading: false,
        isBackgroundIndexing: false,
        uploadStage: '',
      }),
      'warnings'
    );
    assert.equal(
      getDocumentHealthState({
        document: makeDoc({ unindexed_pages: [], pages: [] }),
        isUploading: false,
        isBackgroundIndexing: false,
        uploadStage: '',
      }),
      'indexed'
    );
    assert.equal(formatIndexingStage('INDEXING PAGES (4/10)'), 'Indexing page 4 of 10');
    assert.equal(formatIndexingStage('VALIDATING'), 'Checking file');
    assert.equal(formatPageRouteLabel('LARGE_DRAWING'), 'Large drawing');
  });
});

describe('searchOptions helpers', () => {
  const baseState = {
    exactOnly: false,
    includeFuzzy: false,
    caseSensitive: false,
    searchType: 'AUTO' as const,
    searchSortBy: 'PAGE' as const,
    fuzzyMaxDistance: 1 as const,
    proximityDistance: null,
    proximityMetric: 'CENTER' as const,
    sourceFilter: 'ALL' as const,
    tierFilter: 'ALL' as const,
    regionKindFilter: [] as string[],
    minConfidence: null,
  };

  it('exposes all 11 backend SearchType modes', () => {
    assert.equal(SEARCH_MODE_OPTIONS.length, 11);
    const values = new Set(SEARCH_MODE_OPTIONS.map((m) => m.value));
    for (const expected of [
      'AUTO',
      'WORD',
      'TAG',
      'PHRASE',
      'EXACT',
      'WILDCARD',
      'BOOLEAN',
      'PROXIMITY',
      'FUZZY',
      'SPEC_RANGE',
      'REGEX',
    ] as const) {
      assert.equal(values.has(expected), true);
    }
  });

  it('clears mode-forced flags when leaving EXACT or FUZZY', () => {
    const exact = transitionSearchType(baseState, 'EXACT');
    assert.deepEqual(exact, { searchType: 'EXACT', exactOnly: true, includeFuzzy: false });

    const backFromExact = transitionSearchType(exact, 'AUTO');
    assert.deepEqual(backFromExact, { searchType: 'AUTO', exactOnly: false, includeFuzzy: false });

    const fuzzy = transitionSearchType(exact, 'FUZZY');
    assert.deepEqual(fuzzy, { searchType: 'FUZZY', exactOnly: false, includeFuzzy: true });

    const backFromFuzzy = transitionSearchType(fuzzy, 'AUTO');
    assert.deepEqual(backFromFuzzy, { searchType: 'AUTO', exactOnly: false, includeFuzzy: false });

    // Manual flag toggled in AUTO stays intact when switching to BOOLEAN
    const manual = { searchType: 'AUTO' as const, exactOnly: true, includeFuzzy: false };
    assert.deepEqual(transitionSearchType(manual, 'BOOLEAN'), {
      searchType: 'BOOLEAN',
      exactOnly: true,
      includeFuzzy: false,
    });
  });

  it('builds identical filter payloads for search and pagination and counts active filters', () => {
    const rich = {
      ...baseState,
      searchType: 'PROXIMITY' as const,
      proximityDistance: 120,
      proximityMetric: 'EDGE' as const,
      sourceFilter: 'OCR' as const,
      regionKindFilter: ['BUBBLE', 'TABLE_CELL'],
      minConfidence: 0.75,
    };
    assert.equal(countActiveSearchFilters(rich), 6);

    const firstPage = buildStoreSearchRequest(rich, { limit: 200, offset: 0, includeFacets: true });
    const nextPage = buildStoreSearchRequest(rich, {
      limit: 200,
      offset: 200,
      searchRunId: 'run-1',
      includeFacets: false,
    });
    assert.deepEqual(firstPage.options.filters, nextPage.options.filters);
    assert.equal(firstPage.options.proximityDistance, 120);
    assert.equal(nextPage.options.proximityDistance, 120);
    assert.equal(firstPage.options.proximityMetric, 'EDGE');
    assert.equal(nextPage.options.proximityMetric, 'EDGE');
    assert.deepEqual(firstPage.options.filters, {
      source_types: ['OCR'],
      region_kinds: ['BUBBLE', 'TABLE_CELL'],
      min_confidence: 0.75,
    });
  });

  it('appends source_types only when source filter is narrowed on suggest URLs', () => {
    assert.equal(
      buildSuggestUrl('/api/v1', 'ACTIVE_DOC', 'valve', 'doc-1', 50, 'ALL'),
      '/api/v1/documents/doc-1/suggest?q=valve&limit=50'
    );
    assert.equal(
      buildSuggestUrl('/api/v1', 'ACTIVE_DOC', 'valve', 'doc-1', undefined, 'OCR'),
      '/api/v1/documents/doc-1/suggest?q=valve&source_types=OCR'
    );
    assert.equal(
      buildSuggestUrl('/api/v1', 'ALL_VAULT', 'pump', undefined, 25, 'NATIVE'),
      '/api/v1/vault/suggest?q=pump&limit=25&source_types=NATIVE'
    );
  });

  it('tracks fuzzy mode support and explicit NEAR/N overrides accurately', () => {
    assert.equal(doesModeSupportFuzzy('AUTO'), true);
    assert.equal(doesModeSupportFuzzy('WORD'), true);
    assert.equal(doesModeSupportFuzzy('TAG'), true);
    assert.equal(doesModeSupportFuzzy('PHRASE'), true);
    assert.equal(doesModeSupportFuzzy('WILDCARD'), false);
    assert.equal(doesModeSupportFuzzy('REGEX'), false);
    assert.equal(doesModeSupportFuzzy('SPEC_RANGE'), false);

    assert.equal(extractExplicitNearDistance('SUCTION NEAR/150 PUMP'), 150);
    assert.equal(extractExplicitNearDistance('suction near/72.5 pump'), 72.5);
    assert.equal(extractExplicitNearDistance('SUCTION NEAR PUMP'), null);
    assert.equal(extractExplicitNearDistance('VALVE'), null);

    // Fuzzy distance=2 is not counted on modes that do not run fuzzy matching
    assert.equal(
      countActiveSearchFilters({
        ...baseState,
        searchType: 'WILDCARD',
        includeFuzzy: true,
        fuzzyMaxDistance: 2,
      }),
      2
    );
    // proximityDistance is not counted when explicit NEAR/N overrides it
    assert.equal(
      countActiveSearchFilters(
        {
          ...baseState,
          proximityDistance: 50,
        },
        true,
        true
      ),
      0
    );
    assert.equal(
      countActiveSearchFilters(
        {
          ...baseState,
          proximityDistance: 50,
        },
        true,
        false
      ),
      1
    );
  });

  it('formats search mode, hit origin, source, and tier explanations accurately', () => {
    assert.equal(formatSearchTypeLabel('SPEC_RANGE'), 'Spec range');
    assert.equal(formatSearchTypeLabel('WORD'), 'Word');
    assert.equal(formatSearchTypeLabel(undefined), 'Auto');

    assert.equal(
      formatHitOriginLabel({ is_phrase: false, region_kind: 'WORD', context_snippet: 'VALVE' }),
      'Word'
    );
    assert.equal(
      formatHitOriginLabel({ is_phrase: true, region_kind: 'WORD', context_snippet: 'BALL VALVE' }),
      'Phrase'
    );
    assert.equal(
      formatHitOriginLabel({ is_phrase: false, region_kind: 'BUBBLE', context_snippet: 'PT-001A' }),
      'Bubble tag'
    );
    assert.equal(
      formatHitOriginLabel({ is_phrase: false, region_kind: 'TABLE_CELL', context_snippet: '150 PSI' }),
      'Table cell'
    );
    assert.equal(
      formatHitOriginLabel({
        is_phrase: false,
        region_kind: 'WORD',
        matched_spec: { dimension: 'PRESSURE', canonical_value: 150, raw_unit: 'PSI', raw_text: '150 PSI' },
        context_snippet: '150 PSI',
      }),
      'Spec'
    );
    assert.equal(
      formatHitOriginLabel({ is_phrase: false, region_kind: 'WORD', context_snippet: 'PROXIMITY [A] NEAR/50 [B]' }),
      'Nearby'
    );

    assert.equal(formatHitSourceLabel({ source_type: 'NATIVE', match_tier: 'EXACT_NATIVE' }), 'Native');
    assert.equal(formatHitSourceLabel({ source_type: 'OCR', match_tier: 'NORMALIZED_VARIANT' }), 'OCR');
    assert.equal(formatHitSourceLabel({ match_tier: 'EXACT_OCR' }), 'OCR');

    assert.match(getMatchTierExplanation('OCR_CONFUSION', 75), /75%/);
    assert.match(getMatchTierExplanation('EXACT_NATIVE', 100), /digital text/i);
  });
});

describe('document rotation persistence helpers', () => {
  it('normalizes rotation angles to 0/90/180/270', () => {
    assert.equal(normalizeRotationAngle(0), 0);
    assert.equal(normalizeRotationAngle(90), 90);
    assert.equal(normalizeRotationAngle(360), 0);
    assert.equal(normalizeRotationAngle(450), 90);
    assert.equal(normalizeRotationAngle(-90), 270);
    assert.equal(normalizeRotationAngle(92), 90);
    assert.equal(normalizeRotationAngle('bad'), 0);
  });

  it('normalizes page orientation overrides and ignores invalid page keys', () => {
    assert.deepEqual(
      normalizePageOrientations({ 1: 90, 2: -90, 0: 90, '-1': 180, abc: 90, 3: 450 }),
      { 1: 90, 2: 270, 3: 90 }
    );
    assert.deepEqual(normalizePageOrientations(null), {});
  });

  it('stores, isolates, resolves case-insensitively, and prunes per-document rotations', () => {
    let map = {};
    map = setDocumentRotationEntry(map, 'Doc-A', { rotation: 90, pageOrientations: {} });
    map = setDocumentRotationEntry(map, 'doc-b', {
      rotation: 0,
      pageOrientations: { 2: 180 },
    });

    assert.deepEqual(resolveDocumentRotation(map, 'doc-a'), {
      rotation: 90,
      pageOrientations: {},
    });
    assert.deepEqual(resolveDocumentRotation(map, 'DOC-B'), {
      rotation: 0,
      pageOrientations: { 2: 180 },
    });
    assert.deepEqual(resolveDocumentRotation(map, 'doc-c'), {
      rotation: 0,
      pageOrientations: {},
    });

    // Resetting back to default removes the entry
    map = setDocumentRotationEntry(map, 'DOC-A', { rotation: 0, pageOrientations: {} });
    assert.equal('doc-a' in map, false);

    // Deleting removes matching doc IDs case-insensitively
    map = deleteDocumentRotationEntries(map, ['DOC-B']);
    assert.deepEqual(map, {});
  });

  it('gives per-page overrides precedence over document rotation', () => {
    assert.equal(resolveEffectivePageRotation(90, { 2: 180 }, 1), 90);
    assert.equal(resolveEffectivePageRotation(90, { 2: 180 }, 2), 180);
    assert.equal(resolveEffectivePageRotation(90, { 2: 0 }, 2), 0);
  });
});

describe('UI control helpers', () => {
  it('computes checkbox select-all unchecked, indeterminate, and checked states', () => {
    assert.equal(getSelectAllState(0, 0), 'unchecked');
    assert.equal(getSelectAllState(0, 5), 'unchecked');
    assert.equal(getSelectAllState(1, 5), 'indeterminate');
    assert.equal(getSelectAllState(4, 5), 'indeterminate');
    assert.equal(getSelectAllState(5, 5), 'checked');
  });

  it('wraps roving tabindex focus cleanly across orientations', () => {
    assert.equal(getNextRovingIndex(0, 'ArrowRight', 3, 'horizontal'), 1);
    assert.equal(getNextRovingIndex(2, 'ArrowRight', 3, 'horizontal'), 0);
    assert.equal(getNextRovingIndex(0, 'ArrowLeft', 3, 'horizontal'), 2);
    assert.equal(getNextRovingIndex(1, 'Home', 3, 'horizontal'), 0);
    assert.equal(getNextRovingIndex(1, 'End', 3, 'horizontal'), 2);
    assert.equal(getNextRovingIndex(0, 'ArrowDown', 3, 'horizontal'), null);
    assert.equal(getNextRovingIndex(0, 'ArrowDown', 3, 'vertical'), 1);
    assert.equal(getNextRovingIndex(0, 'ArrowUp', 3, 'vertical'), 2);
    assert.equal(getNextRovingIndex(0, 'ArrowRight', 0, 'both'), null);
  });

  it('cycles table sort direction none -> ascending -> descending -> none', () => {
    assert.equal(cycleSortDirection('none'), 'ascending');
    assert.equal(cycleSortDirection('ascending'), 'descending');
    assert.equal(cycleSortDirection('descending'), 'none');
  });
});

describe('PDF file filter helpers', () => {
  it('accepts .pdf extensions case-insensitively or application/pdf MIME types', () => {
    assert.equal(isPdfFile({ name: 'drawing.pdf', type: '' }), true);
    assert.equal(isPdfFile({ name: 'DRAWING.PDF', type: 'application/octet-stream' }), true);
    assert.equal(isPdfFile({ name: 'blob', type: 'application/pdf' }), true);
    assert.equal(isPdfFile({ name: 'notes.txt', type: 'text/plain' }), false);
  });

  it('filters mixed file lists down to PDF files only', () => {
    const a = { name: 'a.pdf', type: 'application/pdf' } as File;
    const b = { name: 'b.png', type: 'image/png' } as File;
    const c = { name: 'c.PDF', type: '' } as File;
    assert.deepEqual(filterPdfFiles([a, b, c]), [a, c]);
    assert.deepEqual(filterPdfFiles(null), []);
  });
});
