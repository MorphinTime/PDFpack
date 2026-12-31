'use client';

import { useEffect } from 'react';
import { prefersReducedMotion } from '../../lib/motion';

interface UseEvidenceMatrixScrollParams {
  hitListContainerRef: React.RefObject<HTMLDivElement | null>;
  hitCardRefs: React.RefObject<Map<number, HTMLDivElement>>;
  infiniteSentinelRef: React.RefObject<HTMLDivElement | null>;
  isEvidenceMatrixCollapsed: boolean;
  hasMoreHits: boolean;
  isLoadingMoreHits: boolean;
  loadMoreError: string | null;
  hitsLength: number;
  searchRunId: string | undefined;
  activeHitIndex: number;
  shouldVirtualizeHits: boolean;
  scrollToHitIndex: (index: number, behavior?: ScrollBehavior) => void;
  loadMoreHits: () => Promise<number>;
}

export function useEvidenceMatrixScroll({
  hitListContainerRef,
  hitCardRefs,
  infiniteSentinelRef,
  isEvidenceMatrixCollapsed,
  hasMoreHits,
  isLoadingMoreHits,
  loadMoreError,
  hitsLength,
  searchRunId,
  activeHitIndex,
  shouldVirtualizeHits,
  scrollToHitIndex,
  loadMoreHits,
}: UseEvidenceMatrixScrollParams) {
  useEffect(() => {
    if (isEvidenceMatrixCollapsed || !hasMoreHits || isLoadingMoreHits || loadMoreError) {
      return;
    }
    const root = hitListContainerRef.current;
    const sentinel = infiniteSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreHits();
        }
      },
      {
        root,
        rootMargin: '0px 0px 320px 0px',
        threshold: 0,
      }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    isEvidenceMatrixCollapsed,
    hasMoreHits,
    isLoadingMoreHits,
    loadMoreError,
    hitsLength,
    loadMoreHits,
    hitListContainerRef,
    infiniteSentinelRef,
  ]);

  useEffect(() => {
    if (isEvidenceMatrixCollapsed || activeHitIndex < 0) return;

    const container = hitListContainerRef.current;
    if (!container) return;
    const card = hitCardRefs.current.get(activeHitIndex);
    if (!card) {
      if (shouldVirtualizeHits && activeHitIndex < hitsLength) {
        scrollToHitIndex(activeHitIndex, 'auto');
      }
      return;
    }

    const prefersReduced = prefersReducedMotion();

    const getCardOffsetTop = (el: HTMLElement): number => {
      if (el.offsetParent === container) return el.offsetTop;
      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      return elRect.top - containerRect.top + container.scrollTop;
    };

    const getInnerFullHeight = (el: HTMLElement): number => {
      const inner = el.querySelector<HTMLElement>('.hit-card-expand-inner');
      if (!inner) return 0;
      const style = window.getComputedStyle(inner);
      return (
        inner.offsetHeight +
        (parseFloat(style.marginTop) || 0) +
        (parseFloat(style.marginBottom) || 0)
      );
    };

    const computeFinalGeometry = () => {
      const liveContainer = hitListContainerRef.current;
      const liveCard = hitCardRefs.current.get(activeHitIndex);
      if (!liveContainer || !liveCard || !liveContainer.contains(liveCard)) return null;

      let openHeightAbove = 0;
      let openHeightBelow = 0;
      hitCardRefs.current.forEach((otherCard, idx) => {
        if (idx === activeHitIndex || !liveContainer.contains(otherCard)) return;
        const drawer = otherCard.querySelector<HTMLElement>('.hit-card-expand');
        const currentH = drawer ? drawer.offsetHeight : 0;
        if (currentH <= 0) return;
        if (idx < activeHitIndex) {
          openHeightAbove += currentH;
        } else {
          openHeightBelow += currentH;
        }
      });

      const targetDrawer = liveCard.querySelector<HTMLElement>('.hit-card-expand');
      const targetDrawerCurrentH = targetDrawer ? targetDrawer.offsetHeight : 0;
      const targetDrawerFinalH = getInnerFullHeight(liveCard);
      const targetExpandDelta = targetDrawerFinalH - targetDrawerCurrentH;

      const finalCardTop = getCardOffsetTop(liveCard) - openHeightAbove;
      const finalCardHeight = liveCard.offsetHeight + targetExpandDelta;
      const finalScrollHeight =
        liveContainer.scrollHeight - openHeightAbove - openHeightBelow + targetExpandDelta;
      const currentMaxScrollTop = Math.max(
        0,
        liveContainer.scrollHeight - liveContainer.clientHeight
      );
      const finalMaxScrollTop = Math.max(0, finalScrollHeight - liveContainer.clientHeight);

      const rawTargetTop =
        finalCardHeight >= liveContainer.clientHeight - 24
          ? finalCardTop - 12
          : finalCardTop - liveContainer.clientHeight / 2 + finalCardHeight / 2;

      return {
        container: liveContainer,
        targetDrawer,
        currentMaxScrollTop,
        clampedTop: Math.max(0, Math.min(finalMaxScrollTop, rawTargetTop)),
      };
    };

    let cancelledByUser = false;
    let clampedRetryArmed = false;
    const targetDrawer = card.querySelector<HTMLElement>('.hit-card-expand');

    const onUserScrollIntent = () => {
      cancelledByUser = true;
      clampedRetryArmed = false;
    };

    const onDrawerTransitionEnd = (e: TransitionEvent) => {
      if (
        !clampedRetryArmed ||
        cancelledByUser ||
        e.target !== targetDrawer ||
        e.propertyName !== 'grid-template-rows'
      ) {
        return;
      }
      clampedRetryArmed = false;
      const geom = computeFinalGeometry();
      if (!geom) return;
      if (Math.abs(geom.clampedTop - geom.container.scrollTop) > 4) {
        geom.container.scrollTo({
          top: geom.clampedTop,
          behavior: prefersReduced ? 'auto' : 'smooth',
        });
      }
    };

    container.addEventListener('wheel', onUserScrollIntent, { passive: true });
    container.addEventListener('touchstart', onUserScrollIntent, { passive: true });
    container.addEventListener('pointerdown', onUserScrollIntent, { passive: true });
    targetDrawer?.addEventListener('transitionend', onDrawerTransitionEnd);

    const rafId = window.requestAnimationFrame(() => {
      if (cancelledByUser) return;
      const geom = computeFinalGeometry();
      if (!geom) return;

      clampedRetryArmed = geom.clampedTop > geom.currentMaxScrollTop + 2;

      if (Math.abs(geom.clampedTop - geom.container.scrollTop) > 4) {
        geom.container.scrollTo({
          top: geom.clampedTop,
          behavior: prefersReduced ? 'auto' : 'smooth',
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      container.removeEventListener('wheel', onUserScrollIntent);
      container.removeEventListener('touchstart', onUserScrollIntent);
      container.removeEventListener('pointerdown', onUserScrollIntent);
      targetDrawer?.removeEventListener('transitionend', onDrawerTransitionEnd);
    };
  }, [
    activeHitIndex,
    searchRunId,
    hitsLength,
    isEvidenceMatrixCollapsed,
    shouldVirtualizeHits,
    scrollToHitIndex,
    hitListContainerRef,
    hitCardRefs,
  ]);
}
