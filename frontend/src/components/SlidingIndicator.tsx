'use client';

import React, { useLayoutEffect, useState, useCallback, useEffect } from 'react';

interface SlidingPillProps {
  /** Ref to the positioned container holding selectable children */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Changes whenever the active selection changes (triggers re-measurement) */
  activeKey: string | number;
  /** Optional variant: 'default' (spring follow-through), 'fast' (tight glide for high-freq tools), 'primary' (solid red pill) */
  variant?: 'default' | 'fast' | 'primary';
  /** Border radius CSS value using design tokens */
  borderRadius?: string;
  /** Optional custom CSS class */
  className?: string;
  /** Optional inline style override (e.g. border color tint) */
  style?: React.CSSProperties;
}

interface PillRect {
  x: number;
  y: number;
  w: number;
  h: number;
  ready: boolean;
}

/**
 * Shared gliding selection pill for segmented controls, tab bars, and vertical tool rails.
 * Measures the child marked with `data-sliding-active="true"` inside `containerRef`.
 * Uses GPU-composited `transform: translate3d(...)` so rapid clicks interrupt & retarget smoothly.
 */
export const SlidingPill: React.FC<SlidingPillProps> = ({
  containerRef,
  activeKey,
  variant = 'default',
  borderRadius = 'var(--radius-xs)',
  className,
  style,
}) => {
  const [rect, setRect] = useState<PillRect>({ x: 0, y: 0, w: 0, h: 0, ready: false });
  const [enableTransition, setEnableTransition] = useState(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-sliding-active="true"]');
    if (!activeEl) {
      setRect((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const x = activeEl.offsetLeft;
    const y = activeEl.offsetTop;
    const w = activeEl.offsetWidth;
    const h = activeEl.offsetHeight;
    setRect({ x, y, w, h, ready: true });
  }, [containerRef]);

  useLayoutEffect(() => {
    measure();
  }, [measure, activeKey]);

  // Enable transition only after initial mount position is painted (no slide-in from 0,0)
  useEffect(() => {
    if (!rect.ready) return;
    const id = requestAnimationFrame(() => setEnableTransition(true));
    return () => cancelAnimationFrame(id);
  }, [rect.ready]);

  // Keep aligned on container or active child resize (fonts loading, dynamic counts, window resize)
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    const activeEl = container.querySelector<HTMLElement>('[data-sliding-active="true"]');
    if (activeEl) ro.observe(activeEl);
    return () => ro.disconnect();
  }, [containerRef, measure, activeKey]);

  if (!rect.ready) return null;

  const variantClass =
    variant === 'fast'
      ? 'sliding-pill sliding-pill--fast'
      : variant === 'primary'
        ? 'sliding-pill sliding-pill--primary'
        : 'sliding-pill';

  return (
    <span
      aria-hidden="true"
      className={[variantClass, enableTransition ? 'sliding-pill--ready' : '', className]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        borderRadius,
        ...style,
      }}
    />
  );
};
