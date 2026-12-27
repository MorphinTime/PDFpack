'use client';

import { useCallback, useEffect, useRef, useState, type RefObject, type UIEvent } from 'react';

interface UseVirtualWindowOptions {
  itemCount: number;
  containerRef: RefObject<HTMLDivElement | null>;
  threshold?: number;
  rowStridePx: number;
  overscanRows?: number;
  resetKey?: string | number | boolean | null;
  scrollResetKey?: string | number | null;
}

export interface VirtualWindowResult {
  shouldVirtualize: boolean;
  startIdx: number;
  endIdx: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  onScroll: ((e: UIEvent<HTMLDivElement>) => void) | undefined;
  rowStridePx: number;
  scrollToEstimatedIndex: (index: number, behavior?: ScrollBehavior) => void;
}

export function useVirtualWindow({
  itemCount,
  containerRef,
  threshold = 40,
  rowStridePx,
  overscanRows = 6,
  resetKey,
  scrollResetKey,
}: UseVirtualWindowOptions): VirtualWindowResult {
  const shouldVirtualize = itemCount > threshold;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(720);
  const prevScrollResetKeyRef = useRef(scrollResetKey);

  useEffect(() => {
    if (scrollResetKey === undefined) return;
    if (prevScrollResetKeyRef.current === scrollResetKey) return;
    prevScrollResetKeyRef.current = scrollResetKey;
    const el = containerRef.current;
    if (el) {
      el.scrollTop = 0;
    }
    setScrollTop(0);
  }, [containerRef, scrollResetKey]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !shouldVirtualize) return;
    const syncSize = () => setViewportHeight(el.clientHeight || 720);
    syncSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncSize) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [containerRef, shouldVirtualize, resetKey]);

  const startIdx = shouldVirtualize
    ? Math.max(0, Math.floor(scrollTop / rowStridePx) - overscanRows)
    : 0;
  const endIdx = shouldVirtualize
    ? Math.min(itemCount, Math.ceil((scrollTop + viewportHeight) / rowStridePx) + overscanRows)
    : itemCount;
  const topSpacerHeight = shouldVirtualize ? startIdx * rowStridePx : 0;
  const bottomSpacerHeight = shouldVirtualize
    ? Math.max(0, (itemCount - endIdx) * rowStridePx)
    : 0;

  const onScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      setScrollTop(e.currentTarget.scrollTop);
    },
    []
  );

  const scrollToEstimatedIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'auto') => {
      const container = containerRef.current;
      if (!container || index < 0) return;
      const targetTop = index * rowStridePx - container.clientHeight / 2 + rowStridePx / 2;
      const clampedTop = Math.max(
        0,
        Math.min(Math.max(0, container.scrollHeight - container.clientHeight), targetTop)
      );
      container.scrollTo({ top: clampedTop, behavior });
      setScrollTop(clampedTop);
    },
    [containerRef, rowStridePx]
  );

  return {
    shouldVirtualize,
    startIdx,
    endIdx,
    topSpacerHeight,
    bottomSpacerHeight,
    onScroll: shouldVirtualize ? onScroll : undefined,
    rowStridePx,
    scrollToEstimatedIndex,
  };
}
