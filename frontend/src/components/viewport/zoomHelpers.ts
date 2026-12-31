export const VIEWPORT_MAT_PAD = 32;
export const ZOOM_MIN = 25;
export const ZOOM_MAX = 500;
export const ZOOM_LAMBDA_BUTTON = 20; // ~150ms to 95%, ~230ms to 99% (no overshoot)
export const ZOOM_LAMBDA_WHEEL = 16;  // ~188ms to 95%, ~288ms to 99% (smooth notch glide)
export const ZOOM_LAMBDA_PINCH = 28;  // ~107ms to 95%, ~164ms to 99% (tight trackpad tracking)

export const clampZoom = (value: number): number => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value));

export type ActionFlashKey = 'zoomOut' | 'zoomReset' | 'zoomIn' | 'fitWindow';

export interface ZoomReadoutHandle {
  setPreview: (baseZoom: number, value: number) => void;
  clear: () => void;
}

export interface ZoomAnchor {
  pointerX: number;
  pointerY: number;
  fracX: number;
  fracY: number;
}

export interface ActiveZoomMotion {
  rafId: number | null;
  lastNow: number;
  liveZoom: number;
  targetZoom: number;
  baseZoom: number;
  baseW: number;
  baseH: number;
  baseCx: number;
  baseCy: number;
  viewW: number;
  viewH: number;
  rotation: number;
  anchor: ZoomAnchor;
  lambda: number;
  tx: number;
  ty: number;
  lastReadoutInt: number;
}
