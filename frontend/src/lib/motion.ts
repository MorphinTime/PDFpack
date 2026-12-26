/**
 * Shared motion tokens and reduced-motion helper.
 * Mirrors CSS custom properties in `src/app/styles/01-base-tokens.css` so
 * CSS transitions, WAAPI overlays, and JS timers share one source of truth.
 */
export const MOTION_EASE = {
  standard: 'cubic-bezier(0.22, 1, 0.36, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  celebrate: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
} as const;

export const MOTION_DUR = {
  instant: 120,
  fast: 150,
  normal: 200,
  emphasis: 280,
} as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
