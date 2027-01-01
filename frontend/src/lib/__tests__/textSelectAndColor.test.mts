import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeSelectionSvgBounds,
  findNearestWordIndex,
  findWordIndexAtPoint,
  hexToRgba,
  joinSelectedWords,
  selectWordRange,
  wordToSvgRect,
} from '../../components/viewport/textSelectHelpers.ts';
import {
  makeAttachedMarkupId,
  toAttachedMarkupRecord,
} from '../../store/workstationHelpers.ts';
import { computeResizedPdfBbox } from '../../components/viewport/hitHelpers.ts';
import type { PageWord, SearchHit } from '../../types/index.ts';

const PAGE_HEIGHT = 800;

const SAMPLE_WORDS: PageWord[] = [
  {
    id: 'w1',
    text: 'PUMP',
    bbox: { x: 100, y: 700, width: 40, height: 14 },
    source_type: 'NATIVE_PDF',
    reading_order: 0,
  },
  {
    id: 'w2',
    text: 'P-101',
    bbox: { x: 146, y: 700, width: 44, height: 14 },
    source_type: 'OCR_WORD',
    reading_order: 1,
  },
  {
    id: 'w3',
    text: 'REV',
    bbox: { x: 196, y: 700, width: 30, height: 14 },
    source_type: 'NATIVE_PDF',
    reading_order: 2,
  },
  {
    id: 'w4',
    text: 'A',
    bbox: { x: 232, y: 700, width: 12, height: 14 },
    source_type: 'OCR_WORD',
    reading_order: 3,
  },
];

test('wordToSvgRect converts canonical bottom-left PDF coordinates to SVG top-left', () => {
  const rect = wordToSvgRect(SAMPLE_WORDS[0], PAGE_HEIGHT);
  assert.deepEqual(rect, { x: 100, y: 86, width: 40, height: 14 });
});

test('findWordIndexAtPoint hits word inside bbox and misses empty canvas', () => {
  assert.equal(findWordIndexAtPoint(SAMPLE_WORDS, { x: 110, y: 92 }, PAGE_HEIGHT), 0);
  assert.equal(findWordIndexAtPoint(SAMPLE_WORDS, { x: 160, y: 92 }, PAGE_HEIGHT), 1);
  assert.equal(findWordIndexAtPoint(SAMPLE_WORDS, { x: 500, y: 500 }, PAGE_HEIGHT), -1);
});

test('findNearestWordIndex finds closest word for drag-select from margins', () => {
  assert.equal(findNearestWordIndex(SAMPLE_WORDS, { x: 90, y: 92 }, PAGE_HEIGHT), 0);
  assert.equal(findNearestWordIndex(SAMPLE_WORDS, { x: 250, y: 92 }, PAGE_HEIGHT), 3);
  assert.equal(findNearestWordIndex([], { x: 10, y: 10 }, PAGE_HEIGHT), -1);
});

test('selectWordRange returns words in reading order for forward and reverse drags', () => {
  const forward = selectWordRange(SAMPLE_WORDS, 0, 2);
  const reverse = selectWordRange(SAMPLE_WORDS, 2, 0);
  assert.equal(joinSelectedWords(forward), 'PUMP P-101 REV');
  assert.equal(joinSelectedWords(reverse), 'PUMP P-101 REV');
  assert.equal(joinSelectedWords(selectWordRange(SAMPLE_WORDS, 1, 1)), 'P-101');
});

test('computeSelectionSvgBounds wraps all selected words in SVG space', () => {
  const bounds = computeSelectionSvgBounds(selectWordRange(SAMPLE_WORDS, 0, 2), PAGE_HEIGHT);
  assert.deepEqual(bounds, { x: 100, y: 86, width: 126, height: 14 });
  assert.equal(computeSelectionSvgBounds([], PAGE_HEIGHT), null);
});

test('hexToRgba parses 3- and 6-digit hex and falls back cleanly on invalid input', () => {
  assert.equal(hexToRgba('#2563EB', 0.25), 'rgba(37, 99, 235, 0.25)');
  assert.equal(hexToRgba('#0f0', 0.5), 'rgba(0, 255, 0, 0.5)');
  assert.equal(hexToRgba('invalid', 0.1), 'rgba(220, 38, 38, 0.1)');
});

test('toAttachedMarkupRecord attaches active colour while keeping style shape separate', () => {
  const hit: SearchHit = {
    page_number: 1,
    matched_text: 'P-101',
    confidence: 0.95,
    match_tier: 'EXACT_OCR',
    bbox: { x: 146, y: 700, width: 44, height: 14 },
    context_snippet: 'PUMP P-101 REV A',
  };

  const cadRec = toAttachedMarkupRecord(hit, 'doc-1', 'sample.pdf', 'CALLOUT_BOX', 'P-101', '#2563EB');
  assert.equal(cadRec.style, 'CALLOUT_BOX');
  assert.equal(cadRec.hit.color, '#2563EB');
  assert.equal(cadRec.id, makeAttachedMarkupId('doc-1', hit, 'CALLOUT_BOX'));

  const hlRec = toAttachedMarkupRecord(hit, 'doc-1', 'sample.pdf', 'HIGHLIGHT', 'P-101', '#10B981');
  assert.equal(hlRec.style, 'HIGHLIGHT');
  assert.equal(hlRec.hit.color, '#10B981');
  assert.equal(hlRec.id, makeAttachedMarkupId('doc-1', hit, 'HIGHLIGHT'));
});

test('computeResizedPdfBbox preserves manual markup drag move/resize behavior', () => {
  const moved = computeResizedPdfBbox(
    {
      annotationId: 'a1',
      handle: 'move',
      startMouseX: 100,
      startMouseY: 100,
      initialSvgBbox: { x: 80, y: 80, width: 50, height: 20 },
    },
    { x: 120, y: 110 },
    612,
    792
  );
  assert.deepEqual(moved, { x: 100, y: 682, width: 50, height: 20 });

  const resized = computeResizedPdfBbox(
    {
      annotationId: 'a1',
      handle: 'se',
      startMouseX: 130,
      startMouseY: 100,
      initialSvgBbox: { x: 80, y: 80, width: 50, height: 20 },
    },
    { x: 160, y: 115 },
    612,
    792
  );
  assert.deepEqual(resized, { x: 80, y: 677, width: 80, height: 35 });
});
