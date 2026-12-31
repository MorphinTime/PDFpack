'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { getNextRovingIndex } from './ui/helpers';
import { MagneticButton } from './ui/InteractiveEffects';
import { RollingNumber } from './RollingNumber';
import {
  createQuickPreviewSession,
  deleteQuickPreviewSession,
  getQuickPreviewSessionPageUrl,
  type QuickPreviewMeta,
} from '../lib/api';
import {
  RotateCw,
  RotateCcw,
  FlipVertical2,
  Compass,
  CheckCircle2,
  X,
  FileText,
  Zap,
  ZoomIn,
  ZoomOut,
  Maximize2,
  CornerUpLeft,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react';

const ANGLE_OPTIONS = [0, 90, 180, 270] as const;
const ZOOM_STEPS = [1, 1.5, 2, 2.75] as const;

function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function getAngleStatusLabel(deg: number): string {
  switch (deg) {
    case 0:
      return 'Upright';
    case 90:
      return 'Clockwise';
    case 180:
      return 'Upside down';
    case 270:
      return 'Counter-clockwise';
    default:
      return '';
  }
}

export const OrientationConfirmationModal: React.FC = () => {
  const {
    pendingUploadFile,
    isOrientationModalOpen,
    confirmUploadWithOrientation,
    cancelPendingUpload,
  } = useWorkstationStore(
    useShallow((s) => ({
      pendingUploadFile: s.pendingUploadFile,
    isOrientationModalOpen: s.isOrientationModalOpen,
    confirmUploadWithOrientation: s.confirmUploadWithOrientation,
    cancelPendingUpload: s.cancelPendingUpload,
    }))
  );

  const { shouldRender, isExiting } = useModalPresence(isOrientationModalOpen);

  // Retain last file during exit animation so the sheet never vanishes mid-fade
  const [retainedFile, setRetainedFile] = useState<File | null>(pendingUploadFile);
  if (pendingUploadFile && pendingUploadFile !== retainedFile) {
    setRetainedFile(pendingUploadFile);
  }
  const activeFile = pendingUploadFile ?? (isExiting ? retainedFile : null);

  if (!shouldRender || !activeFile) {
    return null;
  }

  const fileKey = `${activeFile.name}-${activeFile.size}-${activeFile.lastModified}`;

  return (
    <OrientationModalContent
      key={fileKey}
      file={activeFile}
      isOpen={isOrientationModalOpen}
      isExiting={isExiting}
      onConfirm={confirmUploadWithOrientation}
      onCancel={cancelPendingUpload}
    />
  );
};

interface OrientationModalContentProps {
  file: File;
  isOpen: boolean;
  isExiting: boolean;
  onConfirm: (
    orientation: number,
    isEngineeringDrawing: boolean,
    skipIndexing?: boolean,
    pageOrientations?: Record<number, number>
  ) => void;
  onCancel: () => void;
}

const OrientationModalContent: React.FC<OrientationModalContentProps> = ({
  file,
  isOpen,
  isExiting,
  onConfirm,
  onCancel,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  // Multi-page metadata, fast single-upload preview session & per-page overrides
  const [docMeta, setDocMeta] = useState<QuickPreviewMeta | null>(null);
  const [previewSessionId, setPreviewSessionId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [rotationScope, setRotationScope] = useState<'all' | 'page'>('all');
  const [defaultAngle, setDefaultAngle] = useState<number>(0);
  const [pageOverrides, setPageOverrides] = useState<Record<number, number>>({});
  const [stripFilter, setStripFilter] = useState<'all' | 'mixed'>('all');
  const [visibleThumbPages, setVisibleThumbPages] = useState<Record<number, boolean>>({});
  const [filmstripBounds, setFilmstripBounds] = useState<{ atStart: boolean; atEnd: boolean; canScroll: boolean }>({
    atStart: true,
    atEnd: true,
    canScroll: false,
  });
  const thumbTrackRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const panLatestRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const sessionIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  // Continuous visual angle prevents awkward 270° -> 0° reverse spinning
  const [visualAngle, setVisualAngle] = useState<number>(0);
  const [isEngineeringDrawing, setIsEngineeringDrawing] = useState(false);
  const [toggleAnim, setToggleAnim] = useState<'none' | 'on' | 'off'>('none');

  // Preview inspection (zoom & drag-to-pan)
  const [zoom, setZoom] = useState<number>(1);
  const [zoomMode, setZoomMode] = useState<'rotate' | 'zoom' | 'instant'>('rotate');
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 560, h: 460 });
  const [actionFlashes, setActionFlashes] = useState<
    Partial<Record<'zoomOut' | 'zoomIn' | 'zoomReset' | 'fitWindow' | 'prevPage' | 'nextPage', 'a' | 'b'>>
  >({});

  const triggerActionFlash = useCallback(
    (key: 'zoomOut' | 'zoomIn' | 'zoomReset' | 'fitWindow' | 'prevPage' | 'nextPage') => {
      setActionFlashes((prev) => ({
        ...prev,
        [key]: prev[key] === 'a' ? 'b' : 'a',
      }));
    },
    []
  );

  const clearActionFlash = useCallback(
    (key: 'zoomOut' | 'zoomIn' | 'zoomReset' | 'fitWindow' | 'prevPage' | 'nextPage') => () => {
      setActionFlashes((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    []
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const movedDuringDragRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });

  const pageCount = docMeta?.page_count ?? 1;
  const page1Layout = docMeta?.pages?.[0]?.layout ?? null;
  const mixedPages = useMemo(() => {
    if (!docMeta || !page1Layout) return [];
    return docMeta.pages
      .filter((p) => p.page > 1 && p.layout !== page1Layout)
      .map((p) => p.page);
  }, [docMeta, page1Layout]);
  const mixedPageSet = useMemo(() => new Set(mixedPages), [mixedPages]);
  const stripPages = useMemo(() => {
    if (!docMeta) return [];
    if (stripFilter === 'mixed' && mixedPages.length > 0) {
      return docMeta.pages.filter((p) => mixedPageSet.has(p.page));
    }
    return docMeta.pages;
  }, [docMeta, stripFilter, mixedPages.length, mixedPageSet]);
  const hasCurrentPageOverride = Object.prototype.hasOwnProperty.call(pageOverrides, currentPage);
  const overrideEntries = Object.entries(pageOverrides)
    .map(([p, deg]) => [Number(p), deg] as const)
    .sort((a, b) => a[0] - b[0]);

  const normalizedRotation = normalizeAngle(visualAngle);
  const activeSegmentIdx = ANGLE_OPTIONS.indexOf(normalizedRotation as (typeof ANGLE_OPTIONS)[number]);

  // Create ONE preview session per file and clean it up on unmount
  useEffect(() => {
    mountedRef.current = true;
    let active = true;

    createQuickPreviewSession(file)
      .then((session) => {
        if (!active || !mountedRef.current) {
          deleteQuickPreviewSession(session.session_id);
          return;
        }
        sessionIdRef.current = session.session_id;
        setDocMeta({ page_count: session.page_count, pages: session.pages });
        setPreviewSessionId(session.session_id);
        setPreviewUrl(getQuickPreviewSessionPageUrl(session.session_id, 1));
        setLoadingPreview(false);
      })
      .catch((err) => {
        if (active && mountedRef.current) {
          setLoadingPreview(false);
          setPreviewError(err.message || 'Unable to render page 1 preview.');
        }
      });

    return () => {
      active = false;
      mountedRef.current = false;
      if (sessionIdRef.current) {
        deleteQuickPreviewSession(sessionIdRef.current);
        sessionIdRef.current = null;
      }
    };
  }, [file]);

  // Mark filmstrip thumbnails visible as the user scrolls so only needed pages load
  useEffect(() => {
    const track = thumbTrackRef.current;
    if (!track || !previewSessionId || stripPages.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const newlyVisible: number[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const pageAttr = (entry.target as HTMLElement).dataset.page;
          const pageNum = pageAttr ? Number(pageAttr) : NaN;
          if (Number.isFinite(pageNum)) {
            newlyVisible.push(pageNum);
          }
        }
        if (newlyVisible.length > 0) {
          setVisibleThumbPages((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const p of newlyVisible) {
              if (!next[p]) {
                next[p] = true;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      },
      { root: track, rootMargin: '0px 220px 0px 220px', threshold: 0.01 }
    );

    const nodes = track.querySelectorAll('[data-page]');
    nodes.forEach((n) => observer.observe(n));

    return () => observer.disconnect();
  }, [previewSessionId, stripPages]);

  // Preload adjacent pages (prev/next) into browser cache for instant stepping
  useEffect(() => {
    if (!previewSessionId || pageCount <= 1) return;
    const neighbors = [currentPage - 1, currentPage + 1].filter(
      (p) => p >= 1 && p <= pageCount
    );
    for (const p of neighbors) {
      const img = new window.Image();
      img.src = getQuickPreviewSessionPageUrl(previewSessionId, p);
    }
  }, [previewSessionId, currentPage, pageCount]);

  // Keep active thumbnail visible in filmstrip
  useEffect(() => {
    const track = thumbTrackRef.current;
    if (!track) return;
    const activeEl = track.querySelector(`[data-page="${currentPage}"]`) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [currentPage, stripFilter]);

  // Observe preview stage dimensions so rotated sheets always fit cleanly inside
  useEffect(() => {
    if (!stageRef.current) return;
    const el = stageRef.current;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const updateFilmstripBounds = useCallback(() => {
    const track = thumbTrackRef.current;
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const canScroll = maxScroll > 2;
    const atStart = !canScroll || track.scrollLeft <= 2;
    const atEnd = !canScroll || track.scrollLeft >= maxScroll - 2;
    setFilmstripBounds((prev) =>
      prev.atStart === atStart && prev.atEnd === atEnd && prev.canScroll === canScroll
        ? prev
        : { atStart, atEnd, canScroll }
    );
  }, []);

  useEffect(() => {
    const track = thumbTrackRef.current;
    if (!track) return;
    updateFilmstripBounds();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateFilmstripBounds) : null;
    ro?.observe(track);
    return () => ro?.disconnect();
  }, [updateFilmstripBounds, stripPages.length]);

  const scrollFilmstripBy = useCallback((delta: number) => {
    const track = thumbTrackRef.current;
    if (!track) return;
    track.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  // Focus dialog on open for keyboard accessibility
  useEffect(() => {
    if (isOpen && dialogRef.current) {
      dialogRef.current.focus({ preventScroll: true });
    }
  }, [isOpen]);

  const goToPage = useCallback(
    (targetPage: number, nextOverrides?: Record<number, number>) => {
      const clamped = Math.max(1, Math.min(pageCount, targetPage));
      if (clamped === currentPage && !nextOverrides) return;

      const overridesMap = nextOverrides ?? pageOverrides;
      const targetAngle = Object.prototype.hasOwnProperty.call(overridesMap, clamped)
        ? overridesMap[clamped]
        : defaultAngle;

      setCurrentPage(clamped);
      setPreviewError(null);
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setZoomMode('instant');
      setVisualAngle(targetAngle);

      if (previewSessionId) {
        setPreviewUrl(getQuickPreviewSessionPageUrl(previewSessionId, clamped));
        setLoadingPreview(false);
      }
    },
    [pageCount, currentPage, pageOverrides, defaultAngle, previewSessionId]
  );

  const commitAngle = useCallback(
    (nextNormalized: number, visualDelta?: number) => {
      const current = normalizeAngle(visualAngle);
      if (rotationScope === 'page') {
        setPageOverrides((prev) => ({
          ...prev,
          [currentPage]: nextNormalized,
        }));
      } else {
        setDefaultAngle(nextNormalized);
      }

      const delta =
        visualDelta !== undefined
          ? visualDelta
          : (() => {
              let d = nextNormalized - current;
              if (d > 180) d -= 360;
              if (d <= -180) d += 360;
              return d;
            })();

      setZoomMode('rotate');
      setVisualAngle((prev) => prev + delta);
      setPan({ x: 0, y: 0 });
    },
    [visualAngle, rotationScope, currentPage]
  );

  const selectAngle = useCallback(
    (targetNormalized: number) => {
      const current = normalizeAngle(visualAngle);
      if (current === targetNormalized && (rotationScope !== 'page' || hasCurrentPageOverride)) {
        return;
      }
      commitAngle(targetNormalized);
    },
    [visualAngle, rotationScope, hasCurrentPageOverride, commitAngle]
  );

  const handleRotateLeft = useCallback(() => {
    const next = normalizeAngle(visualAngle - 90);
    commitAngle(next, -90);
  }, [visualAngle, commitAngle]);

  const handleRotateRight = useCallback(() => {
    const next = normalizeAngle(visualAngle + 90);
    commitAngle(next, 90);
  }, [visualAngle, commitAngle]);

  const handleFlip180 = useCallback(() => {
    const next = normalizeAngle(visualAngle + 180);
    commitAngle(next, 180);
  }, [visualAngle, commitAngle]);

  const handleResetRotation = useCallback(() => {
    if (rotationScope === 'page' && hasCurrentPageOverride) {
      setPageOverrides((prev) => {
        const next = { ...prev };
        delete next[currentPage];
        return next;
      });
      commitAngle(defaultAngle);
      return;
    }
    commitAngle(0);
  }, [rotationScope, hasCurrentPageOverride, currentPage, defaultAngle, commitAngle]);

  const handleRemoveOverride = useCallback(
    (pageNum: number) => {
      setPageOverrides((prev) => {
        const next = { ...prev };
        delete next[pageNum];
        return next;
      });
      if (pageNum === currentPage) {
        setZoomMode('rotate');
        setVisualAngle(defaultAngle);
      }
    },
    [currentPage, defaultAngle]
  );

  const handleJumpToNextMixed = useCallback(() => {
    if (mixedPages.length === 0) return;
    const next = mixedPages.find((p) => p > currentPage) ?? mixedPages[0];
    setRotationScope('page');
    goToPage(next);
  }, [mixedPages, currentPage, goToPage]);

  const handleToggleEngineering = useCallback(() => {
    setIsEngineeringDrawing((prev) => {
      const next = !prev;
      setToggleAnim(next ? 'on' : 'off');
      return next;
    });
  }, []);

  const handleZoomIn = useCallback(() => {
    triggerActionFlash('zoomIn');
    setZoomMode('zoom');
    setZoom((prev) => {
      const next = ZOOM_STEPS.find((step) => step > prev + 0.01);
      return next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
    });
  }, [triggerActionFlash]);

  const handleZoomOut = useCallback(() => {
    triggerActionFlash('zoomOut');
    setZoomMode('zoom');
    setZoom((prev) => {
      const next = [...ZOOM_STEPS].reverse().find((step) => step < prev - 0.01) ?? 1;
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, [triggerActionFlash]);

  const handleResetZoom = useCallback(() => {
    triggerActionFlash('fitWindow');
    setZoomMode('zoom');
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [triggerActionFlash]);

  const handleZoomReadoutClick = useCallback(() => {
    triggerActionFlash('zoomReset');
    setZoomMode('zoom');
    setZoom((prev) => {
      if (prev > 1) {
        setPan({ x: 0, y: 0 });
        return 1;
      }
      return 1.5;
    });
  }, [triggerActionFlash]);

  const handleConfirm = useCallback(() => {
    onConfirm(defaultAngle, isEngineeringDrawing, false, pageOverrides);
  }, [onConfirm, defaultAngle, isEngineeringDrawing, pageOverrides]);

  const handleQuickOpen = useCallback(() => {
    onConfirm(defaultAngle, isEngineeringDrawing, true, pageOverrides);
  }, [onConfirm, defaultAngle, isEngineeringDrawing, pageOverrides]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const tag = (e.target as HTMLElement | null)?.tagName;
      const isFormControl = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'ArrowLeft' || e.key === '[') {
        e.preventDefault();
        handleRotateLeft();
      } else if (e.key === 'ArrowRight' || e.key === ']') {
        e.preventDefault();
        handleRotateRight();
      } else if (!isFormControl && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        handleFlip180();
      } else if (!isFormControl && (e.key === 'r' || e.key === 'R' || e.key === '0')) {
        e.preventDefault();
        handleResetRotation();
      } else if (!isFormControl && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (zoom > 1) handleResetZoom();
        else setZoom(1.75);
      } else if (e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'INPUT') {
        e.preventDefault();
        handleConfirm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    onCancel,
    handleRotateLeft,
    handleRotateRight,
    handleFlip180,
    handleResetRotation,
    handleResetZoom,
    handleConfirm,
    zoom,
  ]);

  // Compute fitted paper dimensions and rotation scale so nothing ever clips
  const padX = 72;
  const padY = 92; // Extra room for top/bottom floating pills
  const availW = Math.max(120, stageSize.w - padX);
  const availH = Math.max(120, stageSize.h - padY);
  const natW = naturalSize?.w ?? 600;
  const natH = naturalSize?.h ?? 800;

  const baseScale = Math.min(availW / natW, availH / natH);
  const imgW = natW * baseScale;
  const imgH = natH * baseScale;

  const isSideways = normalizedRotation === 90 || normalizedRotation === 270;
  const rotateFitFactor = isSideways ? Math.min(availW / imgH, availH / imgW) : 1;
  const effectiveScale = rotateFitFactor * zoom;

  const displayW = isSideways ? natH : natW;
  const displayH = isSideways ? natW : natH;
  const sheetOrientationLabel = naturalSize
    ? displayW > displayH
      ? 'Landscape'
      : displayH > displayW
      ? 'Portrait'
      : 'Square'
    : null;

  // GPU-composited sliding pill (translateX instead of left/right layout transitions)
  const pillIndex = activeSegmentIdx >= 0 ? activeSegmentIdx : 0;
  const pillStyle: React.CSSProperties = {
    left: '3px',
    width: 'calc(25% - 1.5px)',
    transform: `translate3d(${pillIndex * 100}%, 0, 0)`,
    transition: 'transform var(--dur-normal) var(--ease-standard)',
  };

  // Drag-to-pan handlers (Photo Viewer: follow 1:1, spring back on reset)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || zoom <= 1) return;
    if ((e.target as HTMLElement).closest('.orient-zoom-hud, .orient-stage-hud-top, button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    movedDuringDragRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (!movedDuringDragRef.current && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      movedDuringDragRef.current = true;
      setIsDragging(true);
    }
    if (!movedDuringDragRef.current) return;
    const maxPanX = Math.max(80, (availW * (zoom - 1)) / 2 + 120);
    const maxPanY = Math.max(80, (availH * (zoom - 1)) / 2 + 120);
    const nextX = Math.max(-maxPanX, Math.min(maxPanX, dragStartRef.current.panX + dx));
    const nextY = Math.max(-maxPanY, Math.min(maxPanY, dragStartRef.current.panY + dy));
    panLatestRef.current = { x: nextX, y: nextY };
    if (frameRef.current) {
      frameRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) rotate(${visualAngle}deg) scale(${effectiveScale})`;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (movedDuringDragRef.current) {
        setPan(panLatestRef.current);
      }
      dragStartRef.current = null;
      setIsDragging(false);
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Ignore clicks on floating HUD buttons or after a drag
    if ((e.target as HTMLElement).closest('.orient-zoom-hud, .orient-stage-hud-top')) return;
    if (movedDuringDragRef.current) {
      movedDuringDragRef.current = false;
      return;
    }
    if (!previewUrl || previewError) return;
    if (zoom <= 1) {
      setZoomMode('zoom');
      setZoom(1.75);
    }
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.orient-zoom-hud, .orient-stage-hud-top')) return;
    if (!previewUrl || previewError) return;
    if (zoom > 1) {
      handleResetZoom();
    } else {
      setZoomMode('zoom');
      setZoom(2);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!previewUrl || previewError) return;
    if (Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    setZoomMode('instant');
    setZoom((prev) => {
      const next = e.deltaY < 0 ? prev + 0.25 : prev - 0.25;
      const clamped = Math.max(1, Math.min(3, Math.round(next * 100) / 100));
      if (clamped <= 1) setPan({ x: 0, y: 0 });
      return clamped;
    });
  };

  const isSmallFile = file.size < 1024 * 1024;
  const fileSizeValue = isSmallFile
    ? String(Math.max(1, Math.round(file.size / 1024)))
    : (file.size / (1024 * 1024)).toFixed(1);
  const fileSizeUnit = isSmallFile ? ' KB' : ' MB';
  const fileExt = file.name.split('.').pop()?.toUpperCase() || 'PDF';

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 1100 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="orientation-modal-title"
        aria-describedby="orientation-modal-desc"
        className={`modal-surface orient-dialog${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{ outline: 'none' }}
      >
        {/* Header */}
        <header className="orient-header">
          <div className="orient-header-lead">
            <div
              className="orient-header-icon"
              style={{ transform: `rotate(${visualAngle}deg)` }}
              aria-hidden="true"
            >
              <Compass size={19} strokeWidth={1.75} />
            </div>
            <div>
              <h3 id="orientation-modal-title" className="orient-header-title">
                Check page orientation
              </h3>
              <p id="orientation-modal-desc" className="orient-header-subtitle">
                Make sure page 1 is upright before you open or index it.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="ui-modal-close"
            aria-label="Cancel upload"
            title="Cancel upload (Esc)"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        {/* Two-column body: roomy preview stage + filmstrip + focused inspector */}
        <div className="orient-body">
          {/* Left column: Interactive Preview Stage + Phase 2 Filmstrip */}
          <div className="orient-left-col">
            <div
              ref={stageRef}
            className={`orient-stage${previewUrl && !previewError ? (zoom > 1 ? (isDragging ? ' orient-stage--dragging' : ' orient-stage--zoomed') : ' orient-stage--zoomable') : ''}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onClick={handleStageClick}
            onDoubleClick={handleStageDoubleClick}
            onWheel={handleWheel}
          >
            {/* Top floating status pills */}
            <div className="orient-stage-hud-top">
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                {sheetOrientationLabel && (
                  <span className="orient-pill" aria-label={`Page layout: ${sheetOrientationLabel}`}>
                    <span>{sheetOrientationLabel}</span>
                  </span>
                )}
                {mixedPages.length > 0 && (
                  <button
                    type="button"
                    className="orient-mixed-btn"
                    onClick={handleJumpToNextMixed}
                    title={`Pages differing from page 1 layout: ${mixedPages.join(', ')}`}
                  >
                    <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {mixedPages.length} mixed {mixedPages.length === 1 ? 'page' : 'pages'}
                    </span>
                  </button>
                )}
              </div>

              <span
                className={`orient-pill${normalizedRotation === 0 ? ' orient-pill--upright' : ' orient-pill--rotated'}`}
                aria-live="polite"
              >
                <span className="orient-pill-dot" aria-hidden="true" />
                <RollingNumber
                  value={normalizedRotation}
                  suffix="°"
                  ariaLive="off"
                  staggerMs={70}
                />
                <span>· {getAngleStatusLabel(normalizedRotation)}</span>
              </span>
            </div>

            {/* Preview content with Skeleton Handoff */}
            {loadingPreview || (previewUrl && !imageReady && !previewError) ? (
              <div className="orient-skeleton" aria-busy="true" aria-label="Loading page 1 preview">
                <div className="orient-skeleton-line" style={{ width: '58%' }} />
                <div className="orient-skeleton-line" style={{ width: '82%' }} />
                <div className="orient-skeleton-block" />
                <div className="orient-skeleton-line" style={{ width: '44%', alignSelf: 'flex-end' }} />
                <span className="orient-skeleton-caption">Loading page 1...</span>
              </div>
            ) : null}

            {previewError ? (
              <div className="orient-error-card">
                <p style={{ fontSize: '14px', color: 'var(--primary)', marginBottom: '6px', fontWeight: 600 }}>
                  Preview unavailable
                </p>
                <p style={{ fontSize: '12px', color: 'var(--muted)', marginBottom: '10px', lineHeight: 1.45 }}>
                  {previewError}
                </p>
                <p style={{ fontSize: '12px', color: 'var(--body)', lineHeight: 1.4 }}>
                  You can still pick a rotation angle on the right.
                </p>
              </div>
            ) : previewUrl ? (
              <div
                ref={frameRef}
                className={`orient-sheet-frame${
                  isDragging
                    ? ' orient-sheet-frame--dragging'
                    : zoomMode === 'instant'
                    ? ' orient-sheet-frame--instant'
                    : zoomMode === 'zoom'
                    ? ' orient-sheet-frame--zoom'
                    : ''
                }`}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) rotate(${visualAngle}deg) scale(${effectiveScale})`,
                  position: imageReady ? 'relative' : 'absolute',
                  opacity: imageReady ? 1 : 0,
                  pointerEvents: 'none',
                }}
              >
                <div className="orient-sheet-paper">
                  <img
                    src={previewUrl}
                    alt={`Page 1 preview of ${file.name}`}
                    className="orient-sheet-img"
                    style={
                      naturalSize
                        ? { width: `${imgW}px`, height: `${imgH}px` }
                        : { maxWidth: `${availW}px`, maxHeight: `${availH}px` }
                    }
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
                      setImageReady(true);
                    }}
                  />
                </div>
                <span
                  className={`orient-top-marker${normalizedRotation !== 0 ? ' orient-top-marker--visible' : ''}`}
                  aria-hidden="true"
                >
                  TOP
                </span>
              </div>
            ) : null}

            {/* Bottom floating zoom & page controls — matches PdfViewport zoom pill */}
            {previewUrl && !previewError && imageReady && (
              <div
                className="orient-zoom-hud"
                role="toolbar"
                aria-label="Preview zoom and page controls"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {pageCount > 1 && (
                  <>
                    <div className="orient-page-group" role="group" aria-label="Preview page">
                      <button
                        type="button"
                        className={`btn-press viewport-zoom-btn viewport-zoom-btn--start${
                          actionFlashes.prevPage ? ` viewport-zoom-btn--flash-${actionFlashes.prevPage}` : ''
                        }`}
                        onClick={() => {
                          triggerActionFlash('prevPage');
                          goToPage(currentPage - 1);
                        }}
                        onAnimationEnd={clearActionFlash('prevPage')}
                        disabled={currentPage <= 1}
                        aria-label="Previous page"
                        title="Previous page"
                      >
                        <ChevronLeft size={14} aria-hidden="true" />
                      </button>

                      <span className="orient-page-readout" aria-live="polite">
                        <span>{currentPage}</span>
                        <span className="orient-page-total">/ {pageCount}</span>
                      </span>

                      <button
                        type="button"
                        className={`btn-press viewport-zoom-btn viewport-zoom-btn--end${
                          actionFlashes.nextPage ? ` viewport-zoom-btn--flash-${actionFlashes.nextPage}` : ''
                        }`}
                        onClick={() => {
                          triggerActionFlash('nextPage');
                          goToPage(currentPage + 1);
                        }}
                        onAnimationEnd={clearActionFlash('nextPage')}
                        disabled={currentPage >= pageCount}
                        aria-label="Next page"
                        title="Next page"
                      >
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </div>

                    <span className="orient-zoom-divider" aria-hidden="true" />
                  </>
                )}

                <div className="orient-zoom-group" role="group" aria-label="Zoom level">
                  <button
                    type="button"
                    className={`btn-press viewport-zoom-btn viewport-zoom-btn--start btn-zoom-out${
                      actionFlashes.zoomOut ? ` viewport-zoom-btn--flash-${actionFlashes.zoomOut}` : ''
                    }`}
                    onClick={handleZoomOut}
                    onAnimationEnd={clearActionFlash('zoomOut')}
                    disabled={zoom <= 1}
                    aria-label="Zoom out"
                    title="Zoom out (Scroll Down)"
                  >
                    <ZoomOut size={13} aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    className={`btn-press viewport-zoom-btn viewport-zoom-btn--reset btn-zoom-reset${
                      zoomMode === 'instant' ? ' orient-zoom-readout--instant' : ''
                    }${actionFlashes.zoomReset ? ` viewport-zoom-btn--flash-${actionFlashes.zoomReset}` : ''}`}
                    onClick={handleZoomReadoutClick}
                    onAnimationEnd={clearActionFlash('zoomReset')}
                    title={zoom > 1 ? 'Click to reset to Fit' : 'Click to zoom to 150%'}
                    aria-label={`Zoom ${Math.round(zoom * 100)} percent`}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                      <RollingNumber
                        value={Math.round(zoom * 100)}
                        suffix="%"
                        ariaLive="off"
                        staggerMs={28}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    className={`btn-press viewport-zoom-btn viewport-zoom-btn--end btn-zoom-in${
                      actionFlashes.zoomIn ? ` viewport-zoom-btn--flash-${actionFlashes.zoomIn}` : ''
                    }`}
                    onClick={handleZoomIn}
                    onAnimationEnd={clearActionFlash('zoomIn')}
                    disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                    aria-label="Zoom in"
                    title="Zoom in (Scroll Up)"
                  >
                    <ZoomIn size={13} aria-hidden="true" />
                  </button>
                </div>

                <span className="orient-zoom-divider" aria-hidden="true" />

                <button
                  type="button"
                  className={`btn-press btn-fit-window${zoom <= 1 ? ' orient-fit-btn--active' : ''}${
                    actionFlashes.fitWindow ? ` viewport-btn--flash-${actionFlashes.fitWindow}` : ''
                  }`}
                  onClick={handleResetZoom}
                  onAnimationEnd={clearActionFlash('fitWindow')}
                  aria-pressed={zoom <= 1}
                  aria-label="Fit page to stage"
                  title="Fit entire page (Z)"
                >
                  <Maximize2 size={16} aria-hidden="true" />
                  <span>Fit</span>
                </button>
              </div>
            )}
          </div>

          {/* Phase 2: Thumbnail filmstrip with All / Mixed filter */}
          {pageCount > 1 && stripPages.length > 0 && (
            <div className="orient-filmstrip" aria-label="Document page thumbnails">
              <div className="orient-filmstrip-head">
                <span className="orient-filmstrip-title">
                  <span>Pages</span>
                  <span className="orient-filmstrip-count">{pageCount}</span>
                </span>

                {mixedPages.length > 0 && (
                  <div
                    className="orient-filter-group"
                    role="tablist"
                    aria-label="Filter pages"
                    onKeyDown={(e) => {
                      const currentIdx = stripFilter === 'all' ? 0 : 1;
                      const nextIdx = getNextRovingIndex(currentIdx, e.key, 2, 'horizontal');
                      if (nextIdx === null) return;
                      e.preventDefault();
                      if (nextIdx === 0) {
                        setStripFilter('all');
                      } else {
                        setStripFilter('mixed');
                        if (!mixedPageSet.has(currentPage) && mixedPages.length > 0) {
                          setRotationScope('page');
                          goToPage(mixedPages[0]);
                        }
                      }
                      const tabs = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                      tabs[nextIdx]?.focus();
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={stripFilter === 'all'}
                      tabIndex={stripFilter === 'all' ? 0 : -1}
                      className={`orient-filter-btn${stripFilter === 'all' ? ' orient-filter-btn--active' : ''}`}
                      onClick={() => setStripFilter('all')}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={stripFilter === 'mixed'}
                      tabIndex={stripFilter === 'mixed' ? 0 : -1}
                      className={`orient-filter-btn orient-filter-btn--mixed${
                        stripFilter === 'mixed' ? ' orient-filter-btn--active' : ''
                      }`}
                      onClick={() => {
                        setStripFilter('mixed');
                        if (!mixedPageSet.has(currentPage) && mixedPages.length > 0) {
                          setRotationScope('page');
                          goToPage(mixedPages[0]);
                        }
                      }}
                    >
                      Mixed ({mixedPages.length})
                    </button>
                  </div>
                )}
              </div>

              <div className="orient-filmstrip-viewport">
                {filmstripBounds.canScroll && (
                  <button
                    type="button"
                    className="orient-filmstrip-nav"
                    disabled={filmstripBounds.atStart}
                    onClick={() => scrollFilmstripBy(-220)}
                    aria-label="Scroll thumbnails left"
                    title="Scroll thumbnails left"
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                  </button>
                )}

                <div
                  className="orient-filmstrip-track-wrap"
                  data-at-start={filmstripBounds.atStart ? 'true' : 'false'}
                  data-at-end={filmstripBounds.atEnd ? 'true' : 'false'}
                >
                  <div
                    ref={thumbTrackRef}
                    className="orient-filmstrip-track"
                    onScroll={updateFilmstripBounds}
                  >
                {stripPages.map((p) => {
                  const isActive = p.page === currentPage;
                  const isMixed = mixedPageSet.has(p.page);
                  const hasOverride = Object.prototype.hasOwnProperty.call(pageOverrides, p.page);
                  const effAngle = hasOverride ? pageOverrides[p.page] : defaultAngle;
                  const thumbUrl =
                    previewSessionId && visibleThumbPages[p.page]
                      ? getQuickPreviewSessionPageUrl(previewSessionId, p.page, { thumb: true })
                      : null;

                  return (
                    <button
                      key={p.page}
                      type="button"
                      data-page={p.page}
                      onClick={() => goToPage(p.page)}
                      className={`orient-thumb${isActive ? ' orient-thumb--active' : ''}${
                        isMixed ? ' orient-thumb--mixed' : ''
                      }`}
                      aria-current={isActive ? 'page' : undefined}
                      title={
                        isMixed
                          ? `Page ${p.page} (${p.layout}, differs from page 1)`
                          : `Page ${p.page} (${p.layout})`
                      }
                    >
                      <div className="orient-thumb-frame">
                        <div
                          className={`orient-thumb-paper orient-thumb-paper--${p.layout}`}
                          style={effAngle !== 0 ? { transform: `rotate(${effAngle}deg)` } : undefined}
                        >
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={`Page ${p.page} thumbnail`}
                              className="orient-thumb-img"
                              draggable={false}
                            />
                          ) : (
                            <span className="orient-thumb-skeleton" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                      {isMixed && <span className="orient-thumb-dot" aria-hidden="true" />}
                      {hasOverride && <span className="orient-thumb-badge">{pageOverrides[p.page]}°</span>}
                      <span className="orient-thumb-num">{p.page}</span>
                    </button>
                  );
                })}
                  </div>
                </div>

                {filmstripBounds.canScroll && (
                  <button
                    type="button"
                    className="orient-filmstrip-nav"
                    disabled={filmstripBounds.atEnd}
                    onClick={() => scrollFilmstripBy(220)}
                    aria-label="Scroll thumbnails right"
                    title="Scroll thumbnails right"
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}
          </div>

          {/* Right: Control Inspector */}
          <aside className="orient-inspector" aria-label="Orientation and indexing controls">
            {/* File details */}
            <div className="orient-file-card">
              <div className="orient-file-icon" aria-hidden="true">
                <FileText size={17} strokeWidth={1.75} />
              </div>
              <div className="orient-file-info">
                <div className="orient-file-name" title={file.name}>
                  {file.name}
                </div>
                <div className="orient-file-meta">
                  <span>{fileExt}</span>
                  <span aria-hidden="true">·</span>
                  <RollingNumber value={fileSizeValue} suffix={fileSizeUnit} ariaLive="off" staggerMs={60} />
                  {pageCount > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{pageCount} pages</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Rotation section */}
            <section className="orient-section" aria-label="Rotation controls">
              <div className="orient-section-head">
                <span className="orient-section-label">Rotation</span>
                <button
                  type="button"
                  className="orient-reset-link"
                  onClick={handleResetRotation}
                  disabled={rotationScope === 'page' ? !hasCurrentPageOverride && normalizedRotation === 0 : normalizedRotation === 0}
                  title="Reset rotation to 0° (R)"
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <CornerUpLeft size={16} strokeWidth={2} aria-hidden="true"/>
                    {rotationScope === 'page' && hasCurrentPageOverride ? 'Clear page' : 'Reset'}
                  </span>
                </button>
              </div>

              {pageCount > 1 && (
                <div
                  className="orient-scope-track"
                  role="radiogroup"
                  aria-label="Apply rotation to"
                  onKeyDown={(e) => {
                    const currentIdx = rotationScope === 'all' ? 0 : 1;
                    const nextIdx = getNextRovingIndex(currentIdx, e.key, 2, 'horizontal');
                    if (nextIdx === null) return;
                    e.preventDefault();
                    if (nextIdx === 0) {
                      setRotationScope('all');
                      setZoomMode('rotate');
                      setVisualAngle(defaultAngle);
                    } else {
                      setRotationScope('page');
                      const target = Object.prototype.hasOwnProperty.call(pageOverrides, currentPage)
                        ? pageOverrides[currentPage]
                        : defaultAngle;
                      setZoomMode('rotate');
                      setVisualAngle(target);
                    }
                    const radios = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
                    radios[nextIdx]?.focus();
                  }}
                >
                  <span
                    className="orient-segment-pill"
                    style={{
                      left: '3px',
                      width: 'calc(50% - 3px)',
                      transform: `translate3d(${rotationScope === 'all' ? 0 : 100}%, 0, 0)`,
                      transition: 'transform var(--dur-normal) var(--ease-standard)',
                    }}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    role="radio"
                    aria-checked={rotationScope === 'all'}
                    tabIndex={rotationScope === 'all' ? 0 : -1}
                    className={`orient-scope-btn ui-seg-radio-btn${rotationScope === 'all' ? ' orient-scope-btn--active' : ''}`}
                    onClick={() => {
                      setRotationScope('all');
                      setZoomMode('rotate');
                      setVisualAngle(defaultAngle);
                    }}
                  >
                    All pages
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={rotationScope === 'page'}
                    tabIndex={rotationScope === 'page' ? 0 : -1}
                    className={`orient-scope-btn ui-seg-radio-btn${rotationScope === 'page' ? ' orient-scope-btn--active' : ''}`}
                    onClick={() => {
                      setRotationScope('page');
                      const target = Object.prototype.hasOwnProperty.call(pageOverrides, currentPage)
                        ? pageOverrides[currentPage]
                        : defaultAngle;
                      setZoomMode('rotate');
                      setVisualAngle(target);
                    }}
                  >
                    Page {currentPage} only
                  </button>
                </div>
              )}

              <div className="orient-action-grid">
                <button
                  type="button"
                  onClick={handleRotateLeft}
                  className="orient-tool-btn orient-tool-btn--ccw"
                  title="Rotate left 90° (← or [)"
                >
                  <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true"/>
                  <span>Left 90°</span>
                </button>

                <button
                  type="button"
                  onClick={handleRotateRight}
                  className="orient-tool-btn orient-tool-btn--cw"
                  title="Rotate right 90° (→ or ])"
                >
                  <RotateCw size={16} strokeWidth={1.75} aria-hidden="true"/>
                  <span>Right 90°</span>
                </button>

                <button
                  type="button"
                  onClick={handleFlip180}
                  className="orient-tool-btn orient-tool-btn--flip"
                  title="Flip upside down 180° (F)"
                >
                  <FlipVertical2 size={16} strokeWidth={1.75} aria-hidden="true"/>
                  <span>Flip 180°</span>
                </button>
              </div>

              {/* Quick Angle Selector with Tap Pill Glide */}
              <div
                className="orient-segment-track"
                role="radiogroup"
                aria-label="Select exact rotation angle"
                onKeyDown={(e) => {
                  const currentIdx = Math.max(0, activeSegmentIdx);
                  const nextIdx = getNextRovingIndex(currentIdx, e.key, ANGLE_OPTIONS.length, 'horizontal');
                  if (nextIdx === null) return;
                  e.preventDefault();
                  selectAngle(ANGLE_OPTIONS[nextIdx]);
                  const radios = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
                  radios[nextIdx]?.focus();
                }}
              >
                <span className="orient-segment-pill" style={pillStyle} aria-hidden="true" />
                {ANGLE_OPTIONS.map((angle, idx) => {
                  const isActive = normalizedRotation === angle;
                  const isTabStop = isActive || (activeSegmentIdx < 0 && idx === 0);
                  return (
                    <button
                      key={angle}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      tabIndex={isTabStop ? 0 : -1}
                      onClick={() => selectAngle(angle)}
                      className={`orient-segment-btn ui-seg-radio-btn${isActive ? ' orient-segment-btn--active' : ''}`}
                    >
                      {angle}°
                    </button>
                  );
                })}
              </div>

              {/* Smooth notice when a rotation or per-page override will be applied */}
              <div
                className={`orient-change-note${
                  defaultAngle !== 0 || overrideEntries.length > 0 ? ' orient-change-note--open' : ''
                }`}
              >
                <div className="orient-change-note-inner">
                  <div className="orient-change-note-box">
                    <RotateCw size={12} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {defaultAngle !== 0 && overrideEntries.length > 0
                        ? `All pages ${defaultAngle}° · ${overrideEntries.length} custom`
                        : overrideEntries.length > 0
                        ? `${overrideEntries.length} page ${
                            overrideEntries.length === 1 ? 'override' : 'overrides'
                          } set`
                        : `Applies ${defaultAngle}° to all pages.`}
                    </span>
                  </div>
                </div>
              </div>

              {overrideEntries.length > 0 && (
                <div className="orient-override-list" aria-label="Per-page rotation overrides">
                  {overrideEntries.map(([pageNum, deg]) => (
                    <span
                      key={pageNum}
                      className={`ui-chip ui-chip--sm orient-override-chip${
                        pageNum === currentPage ? ' orient-override-chip--active' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="orient-override-jump"
                        onClick={() => {
                          setRotationScope('page');
                          goToPage(pageNum);
                        }}
                        title={`Jump to page ${pageNum}`}
                      >
                        p.{pageNum} · {deg}°
                      </button>
                      <button
                        type="button"
                        className="orient-override-remove"
                        onClick={() => handleRemoveOverride(pageNum)}
                        aria-label={`Remove override for page ${pageNum}`}
                        title="Remove override"
                      >
                        <X size={10} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <hr className="orient-divider" />

            {/* OCR Mode section */}
            <section className="orient-section" aria-label="OCR mode">
              <div className="orient-section-head">
                <span className="orient-section-label">OCR mode</span>
                <span className="orient-section-meta">
                  {isEngineeringDrawing ? 'Multi-angle' : 'Standard'}
                </span>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isEngineeringDrawing}
                onClick={handleToggleEngineering}
                className={`orient-toggle-card${isEngineeringDrawing ? ' orient-toggle-card--active' : ''}`}
              >
                <div className="orient-toggle-row">
                  <div className="orient-toggle-copy">
                    <div className="orient-toggle-title-row">
                      <span className="orient-toggle-title">Engineering drawing</span>
                      <span className="orient-angle-badge">0° &amp; 90°</span>
                    </div>
                    <span className="orient-toggle-summary">
                      Multi-angle OCR for sideways labels.
                    </span>
                  </div>

                  <span
                    className={`orient-switch${isEngineeringDrawing ? ' orient-switch--on' : ''}${
                      toggleAnim === 'on'
                        ? ' orient-switch--animate-on'
                        : toggleAnim === 'off'
                        ? ' orient-switch--animate-off'
                        : ''
                    }`}
                    aria-hidden="true"
                  >
                    <span className="orient-switch-thumb" />
                  </span>
                </div>

                {/* Accordion Reveal when enabled */}
                <div className={`orient-accordion${isEngineeringDrawing ? ' orient-accordion--open' : ''}`}>
                  <div className="orient-accordion-inner">
                    <p className="orient-accordion-text">
                      Reads horizontal and vertical text on schematics and CAD sheets. Takes a bit longer than standard OCR.
                    </p>
                  </div>
                </div>
              </button>
            </section>

            {/* Keyboard shortcuts */}
            <div className="orient-shortcuts" aria-hidden="true">
              <span className="orient-shortcut-item">
                <kbd className="orient-kbd">←</kbd>
                <kbd className="orient-kbd">→</kbd>
                rotate
              </span>
              <span className="orient-shortcut-item">
                <kbd className="orient-kbd">F</kbd>
                flip
              </span>
              <span className="orient-shortcut-item">
                <kbd className="orient-kbd">Z</kbd>
                zoom
              </span>
              <span className="orient-shortcut-item">
                <kbd className="orient-kbd">Enter</kbd>
                index
              </span>
            </div>
          </aside>
        </div>

        {/* Footer Actions — uniform 38px height */}
        <footer className="orient-footer">
          <button
            type="button"
            onClick={onCancel}
            className="btn-secondary orient-btn-cancel"
          >
            Cancel
          </button>

          <div className="orient-footer-right">
            <button
              type="button"
              onClick={handleQuickOpen}
              className="btn-secondary orient-btn-quick"
              title="Open right away for viewing or markup without running OCR"
            >
              <Zap size={16} strokeWidth={1.75} aria-hidden="true"/>
              <span>Quick open</span>
            </button>

            <MagneticButton
              type="button"
              onClick={handleConfirm}
              className="btn-primary orient-btn-confirm"
              title="Apply rotation and run OCR so every page is searchable"
            >
              <CheckCircle2 size={16} strokeWidth={1.75} />
              <span>Confirm &amp; index</span>
            </MagneticButton>
          </div>
        </footer>
      </div>
    </div>
  );
};
