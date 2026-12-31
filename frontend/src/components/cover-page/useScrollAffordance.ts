'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../lib/motion';
import {
  INITIAL_SCROLL_AFFORDANCE_STATE,
  computeScrollAffordance,
  isSameScrollAffordanceState,
  type ScrollAffordanceState,
} from '../../lib/scrollAffordance';

interface UseScrollAffordanceOptions {
  /** Height of the external scroll cue bar (px) used for hysteresis. */
  cueBarHeight?: number;
  /** Changing value (e.g. row count) that triggers a fresh measurement. */
  contentKey: string | number;
  /** Set false when the scrollable region is hidden/collapsed. */
  active?: boolean;
}

export function useScrollAffordance({
  cueBarHeight = 34,
  contentKey,
  active = true,
}: UseScrollAffordanceOptions) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const showingCueRef = useRef(false);
  const [state, setState] = useState<ScrollAffordanceState>(INITIAL_SCROLL_AFFORDANCE_STATE);
  const [headOffsetPx, setHeadOffsetPx] = useState(31);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !active) {
      showingCueRef.current = false;
      setState((prev) =>
        isSameScrollAffordanceState(prev, INITIAL_SCROLL_AFFORDANCE_STATE)
          ? prev
          : INITIAL_SCROLL_AFFORDANCE_STATE
      );
      return;
    }

    const headH = headRef.current ? Math.ceil(headRef.current.offsetHeight) : 0;
    if (headH > 0) {
      setHeadOffsetPx((prev) => (prev === headH ? prev : headH));
    }

    const next = computeScrollAffordance({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      wasShowingCueBar: showingCueRef.current,
      cueBarHeight,
    });
    showingCueRef.current = next.canScrollY;
    setState((prev) => (isSameScrollAffordanceState(prev, next) ? prev : next));
  }, [active, cueBarHeight]);

  useLayoutEffect(() => {
    measure();
  }, [measure, contentKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !active) return;

    const handleScroll = () => measure();
    el.addEventListener('scroll', handleScroll, { passive: true });

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) {
      ro.observe(el);
      if (contentRef.current) ro.observe(contentRef.current);
      if (headRef.current) ro.observe(headRef.current);
    }

    window.addEventListener('resize', measure, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [active, measure, contentKey]);

  const scrollByStep = useCallback(
    (direction: 'up' | 'down') => {
      const el = scrollRef.current;
      if (!el) return;
      const headH = headRef.current?.offsetHeight ?? headOffsetPx;
      const visibleBodyH = Math.max(0, el.clientHeight - headH);
      const step = Math.max(96, Math.round(visibleBodyH * 0.8));
      el.scrollBy({
        top: direction === 'down' ? step : -step,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    },
    [headOffsetPx]
  );

  return {
    scrollRef,
    contentRef,
    headRef,
    headOffsetPx,
    scrollState: state,
    scrollByStep,
    remeasure: measure,
  };
}
