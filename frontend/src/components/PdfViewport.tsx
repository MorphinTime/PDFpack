'use client';

import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPagePreviewUrl } from '../lib/api';
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize2,
  CheckSquare,
  Square,
  Upload,
  FileText,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Cpu,
  Hand,
  MousePointer,
  Eye,
  EyeOff,
  Lock,
  CheckCircle2,
  Minimize2,
  Highlighter,
  UploadCloud,
  Database,
  AlertTriangle,
  X,
  Trash2,
  Layers,
  ChevronDown,
  Check,
  SlidersHorizontal,
} from 'lucide-react';

import { MatchTier, ManualAnnotation } from '../types';
import { BatchUploadProgress } from './BatchUploadProgress';
import { SlidingPill } from './SlidingIndicator';
import { RollingNumber } from './RollingNumber';

interface PreviewResolutionOption {
  dpi: number;
  label: string;
  tier: string;
}

const PREVIEW_RESOLUTIONS: PreviewResolutionOption[] = [
  {
    dpi: 72,
    label: '72 DPI',
    tier: 'Draft',
  },
  {
    dpi: 100,
    label: '100 DPI',
    tier: 'Compact',
  },
  {
    dpi: 150,
    label: '150 DPI',
    tier: 'Default',
  },
  {
    dpi: 200,
    label: '200 DPI',
    tier: 'High Quality',
  },
  {
    dpi: 300,
    label: '300 DPI',
    tier: 'Max',
  },
];

