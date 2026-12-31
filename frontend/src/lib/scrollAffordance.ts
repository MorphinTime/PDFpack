export interface ScrollMetricsInput {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  wasShowingCueBar?: boolean;
  cueBarHeight?: number;
  thresholdPx?: number;
}

export interface ScrollAffordanceState {
  canScrollY: boolean;
  atTop: boolean;
  atBottom: boolean;
  canScrollUp: boolean;
  canScrollDown: boolean;
  canScrollX: boolean;
  atLeft: boolean;
  atRight: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

export const INITIAL_SCROLL_AFFORDANCE_STATE: ScrollAffordanceState = {
  canScrollY: false,
  atTop: true,
  atBottom: true,
  canScrollUp: false,
  canScrollDown: false,
  canScrollX: false,
  atLeft: true,
  atRight: true,
  canScrollLeft: false,
  canScrollRight: false,
};

/**
 * Pure scroll-state calculator for scrollable tables/rails with an external
 * cue bar. Accounting for `cueBarHeight` when the cue bar is already mounted
 * prevents hide/show oscillation when content sits near the fit boundary.
 */
export function computeScrollAffordance(metrics: ScrollMetricsInput): ScrollAffordanceState {
  const threshold = metrics.thresholdPx ?? 2;
  const clientHeight = Math.max(0, metrics.clientHeight);
  const scrollHeight = Math.max(0, metrics.scrollHeight);
  const clientWidth = Math.max(0, metrics.clientWidth);
  const scrollWidth = Math.max(0, metrics.scrollWidth);
  const cueExtra = metrics.wasShowingCueBar ? Math.max(0, metrics.cueBarHeight ?? 34) : 0;

  // Compare against the natural viewport height without the cue bar so
  // removing rows hides the bar cleanly as soon as everything fits again.
  const naturalHeight = clientHeight + cueExtra;
  const canScrollY = clientHeight > 0 && scrollHeight > naturalHeight + threshold;
  const atTop = !canScrollY || metrics.scrollTop <= threshold;
  const atBottom = !canScrollY || metrics.scrollTop + clientHeight >= scrollHeight - threshold;

  const canScrollX = clientWidth > 0 && scrollWidth > clientWidth + threshold;
  const atLeft = !canScrollX || metrics.scrollLeft <= threshold;
  const atRight = !canScrollX || metrics.scrollLeft + clientWidth >= scrollWidth - threshold;

  return {
    canScrollY,
    atTop,
    atBottom,
    canScrollUp: canScrollY && !atTop,
    canScrollDown: canScrollY && !atBottom,
    canScrollX,
    atLeft,
    atRight,
    canScrollLeft: canScrollX && !atLeft,
    canScrollRight: canScrollX && !atRight,
  };
}

export function isSameScrollAffordanceState(
  a: ScrollAffordanceState,
  b: ScrollAffordanceState
): boolean {
  return (
    a.canScrollY === b.canScrollY &&
    a.atTop === b.atTop &&
    a.atBottom === b.atBottom &&
    a.canScrollUp === b.canScrollUp &&
    a.canScrollDown === b.canScrollDown &&
    a.canScrollX === b.canScrollX &&
    a.atLeft === b.atLeft &&
    a.atRight === b.atRight &&
    a.canScrollLeft === b.canScrollLeft &&
    a.canScrollRight === b.canScrollRight
  );
}

/**
 * Pure A4 cover-page fit-zoom calculation using measured container geometry
 * instead of hardcoded offsets. Preserves exact 595 x 842 pt proportions.
 */
export function computePreviewFitZoom(params: {
  containerWidth: number;
  containerHeight: number;
  paddingX: number;
  paddingY: number;
  captionHeight: number;
  stageGap: number;
  shadowBuffer?: number;
  minZoom?: number;
  maxZoom?: number;
}): number {
  const shadowBuf = params.shadowBuffer ?? 4;
  const minZoom = params.minZoom ?? 40;
  const maxZoom = params.maxZoom ?? 140;
  const availW = Math.max(200, params.containerWidth - params.paddingX);
  const availH = Math.max(
    220,
    params.containerHeight - params.paddingY - params.captionHeight - params.stageGap - shadowBuf
  );
  const raw = Math.min(availW / 595, availH / 842) * 100;
  return Math.max(minZoom, Math.min(maxZoom, Math.floor(raw)));
}
