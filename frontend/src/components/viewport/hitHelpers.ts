import type { MatchTier } from '../../types';

export type ExportMarkupStyle = 'CALLOUT_BOX' | 'HIGHLIGHT' | 'NONE';

export interface DrawingBox {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface ResizingState {
  annotationId: string;
  handle: 'nw' | 'ne' | 'se' | 'sw' | 'move';
  startMouseX: number;
  startMouseY: number;
  initialSvgBbox: { x: number; y: number; width: number; height: number };
}

export function getTierLabel(tier: MatchTier): string {
  switch (tier) {
    case 'EXACT_NATIVE':
      return 'Native';
    case 'EXACT_OCR':
      return 'OCR';
    case 'NORMALIZED_VARIANT':
      return 'Variant';
    case 'OCR_CONFUSION':
      return 'OCR Alt';
    case 'FUZZY_CANDIDATE':
      return 'Fuzzy';
    default:
      return 'Match';
  }
}

export function getTierColor(tier: MatchTier): string {
  switch (tier) {
    case 'EXACT_NATIVE':
      return 'var(--tier-1-native)';
    case 'EXACT_OCR':
      return 'var(--tier-2-ocr)';
    case 'NORMALIZED_VARIANT':
      return 'var(--tier-3-norm)';
    case 'OCR_CONFUSION':
      return 'var(--tier-4-conf)';
    case 'FUZZY_CANDIDATE':
      return 'var(--tier-5-fuzzy)';
    default:
      return 'var(--tier-1-native)';
  }
}

/**
 * Compute updated PDF-coordinate bounding box from an active resize/move drag.
 */
export function computeResizedPdfBbox(
  resizingState: ResizingState,
  pt: { x: number; y: number },
  pageWidthPoints: number,
  pageHeightPoints: number
): { x: number; y: number; width: number; height: number } {
  const dx = pt.x - resizingState.startMouseX;
  const dy = pt.y - resizingState.startMouseY;
  const { x: initX, y: initY, width: initW, height: initH } = resizingState.initialSvgBbox;

  let newX = initX;
  let newY = initY;
  let newW = initW;
  let newH = initH;

  if (resizingState.handle === 'move') {
    newX = Math.max(0, Math.min(pageWidthPoints - initW, initX + dx));
    newY = Math.max(0, Math.min(pageHeightPoints - initH, initY + dy));
  } else if (resizingState.handle === 'se') {
    newW = Math.max(10, Math.min(pageWidthPoints - initX, initW + dx));
    newH = Math.max(10, Math.min(pageHeightPoints - initY, initH + dy));
  } else if (resizingState.handle === 'sw') {
    newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
    newW = initX + initW - newX;
    newH = Math.max(10, Math.min(pageHeightPoints - initY, initH + dy));
  } else if (resizingState.handle === 'ne') {
    newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
    newH = initY + initH - newY;
    newW = Math.max(10, Math.min(pageWidthPoints - initX, initW + dx));
  } else if (resizingState.handle === 'nw') {
    newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
    newW = initX + initW - newX;
    newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
    newH = initY + initH - newY;
  }

  return {
    x: Math.round(newX * 10) / 10,
    y: Math.round((pageHeightPoints - (newY + newH)) * 10) / 10,
    width: Math.round(newW * 10) / 10,
    height: Math.round(newH * 10) / 10,
  };
}
