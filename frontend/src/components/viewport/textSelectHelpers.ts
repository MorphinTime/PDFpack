import type { PageWord } from '../../types';

export interface SvgPoint {
  x: number;
  y: number;
}

export interface SvgRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Converts a canonical bottom-left PDF word bbox to SVG top-left coordinates.
 */
export function wordToSvgRect(word: PageWord, pageHeightPoints: number): SvgRect {
  return {
    x: word.bbox.x,
    y: pageHeightPoints - (word.bbox.y + word.bbox.height),
    width: word.bbox.width,
    height: word.bbox.height,
  };
}

/**
 * Returns the index of the word containing `pt` in SVG space (with optional padding tolerance).
 */
export function findWordIndexAtPoint(
  words: PageWord[],
  pt: SvgPoint,
  pageHeightPoints: number,
  tolerance = 1.5
): number {
  for (let i = 0; i < words.length; i++) {
    const r = wordToSvgRect(words[i], pageHeightPoints);
    if (
      pt.x >= r.x - tolerance &&
      pt.x <= r.x + r.width + tolerance &&
      pt.y >= r.y - tolerance &&
      pt.y <= r.y + r.height + tolerance
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Returns the index of the nearest word to `pt` in SVG space, or -1 if words is empty.
 */
export function findNearestWordIndex(
  words: PageWord[],
  pt: SvgPoint,
  pageHeightPoints: number
): number {
  if (words.length === 0) return -1;
  let bestIdx = -1;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < words.length; i++) {
    const r = wordToSvgRect(words[i], pageHeightPoints);
    const dx = pt.x < r.x ? r.x - pt.x : pt.x > r.x + r.width ? pt.x - (r.x + r.width) : 0;
    const dy = pt.y < r.y ? r.y - pt.y : pt.y > r.y + r.height ? pt.y - (r.y + r.height) : 0;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Selects a contiguous reading-order slice of words between anchor and focus indices.
 */
export function selectWordRange(
  words: PageWord[],
  anchorIdx: number,
  focusIdx: number
): PageWord[] {
  if (words.length === 0) return [];
  if (anchorIdx < 0 || focusIdx < 0) return [];
  const start = Math.max(0, Math.min(anchorIdx, focusIdx));
  const end = Math.min(words.length - 1, Math.max(anchorIdx, focusIdx));
  return words.slice(start, end + 1);
}

/**
 * Joins selected words in reading order into a clean copy/search string.
 */
export function joinSelectedWords(selectedWords: PageWord[]): string {
  return selectedWords
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes the bounding rectangle covering all selected words in SVG space.
 */
export function computeSelectionSvgBounds(
  selectedWords: PageWord[],
  pageHeightPoints: number
): SvgRect | null {
  if (selectedWords.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const w of selectedWords) {
    const r = wordToSvgRect(w, pageHeightPoints);
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Converts a #RGB or #RRGGBB hex colour string to rgba(r, g, b, alpha).
 */
export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = (hex || '').trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(220, 38, 38, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
