'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../lib/motion';
import { useWorkstationStore } from '../../store/useWorkstationStore';
import type { SearchHit } from '../../types';
import {
  ActiveZoomMotion,
  VIEWPORT_MAT_PAD,
  ZOOM_LAMBDA_BUTTON,
  ZOOM_LAMBDA_PINCH,
  ZOOM_LAMBDA_WHEEL,
  ZoomAnchor,
  ZoomReadoutHandle,
  clampZoom,
} from './zoomHelpers';

interface UseViewportZoomParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  canvasOuterRef: React.RefObject<HTMLDivElement | null>;
  canvasInnerRef: React.RefObject<HTMLDivElement | null>;
  zoomReadoutRef: React.RefObject<ZoomReadoutHandle | null>;
  hitBadgeRef: React.RefObject<HTMLDivElement | null>;
  documentId: string | undefined;
  activePageNumber: number;
  previewDpi: number;
  zoom: number;
  setZoom: (zoom: number) => void;
  effectiveRotation: number;
  isRotated90or270: boolean;
  pageWidthPoints: number;
  pageHeightPoints: number;
  activeHitIndex: number;
  activeHit: SearchHit | undefined;
}

export function useViewportZoom({
  containerRef,
  canvasOuterRef,
  canvasInnerRef,
  zoomReadoutRef,
  hitBadgeRef,
  documentId,
  activePageNumber,
  previewDpi,
  zoom,
  setZoom,
  effectiveRotation,
  isRotated90or270,
  pageWidthPoints,
  pageHeightPoints,
  activeHitIndex,
  activeHit,
}: UseViewportZoomParams) {
  const pendingZoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const zoomMotionRef = useRef<ActiveZoomMotion | null>(null);
  const latestZoomRef = useRef(zoom);
  const latestEffectiveRotationRef = useRef(effectiveRotation);
  const scrollAnimRafRef = useRef<number | null>(null);
  const clearZoomTransitionRafRef = useRef<number | null>(null);

  const cancelScrollAnim = useCallback(() => {
    if (scrollAnimRafRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = null;
    }
  }, []);

  const animateScrollTo = useCallback(
    (container: HTMLDivElement, targetLeft: number, targetTop: number, duration = 460) => {
      cancelScrollAnim();
      const maxLeft = Math.max(0, container.scrollWidth - container.clientWidth);
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      const clampedLeft = Math.max(0, Math.min(maxLeft, targetLeft));
      const clampedTop = Math.max(0, Math.min(maxTop, targetTop));

      const startLeft = container.scrollLeft;
      const startTop = container.scrollTop;
      const deltaLeft = clampedLeft - startLeft;
      const deltaTop = clampedTop - startTop;

      if (Math.abs(deltaLeft) < 2 && Math.abs(deltaTop) < 2) return;

      if (prefersReducedMotion()) {
        container.scrollLeft = clampedLeft;
        container.scrollTop = clampedTop;
        return;
      }

      const startTime = performance.now();
      const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        const eased = easeOutQuart(progress);

        container.scrollLeft = startLeft + deltaLeft * eased;
        container.scrollTop = startTop + deltaTop * eased;

        if (progress < 1) {
          scrollAnimRafRef.current = window.requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = null;
        }
      };

      scrollAnimRafRef.current = window.requestAnimationFrame(step);
    },
    [cancelScrollAnim]
  );

  const resetInnerTransform = useCallback(
    (rotationDeg: number) => {
      const innerEl = canvasInnerRef.current;
      if (!innerEl) return;
      innerEl.removeAttribute('data-zooming');
      innerEl.style.transition = 'none';
      innerEl.style.transform = `translate(-50%, -50%) rotate(${rotationDeg}deg)`;
      if (clearZoomTransitionRafRef.current !== null) {
        window.cancelAnimationFrame(clearZoomTransitionRafRef.current);
      }
      clearZoomTransitionRafRef.current = window.requestAnimationFrame(() => {
        clearZoomTransitionRafRef.current = null;
        if (canvasInnerRef.current && !zoomMotionRef.current) {
          canvasInnerRef.current.style.transition = '';
        }
      });
    },
    [canvasInnerRef]
  );

  const settleZoomMotion = useCallback(
    (commitMode: 'target' | 'live' | 'none') => {
      const m = zoomMotionRef.current;
      if (!m) return;
      if (m.rafId !== null) {
        window.cancelAnimationFrame(m.rafId);
        m.rafId = null;
      }
      zoomMotionRef.current = null;

      if (commitMode === 'none') {
        zoomReadoutRef.current?.clear();
        resetInnerTransform(latestEffectiveRotationRef.current);
        if (hitBadgeRef.current) {
          hitBadgeRef.current.style.opacity = '1';
        }
        return;
      }

      const rawZoom = commitMode === 'target' ? m.targetZoom : m.liveZoom;
      const finalZoom = Math.round(clampZoom(rawZoom));

      if (finalZoom === m.baseZoom) {
        pendingZoomAnchorRef.current = null;
        zoomReadoutRef.current?.clear();
        resetInnerTransform(m.rotation);
        if (hitBadgeRef.current) {
          hitBadgeRef.current.style.opacity = '1';
        }
        return;
      }

      pendingZoomAnchorRef.current = {
        pointerX: m.anchor.pointerX,
        pointerY: m.anchor.pointerY,
        fracX: m.anchor.fracX,
        fracY: m.anchor.fracY,
      };
      setZoom(finalZoom);
    },
    [setZoom, resetInnerTransform, zoomReadoutRef, hitBadgeRef]
  );

  const stepZoomMotion = useCallback(
    function step(now: number) {
      const m = zoomMotionRef.current;
      const innerEl = canvasInnerRef.current;
      if (!m || !innerEl) {
        if (m) {
          m.rafId = null;
          zoomMotionRef.current = null;
        }
        return;
      }

      const dt = Math.min(0.05, Math.max(0, (now - m.lastNow) / 1000));
      m.lastNow = now;

      const alpha = 1 - Math.exp(-m.lambda * dt);
      const nextLive = m.liveZoom + (m.targetZoom - m.liveZoom) * alpha;
      const settled = Math.abs(m.targetZoom - nextLive) < 0.08;
      m.liveZoom = settled ? m.targetZoom : nextLive;

      const scaleRatio = m.liveZoom / m.baseZoom;
      const halfW = (m.baseW * scaleRatio) / 2;
      const halfH = (m.baseH * scaleRatio) / 2;
      const dx0 = (m.anchor.fracX - 0.5) * m.baseW;
      const dy0 = (m.anchor.fracY - 0.5) * m.baseH;

      const contentW = halfW * 2 + VIEWPORT_MAT_PAD * 2;
      const contentH = halfH * 2 + VIEWPORT_MAT_PAD * 2;

      const desiredCx =
        contentW <= m.viewW
          ? m.viewW / 2
          : Math.max(
              m.viewW - VIEWPORT_MAT_PAD - halfW,
              Math.min(VIEWPORT_MAT_PAD + halfW, m.anchor.pointerX - dx0 * scaleRatio)
            );

      const desiredCy =
        contentH <= m.viewH
          ? m.viewH / 2
          : Math.max(
              m.viewH - VIEWPORT_MAT_PAD - halfH,
              Math.min(VIEWPORT_MAT_PAD + halfH, m.anchor.pointerY - dy0 * scaleRatio)
            );

      const tx = desiredCx - m.baseCx;
      const ty = desiredCy - m.baseCy;
      m.tx = tx;
      m.ty = ty;

      innerEl.style.transform = `translate(-50%, -50%) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scaleRatio.toFixed(5)}) rotate(${m.rotation}deg)`;

      const readoutInt = Math.round(m.liveZoom);
      if (readoutInt !== m.lastReadoutInt) {
        m.lastReadoutInt = readoutInt;
        zoomReadoutRef.current?.setPreview(m.baseZoom, readoutInt);
      }

      if (settled) {
        settleZoomMotion('target');
        return;
      }

      m.rafId = window.requestAnimationFrame(step);
    },
    [canvasInnerRef, zoomReadoutRef, settleZoomMotion]
  );

  const startZoomMotion = useCallback(
    (
      nextZoomOrUpdater: number | ((prev: number) => number),
      options: {
        lambda: number;
        pointerClientX?: number;
        pointerClientY?: number;
        immediateReadout?: boolean;
      }
    ) => {
      cancelScrollAnim();
      const container = containerRef.current;
      const canvasOuter = canvasOuterRef.current;
      const innerEl = canvasInnerRef.current;
      const existing = zoomMotionRef.current;

      const currentRefZoom = existing ? existing.targetZoom : latestZoomRef.current;
      const rawTarget =
        typeof nextZoomOrUpdater === 'function'
          ? nextZoomOrUpdater(currentRefZoom)
          : nextZoomOrUpdater;
      const clampedTarget = clampZoom(rawTarget);

      // Instant cursor/center-anchored snap under prefers-reduced-motion
      if (prefersReducedMotion() || !container || !canvasOuter || !innerEl) {
        if (existing) {
          settleZoomMotion('none');
        }
        const finalZoom = Math.round(clampedTarget);
        if (container && canvasOuter) {
          const containerRect = container.getBoundingClientRect();
          const outerRect = canvasOuter.getBoundingClientRect();
          const pointerX =
            options.pointerClientX !== undefined
              ? options.pointerClientX - containerRect.left
              : container.clientWidth / 2;
          const pointerY =
            options.pointerClientY !== undefined
              ? options.pointerClientY - containerRect.top
              : container.clientHeight / 2;
          pendingZoomAnchorRef.current = {
            pointerX,
            pointerY,
            fracX:
              outerRect.width > 0
                ? Math.max(0, Math.min(1, (pointerX - (outerRect.left - containerRect.left)) / outerRect.width))
                : 0.5,
            fracY:
              outerRect.height > 0
                ? Math.max(0, Math.min(1, (pointerY - (outerRect.top - containerRect.top)) / outerRect.height))
                : 0.5,
          };
        }
        zoomReadoutRef.current?.clear();
        setZoom(finalZoom);
        return;
      }

      if (existing) {
        const containerRect = container.getBoundingClientRect();
        const curScale = existing.liveZoom / existing.baseZoom;
        const curW = existing.baseW * curScale;
        const curH = existing.baseH * curScale;
        const curLeft = existing.baseCx + existing.tx - curW / 2;
        const curTop = existing.baseCy + existing.ty - curH / 2;
        const pointerX =
          options.pointerClientX !== undefined
            ? options.pointerClientX - containerRect.left
            : existing.viewW / 2;
        const pointerY =
          options.pointerClientY !== undefined
            ? options.pointerClientY - containerRect.top
            : existing.viewH / 2;

        existing.anchor = {
          pointerX,
          pointerY,
          fracX: curW > 0 ? Math.max(0, Math.min(1, (pointerX - curLeft) / curW)) : 0.5,
          fracY: curH > 0 ? Math.max(0, Math.min(1, (pointerY - curTop) / curH)) : 0.5,
        };
        existing.targetZoom = clampedTarget;
        existing.lambda = options.lambda;
        if (options.immediateReadout) {
          const roundedTarget = Math.round(clampedTarget);
          existing.lastReadoutInt = roundedTarget;
          zoomReadoutRef.current?.setPreview(existing.baseZoom, roundedTarget);
        }
        if (existing.rafId === null) {
          existing.lastNow = performance.now();
          existing.rafId = window.requestAnimationFrame(stepZoomMotion);
        }
        return;
      }

      // Fresh motion from rest — measure layout rects ONCE before entering rAF loop
      const baseZoom = latestZoomRef.current;
      if (Math.abs(clampedTarget - baseZoom) < 0.05) return;

      const containerRect = container.getBoundingClientRect();
      const outerRect = canvasOuter.getBoundingClientRect();
      const viewW = container.clientWidth;
      const viewH = container.clientHeight;
      const baseW = outerRect.width;
      const baseH = outerRect.height;
      const baseCx = outerRect.left - containerRect.left + baseW / 2;
      const baseCy = outerRect.top - containerRect.top + baseH / 2;
      const pointerX =
        options.pointerClientX !== undefined ? options.pointerClientX - containerRect.left : viewW / 2;
      const pointerY =
        options.pointerClientY !== undefined ? options.pointerClientY - containerRect.top : viewH / 2;
      const fracX =
        baseW > 0 ? Math.max(0, Math.min(1, (pointerX - (outerRect.left - containerRect.left)) / baseW)) : 0.5;
      const fracY =
        baseH > 0 ? Math.max(0, Math.min(1, (pointerY - (outerRect.top - containerRect.top)) / baseH)) : 0.5;

      innerEl.setAttribute('data-zooming', 'true');
      innerEl.style.transition = 'none';
      if (hitBadgeRef.current) {
        hitBadgeRef.current.style.opacity = '0';
      }

      const initialReadout = options.immediateReadout ? Math.round(clampedTarget) : baseZoom;
      if (options.immediateReadout) {
        zoomReadoutRef.current?.setPreview(baseZoom, initialReadout);
      }

      const motion: ActiveZoomMotion = {
        rafId: null,
        lastNow: performance.now(),
        liveZoom: baseZoom,
        targetZoom: clampedTarget,
        baseZoom,
        baseW,
        baseH,
        baseCx,
        baseCy,
        viewW,
        viewH,
        rotation: latestEffectiveRotationRef.current,
        anchor: { pointerX, pointerY, fracX, fracY },
        lambda: options.lambda,
        tx: 0,
        ty: 0,
        lastReadoutInt: initialReadout,
      };
      zoomMotionRef.current = motion;
      motion.rafId = window.requestAnimationFrame(stepZoomMotion);
    },
    [
      cancelScrollAnim,
      containerRef,
      canvasOuterRef,
      canvasInnerRef,
      zoomReadoutRef,
      hitBadgeRef,
      setZoom,
      settleZoomMotion,
      stepZoomMotion,
    ]
  );

  const triggerAnimatedZoom = useCallback(
    (nextZoom: number | ((prev: number) => number)) => {
      startZoomMotion(
        (cur) => {
          const base = Math.round(cur);
          return typeof nextZoom === 'function' ? nextZoom(base) : nextZoom;
        },
        { lambda: ZOOM_LAMBDA_BUTTON, immediateReadout: true }
      );
    },
    [startZoomMotion]
  );

  useEffect(() => {
    return () => {
      cancelScrollAnim();
      if (clearZoomTransitionRafRef.current !== null) {
        window.cancelAnimationFrame(clearZoomTransitionRafRef.current);
      }
      if (zoomMotionRef.current?.rafId !== null && zoomMotionRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(zoomMotionRef.current.rafId);
      }
      zoomMotionRef.current = null;
    };
  }, [cancelScrollAnim]);

  useLayoutEffect(() => {
    latestZoomRef.current = zoom;
    latestEffectiveRotationRef.current = effectiveRotation;
  }, [zoom, effectiveRotation]);

  // Cancel any in-flight zoom motion when switching pages, documents, or preview DPI
  useLayoutEffect(() => {
    if (zoomMotionRef.current) {
      settleZoomMotion('none');
    }
  }, [activePageNumber, documentId, previewDpi, settleZoomMotion]);

  // Fit Sheet (Window) handler
  const handleFitPage = useCallback(() => {
    if (!containerRef.current) return;
    const availW = containerRef.current.clientWidth - VIEWPORT_MAT_PAD * 2 - 8;
    const availH = containerRef.current.clientHeight - VIEWPORT_MAT_PAD * 2 - 8;
    const effW = isRotated90or270 ? pageHeightPoints : pageWidthPoints;
    const effH = isRotated90or270 ? pageWidthPoints : pageHeightPoints;
    if (effW > 0 && effH > 0 && availW > 0 && availH > 0) {
      const scaleW = availW / effW;
      const scaleH = availH / effH;
      const targetZoom = Math.round(Math.min(scaleW, scaleH) * 100);
      triggerAnimatedZoom(Math.max(25, Math.min(500, targetZoom)));
    }
  }, [containerRef, pageHeightPoints, pageWidthPoints, isRotated90or270, triggerAnimatedZoom]);

  // Auto-fit sheet when document/page opens, side panes resize, or window resizes
  const paneLayoutSig = useWorkstationStore(
    (s) =>
      `${s.isVaultPaneCollapsed}-${s.isThumbnailRailCollapsed}-${s.isEvidenceMatrixCollapsed}-${s.isWorkPackManifestCollapsed}`
  );
  useEffect(() => {
    if (!documentId) return;
    const t = window.setTimeout(() => {
      if (!zoomMotionRef.current) handleFitPage();
    }, 280);
    return () => window.clearTimeout(t);
  }, [documentId, activePageNumber, paneLayoutSig, handleFitPage]);

  useEffect(() => {
    if (!documentId) return;
    let timer: number | null = null;
    const onResize = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => handleFitPage(), 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, [documentId, handleFitPage]);

  // Mouse wheel and trackpad zoom (plain scroll, pinch, or Ctrl/Cmd + scroll)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      const isPinchOrMod = e.ctrlKey || e.metaKey;
      if (e.deltaY === 0) return;

      // Allow pure horizontal trackpad panning when not pinching
      if (!isPinchOrMod && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        if (zoomMotionRef.current) settleZoomMotion('live');
        return;
      }

      e.preventDefault();

      // Normalize line/page scroll modes to pixel-like deltas
      let deltaY = e.deltaY;
      if (e.deltaMode === 1) deltaY *= 24;
      else if (e.deltaMode === 2) deltaY *= 100;

      const clampedDelta = Math.max(-120, Math.min(120, deltaY));
      const sensitivity = isPinchOrMod ? 0.01 : 0.0009;
      const factor = Math.exp(-clampedDelta * sensitivity);

      startZoomMotion(
        (cur) => {
          const scaled = cur * factor;
          if (Math.round(scaled) === Math.round(cur) && Math.abs(clampedDelta) >= 4) {
            return cur + (clampedDelta < 0 ? 1 : -1);
          }
          return scaled;
        },
        {
          lambda: isPinchOrMod ? ZOOM_LAMBDA_PINCH : ZOOM_LAMBDA_WHEEL,
          pointerClientX: e.clientX,
          pointerClientY: e.clientY,
          immediateReadout: false,
        }
      );
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [containerRef, documentId, startZoomMotion, settleZoomMotion]);

  // Keep the zoomed point anchored directly under the pointer when zoom commits
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const container = containerRef.current;
    const canvasOuter = canvasOuterRef.current;

    zoomReadoutRef.current?.clear();
    resetInnerTransform(latestEffectiveRotationRef.current);

    if (!anchor || !container || !canvasOuter) return;

    pendingZoomAnchorRef.current = null;

    const containerRect = container.getBoundingClientRect();
    const canvasRect = canvasOuter.getBoundingClientRect();

    const canvasOffsetLeft = canvasRect.left - containerRect.left + container.scrollLeft;
    const canvasOffsetTop = canvasRect.top - containerRect.top + container.scrollTop;

    container.scrollLeft = Math.max(0, canvasOffsetLeft + anchor.fracX * canvasRect.width - anchor.pointerX);
    container.scrollTop = Math.max(0, canvasOffsetTop + anchor.fracY * canvasRect.height - anchor.pointerY);
  }, [zoom, resetInnerTransform, containerRef, canvasOuterRef, zoomReadoutRef]);

  // Auto-center active search hit in viewport with smooth eased scroll glide
  useEffect(() => {
    if (activeHitIndex < 0 || !activeHit) return;
    if (activeHit.page_number !== activePageNumber) return;
    if (activeHit.document_id && documentId && activeHit.document_id !== documentId) return;

    // Small delay to allow SVG re-render and DOM layout stabilization
    const timer = window.setTimeout(() => {
      const el = window.document.getElementById('active-search-hit');
      const container = containerRef.current;
      if (!el || !container) return;

      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();

      const scrollDeltaX =
        elRect.left + elRect.width / 2 - (containerRect.left + containerRect.width / 2);
      const scrollDeltaY =
        elRect.top + elRect.height / 2 - (containerRect.top + containerRect.height / 2);

      // Animate page glide smoothly to center the target hit
      if (Math.abs(scrollDeltaX) > 12 || Math.abs(scrollDeltaY) > 12) {
        animateScrollTo(
          container,
          container.scrollLeft + scrollDeltaX,
          container.scrollTop + scrollDeltaY,
          460
        );
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [
    activeHitIndex,
    activeHit,
    activePageNumber,
    documentId,
    effectiveRotation,
    animateScrollTo,
    containerRef,
  ]);

  return {
    zoomMotionRef,
    cancelScrollAnim,
    settleZoomMotion,
    triggerAnimatedZoom,
    handleFitPage,
  };
}