export const PdfViewport: React.FC = () => {
  const {
    document,
    activePageNumber,
    previewDpi,
    setPreviewDpi,
    zoom,
    setZoom,
    rotation,
    rotateClockwise,
    searchResponse,
    activeHitIndex,
    setActiveHit,
    selectedPages,
    togglePageSelection,
    uploadFile,
    batchUploadFiles,
    batchUploadState,
    vaultDocuments,
    setVaultModal,
    setBatchModal,
    clearBatchUploadState,
    isUploading,
    uploadError,
    showHighlights,
    toggleHighlights,
    exportMarkupStyle,
    setExportMarkupStyle,
    excludedHitIndicesForExport,
    toggleHitExclusionForExport,
    attachedMarkups,
    isThumbnailRailCollapsed,
    isEvidenceMatrixCollapsed,
    isWorkPackManifestCollapsed,
    toggleAllSidePanes,
    manualAnnotations,
    selectedAnnotationId,
    canvasTool,
    activeAnnotationColor,
    activeAnnotationStyle,
    showManualMarkups,
    setCanvasTool,
    setSelectedAnnotationId,
    setActiveAnnotationColor,
    setActiveAnnotationStyle,
    toggleManualMarkups,
    addManualAnnotation,
    updateManualAnnotation,
    deleteManualAnnotation,
    clearManualAnnotations,
  } = useWorkstationStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasOuterRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pendingZoomAnchorRef = useRef<{
    pointerX: number;
    pointerY: number;
    fracX: number;
    fracY: number;
  } | null>(null);
  const [isZoomAnimating, setIsZoomAnimating] = useState(false);
  const [actionFlashes, setActionFlashes] = useState<
    Partial<Record<'zoomOut' | 'zoomReset' | 'zoomIn' | 'fitWindow', 'a' | 'b'>>
  >({});
  const triggerActionFlash = useCallback(
    (key: 'zoomOut' | 'zoomReset' | 'zoomIn' | 'fitWindow') => {
      setActionFlashes((prev) => ({
        ...prev,
        [key]: prev[key] === 'a' ? 'b' : 'a',
      }));
    },
    []
  );
  const clearActionFlash = useCallback(
    (key: 'zoomOut' | 'zoomReset' | 'zoomIn' | 'fitWindow') =>
      (e: React.AnimationEvent<HTMLButtonElement>) => {
        if (
          e.animationName === 'viewport-zoom-flash-a' ||
          e.animationName === 'viewport-zoom-flash-b' ||
          e.animationName === 'viewport-btn-flash-a' ||
          e.animationName === 'viewport-btn-flash-b'
        ) {
          setActionFlashes((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }
      },
    []
  );
  const zoomAnimTimerRef = useRef<number | null>(null);
  const scrollAnimRafRef = useRef<number | null>(null);
  const [pageSwitchState, setPageSwitchState] = useState<{
    page: number;
    dir: 'next' | 'prev';
    key: number;
  }>({ page: activePageNumber, dir: 'next', key: 0 });

  // Update page-change direction and animation key synchronously during render
  // so React commits the new sheet ONCE instead of remounting after a useEffect
  // (which previously replayed hit-focus-halo / hit-focus-box / pill twice).
  if (pageSwitchState.page !== activePageNumber) {
    setPageSwitchState({
      page: activePageNumber,
      dir: activePageNumber >= pageSwitchState.page ? 'next' : 'prev',
      key: pageSwitchState.key + 1,
    });
  }
  const pageSwitchKey = pageSwitchState.key;
  const pageSwitchDir = pageSwitchState.dir;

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

  const triggerAnimatedZoom = useCallback(
    (nextZoom: number | ((prev: number) => number)) => {
      cancelScrollAnim();
      if (zoomAnimTimerRef.current !== null) {
        window.clearTimeout(zoomAnimTimerRef.current);
      }
      setIsZoomAnimating(true);
      setZoom(nextZoom);
      zoomAnimTimerRef.current = window.setTimeout(() => {
        zoomAnimTimerRef.current = null;
        setIsZoomAnimating(false);
      }, 300);
    },
    [setZoom, cancelScrollAnim]
  );

  useEffect(() => {
    return () => {
      cancelScrollAnim();
      if (zoomAnimTimerRef.current !== null) {
        window.clearTimeout(zoomAnimTimerRef.current);
      }
    };
  }, [cancelScrollAnim]);
  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const batchFileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredGlobalHitIdx, setHoveredGlobalHitIdx] = useState<number | null>(null);
  const hitBadgeRef = useRef<HTMLDivElement>(null);
  const [hitBadgePos, setHitBadgePos] = useState<{
    forKey: string;
    top: number;
    left: number;
    placeBelow: boolean;
  } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  const [resolutionDropdownOpen, setResolutionDropdownOpen] = useState(false);
  const [dropdownCoords, setDropdownCoords] = useState<{ top: number; left: number } | null>(null);
  const resolutionButtonRef = useRef<HTMLButtonElement>(null);
  const canvasToolGroupRef = useRef<HTMLDivElement>(null);
  const annotStyleGroupRef = useRef<HTMLDivElement>(null);
  const resolutionMenuRef = useRef<HTMLDivElement>(null);

  const updateDropdownPosition = useCallback(() => {
    if (!resolutionButtonRef.current) return;
    const rect = resolutionButtonRef.current.getBoundingClientRect();
    const popoverWidth = 280;
    const gap = 5;

    let left = Math.round(rect.left);
    if (left + popoverWidth > window.innerWidth - 12) {
      left = Math.max(12, Math.round(window.innerWidth - popoverWidth - 12));
    }

    let top = Math.round(rect.bottom + gap);
    const estimatedHeight = 310;
    if (top + estimatedHeight > window.innerHeight - 12) {
      top = Math.max(12, Math.round(rect.top - estimatedHeight - gap));
    }

    setDropdownCoords({ top, left });
  }, []);

  // Sync position and close resolution dropdown on click outside, scroll, resize, or Escape key
  useEffect(() => {
    if (!resolutionDropdownOpen) return;
    updateDropdownPosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (resolutionButtonRef.current?.contains(target)) {
        return; // Button handles toggle
      }
      if (resolutionMenuRef.current?.contains(target)) {
        return; // Click inside menu
      }
      setResolutionDropdownOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setResolutionDropdownOpen(false);
      }
    };

    const handleScrollOrResize = () => {
      updateDropdownPosition();
    };

    window.document.addEventListener('mousedown', handleClickOutside);
    window.document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);

    return () => {
      window.document.removeEventListener('mousedown', handleClickOutside);
      window.document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [resolutionDropdownOpen, updateDropdownPosition]);

  // Drawing state for new manual markup box
  const [drawingBox, setDrawingBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  // Resize / move state for manual annotation
  const [resizingState, setResizingState] = useState<{
    annotationId: string;
    handle: 'nw' | 'ne' | 'se' | 'sw' | 'move';
    startMouseX: number;
    startMouseY: number;
    initialSvgBbox: { x: number; y: number; width: number; height: number };
  } | null>(null);

  // Active page metadata
  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber) || {
    page_number: activePageNumber,
    width_points: 612,
    height_points: 792,
    route: 'NATIVE_DIGITAL',
    status: 'INDEXED',
  };

  // Reset image loaded state when active page, document, or preview resolution changes
  useEffect(() => {
    setImageLoaded(false);
    setImageError(false);
  }, [activePageNumber, document?.document_id, previewDpi]);

  // Find hits on this active page (matching active document in vault search mode)
  const pageHits = (searchResponse?.hits || []).filter((h) => {
    if (h.document_id && document && h.document_id !== document.document_id) {
      return false;
    }
    return h.page_number === activePageNumber;
  });
  const activeHit = (searchResponse?.hits || [])[activeHitIndex];
  const isSelected = selectedPages.includes(activePageNumber);

  // Find manual user annotations for active sheet
  const pageManualAnnotations = (manualAnnotations || []).filter(
    (a) =>
      a.page_number === activePageNumber &&
      (!document || !a.document_id || a.document_id === document.document_id)
  );
  const selectedAnnotation = pageManualAnnotations.find((a) => a.id === selectedAnnotationId);

  // Canvas scale factor based on zoom
  const scale = zoom / 100;
  const canvasWidth = currentPage.width_points * scale;
  const canvasHeight = currentPage.height_points * scale;

  // Geometry calculations for rotation (90 / 270 swap visual aspect ratio)
  const isRotated90or270 = rotation % 180 !== 0;
  const visualWidth = isRotated90or270 ? canvasHeight : canvasWidth;
  const visualHeight = isRotated90or270 ? canvasWidth : canvasHeight;

  const getTierLabel = (tier: MatchTier): string => {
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
  };

  // Determine which hit (hovered takes priority over active) gets the floating metadata pill
  const hoveredHit =
    hoveredGlobalHitIdx !== null ? (searchResponse?.hits || [])[hoveredGlobalHitIdx] : null;
  const isHoveredOnActivePage =
    Boolean(hoveredHit) &&
    hoveredHit!.page_number === activePageNumber &&
    (!hoveredHit!.document_id || !document || hoveredHit!.document_id === document.document_id);
  const isActiveOnActivePage =
    activeHitIndex >= 0 &&
    Boolean(activeHit) &&
    activeHit!.page_number === activePageNumber &&
    (!activeHit!.document_id || !document || activeHit!.document_id === document.document_id);
  const badgeGlobalIdx = isHoveredOnActivePage
    ? hoveredGlobalHitIdx
    : isActiveOnActivePage
      ? activeHitIndex
      : null;
  const badgeHit = badgeGlobalIdx !== null ? (searchResponse?.hits || [])[badgeGlobalIdx] : null;
  const badgeKey =
    showHighlights && badgeGlobalIdx !== null ? `${badgeGlobalIdx}-${activePageNumber}` : null;
  const activeHitBadgePos =
    hitBadgePos && badgeKey !== null && hitBadgePos.forKey === badgeKey ? hitBadgePos : null;

  // Keep the screen-space hit metadata pill aligned with the target box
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

    const placeBelow = hitRect.top - containerRect.top < 42;
    const rawTop = placeBelow
      ? hitRect.bottom - containerRect.top + 8
      : hitRect.top - containerRect.top - 8;

    const pillWidth = hitBadgeRef.current?.offsetWidth || 180;
    const maxLeft = Math.max(12, containerRef.current.clientWidth - pillWidth - 12);
    const rawLeft = hitRect.left - containerRect.left;
    const left = Math.max(12, Math.min(maxLeft, rawLeft));

    setHitBadgePos({ forKey: badgeKey, top: rawTop, left, placeBelow });
  }, [showHighlights, badgeGlobalIdx, badgeKey]);

  useEffect(() => {
    if (!showHighlights || badgeGlobalIdx === null) {
      setHitBadgePos(null);
      return;
    }

    let rafId: number | null = null;
    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateHitBadgePosition();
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
    rotation,
    exportMarkupStyle,
    imageLoaded,
    activePageNumber,
    pageSwitchKey,
    document?.document_id,
    isThumbnailRailCollapsed,
    isEvidenceMatrixCollapsed,
    isWorkPackManifestCollapsed,
  ]);

  // Continuously map cursor distance to pill opacity:
  // touching/too close to the pill -> 100% transparent (opacity: 0)
  // at any edge of the visible PDF sheet (or outside it) -> 0% transparent (opacity: 1)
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

      // Intersect rendered PDF bounds with visible viewport so zoomed-in sheets still hit 0% transparency at visible edges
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

      // Closest point on the pill rect to the pointer
      const nearestX = Math.max(pillRect.left, Math.min(clientX, pillRect.right));
      const nearestY = Math.max(pillRect.top, Math.min(clientY, pillRect.bottom));
      const vx = clientX - nearestX;
      const vy = clientY - nearestY;
      const dist = Math.hypot(vx, vy);

      if (dist <= TOUCH_BUFFER_PX) {
        badgeEl.style.opacity = '0';
        return;
      }

      // Ray distance from the pill's nearest point along the pointer direction to the PDF boundary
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
  }, [showHighlights, badgeGlobalIdx, hitBadgePos, isDragging]);

  const getTierColor = (tier: MatchTier): string => {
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
  };

  // Fit Width handler
  const handleFitWidth = useCallback(() => {
    if (!containerRef.current) return;
    const availableWidth = containerRef.current.clientWidth - 80;
    const effectiveWidth = isRotated90or270 ? currentPage.height_points : currentPage.width_points;
    if (effectiveWidth > 0 && availableWidth > 0) {
      const targetZoom = Math.round((availableWidth / effectiveWidth) * 100);
      triggerAnimatedZoom(Math.max(25, Math.min(500, targetZoom)));
    }
  }, [currentPage.height_points, currentPage.width_points, isRotated90or270, triggerAnimatedZoom]);

  // Fit Sheet (Window) handler
  const handleFitPage = useCallback(() => {
    if (!containerRef.current) return;
    const availW = containerRef.current.clientWidth - 80;
    const availH = containerRef.current.clientHeight - 80;
    const effW = isRotated90or270 ? currentPage.height_points : currentPage.width_points;
    const effH = isRotated90or270 ? currentPage.width_points : currentPage.height_points;
    if (effW > 0 && effH > 0 && availW > 0 && availH > 0) {
      const scaleW = availW / effW;
      const scaleH = availH / effH;
      const targetZoom = Math.round(Math.min(scaleW, scaleH) * 100);
      triggerAnimatedZoom(Math.max(25, Math.min(500, targetZoom)));
    }
  }, [currentPage.height_points, currentPage.width_points, isRotated90or270, triggerAnimatedZoom]);

  // Mouse wheel and trackpad zoom (plain scroll, pinch, or Ctrl/Cmd + scroll)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      const isPinchOrMod = e.ctrlKey || e.metaKey;
      if (e.deltaY === 0) return;

      // Allow pure horizontal trackpad panning when not pinching
      if (!isPinchOrMod && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;

      e.preventDefault();

      // Cancel any button-triggered zoom or hit-focus scroll animation so wheel/pinch stays crisp
      cancelScrollAnim();
      if (zoomAnimTimerRef.current !== null) {
        window.clearTimeout(zoomAnimTimerRef.current);
        zoomAnimTimerRef.current = null;
        setIsZoomAnimating(false);
      }

      // Normalize line/page scroll modes to pixel-like deltas
      let deltaY = e.deltaY;
      if (e.deltaMode === 1) deltaY *= 24;
      else if (e.deltaMode === 2) deltaY *= 100;

      const clampedDelta = Math.max(-120, Math.min(120, deltaY));
      const sensitivity = isPinchOrMod ? 0.01 : 0.0015;
      const factor = Math.exp(-clampedDelta * sensitivity);

      // Capture cursor anchor relative to the rendered sheet before zooming
      const canvasOuter = canvasOuterRef.current;
      if (canvasOuter) {
        const containerRect = container.getBoundingClientRect();
        const canvasRect = canvasOuter.getBoundingClientRect();
        pendingZoomAnchorRef.current = {
          pointerX: e.clientX - containerRect.left,
          pointerY: e.clientY - containerRect.top,
          fracX: canvasRect.width > 0 ? (e.clientX - canvasRect.left) / canvasRect.width : 0.5,
          fracY: canvasRect.height > 0 ? (e.clientY - canvasRect.top) / canvasRect.height : 0.5,
        };
      }

      setZoom((z) => {
        const scaled = Math.round(z * factor);
        if (scaled === z && Math.abs(clampedDelta) >= 4) {
          return Math.max(25, Math.min(500, z + (clampedDelta < 0 ? 1 : -1)));
        }
        return Math.max(25, Math.min(500, scaled));
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [setZoom, document?.document_id, cancelScrollAnim]);

  // Keep the zoomed point anchored directly under the pointer
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const container = containerRef.current;
    const canvasOuter = canvasOuterRef.current;
    if (!anchor || !container || !canvasOuter) return;

    pendingZoomAnchorRef.current = null;

    const containerRect = container.getBoundingClientRect();
    const canvasRect = canvasOuter.getBoundingClientRect();

    const canvasOffsetLeft = canvasRect.left - containerRect.left + container.scrollLeft;
    const canvasOffsetTop = canvasRect.top - containerRect.top + container.scrollTop;

    container.scrollLeft = canvasOffsetLeft + anchor.fracX * canvasRect.width - anchor.pointerX;
    container.scrollTop = canvasOffsetTop + anchor.fracY * canvasRect.height - anchor.pointerY;
  }, [zoom]);

  // Auto-center active search hit in viewport with smooth eased scroll glide
  useEffect(() => {
    if (activeHitIndex < 0 || !activeHit) return;
    if (activeHit.page_number !== activePageNumber) return;
    if (activeHit.document_id && document && activeHit.document_id !== document.document_id) return;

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
    document?.document_id,
    zoom,
    rotation,
    animateScrollTo,
  ]);

  // Precision coordinate projection from screen client pixels directly to PDF/SVG points
  const getSvgCoordinates = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      if (!svgRef.current) return null;
      const pt = svgRef.current.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const ctm = svgRef.current.getScreenCTM();
      if (!ctm) return null;
      const transformed = pt.matrixTransform(ctm.inverse());
      return {
        x: Math.max(0, Math.min(currentPage.width_points, transformed.x)),
        y: Math.max(0, Math.min(currentPage.height_points, transformed.y)),
      };
    },
    [currentPage.width_points, currentPage.height_points]
  );

  // Keyboard shortcut listener for Markup tool & deletion
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedAnnotationId) {
          e.preventDefault();
          deleteManualAnnotation(selectedAnnotationId);
        }
      } else if (e.key === 'Escape') {
        if (selectedAnnotationId) {
          setSelectedAnnotationId(null);
        }
        if (drawingBox) {
          setDrawingBox(null);
        }
        if (resizingState) {
          setResizingState(null);
        }
      } else if (e.key === 'b' || e.key === 'B') {
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          setCanvasTool('box');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedAnnotationId,
    drawingBox,
    resizingState,
    deleteManualAnnotation,
    setSelectedAnnotationId,
    setCanvasTool,
  ]);

  // Mouse drag panning handlers & canvas tool integration
  const handleMouseDown = (e: React.MouseEvent) => {
    cancelScrollAnim();
    if (canvasTool === 'box' && e.button === 0) {
      e.preventDefault();
      const pt = getSvgCoordinates(e.clientX, e.clientY);
      if (pt) {
        setDrawingBox({ startX: pt.x, startY: pt.y, currentX: pt.x, currentY: pt.y });
        setSelectedAnnotationId(null);
      }
      return;
    }

    if (canvasTool === 'pan' || e.button === 1) {
      e.preventDefault();
      setIsDragging(true);
      if (containerRef.current) {
        dragStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          scrollLeft: containerRef.current.scrollLeft,
          scrollTop: containerRef.current.scrollTop,
        };
      }
      return;
    }

    if (canvasTool === 'select' && e.button === 0) {
      // If clicking directly on empty canvas background, deselect active annotation
      const target = e.target as HTMLElement;
      if (target === containerRef.current || target.tagName === 'svg' || target.tagName === 'image') {
        setSelectedAnnotationId(null);
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (drawingBox) {
      e.preventDefault();
      const pt = getSvgCoordinates(e.clientX, e.clientY);
      if (pt) {
        setDrawingBox((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
      }
      return;
    }

    if (resizingState) {
      e.preventDefault();
      const pt = getSvgCoordinates(e.clientX, e.clientY);
      if (pt) {
        const dx = pt.x - resizingState.startMouseX;
        const dy = pt.y - resizingState.startMouseY;
        const { x: initX, y: initY, width: initW, height: initH } = resizingState.initialSvgBbox;

        let newX = initX;
        let newY = initY;
        let newW = initW;
        let newH = initH;

        if (resizingState.handle === 'move') {
          newX = Math.max(0, Math.min(currentPage.width_points - initW, initX + dx));
          newY = Math.max(0, Math.min(currentPage.height_points - initH, initY + dy));
        } else if (resizingState.handle === 'se') {
          newW = Math.max(10, Math.min(currentPage.width_points - initX, initW + dx));
          newH = Math.max(10, Math.min(currentPage.height_points - initY, initH + dy));
        } else if (resizingState.handle === 'sw') {
          newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
          newW = initX + initW - newX;
          newH = Math.max(10, Math.min(currentPage.height_points - initY, initH + dy));
        } else if (resizingState.handle === 'ne') {
          newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
          newH = initY + initH - newY;
          newW = Math.max(10, Math.min(currentPage.width_points - initX, initW + dx));
        } else if (resizingState.handle === 'nw') {
          newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
          newW = initX + initW - newX;
          newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
          newH = initY + initH - newY;
        }

        const pdfBbox = {
          x: Math.round(newX * 10) / 10,
          y: Math.round((currentPage.height_points - (newY + newH)) * 10) / 10,
          width: Math.round(newW * 10) / 10,
          height: Math.round(newH * 10) / 10,
        };

        updateManualAnnotation(resizingState.annotationId, { bbox: pdfBbox });
      }
      return;
    }

    if (!isDragging || !dragStartRef.current || !containerRef.current) return;
    e.preventDefault();
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    containerRef.current.scrollLeft = dragStartRef.current.scrollLeft - dx;
    containerRef.current.scrollTop = dragStartRef.current.scrollTop - dy;
  };

  const handleMouseUp = () => {
    if (drawingBox) {
      const minX = Math.min(drawingBox.startX, drawingBox.currentX);
      const maxX = Math.max(drawingBox.startX, drawingBox.currentX);
      const minY = Math.min(drawingBox.startY, drawingBox.currentY);
      const maxY = Math.max(drawingBox.startY, drawingBox.currentY);
      const w = maxX - minX;
      const h = maxY - minY;

      if (w >= 8 && h >= 8) {
        const newAnnot: ManualAnnotation = {
          id: `annot-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          document_id: document?.document_id,
          page_number: activePageNumber,
          bbox: {
            x: Math.round(minX * 10) / 10,
            y: Math.round((currentPage.height_points - (minY + h)) * 10) / 10,
            width: Math.round(w * 10) / 10,
            height: Math.round(h * 10) / 10,
          },
          color: activeAnnotationColor,
          style: activeAnnotationStyle,
          created_at: Date.now(),
        };
        addManualAnnotation(newAnnot);
      }
      setDrawingBox(null);
      return;
    }

    if (resizingState) {
      setResizingState(null);
      return;
    }

    setIsDragging(false);
    dragStartRef.current = null;
  };

  // Window-level tracking during dragging & resizing for uninterrupted interaction
  useEffect(() => {
    if (!drawingBox && !resizingState && !isDragging) return;

    const onGlobalMouseMove = (e: MouseEvent) => {
      if (drawingBox) {
        const pt = getSvgCoordinates(e.clientX, e.clientY);
        if (pt) {
          setDrawingBox((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
        }
      } else if (resizingState) {
        const pt = getSvgCoordinates(e.clientX, e.clientY);
        if (pt) {
          const dx = pt.x - resizingState.startMouseX;
          const dy = pt.y - resizingState.startMouseY;
          const { x: initX, y: initY, width: initW, height: initH } = resizingState.initialSvgBbox;

          let newX = initX;
          let newY = initY;
          let newW = initW;
          let newH = initH;

          if (resizingState.handle === 'move') {
            newX = Math.max(0, Math.min(currentPage.width_points - initW, initX + dx));
            newY = Math.max(0, Math.min(currentPage.height_points - initH, initY + dy));
          } else if (resizingState.handle === 'se') {
            newW = Math.max(10, Math.min(currentPage.width_points - initX, initW + dx));
            newH = Math.max(10, Math.min(currentPage.height_points - initY, initH + dy));
          } else if (resizingState.handle === 'sw') {
            newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
            newW = initX + initW - newX;
            newH = Math.max(10, Math.min(currentPage.height_points - initY, initH + dy));
          } else if (resizingState.handle === 'ne') {
            newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
            newH = initY + initH - newY;
            newW = Math.max(10, Math.min(currentPage.width_points - initX, initW + dx));
          } else if (resizingState.handle === 'nw') {
            newX = Math.min(initX + initW - 10, Math.max(0, initX + dx));
            newW = initX + initW - newX;
            newY = Math.min(initY + initH - 10, Math.max(0, initY + dy));
            newH = initY + initH - newY;
          }

          const pdfBbox = {
            x: Math.round(newX * 10) / 10,
            y: Math.round((currentPage.height_points - (newY + newH)) * 10) / 10,
            width: Math.round(newW * 10) / 10,
            height: Math.round(newH * 10) / 10,
          };
          updateManualAnnotation(resizingState.annotationId, { bbox: pdfBbox });
        }
      } else if (isDragging && dragStartRef.current && containerRef.current) {
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        containerRef.current.scrollLeft = dragStartRef.current.scrollLeft - dx;
        containerRef.current.scrollTop = dragStartRef.current.scrollTop - dy;
      }
    };

    const onGlobalMouseUp = () => {
      handleMouseUp();
    };

    window.addEventListener('mousemove', onGlobalMouseMove);
    window.addEventListener('mouseup', onGlobalMouseUp);
    return () => {
      window.removeEventListener('mousemove', onGlobalMouseMove);
      window.removeEventListener('mouseup', onGlobalMouseUp);
    };
  }, [
    drawingBox,
    resizingState,
    isDragging,
    getSvgCoordinates,
    currentPage.height_points,
    currentPage.width_points,
    updateManualAnnotation,
  ]);

  // Drag-and-drop file upload handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const pdfFiles = Array.from(files).filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      if (pdfFiles.length === 1) {
        uploadFile(pdfFiles[0]);
      } else if (pdfFiles.length > 1) {
        await batchUploadFiles(pdfFiles);
      }
    }
  };

  const handleSingleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadFile(file);
      e.target.value = '';
    }
  };

  const handleBatchFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const pdfFiles = Array.from(files).filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      e.target.value = '';
      if (pdfFiles.length > 0) {
        await batchUploadFiles(pdfFiles);
      }
    }
  };

  const previewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, previewDpi)
    : '';

  // Empty State: Prompt to upload master PDF or Batch Ingest into Vault
  if (!document) {
    return (
      <main
        className="viewport-empty-main"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Full Viewport Drag & Drop Overlay */}
        {isDragOver && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(255, 255, 255, 0.96)',
              border: '2px dashed var(--primary)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              zIndex: 50,
              pointerEvents: 'none',
              animation: 'fadeIn 150ms var(--ease-standard)',
            }}
          >
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: '#FDF2F2',
                border: '1px solid rgba(229, 50, 45, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
              }}
            >
              <UploadCloud size={28} />
            </div>
            <div style={{ textAlign: 'center' }}>
              <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
                Drop PDF files here
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '4px', margin: 0 }}>
                One file opens right away. Multiple files upload to the vault together.
              </p>
            </div>
          </div>
        )}

        {/* Hidden File Inputs */}
        <input
          ref={singleFileInputRef}
          type="file"
          accept=".pdf"
          style={{ display: 'none' }}
          onChange={handleSingleFileInputChange}
        />
        <input
          ref={batchFileInputRef}
          type="file"
          accept=".pdf"
          multiple
          style={{ display: 'none' }}
          onChange={handleBatchFileInputChange}
        />

        <div
          className={`viewport-empty-card${isDragOver ? ' viewport-empty-card--drag' : ''}`}
        >
          {isUploading ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '16px',
                padding: '16px 8px',
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: 'var(--radius-full)',
                  background: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Loader2 size={28} color="var(--primary)" className="spin-slow" />
              </div>

              <div style={{ textAlign: 'center' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: '0 0 6px 0' }}>
                  Processing in your session
                </h3>
                <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
                  Your PDF stays in your local session and is not sent to any external server.
                </p>
              </div>

              {/* In-Upload Security Badge */}
              <div
                className="badge-secondary"
                style={{
                  backgroundColor: '#F0FDF4',
                  borderColor: 'rgba(5, 150, 105, 0.3)',
                  color: '#059669',
                  fontWeight: 600,
                  fontSize: '12px',
                  padding: '6px 16px',
                }}
              >
                <Lock size={12} strokeWidth={1.5} color="var(--success-text)" />
                <span>Local session only</span>
              </div>
            </div>
          ) : (
            <>
              <div className="ready-search-icon-wrap" aria-hidden="true" style={{ marginBottom: 0 }}>
                <div className="ready-search-icon-badge viewport-empty-icon-badge">
                  <Upload size={24} strokeWidth={1.9} />
                </div>
              </div>

              <h2 className="viewport-empty-title">
                Open a PDF
              </h2>
              <span className="viewport-empty-divider" aria-hidden="true" />
              <p className="viewport-empty-subtitle">
                Drop a file here, or pick one PDF or a batch to upload to the vault
              </p>

              {/* Action Buttons Bar: Select PDF File + Batch Upload PDFs */}
              <div className="viewport-empty-actions">
                {/* Primary Action: Select Single Master PDF */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    singleFileInputRef.current?.click();
                  }}
                  className="btn-primary"
                  style={{
                    height: '40px',
                    padding: '0 20px',
                    fontSize: '14px',
                    fontWeight: 500,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  }}
                  title="Select one PDF to open right away"
                >
                  <FileText size={16} />
                  <span>Select PDF</span>
                </button>

                {/* Batch Action: Batch Upload Multiple PDFs to Vault */}
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    batchFileInputRef.current?.click();
                  }}
                  style={{
                    height: '40px',
                    padding: '0 20px',
                    fontSize: '14px',
                    fontWeight: 500,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  }}
                  title="Upload multiple PDFs to the vault"
                >
                  <UploadCloud size={16} />
                  <span>Batch upload</span>
                </button>

                {/* Vault Explorer Trigger (if docs exist) */}
                {vaultDocuments.length > 0 && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultModal(true);
                    }}
                    style={{
                      height: '40px',
                      padding: '0 16px',
                      fontSize: '14px',
                      fontWeight: 500,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      borderRadius: 'var(--radius-sm)',
                      cursor: 'pointer',
                    }}
                    title="Open vault"
                  >
                    <Database size={15} color="var(--primary)" />
                    <span>Open vault ({vaultDocuments.length})</span>
                  </button>
                )}
              </div>

              <span className="viewport-empty-meta">
                PDF only · Up to 500 MB per file
              </span>

              {/* Compact Ingestion Status Capsule: Re-opens Batch Upload Modal */}
              {batchUploadState && (
                <div
                  className="btn-press-soft"
                  onClick={() => setBatchModal(true)}
                  style={{
                    marginTop: '16px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    backgroundColor: batchUploadState.isActive
                      ? 'rgba(229, 50, 45, 0.05)'
                      : batchUploadState.failedCount > 0
                        ? '#FFFBEB'
                        : '#F0FDF4',
                    border: `1px solid ${batchUploadState.isActive
                      ? 'rgba(229, 50, 45, 0.25)'
                      : batchUploadState.failedCount > 0
                        ? 'rgba(217, 119, 6, 0.3)'
                        : 'rgba(5, 150, 105, 0.3)'
                      }`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    cursor: 'pointer',
                    width: '100%',
                    boxSizing: 'border-box',
                  }}
                  title="Click to view full batch progress and item queue dialog"
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, overflow: 'hidden' }}>
                    {batchUploadState.isActive ? (
                      <Loader2 size={14} className="spin-slow" color="var(--primary)" />
                    ) : batchUploadState.failedCount > 0 ? (
                      <AlertTriangle size={14} color="#D97706" />
                    ) : (
                      <CheckCircle2 size={14} color="#059669" />
                    )}

                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
                      {batchUploadState.isActive ? (
                        <>
                          Ingesting <RollingNumber value={batchUploadState.current} ariaLive="polite" /> of{' '}
                          <RollingNumber value={batchUploadState.total} ariaLive="off" /> (
                          <RollingNumber value={batchUploadState.overallPercent} suffix="%" ariaLive="off" />)
                        </>
                      ) : batchUploadState.failedCount > 0 ? (
                        <>
                          Batch Complete (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" />/
                          <RollingNumber value={batchUploadState.total} ariaLive="off" /> Succeeded)
                        </>
                      ) : (
                        <>
                          Batch Complete (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> Files Ready)
                        </>
                      )}
                    </span>

                    {batchUploadState.isActive && (
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '220px',
                        }}
                      >
                        • {batchUploadState.currentFilename}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 600,
                        color: 'var(--primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      View Progress & Queue →
                    </span>
                    {!batchUploadState.isActive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearBatchUploadState();
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: '2px',
                          cursor: 'pointer',
                          color: 'var(--muted)',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                        title="Dismiss"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Local Session Privacy Note */}
              <div className="viewport-empty-privacy">
                <ShieldCheck size={16} color="var(--muted)" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                    Processed locally
                  </span>
                  <p style={{ margin: 0, fontSize: '12px', color: 'var(--muted)', lineHeight: 1.5 }}>
                    Files stay in your isolated session and are not uploaded to any cloud database or external service.
                  </p>
                </div>
              </div>

              {uploadError && (
                <div
                  style={{
                    marginTop: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 14px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: '#FDF2F2',
                    border: '1px solid rgba(229, 50, 45, 0.3)',
                    color: 'var(--primary)',
                    fontSize: '13px',
                  }}
                >
                  <AlertCircle size={15} />
                  <span>{uploadError}</span>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    );
  }

  const allSidePanesCollapsed =
    isThumbnailRailCollapsed && isEvidenceMatrixCollapsed && isWorkPackManifestCollapsed;

  return (
    <main
      style={{
        flex: 1,
        minWidth: 0,
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: '#EBEBEF',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Top Controls Toolbar: Grouped by Use Case (Interaction, Zoom, Presets, Markup) */}
      <div
        style={{
          width: '100%',
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          borderBottom: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          padding: '0 12px',
          boxSizing: 'border-box',
          position: 'relative',
          zIndex: 25,
          whiteSpace: 'nowrap',
          overflow: 'visible',
          overflowX: 'auto',
          flexShrink: 0,
        }}
      >
        {/* Left: Viewport & Navigation Tools Grouped by Use Case */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Tool Group 1: Consolidated Zoom Stepper Control */}
          <div className="viewport-zoom-group">
            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--start btn-zoom-out${
                actionFlashes.zoomOut ? ` viewport-zoom-btn--flash-${actionFlashes.zoomOut}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomOut');
                triggerAnimatedZoom((z) => Math.max(25, z <= 100 ? z - 15 : z - 25));
              }}
              onAnimationEnd={clearActionFlash('zoomOut')}
              title="Zoom Out (Scroll Down or Pinch)"
            >
              <ZoomOut size={13} />
            </button>

            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--reset btn-zoom-reset${
                actionFlashes.zoomReset ? ` viewport-zoom-btn--flash-${actionFlashes.zoomReset}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomReset');
                triggerAnimatedZoom(100);
              }}
              onAnimationEnd={clearActionFlash('zoomReset')}
              title="Current Zoom Level (Click to reset 100%)"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <RollingNumber value={zoom} suffix="%" ariaLive="off" />
              </span>
            </button>

            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--end btn-zoom-in${
                actionFlashes.zoomIn ? ` viewport-zoom-btn--flash-${actionFlashes.zoomIn}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomIn');
                triggerAnimatedZoom((z) => Math.min(500, z < 100 ? z + 15 : z + 25));
              }}
              onAnimationEnd={clearActionFlash('zoomIn')}
              title="Zoom In (Scroll Up or Pinch)"
            >
              <ZoomIn size={13} />
            </button>
          </div>

          {/* Group Divider */}
          <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

          {/* Tool Group 3: View Presets & Canvas Orientation */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {/* Fit Window */}
            <button
              type="button"
              className={`btn-press btn-fit-window${
                actionFlashes.fitWindow ? ` viewport-btn--flash-${actionFlashes.fitWindow}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('fitWindow');
                handleFitPage();
              }}
              onAnimationEnd={clearActionFlash('fitWindow')}
              title="Fit Entire Sheet to Window"
            >
              <Maximize2 size={13} />
              <span>Fit Window</span>
            </button>

            {/* Rotation Control */}
            <button
              type="button"
              className="btn-press btn-rotate-cw"
              onClick={rotateClockwise}
              style={{
                height: '28px',
                padding: '0 8px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '12px',
                fontWeight: rotation !== 0 ? 600 : 500,
                gap: '5px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: rotation !== 0 ? 'var(--danger-surface)' : 'var(--canvas)',
                border: rotation !== 0 ? '1px solid var(--danger-border)' : '1px solid var(--neutral-1)',
                color: rotation !== 0 ? 'var(--primary)' : 'var(--ink)',
                cursor: 'pointer',
                flexShrink: 0,
              }}
              onMouseEnter={(e) => {
                if (rotation === 0) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
              }}
              onMouseLeave={(e) => {
                if (rotation === 0) e.currentTarget.style.backgroundColor = 'var(--canvas)';
              }}
              title="Rotate Clockwise (90°)"
            >
              <RotateCw key={rotation} size={13} className="motion-rotate-90" />
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <RollingNumber value={rotation} suffix="°" ariaLive="off" />
              </span>
            </button>
          </div>

          {/* Group Divider */}
          <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

          {/* Tool Group 4: Preview Resolution Dropdown */}
          <div style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
            <button
              ref={resolutionButtonRef}
              type="button"
              className="btn-press btn-dpi-trigger"
              onClick={() => setResolutionDropdownOpen((v) => !v)}
              style={{
                height: '28px',
                padding: '0 8px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '11px',
                fontWeight: 600,
                gap: '5px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: resolutionDropdownOpen ? 'var(--danger-surface)' : 'var(--canvas)',
                border: resolutionDropdownOpen
                  ? '1px solid var(--danger-border-strong)'
                  : '1px solid var(--neutral-1)',
                color: resolutionDropdownOpen ? 'var(--primary)' : 'var(--ink)',
                cursor: 'pointer',
                flexShrink: 0,
              }}
              onMouseEnter={(e) => {
                if (!resolutionDropdownOpen) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
              }}
              onMouseLeave={(e) => {
                if (!resolutionDropdownOpen) e.currentTarget.style.backgroundColor = 'var(--canvas)';
              }}
              title={`Preview Resolution: ${previewDpi} DPI (Click to adjust viewport raster quality)`}
              aria-expanded={resolutionDropdownOpen}
              aria-haspopup="listbox"
            >
              <SlidersHorizontal size={13} color={resolutionDropdownOpen ? 'var(--primary)' : 'var(--muted)'} />
              <span style={{ fontFamily: 'var(--font-mono)', display: 'inline-flex', alignItems: 'center' }}>
                <RollingNumber value={previewDpi} suffix=" DPI" ariaLive="off" />
              </span>
              <ChevronDown
                size={11}
                color="var(--muted)"
                style={{
                  transform: resolutionDropdownOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform var(--dur-normal) var(--ease-spring)',
                }}
              />
            </button>

            {/* Resolution Dropdown Popover Portaled to document.body to bypass all container overflow & stacking contexts */}
            {resolutionDropdownOpen &&
              dropdownCoords &&
              typeof window !== 'undefined' &&
              createPortal(
                <div
                  ref={resolutionMenuRef}
                  role="listbox"
                  aria-label="Select Preview Resolution"
                  className="motion-dropdown-tr"
                  style={{
                    position: 'fixed',
                    top: `${dropdownCoords.top}px`,
                    left: `${dropdownCoords.left}px`,
                    width: '280px',
                    backgroundColor: 'var(--surface)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    boxShadow: 'var(--shadow-popover)',
                    zIndex: 99999,
                    overflow: 'hidden',
                  }}
                >
                  {/* Popover Header */}
                  <div
                    style={{
                      padding: '8px 12px',
                      backgroundColor: 'var(--surface-alt)',
                      borderBottom: '1px solid var(--neutral-1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 500,
                        color: 'var(--muted)',
                      }}
                    >
                      Preview resolution
                    </span>
                  </div>

                  {/* Option Rows */}
                  <div style={{ padding: '4px' }}>
                    {PREVIEW_RESOLUTIONS.map((opt) => {
                      const isSelected = previewDpi === opt.dpi;
                      return (
                        <button
                          key={opt.dpi}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            setPreviewDpi(opt.dpi);
                            setResolutionDropdownOpen(false);
                          }}
                          style={{
                            width: '100%',
                            padding: '7px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            borderRadius: 'var(--radius-xs)',
                            border: 'none',
                            backgroundColor: isSelected ? 'rgba(229, 50, 45, 0.08)' : 'transparent',
                            cursor: 'pointer',
                            textAlign: 'left',
                            transition: 'background-color 0.12s ease',
                          }}
                          onMouseEnter={(e) => {
                            if (!isSelected) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
                          }}
                          onMouseLeave={(e) => {
                            if (!isSelected) e.currentTarget.style.backgroundColor = 'transparent';
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: '12px',
                                fontWeight: isSelected ? 700 : 600,
                                color: isSelected ? 'var(--primary)' : 'var(--ink)',
                              }}
                            >
                              {opt.label}
                            </span>
                            <span
                              style={{
                                fontSize: '12px',
                                fontWeight: 500,
                                color: isSelected ? 'var(--primary)' : 'var(--muted)',
                              }}
                            >
                              • {opt.tier}
                            </span>
                          </div>

                          {isSelected && (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--primary)',
                                marginLeft: '8px',
                                flexShrink: 0,
                              }}
                            >
                              <Check size={14} strokeWidth={2.5} />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Popover Footer */}
                  <div
                    style={{
                      padding: '7px 12px',
                      backgroundColor: '#FAF9FB',
                      borderTop: '1px solid var(--neutral-1)',
                      fontSize: '10.5px',
                      color: 'var(--muted)',
                    }}
                  >
                    <span>Preference auto-saved</span>
                  </div>
                </div>,
                window.document.body
              )}
          </div>
        </div>

        {/* Right: Search Highlights & Export Markup */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Highlight Box Toggle Button */}
          <button
            type="button"
            className="btn-press btn-eye-toggle"
            onClick={toggleHighlights}
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0 9px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              backgroundColor: showHighlights ? 'var(--danger-surface)' : 'var(--canvas)',
              border: showHighlights ? '1px solid var(--danger-border)' : '1px solid var(--neutral-1)',
              color: showHighlights ? 'var(--primary)' : 'var(--muted)',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--canvas)';
            }}
            title={showHighlights ? "Highlight Boxes Visible: Click to hide (Hotkey: H)" : "Highlight Boxes Hidden: Click to reveal (Hotkey: H)"}
          >
            {showHighlights ? (
              <Eye key="eye-on" size={13} className="motion-eye-blink" />
            ) : (
              <EyeOff key="eye-off" size={13} className="motion-eye-blink" />
            )}
            <span>Highlights</span>
          </button>

          {/* Export Markup Quick Cycle Tool */}
          <button
            type="button"
            className="btn-press btn-export-cycle"
            onClick={() => {
              if (exportMarkupStyle === 'CALLOUT_BOX') setExportMarkupStyle('HIGHLIGHT');
              else if (exportMarkupStyle === 'HIGHLIGHT') setExportMarkupStyle('NONE');
              else setExportMarkupStyle('CALLOUT_BOX');
            }}
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0 9px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              backgroundColor:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? 'var(--danger-surface)'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '#FFFBEB'
                    : 'var(--canvas)',
              border:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? '1px solid var(--danger-border)'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '1px solid #FCD34D'
                    : '1px solid var(--neutral-1)',
              color:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? 'var(--primary)'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '#B45309'
                    : 'var(--muted)',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (exportMarkupStyle === 'NONE') e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (exportMarkupStyle === 'NONE') e.currentTarget.style.backgroundColor = 'var(--canvas)';
            }}
            title="Click to cycle export markup format: CAD Box → Highlight → Clean (None)"
          >
            <span
              key={exportMarkupStyle}
              className="motion-chip-swap"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            >
              {exportMarkupStyle === 'CALLOUT_BOX' ? (
                <Square size={12} strokeWidth={2.2} />
              ) : exportMarkupStyle === 'HIGHLIGHT' ? (
                <Highlighter size={12} strokeWidth={2.2} />
              ) : (
                <Square size={12} strokeWidth={1.5} color="var(--muted)" />
              )}
              <span>
                Export:{' '}
                {exportMarkupStyle === 'CALLOUT_BOX'
                  ? 'CAD Box'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? 'Highlight'
                    : 'Clean'}
              </span>
            </span>
          </button>

          <button
            type="button"
            className={`btn-press btn-focus-toggle ${allSidePanesCollapsed ? 'btn-focus-toggle--collapse' : 'btn-focus-toggle--expand'}`}
            onClick={toggleAllSidePanes}
            style={{
              height: '28px',
              width: '28px',
              padding: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              backgroundColor: allSidePanesCollapsed ? 'rgba(229, 50, 45, 0.08)' : 'var(--canvas)',
              border: allSidePanesCollapsed
                ? '1px solid var(--danger-border)'
                : '1px solid var(--neutral-1)',
              color: allSidePanesCollapsed ? 'var(--primary)' : 'var(--muted)',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (!allSidePanesCollapsed) {
                e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
                e.currentTarget.style.color = 'var(--ink)';
              }
            }}
            onMouseLeave={(e) => {
              if (!allSidePanesCollapsed) {
                e.currentTarget.style.backgroundColor = 'var(--canvas)';
                e.currentTarget.style.color = 'var(--muted)';
              }
            }}
            title={allSidePanesCollapsed ? 'Restore side panes' : 'Focus Mode: collapse all side panes'}
            aria-label={allSidePanesCollapsed ? 'Restore side panes' : 'Collapse all side panes'}
          >
            {allSidePanesCollapsed ? (
              <Minimize2 key="focus-min" size={13} className="motion-icon-pop" />
            ) : (
              <Maximize2 key="focus-max" size={13} className="motion-icon-pop" />
            )}
          </button>
        </div>
      </div>

      {/* Real-time Ingestion Progress Strip when batch upload is active or completed */}
      <BatchUploadProgress variant="compact" />

      {/* Workspace Body: Center Canvas Viewport & Docked Right Vertical Toolbar */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'row',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Main High-DPI Canvas Viewport & Coordinate Overlay */}
        <div
          ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        style={{
          flex: 1,
          overflow: 'auto',
          position: 'relative',
          display: 'flex',
          backgroundColor: '#E5E5EB',
          padding: '32px',
          cursor:
            canvasTool === 'box'
              ? 'crosshair'
              : canvasTool === 'pan'
                ? isDragging
                  ? 'grabbing'
                  : 'grab'
                : resizingState
                  ? resizingState.handle === 'move'
                    ? 'move'
                    : 'crosshair'
                  : 'default',
          userSelect: isDragging || Boolean(drawingBox) || Boolean(resizingState) ? 'none' : 'auto',
        }}
      >
        <div
          style={{
            margin: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            position: 'relative',
          }}
        >
          {/* Outer Visual Boundary (animates directional slide-in on page switch & spring size on zoom) */}
          <div
            key={`page-sheet-${document?.document_id || 'none'}-${pageSwitchKey}`}
            ref={canvasOuterRef}
            className={[
              isZoomAnimating ? 'pdf-zoom-outer--animating' : '',
              pageSwitchKey > 0
                ? pageSwitchDir === 'next'
                  ? 'pdf-page-switch-next'
                  : 'pdf-page-switch-prev'
                : '',
            ]
              .filter(Boolean)
              .join(' ') || undefined}
            style={{
              width: `${visualWidth}px`,
              height: `${visualHeight}px`,
              position: 'relative',
              flexShrink: 0,
            }}
          >
            {/* Inner Transformed Page Container */}
            <div
              className={`pdf-zoom-inner${isZoomAnimating ? ' pdf-zoom-inner--animating' : ''}`}
              style={{
                width: `${canvasWidth}px`,
                height: `${canvasHeight}px`,
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-none)',
                boxShadow: 'var(--shadow-sm)',
                border: '1px solid var(--neutral-1)',
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                transformOrigin: 'center center',
                overflow: 'hidden',
              }}
            >
              {/* Loading Placeholder */}
              {!imageLoaded && !imageError && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'var(--surface-alt)',
                    color: 'var(--muted)',
                    gap: '12px',
                    zIndex: 2,
                  }}
                >
                  <Loader2 size={32} color="var(--primary)" className="spin-slow" />
                  <span style={{ fontSize: '13px', fontWeight: 500, fontFamily: 'var(--font-sans)' }}>
                    Rendering Page {activePageNumber}...
                  </span>
                </div>
              )}

              {/* Hidden image element to detect real load */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={`Page ${activePageNumber} preview`}
                style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 1, height: 1 }}
                onLoad={() => setImageLoaded(true)}
                onError={() => setImageError(true)}
              />

              {/* Real PDF Page Render & Focus Highlight Overlay */}
              <svg
                ref={svgRef}
                width="100%"
                height="100%"
                viewBox={`0 0 ${currentPage.width_points} ${currentPage.height_points}`}
                style={{ display: 'block' }}
              >
                <image
                  href={previewUrl}
                  x="0"
                  y="0"
                  width={currentPage.width_points}
                  height={currentPage.height_points}
                  preserveAspectRatio="none"
                  onLoad={() => setImageLoaded(true)}
                />

                {/* Pass 1: Render crisp, high-readability highlight & CAD bounding boxes */}
                {showHighlights && pageHits.map((hit, idx) => {
                  const svgX = hit.bbox.x;
                  const svgY = currentPage.height_points - (hit.bbox.y + hit.bbox.height);
                  const color = getTierColor(hit.match_tier);
                  const globalIdx = searchResponse.hits.indexOf(hit);
                  const isTargetHit = globalIdx >= 0 && activeHitIndex === globalIdx;
                  const isHovered = globalIdx >= 0 && hoveredGlobalHitIdx === globalIdx;
                  const isExcluded = globalIdx >= 0 && excludedHitIndicesForExport.includes(globalIdx);
                  const isMarkupActive = exportMarkupStyle !== 'NONE' && !isExcluded;

                  return (
                    <g
                      key={`box-${idx}`}
                      id={isTargetHit ? 'active-search-hit' : undefined}
                      data-hit-idx={globalIdx >= 0 ? globalIdx : undefined}
                      transform={`translate(${svgX}, ${svgY})`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        if (globalIdx >= 0) setActiveHit(globalIdx);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (globalIdx >= 0) toggleHitExclusionForExport(globalIdx);
                      }}
                      onMouseEnter={() => {
                        if (globalIdx >= 0) setHoveredGlobalHitIdx(globalIdx);
                      }}
                      onMouseLeave={() => {
                        setHoveredGlobalHitIdx(null);
                      }}
                    >
                      {/* Soft outer halo ring for the active hit (screen-space, non-scaling, one-shot burst) */}
                      {isTargetHit && (
                        <rect
                          key={`halo-${globalIdx}-${activePageNumber}`}
                          className="hit-focus-halo"
                          x="-1.5"
                          y="-1.5"
                          width={hit.bbox.width + 3}
                          height={hit.bbox.height + 3}
                          rx="2"
                          fill="none"
                          stroke={
                            exportMarkupStyle === 'CALLOUT_BOX'
                              ? isMarkupActive
                                ? '#DC2626'
                                : color
                              : color
                          }
                          strokeOpacity="0.22"
                          strokeWidth="5"
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      )}

                      {/* Outer Highlight / Callout Rectangle (constant screen-pixel stroke across zoom levels) */}
                      {exportMarkupStyle === 'CALLOUT_BOX' ? (
                        <rect
                          x="-1.5"
                          y="-1.5"
                          width={hit.bbox.width + 3}
                          height={hit.bbox.height + 3}
                          rx="1.5"
                          fill="none"
                          stroke={isMarkupActive ? '#DC2626' : color}
                          strokeOpacity={isMarkupActive ? 1 : isTargetHit ? 0.85 : isHovered ? 0.65 : 0.45}
                          strokeWidth={isMarkupActive ? (isTargetHit ? 2 : isHovered ? 1.75 : 1.5) : (isTargetHit ? 1.5 : 1)}
                          vectorEffect="non-scaling-stroke"
                          className={isTargetHit ? 'pulsing-box hit-focus-box' : undefined}
                          style={{
                            ['--pulse-color' as any]: isMarkupActive ? '#DC2626' : color,
                          }}
                        />
                      ) : (
                        <rect
                          x="-1.5"
                          y="-1.5"
                          width={hit.bbox.width + 3}
                          height={hit.bbox.height + 3}
                          rx="1.5"
                          fill="none"
                          stroke={color}
                          strokeOpacity={isMarkupActive ? 1 : isTargetHit ? 0.8 : isHovered ? 0.6 : 0.4}
                          strokeWidth={isTargetHit ? 1.75 : isHovered ? 1.5 : 1.1}
                          strokeDasharray={hit.match_tier === 'OCR_CONFUSION' ? '4,2' : 'none'}
                          vectorEffect="non-scaling-stroke"
                          className={isTargetHit ? 'pulsing-box hit-focus-box' : undefined}
                          style={{
                            ['--pulse-color' as any]: color,
                          }}
                        />
                      )}

                      {/* Inner Shaded Highlight with multiply blend mode so underlying text stays completely crisp */}
                      <rect
                        x="0"
                        y="0"
                        width={hit.bbox.width}
                        height={hit.bbox.height}
                        fill={exportMarkupStyle === 'HIGHLIGHT' && isMarkupActive ? '#F59E0B' : color}
                        fillOpacity={
                          isExcluded
                            ? (isTargetHit ? '0.20' : isHovered ? '0.16' : '0.10')
                            : exportMarkupStyle === 'HIGHLIGHT'
                              ? (isTargetHit ? '0.38' : isHovered ? '0.30' : '0.22')
                              : (isTargetHit ? '0.32' : isHovered ? '0.24' : '0.16')
                        }
                        rx="1"
                        style={{ mixBlendMode: 'multiply' }}
                      />
                    </g>
                  );
                })}

                {/* Pass 2: Floating metadata pill is rendered as a screen-space HTML overlay outside the SVG */}

                {/* Pass 2.5: Durable Attached Markups (persist across search clears & file switches) */}
                {showHighlights &&
                  attachedMarkups
                    .filter((m) => {
                      if (!document) return false;
                      if (m.documentId.toLowerCase() !== document.document_id.toLowerCase()) return false;
                      if (m.pageNumber !== activePageNumber) return false;
                      // Skip if the exact same box is already drawn by the live search pass above
                      const alreadyDrawn = pageHits.some(
                        (h) =>
                          Math.abs(h.bbox.x - m.bbox.x) < 0.2 &&
                          Math.abs(h.bbox.y - m.bbox.y) < 0.2 &&
                          Math.abs(h.bbox.width - m.bbox.width) < 0.2 &&
                          Math.abs(h.bbox.height - m.bbox.height) < 0.2
                      );
                      return !alreadyDrawn;
                    })
                    .map((m) => {
                      const svgX = m.bbox.x;
                      const svgY = currentPage.height_points - (m.bbox.y + m.bbox.height);
                      const isCad = m.style === 'CALLOUT_BOX';
                      return (
                        <g
                          key={`attached-${m.id}`}
                          transform={`translate(${svgX}, ${svgY})`}
                          style={{ pointerEvents: 'none' }}
                        >
                          <rect
                            x="-1.5"
                            y="-1.5"
                            width={m.bbox.width + 3}
                            height={m.bbox.height + 3}
                            rx="1.5"
                            fill="none"
                            stroke={isCad ? '#DC2626' : '#D97706'}
                            strokeWidth={1.5}
                            vectorEffect="non-scaling-stroke"
                          />
                          <rect
                            x="0"
                            y="0"
                            width={m.bbox.width}
                            height={m.bbox.height}
                            fill={isCad ? '#DC2626' : '#F59E0B'}
                            fillOpacity={isCad ? '0.16' : '0.24'}
                            rx="1"
                            style={{ mixBlendMode: 'multiply' }}
                          />
                        </g>
                      );
                    })}

                {/* Pass 3: Manual User Vector Annotations (Independent of Search Hits) */}
                {showManualMarkups && pageManualAnnotations.map((annot) => {
                  const svgX = annot.bbox.x;
                  const svgY = currentPage.height_points - (annot.bbox.y + annot.bbox.height);
                  const svgW = annot.bbox.width;
                  const svgH = annot.bbox.height;
                  const isSelectedAnnot = selectedAnnotationId === annot.id;
                  const isHighlight = annot.style === 'HIGHLIGHT';
                  const color = annot.color || '#DC2626';

                  return (
                    <g
                      key={annot.id}
                      style={{ cursor: canvasTool === 'select' ? 'move' : 'pointer' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedAnnotationId(annot.id);
                      }}
                      onMouseDown={(e) => {
                        if (canvasTool === 'select' && e.button === 0) {
                          e.stopPropagation();
                          e.preventDefault();
                          setSelectedAnnotationId(annot.id);
                          const pt = getSvgCoordinates(e.clientX, e.clientY);
                          if (pt) {
                            setResizingState({
                              annotationId: annot.id,
                              handle: 'move',
                              startMouseX: pt.x,
                              startMouseY: pt.y,
                              initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                            });
                          }
                        }
                      }}
                    >
                      {/* Outer Outline Box & Shaded Fill */}
                      <rect
                        x={svgX}
                        y={svgY}
                        width={svgW}
                        height={svgH}
                        rx="2"
                        fill={color}
                        fillOpacity={isHighlight ? 0.35 : 0.08}
                        stroke={color}
                        strokeWidth={isSelectedAnnot ? 2.5 : isHighlight ? 1 : 2}
                        style={{ mixBlendMode: isHighlight ? 'multiply' : 'normal' }}
                      />

                      {/* Selected Annotation Ring & Transform Handles */}
                      {isSelectedAnnot && canvasTool === 'select' && (
                        <g>
                          {/* Accent Guide Ring */}
                          <rect
                            x={svgX - 2}
                            y={svgY - 2}
                            width={svgW + 4}
                            height={svgH + 4}
                            rx="3"
                            fill="none"
                            stroke="var(--ink)"
                            strokeWidth="1"
                            strokeDasharray="3,3"
                            pointerEvents="none"
                          />

                          {/* 4 Corner Resize Handles */}
                          {/* NW */}
                          <rect
                            x={svgX - 5}
                            y={svgY - 5}
                            width={10}
                            height={10}
                            rx="2"
                            fill="#FFFFFF"
                            stroke={color}
                            strokeWidth="2"
                            style={{ cursor: 'nwse-resize' }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              const pt = getSvgCoordinates(e.clientX, e.clientY);
                              if (pt) {
                                setResizingState({
                                  annotationId: annot.id,
                                  handle: 'nw',
                                  startMouseX: pt.x,
                                  startMouseY: pt.y,
                                  initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                                });
                              }
                            }}
                          />

                          {/* NE */}
                          <rect
                            x={svgX + svgW - 5}
                            y={svgY - 5}
                            width={10}
                            height={10}
                            rx="2"
                            fill="#FFFFFF"
                            stroke={color}
                            strokeWidth="2"
                            style={{ cursor: 'nesw-resize' }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              const pt = getSvgCoordinates(e.clientX, e.clientY);
                              if (pt) {
                                setResizingState({
                                  annotationId: annot.id,
                                  handle: 'ne',
                                  startMouseX: pt.x,
                                  startMouseY: pt.y,
                                  initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                                });
                              }
                            }}
                          />

                          {/* SE */}
                          <rect
                            x={svgX + svgW - 5}
                            y={svgY + svgH - 5}
                            width={10}
                            height={10}
                            rx="2"
                            fill="#FFFFFF"
                            stroke={color}
                            strokeWidth="2"
                            style={{ cursor: 'nwse-resize' }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              const pt = getSvgCoordinates(e.clientX, e.clientY);
                              if (pt) {
                                setResizingState({
                                  annotationId: annot.id,
                                  handle: 'se',
                                  startMouseX: pt.x,
                                  startMouseY: pt.y,
                                  initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                                });
                              }
                            }}
                          />

                          {/* SW */}
                          <rect
                            x={svgX - 5}
                            y={svgY + svgH - 5}
                            width={10}
                            height={10}
                            rx="2"
                            fill="#FFFFFF"
                            stroke={color}
                            strokeWidth="2"
                            style={{ cursor: 'nesw-resize' }}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              const pt = getSvgCoordinates(e.clientX, e.clientY);
                              if (pt) {
                                setResizingState({
                                  annotationId: annot.id,
                                  handle: 'sw',
                                  startMouseX: pt.x,
                                  startMouseY: pt.y,
                                  initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                                });
                              }
                            }}
                          />

                          {/* Floating Context Tag above Selected Annotation */}
                          <g transform={`translate(${svgX}, ${Math.max(16, svgY - 8)})`}>
                            <rect
                              x="0"
                              y="-16"
                              width="112"
                              height="18"
                              rx="4"
                              fill="var(--ink)"
                              stroke={color}
                              strokeWidth="1"
                              filter="drop-shadow(0 2px 4px rgba(0,0,0,0.25))"
                            />
                            <text
                              x="8"
                              y="-4"
                              fill="#FFFFFF"
                              fontSize="10"
                              fontWeight="700"
                              fontFamily="var(--font-mono)"
                            >
                              {isHighlight ? 'HIGHLIGHT' : 'MARKUP BOX'}
                            </text>
                            <text
                              x="94"
                              y="-4"
                              fill="#F87171"
                              fontSize="11"
                              fontWeight="600"
                              style={{ cursor: 'pointer' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteManualAnnotation(annot.id);
                              }}
                            >
                              ×
                            </text>
                          </g>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Live Drawing Rubberband Box Preview */}
                {drawingBox && (() => {
                  const minX = Math.min(drawingBox.startX, drawingBox.currentX);
                  const minY = Math.min(drawingBox.startY, drawingBox.currentY);
                  const w = Math.abs(drawingBox.currentX - drawingBox.startX);
                  const h = Math.abs(drawingBox.currentY - drawingBox.startY);
                  return (
                    <rect
                      x={minX}
                      y={minY}
                      width={w}
                      height={h}
                      rx="2"
                      fill={activeAnnotationColor}
                      fillOpacity={activeAnnotationStyle === 'HIGHLIGHT' ? 0.35 : 0.12}
                      stroke={activeAnnotationColor}
                      strokeWidth="2"
                      strokeDasharray="4,3"
                      pointerEvents="none"
                    />
                  );
                })()}
              </svg>
            </div>
          </div>
        </div>
      </div>

        {/* Screen-space Floating Match Metadata Pill (fixed size, upright, auto-flips, never overflows) */}
        {showHighlights && badgeHit && badgeGlobalIdx !== null && activeHitBadgePos && !isDragging && (() => {
          const badgeColor = getTierColor(badgeHit.match_tier);
          const isExcluded = excludedHitIndicesForExport.includes(badgeGlobalIdx);
          const confidencePct = Math.round(badgeHit.confidence * 100);
          const markupLabel = isExcluded
            ? null
            : exportMarkupStyle === 'CALLOUT_BOX'
              ? 'BOX'
              : exportMarkupStyle === 'HIGHLIGHT'
                ? 'HL'
                : null;

          return (
            <div
              key={`badge-${badgeGlobalIdx}-${activePageNumber}`}
              ref={hitBadgeRef}
              className="hit-focus-badge-anchor"
              style={{
                top: `${activeHitBadgePos.top}px`,
                left: `${activeHitBadgePos.left}px`,
                transform: activeHitBadgePos.placeBelow ? 'none' : 'translateY(-100%)',
              }}
            >
              <div
                role="status"
                aria-live="polite"
                data-placement={activeHitBadgePos.placeBelow ? 'below' : 'above'}
                className="hit-focus-badge"
              >
                <span
                  aria-hidden="true"
                  className="hit-focus-badge-dot"
                  style={{ backgroundColor: badgeColor }}
                />
                <span className="hit-focus-badge-text">
                  {badgeHit.matched_text}
                </span>
                <span className="hit-focus-badge-meta">
                  <RollingNumber value={confidencePct} suffix="%" ariaLive="off" />
                </span>
                <span aria-hidden="true" className="hit-focus-badge-divider" />
                <span className="hit-focus-badge-tier">
                  {getTierLabel(badgeHit.match_tier)}
                </span>
                {markupLabel && (
                  <span
                    className={`hit-focus-badge-chip ${
                      isExcluded
                        ? 'hit-focus-badge-chip--excluded'
                        : exportMarkupStyle === 'CALLOUT_BOX'
                          ? 'hit-focus-badge-chip--box'
                          : 'hit-focus-badge-chip--hl'
                    }`}
                  >
                    {markupLabel}
                  </span>
                )}
              </div>
            </div>
          );
        })()}

        {/* Right Vertical Controls Toolbar: Docked, 42px width matching top toolbar height */}
        <aside
          style={{
            width: '44px',
            borderLeft: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'flex-start',
            gap: '6px',
            padding: '8px 0',
            boxSizing: 'border-box',
            zIndex: 15,
            flexShrink: 0,
            userSelect: 'none',
            overflowY: 'auto',
          }}
        >
          {/* Top Section: Mode Selection, Colors, and Style */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', gap: '6px' }}>
            {/* Tool Group 1: Navigation & Markup Mode (Select, Pan, Markup Box) */}
            <div
              ref={canvasToolGroupRef}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                backgroundColor: 'var(--canvas)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                padding: '2px',
                gap: '2px',
                boxSizing: 'border-box',
              }}
            >
              <SlidingPill
                containerRef={canvasToolGroupRef}
                activeKey={canvasTool}
                variant="fast"
                borderRadius="var(--radius-xs)"
                style={{
                  backgroundColor: canvasTool === 'box' ? 'var(--danger-surface)' : 'var(--surface-alt)',
                  borderColor: canvasTool === 'box' ? 'var(--danger-border)' : 'var(--neutral-1)',
                }}
              />
              {/* Select Tool (V) */}
              <button
                type="button"
                data-sliding-active={canvasTool === 'select' ? 'true' : undefined}
                className="btn-instant"
                onClick={() => {
                  setCanvasTool('select');
                }}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  width: '26px',
                  height: '26px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: canvasTool === 'select' ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                }}
                title="Pointer / Selection tool"
              >
                <MousePointer size={14} />
              </button>

              {/* Pan Hand Tool (H) */}
              <button
                type="button"
                data-sliding-active={canvasTool === 'pan' ? 'true' : undefined}
                className="btn-instant"
                onClick={() => {
                  setCanvasTool('pan');
                }}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  width: '26px',
                  height: '26px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: canvasTool === 'pan' ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                }}
                title="Pan hand tool"
              >
                <Hand size={14} />
              </button>

              {/* Markup Box Tool (B) */}
              <button
                type="button"
                data-sliding-active={canvasTool === 'box' ? 'true' : undefined}
                className="btn-instant"
                onClick={() => {
                  setCanvasTool('box');
                }}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  width: '26px',
                  height: '26px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: canvasTool === 'box' ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                }}
                title="Draw Manual CAD Markup Box (B) - Click & drag on drawing"
              >
                <Square size={14} />
              </button>
            </div>

            {/* Separator */}
            <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

            {/* Tool Group 2: Color Palette Presets */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px' }}>
              {[
                { color: '#DC2626', title: 'CAD Callout (Safety Red)' },
                { color: '#F59E0B', title: 'Attention / Review (Amber)' },
                { color: '#2563EB', title: 'Engineering Note (Cobalt Blue)' },
                { color: '#10B981', title: 'Verified / As-Built (Emerald Green)' },
              ].map((preset) => {
                const isSelected = activeAnnotationColor === preset.color;
                return (
                  <button
                    key={preset.color}
                    type="button"
                    className="btn-press"
                    onClick={() => setActiveAnnotationColor(preset.color)}
                    style={{
                      width: '18px',
                      height: '18px',
                      borderRadius: 'var(--radius-full)',
                      backgroundColor: preset.color,
                      border: isSelected ? '2px solid var(--surface)' : '1px solid rgba(0,0,0,0.15)',
                      outline: isSelected ? `2px solid ${preset.color}` : 'none',
                      scale: isSelected ? '1.12' : '1',
                      cursor: 'pointer',
                      padding: 0,
                      flexShrink: 0,
                    }}
                    title={preset.title}
                  />
                );
              })}
            </div>

            {/* Separator */}
            <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

            {/* Tool Group 3: Markup Style (Box vs Highlight) */}
            <div
              ref={annotStyleGroupRef}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                backgroundColor: 'var(--canvas)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                padding: '2px',
                gap: '2px',
                boxSizing: 'border-box',
              }}
            >
              <SlidingPill
                containerRef={annotStyleGroupRef}
                activeKey={activeAnnotationStyle}
                borderRadius="var(--radius-xs)"
              />
              <button
                type="button"
                data-sliding-active={activeAnnotationStyle === 'BOX' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveAnnotationStyle('BOX')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  width: '26px',
                  height: '26px',
                  borderRadius: 'var(--radius-xs)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: activeAnnotationStyle === 'BOX' ? 'var(--ink)' : 'var(--muted)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                title="Box Border style"
              >
                <Square size={13} />
              </button>
              <button
                type="button"
                data-sliding-active={activeAnnotationStyle === 'HIGHLIGHT' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveAnnotationStyle('HIGHLIGHT')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  width: '26px',
                  height: '26px',
                  borderRadius: 'var(--radius-xs)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: activeAnnotationStyle === 'HIGHLIGHT' ? 'var(--status-warning)' : 'var(--muted)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                title="Translucent Vector Highlight style"
              >
                <Highlighter size={13} />
              </button>
            </div>
          </div>

          {/* Separator */}
          <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

          {/* Bottom Section: Layer Status, Visibility & Deletion */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: '100%', gap: '6px' }}>
            {/* Markups Counter Badge */}
            <div
              style={{
                position: 'relative',
                width: '28px',
                height: '28px',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pageManualAnnotations.length > 0 ? '#FEF2F2' : 'var(--canvas)',
                border: pageManualAnnotations.length > 0 ? '1px solid rgba(229, 50, 45, 0.35)' : '1px solid var(--neutral-1)',
                color: pageManualAnnotations.length > 0 ? 'var(--primary)' : 'var(--muted)',
                cursor: 'default',
              }}
              title={`${pageManualAnnotations.length} manual markup(s) on Page ${activePageNumber}`}
            >
              <Layers size={14} />
              {pageManualAnnotations.length > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '-4px',
                    right: '-4px',
                    backgroundColor: 'var(--primary)',
                    color: 'var(--on-primary)',
                    borderRadius: 'var(--radius-full)',
                    fontSize: '11px',
                    fontWeight: 600,
                    fontFamily: 'var(--font-mono)',
                    minWidth: '16px',
                    height: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '0 4px',
                    lineHeight: 1,
                  }}
                >
                  <RollingNumber value={pageManualAnnotations.length} ariaLive="polite" />
                </span>
              )}
            </div>

            {/* Visibility Toggle Button */}
            <button
              type="button"
              className="btn-press"
              onClick={toggleManualMarkups}
              style={{
                width: '28px',
                height: '28px',
                borderRadius: 'var(--radius-sm)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: showManualMarkups ? 'var(--canvas)' : 'var(--danger-surface)',
                border: showManualMarkups ? '1px solid var(--neutral-1)' : '1px solid var(--danger-border)',
                color: showManualMarkups ? 'var(--body)' : 'var(--primary)',
                cursor: 'pointer',
                padding: 0,
              }}
              title={showManualMarkups ? 'Manual Markups Visible (Click to hide)' : 'Manual Markups Hidden (Click to show)'}
            >
              {showManualMarkups ? <Eye size={14} /> : <EyeOff size={14} />}
            </button>

            {/* Delete Selected Markup Button or Clear Sheet */}
            {selectedAnnotation ? (
              <button
                type="button"
                className="btn-press btn-danger-icon"
                onClick={() => deleteManualAnnotation(selectedAnnotation.id)}
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'var(--danger-surface)',
                  border: '1px solid var(--danger-border)',
                  color: 'var(--primary)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                title="Delete Selected Markup (Delete / Backspace)"
              >
                <Trash2 size={14} />
              </button>
            ) : pageManualAnnotations.length > 0 ? (
              <button
                type="button"
                className="btn-press btn-danger-icon"
                onClick={() => clearManualAnnotations(activePageNumber)}
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                title={`Clear all ${pageManualAnnotations.length} manual markup(s) on Page ${activePageNumber}`}
              >
                <Trash2 size={13} />
              </button>
            ) : null}
          </div>
        </aside>
      </div>
    </main>
  );
};
