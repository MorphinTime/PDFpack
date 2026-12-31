'use client';

import { useCallback, useEffect, useState } from 'react';
import { sameDocId } from '../../store/workstationHelpers';
import type { ActiveZoomMotion } from './zoomHelpers';
import type { SearchResponse } from '../../types';
import type { ExportMarkupStyle } from './hitHelpers';

interface UseHitBadgeParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  canvasOuterRef: React.RefObject<HTMLDivElement | null>;
  svgRef: React.RefObject<SVGSVGElement | null>;
  hitBadgeRef: React.RefObject<HTMLDivElement | null>;
  zoomMotionRef: React.RefObject<ActiveZoomMotion | null>;
  showHighlights: boolean;
  hoveredGlobalHitIdx: number | null;
  activeHitIndex: number;
  searchResponse: SearchResponse | null;
  documentId: string | undefined;
  activePageNumber: number;
  zoom: number;
  effectiveRotation: number;
  exportMarkupStyle: ExportMarkupStyle;
  imageLoaded: boolean;
  pageSwitchKey: number;
  isThumbnailRailCollapsed: boolean;
  isEvidenceMatrixCollapsed: boolean;
  isWorkPackManifestCollapsed: boolean;
  isDragging: boolean;
}

export function useHitBadge({
  containerRef,
  canvasOuterRef,
  svgRef,
  hitBadgeRef,
  zoomMotionRef,
  showHighlights,
  hoveredGlobalHitIdx,
  activeHitIndex,
  searchResponse,
  documentId,
  activePageNumber,
  zoom,
  effectiveRotation,
  exportMarkupStyle,
  imageLoaded,
  pageSwitchKey,
  isThumbnailRailCollapsed,
  isEvidenceMatrixCollapsed,
  isWorkPackManifestCollapsed,
  isDragging,
}: UseHitBadgeParams) {
  const [hitBadgePos, setHitBadgePos] = useState<{
    forKey: string;
    top: number;
    left: number;
    placeBelow: boolean;
  } | null>(null);

  const hits = searchResponse?.hits || [];
  const activeHit = hits[activeHitIndex];
  const hoveredHit = hoveredGlobalHitIdx !== null ? hits[hoveredGlobalHitIdx] : null;
  const isHoveredOnActivePage =
    Boolean(hoveredHit) &&
    hoveredHit!.page_number === activePageNumber &&
    (!hoveredHit!.document_id || !documentId || sameDocId(hoveredHit!.document_id, documentId));
  const isActiveOnActivePage =
    activeHitIndex >= 0 &&
    Boolean(activeHit) &&
    activeHit!.page_number === activePageNumber &&
    (!activeHit!.document_id || !documentId || sameDocId(activeHit!.document_id, documentId));

  const badgeGlobalIdx = isHoveredOnActivePage
    ? hoveredGlobalHitIdx
    : isActiveOnActivePage
      ? activeHitIndex
      : null;
  const badgeHit = badgeGlobalIdx !== null ? hits[badgeGlobalIdx] : null;
  const badgeKey =
    showHighlights && badgeGlobalIdx !== null ? `${badgeGlobalIdx}-${activePageNumber}` : null;
  const activeHitBadgePos =
    hitBadgePos && badgeKey !== null && hitBadgePos.forKey === badgeKey ? hitBadgePos : null;

  const updateHitBadgePosition = useCallback(() => {
    if (!showHighlights || badgeGlobalIdx === null || badgeKey === null || !containerRef.current || !svgRef.current) {
      setHitBadgePos(null);
      return;
    }

    const hitEl = svgRef.current.querySelector(`[data-hit-idx="${badgeGlobalIdx}"]`);
    if (!hitEl) {
      setHitBadgePos(null);
      return;
    }

    const containerRect = containerRef.current.getBoundingClientRect();
    const hitRect = hitEl.getBoundingClientRect();

    // Hide pill if the match box is scrolled completely outside the visible viewport
    if (
      hitRect.bottom < containerRect.top ||
      hitRect.top > containerRect.bottom ||
      hitRect.right < containerRect.left ||
      hitRect.left > containerRect.right
    ) {
      setHitBadgePos(null);
      return;
    }

    const placeBelow = containerRect.bottom - hitRect.bottom >= 42;
    const rawTop = placeBelow
      ? hitRect.bottom - containerRect.top + 8
      : hitRect.top - containerRect.top - 8;

    const pillWidth = hitBadgeRef.current?.offsetWidth || 180;
    const maxLeft = Math.max(12, containerRef.current.clientWidth - pillWidth - 12);
    const rawLeft = hitRect.left - containerRect.left;
    const left = Math.max(12, Math.min(maxLeft, rawLeft));

    setHitBadgePos({ forKey: badgeKey, top: rawTop, left, placeBelow });
  }, [showHighlights, badgeGlobalIdx, badgeKey, containerRef, svgRef, hitBadgeRef]);

  useEffect(() => {
    if (!showHighlights || badgeGlobalIdx === null) {
      const clearTimer = window.setTimeout(() => setHitBadgePos(null), 0);
      return () => window.clearTimeout(clearTimer);
    }

    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateHitBadgePosition();
        if (hitBadgeRef.current && !zoomMotionRef.current) {
          hitBadgeRef.current.style.opacity = '1';
        }
      });
    };

    // Initial pass plus post-layout passes once pill width is measured and page switch (360ms) / zoom (280ms) settle
    scheduleUpdate();
    const timer = window.setTimeout(scheduleUpdate, 40);
    const settleTimer = window.setTimeout(scheduleUpdate, 390);

    const container = containerRef.current;
    const canvasOuter = canvasOuterRef.current;
    container?.addEventListener('scroll', scheduleUpdate, { passive: true });
    canvasOuter?.addEventListener('animationend', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
      container?.removeEventListener('scroll', scheduleUpdate);
      canvasOuter?.removeEventListener('animationend', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [
    showHighlights,
    badgeGlobalIdx,
    updateHitBadgePosition,
    zoom,
    effectiveRotation,
    exportMarkupStyle,
    imageLoaded,
    activePageNumber,
    pageSwitchKey,
    documentId,
    isThumbnailRailCollapsed,
    isEvidenceMatrixCollapsed,
    isWorkPackManifestCollapsed,
    containerRef,
    canvasOuterRef,
    hitBadgeRef,
    zoomMotionRef,
  ]);

  // Continuously map cursor distance to pill opacity
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !showHighlights || badgeGlobalIdx === null || !hitBadgePos || isDragging) {
      if (hitBadgeRef.current) {
        hitBadgeRef.current.style.opacity = '1';
      }
      return;
    }

    let rafId: number | null = null;
    let lastClientX: number | null = null;
    let lastClientY: number | null = null;
    const TOUCH_BUFFER_PX = 2;

    const applyOpacity = (clientX: number, clientY: number) => {
      const badgeEl = hitBadgeRef.current;
      const canvasEl = canvasOuterRef.current;
      if (!badgeEl || !canvasEl) return;

      const pillRect = badgeEl.getBoundingClientRect();
      const rawPdfRect = canvasEl.getBoundingClientRect();
      const viewRect = container.getBoundingClientRect();

      const boundLeft = Math.max(rawPdfRect.left, viewRect.left);
      const boundRight = Math.min(rawPdfRect.right, viewRect.right);
      const boundTop = Math.max(rawPdfRect.top, viewRect.top);
      const boundBottom = Math.min(rawPdfRect.bottom, viewRect.bottom);

      if (
        boundRight <= boundLeft ||
        boundBottom <= boundTop ||
        clientX <= boundLeft ||
        clientX >= boundRight ||
        clientY <= boundTop ||
        clientY >= boundBottom
      ) {
        badgeEl.style.opacity = '1';
        return;
      }

      const nearestX = Math.max(pillRect.left, Math.min(clientX, pillRect.right));
      const nearestY = Math.max(pillRect.top, Math.min(clientY, pillRect.bottom));
      const vx = clientX - nearestX;
      const vy = clientY - nearestY;
      const dist = Math.hypot(vx, vy);

      if (dist <= TOUCH_BUFFER_PX) {
        badgeEl.style.opacity = '0';
        return;
      }

      const tx =
        vx > 0
          ? (boundRight - nearestX) / vx
          : vx < 0
            ? (boundLeft - nearestX) / vx
            : Number.POSITIVE_INFINITY;
      const ty =
        vy > 0
          ? (boundBottom - nearestY) / vy
          : vy < 0
            ? (boundTop - nearestY) / vy
            : Number.POSITIVE_INFINITY;
      const tEdge = Math.min(tx, ty);
      const edgeDist = Number.isFinite(tEdge) ? tEdge * dist : dist;

      const denominator = Math.max(1, edgeDist - TOUCH_BUFFER_PX);
      const ratio = Math.max(0, Math.min(1, (dist - TOUCH_BUFFER_PX) / denominator));
      badgeEl.style.opacity = ratio.toFixed(3);
    };

    const handleMouseMove = (e: MouseEvent) => {
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (lastClientX !== null && lastClientY !== null) {
          applyOpacity(lastClientX, lastClientY);
        }
      });
    };

    const handleMouseLeave = () => {
      lastClientX = null;
      lastClientY = null;
      if (hitBadgeRef.current) {
        hitBadgeRef.current.style.opacity = '1';
      }
    };

    container.addEventListener('mousemove', handleMouseMove, { passive: true });
    container.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      container.removeEventListener('mousemove', handleMouseMove);
      container.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, [showHighlights, badgeGlobalIdx, hitBadgePos, isDragging, containerRef, canvasOuterRef, hitBadgeRef]);

  return {
    badgeGlobalIdx,
    badgeHit,
    activeHitBadgePos,
  };
}
