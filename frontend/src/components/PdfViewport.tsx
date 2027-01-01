'use client';

import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { getPagePreviewUrl, getPageThumbnailUrl, fetchPageWords } from '../lib/api';
import { buildDocumentVersion } from '../lib/thumbnailCache';
import { useCachedThumbnail } from '../hooks/useCachedThumbnail';

import type { ManualAnnotation, PageWord } from '../types';
import { PixelSnakeLoader } from './ui/CreativeLoaders';
import { ViewportEmptyState } from './viewport/ViewportEmptyState';
import { ViewportTopToolbar } from './viewport/ViewportTopToolbar';
import { ViewportMarkupRail } from './viewport/ViewportMarkupRail';
import { ViewportSvgOverlay } from './viewport/ViewportSvgOverlay';
import { TextSelectionBar } from './viewport/TextSelectionBar';
import { HitMetadataPill } from './viewport/HitMetadataPill';
import {
  computeSelectionSvgBounds,
  findNearestWordIndex,
  findWordIndexAtPoint,
  joinSelectedWords,
  selectWordRange,
} from './viewport/textSelectHelpers';
import { usePageHits } from './viewport/usePageHits';
import { useViewportZoom } from './viewport/useViewportZoom';
import { useHitBadge } from './viewport/useHitBadge';
import {
  VIEWPORT_MAT_PAD,
  type ActionFlashKey,
  type ZoomReadoutHandle,
} from './viewport/zoomHelpers';
import {
  computeResizedPdfBbox,
  type DrawingBox,
  type ResizingState,
} from './viewport/hitHelpers';
import { resolveEffectivePageRotation, sameDocId } from '../store/workstationHelpers';

export const PdfViewport: React.FC = () => {
  const {
    document,
    isDocumentLoading,
    isInitialDocResolved,
    activePageNumber,
    previewDpi,
    setPreviewDpi,
    zoom,
    setZoom,
    rotation,
    pageOrientations,
    rotateClockwise,
    searchResponse,
    activeHitIndex,
    setActiveHit,
    uploadFile,
    batchUploadFiles,
    vaultDocuments,
    setVaultModal,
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
    setSearchQuery,
    runSearch,
    expandSidePane,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      isDocumentLoading: s.isDocumentLoading,
      isInitialDocResolved: s.isInitialDocResolved,
      activePageNumber: s.activePageNumber,
      previewDpi: s.previewDpi,
      setPreviewDpi: s.setPreviewDpi,
      zoom: s.zoom,
      setZoom: s.setZoom,
      rotation: s.rotation,
      pageOrientations: s.pageOrientations,
      rotateClockwise: s.rotateClockwise,
      searchResponse: s.searchResponse,
      activeHitIndex: s.activeHitIndex,
      setActiveHit: s.setActiveHit,
      uploadFile: s.uploadFile,
      batchUploadFiles: s.batchUploadFiles,
      vaultDocuments: s.vaultDocuments,
      setVaultModal: s.setVaultModal,
      isUploading: s.isUploading,
      uploadError: s.uploadError,
      showHighlights: s.showHighlights,
      toggleHighlights: s.toggleHighlights,
      exportMarkupStyle: s.exportMarkupStyle,
      setExportMarkupStyle: s.setExportMarkupStyle,
      excludedHitIndicesForExport: s.excludedHitIndicesForExport,
      toggleHitExclusionForExport: s.toggleHitExclusionForExport,
      attachedMarkups: s.attachedMarkups,
      isThumbnailRailCollapsed: s.isThumbnailRailCollapsed,
      isEvidenceMatrixCollapsed: s.isEvidenceMatrixCollapsed,
      isWorkPackManifestCollapsed: s.isWorkPackManifestCollapsed,
      toggleAllSidePanes: s.toggleAllSidePanes,
      manualAnnotations: s.manualAnnotations,
      selectedAnnotationId: s.selectedAnnotationId,
      canvasTool: s.canvasTool,
      activeAnnotationColor: s.activeAnnotationColor,
      activeAnnotationStyle: s.activeAnnotationStyle,
      showManualMarkups: s.showManualMarkups,
      setCanvasTool: s.setCanvasTool,
      setSelectedAnnotationId: s.setSelectedAnnotationId,
      setActiveAnnotationColor: s.setActiveAnnotationColor,
      setActiveAnnotationStyle: s.setActiveAnnotationStyle,
      toggleManualMarkups: s.toggleManualMarkups,
      addManualAnnotation: s.addManualAnnotation,
      updateManualAnnotation: s.updateManualAnnotation,
      deleteManualAnnotation: s.deleteManualAnnotation,
      clearManualAnnotations: s.clearManualAnnotations,
      setSearchQuery: s.setSearchQuery,
      runSearch: s.runSearch,
      expandSidePane: s.expandSidePane,
    }))
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasOuterRef = useRef<HTMLDivElement>(null);
  const canvasInnerRef = useRef<HTMLDivElement>(null);
  const zoomReadoutRef = useRef<ZoomReadoutHandle>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const hitBadgeRef = useRef<HTMLDivElement>(null);
  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const batchFileInputRef = useRef<HTMLInputElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  const [actionFlashes, setActionFlashes] = useState<
    Partial<Record<ActionFlashKey, 'a' | 'b'>>
  >({});
  const triggerActionFlash = useCallback((key: ActionFlashKey) => {
    setActionFlashes((prev) => ({
      ...prev,
      [key]: prev[key] === 'a' ? 'b' : 'a',
    }));
  }, []);
  const clearActionFlash = useCallback(
    (key: ActionFlashKey) => (e: React.AnimationEvent<HTMLButtonElement>) => {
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

  const [pageSwitchState, setPageSwitchState] = useState<{
    page: number;
    dir: 'next' | 'prev';
    key: number;
  }>({ page: activePageNumber, dir: 'next', key: 0 });

  if (pageSwitchState.page !== activePageNumber) {
    setPageSwitchState({
      page: activePageNumber,
      dir: activePageNumber >= pageSwitchState.page ? 'next' : 'prev',
      key: pageSwitchState.key + 1,
    });
  }
  const pageSwitchKey = pageSwitchState.key;
  const pageSwitchDir = pageSwitchState.dir;

  const [isDragOver, setIsDragOver] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [displayedPreviewUrl, setDisplayedPreviewUrl] = useState('');
  const [displayedDocId, setDisplayedDocId] = useState<string | null>(null);
  const [containerWidthPx, setContainerWidthPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredGlobalHitIdx, setHoveredGlobalHitIdx] = useState<number | null>(null);
  const [drawingBox, setDrawingBox] = useState<DrawingBox | null>(null);
  const [resizingState, setResizingState] = useState<ResizingState | null>(null);
  const [pageWords, setPageWords] = useState<PageWord[]>([]);
  const [isHoveringWord, setIsHoveringWord] = useState(false);
  const [textSelectionRange, setTextSelectionRange] = useState<{ anchor: number; focus: number } | null>(null);
  const [textSelectionBarPos, setTextSelectionBarPos] = useState<{ left: number; top: number } | null>(null);
  const [isSelectingText, setIsSelectingText] = useState(false);
  const textDragAnchorRef = useRef<number | null>(null);
  const textDragStartPtRef = useRef<{ x: number; y: number } | null>(null);
  const isSelectingTextRef = useRef(false);
  const pageWordsCacheRef = useRef<Map<string, PageWord[]>>(new Map());
  const prefetchedUrlsRef = useRef<Set<string>>(new Set());

  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber) || {
    page_number: activePageNumber,
    width_points: 612,
    height_points: 792,
    route: 'NATIVE_DIGITAL',
    status: 'INDEXED',
  };

  const docIdKey = document?.document_id ?? '';
  const imageStateKey = `${docIdKey}:${activePageNumber}:${previewDpi}`;
  const [prevImageStateKey, setPrevImageStateKey] = useState(imageStateKey);
  if (prevImageStateKey !== imageStateKey) {
    setPrevImageStateKey(imageStateKey);
    if (displayedDocId !== docIdKey) {
      setDisplayedPreviewUrl('');
      setDisplayedDocId(docIdKey || null);
      setImageLoaded(false);
    }
    setImageError(false);
  }

  // Track viewport width for adaptive fit-width DPI calculation
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setContainerWidthPx((prev) => (Math.abs(prev - w) > 24 ? w : prev));
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [docIdKey]);

  const pageHits = usePageHits(document, searchResponse, activePageNumber);
  const allSearchHits = useMemo(() => searchResponse?.hits || [], [searchResponse?.hits]);
  const activeHit = allSearchHits[activeHitIndex];

  // Reset text selection state during render when switching tool, doc, or page
  const pageWordsKey = docIdKey ? `${docIdKey}:${activePageNumber}` : '';
  const textSelectContextKey = `${pageWordsKey}:${canvasTool}`;
  const [prevTextSelectContextKey, setPrevTextSelectContextKey] = useState(textSelectContextKey);
  if (prevTextSelectContextKey !== textSelectContextKey) {
    setPrevTextSelectContextKey(textSelectContextKey);
    setTextSelectionRange(null);
    setTextSelectionBarPos(null);
    setIsHoveringWord(false);
    setIsSelectingText(false);
  }
  useEffect(() => {
    textDragAnchorRef.current = null;
    textDragStartPtRef.current = null;
    isSelectingTextRef.current = false;
  }, [textSelectContextKey]);

  // Fetch indexed page words (native + OCR) only when Pointer/Select tool is active
  useEffect(() => {
    if (canvasTool !== 'select' || !docIdKey) return;
    let cancelled = false;
    const cached = pageWordsCacheRef.current.get(pageWordsKey);
    if (cached) {
      queueMicrotask(() => {
        if (!cancelled) setPageWords(cached);
      });
      return () => {
        cancelled = true;
      };
    }
    const controller = new AbortController();
    fetchPageWords(docIdKey, activePageNumber, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || cancelled) return;
        const words = Array.isArray(res.words) ? res.words : [];
        pageWordsCacheRef.current.set(pageWordsKey, words);
        setPageWords(words);
      })
      .catch(() => {
        if (!controller.signal.aborted && !cancelled) {
          setPageWords([]);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [canvasTool, docIdKey, activePageNumber, pageWordsKey]);

  const selectedWords = useMemo(() => {
    if (!textSelectionRange) return [];
    return selectWordRange(pageWords, textSelectionRange.anchor, textSelectionRange.focus);
  }, [pageWords, textSelectionRange]);

  const selectedText = useMemo(() => joinSelectedWords(selectedWords), [selectedWords]);

  const pageManualAnnotations = useMemo(
    () =>
      (manualAnnotations || []).filter(
        (a) =>
          a.page_number === activePageNumber &&
          (!document || !a.document_id || sameDocId(a.document_id, document.document_id))
      ),
    [manualAnnotations, activePageNumber, document]
  );
  const selectedAnnotation = pageManualAnnotations.find((a) => a.id === selectedAnnotationId);

  const scale = zoom / 100;
  const canvasWidth = currentPage.width_points * scale;
  const canvasHeight = currentPage.height_points * scale;

  const hasPageRotationOverride = Object.prototype.hasOwnProperty.call(
    pageOrientations,
    activePageNumber
  );
  const effectiveRotation = resolveEffectivePageRotation(
    rotation,
    pageOrientations,
    activePageNumber
  );

  // Compute floating action bar screen coordinates outside render (handles zoom & rotation via CTM)
  useEffect(() => {
    if (canvasTool !== 'select' || !selectedText || selectedWords.length === 0) {
      return;
    }
    const updatePos = () => {
      const bounds = computeSelectionSvgBounds(selectedWords, currentPage.height_points);
      const svg = svgRef.current;
      const outer = containerRef.current?.parentElement;
      if (!bounds || !svg || !outer) {
        setTextSelectionBarPos(null);
        return;
      }
      const ctm = svg.getScreenCTM();
      if (!ctm) {
        setTextSelectionBarPos(null);
        return;
      }
      const p1 = svg.createSVGPoint();
      p1.x = bounds.x;
      p1.y = bounds.y;
      const p2 = svg.createSVGPoint();
      p2.x = bounds.x + bounds.width;
      p2.y = bounds.y + bounds.height;
      const s1 = p1.matrixTransform(ctm);
      const s2 = p2.matrixTransform(ctm);
      const outerRect = outer.getBoundingClientRect();
      const minScreenX = Math.min(s1.x, s2.x);
      const maxScreenX = Math.max(s1.x, s2.x);
      const maxScreenY = Math.max(s1.y, s2.y);
      const rawLeft = (minScreenX + maxScreenX) / 2 - outerRect.left;
      const rawTop = maxScreenY - outerRect.top + 8;
      const clampedLeft = Math.max(115, Math.min(outerRect.width - 160, rawLeft));
      const clampedTop = Math.max(8, Math.min(outerRect.height - 46, rawTop));
      setTextSelectionBarPos({ left: clampedLeft, top: clampedTop });
    };
    const raf = window.requestAnimationFrame(updatePos);
    const scroller = containerRef.current;
    scroller?.addEventListener('scroll', updatePos, { passive: true });
    window.addEventListener('resize', updatePos);
    return () => {
      window.cancelAnimationFrame(raf);
      scroller?.removeEventListener('scroll', updatePos);
      window.removeEventListener('resize', updatePos);
    };
  }, [
    canvasTool,
    selectedText,
    selectedWords,
    currentPage.height_points,
    zoom,
    effectiveRotation,
    isThumbnailRailCollapsed,
    isEvidenceMatrixCollapsed,
    isWorkPackManifestCollapsed,
  ]);

  const isRotated90or270 = effectiveRotation % 180 !== 0;
  const visualWidth = isRotated90or270 ? canvasHeight : canvasWidth;
  const visualHeight = isRotated90or270 ? canvasWidth : canvasHeight;

  const {
    zoomMotionRef,
    cancelScrollAnim,
    settleZoomMotion,
    triggerAnimatedZoom,
    handleFitPage,
  } = useViewportZoom({
    containerRef,
    canvasOuterRef,
    canvasInnerRef,
    zoomReadoutRef,
    hitBadgeRef,
    documentId: document?.document_id,
    activePageNumber,
    previewDpi,
    zoom,
    setZoom,
    effectiveRotation,
    isRotated90or270,
    pageWidthPoints: currentPage.width_points,
    pageHeightPoints: currentPage.height_points,
    activeHitIndex,
    activeHit,
  });

  const { badgeGlobalIdx, badgeHit, activeHitBadgePos } = useHitBadge({
    containerRef,
    canvasOuterRef,
    svgRef,
    hitBadgeRef,
    zoomMotionRef,
    showHighlights,
    hoveredGlobalHitIdx,
    activeHitIndex,
    searchResponse,
    documentId: document?.document_id,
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
  });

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
        if (selectedAnnotationId) setSelectedAnnotationId(null);
        if (textSelectionRange) setTextSelectionRange(null);
        if (drawingBox) setDrawingBox(null);
        if (resizingState) setResizingState(null);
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
    textSelectionRange,
    drawingBox,
    resizingState,
    deleteManualAnnotation,
    setSelectedAnnotationId,
    setCanvasTool,
  ]);

  const handleMouseUp = useCallback(() => {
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

    if (isSelectingText || isSelectingTextRef.current) {
      isSelectingTextRef.current = false;
      setIsSelectingText(false);
      textDragAnchorRef.current = null;
      textDragStartPtRef.current = null;
      return;
    }

    setIsDragging(false);
    dragStartRef.current = null;
  }, [
    drawingBox,
    resizingState,
    isSelectingText,
    document?.document_id,
    activePageNumber,
    currentPage.height_points,
    activeAnnotationColor,
    activeAnnotationStyle,
    addManualAnnotation,
  ]);

  const handleMouseDown = (e: React.MouseEvent) => {
    cancelScrollAnim();
    if (zoomMotionRef.current) {
      settleZoomMotion('live');
    }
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
      const target = e.target as HTMLElement;
      const isCanvasSurface =
        target === containerRef.current || target.tagName === 'svg' || target.tagName === 'image';
      if (isCanvasSurface) {
        setSelectedAnnotationId(null);
        const pt = getSvgCoordinates(e.clientX, e.clientY);
        if (pt && pageWords.length > 0) {
          const hitIdx = findWordIndexAtPoint(pageWords, pt, currentPage.height_points);
          if (hitIdx >= 0) {
            e.preventDefault();
            textDragAnchorRef.current = hitIdx;
            textDragStartPtRef.current = { x: e.clientX, y: e.clientY };
            isSelectingTextRef.current = true;
            setTextSelectionRange({ anchor: hitIdx, focus: hitIdx });
            setIsSelectingText(true);
            return;
          }
          // Allow drag-select starting from empty space near words
          textDragAnchorRef.current = -1;
          textDragStartPtRef.current = { x: e.clientX, y: e.clientY };
          isSelectingTextRef.current = true;
          setTextSelectionRange(null);
          setIsSelectingText(true);
        } else {
          setTextSelectionRange(null);
        }
      }
    }
  };

  const applyPointerMove = useCallback(
    (clientX: number, clientY: number) => {
      if (drawingBox) {
        const pt = getSvgCoordinates(clientX, clientY);
        if (pt) {
          setDrawingBox((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
        }
        return true;
      }

      if (resizingState) {
        const pt = getSvgCoordinates(clientX, clientY);
        if (pt) {
          const pdfBbox = computeResizedPdfBbox(
            resizingState,
            pt,
            currentPage.width_points,
            currentPage.height_points
          );
          updateManualAnnotation(resizingState.annotationId, { bbox: pdfBbox });
        }
        return true;
      }

      if ((isSelectingText || isSelectingTextRef.current) && pageWords.length > 0) {
        const pt = getSvgCoordinates(clientX, clientY);
        if (pt) {
          if (textDragAnchorRef.current === -1 && textDragStartPtRef.current) {
            const moved = Math.hypot(
              clientX - textDragStartPtRef.current.x,
              clientY - textDragStartPtRef.current.y
            );
            if (moved < 5) return true;
            const nearest = findNearestWordIndex(pageWords, pt, currentPage.height_points);
            if (nearest >= 0) {
              textDragAnchorRef.current = nearest;
              setTextSelectionRange({ anchor: nearest, focus: nearest });
            }
            return true;
          }
          if (textDragAnchorRef.current !== null && textDragAnchorRef.current >= 0) {
            const overIdx = findWordIndexAtPoint(pageWords, pt, currentPage.height_points, 2);
            const focusIdx =
              overIdx >= 0
                ? overIdx
                : findNearestWordIndex(pageWords, pt, currentPage.height_points);
            if (focusIdx >= 0) {
              setTextSelectionRange({ anchor: textDragAnchorRef.current, focus: focusIdx });
            }
            return true;
          }
        }
        return true;
      }

      if (isDragging && dragStartRef.current && containerRef.current) {
        const dx = clientX - dragStartRef.current.x;
        const dy = clientY - dragStartRef.current.y;
        containerRef.current.scrollLeft = dragStartRef.current.scrollLeft - dx;
        containerRef.current.scrollTop = dragStartRef.current.scrollTop - dy;
        return true;
      }

      return false;
    },
    [
      drawingBox,
      resizingState,
      isSelectingText,
      pageWords,
      isDragging,
      getSvgCoordinates,
      currentPage.width_points,
      currentPage.height_points,
      updateManualAnnotation,
    ]
  );

  const handleMouseMove = (e: React.MouseEvent) => {
    if (applyPointerMove(e.clientX, e.clientY)) {
      e.preventDefault();
      return;
    }
    if (canvasTool === 'select' && pageWords.length > 0 && !resizingState) {
      const pt = getSvgCoordinates(e.clientX, e.clientY);
      if (pt) {
        const overIdx = findWordIndexAtPoint(pageWords, pt, currentPage.height_points);
        setIsHoveringWord(overIdx >= 0);
      } else {
        setIsHoveringWord(false);
      }
    }
  };

  // Window-level tracking during dragging & resizing for uninterrupted interaction
  useEffect(() => {
    if (!drawingBox && !resizingState && !isDragging && !isSelectingText) return;

    const onGlobalMouseMove = (e: MouseEvent) => {
      applyPointerMove(e.clientX, e.clientY);
    };

    window.addEventListener('mousemove', onGlobalMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', onGlobalMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [drawingBox, resizingState, isDragging, isSelectingText, applyPointerMove, handleMouseUp]);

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

  // Adaptive fit-width DPI (bucketed by 18 for cache reuse), then idle upgrade to full previewDpi
  const adaptiveDpi = useMemo(() => {
    if (!containerWidthPx || !currentPage.width_points) return previewDpi;
    const fitDpi = (containerWidthPx / currentPage.width_points) * 72;
    const bucketed = Math.ceil(fitDpi / 18) * 18;
    return Math.max(72, Math.min(previewDpi, bucketed));
  }, [containerWidthPx, currentPage.width_points, previewDpi]);

  const initialPreviewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, adaptiveDpi)
    : '';
  const hiResPreviewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, previewDpi)
    : '';
  const docVersion = useMemo(() => buildDocumentVersion(document), [document]);
  const thumbnailUrl = document
    ? getPageThumbnailUrl(document.document_id, activePageNumber)
    : '';
  const activeThumb = useCachedThumbnail({
    docId: document?.document_id,
    version: docVersion,
    pageNumber: activePageNumber,
    url: thumbnailUrl,
    priority: 'high',
    enabled: Boolean(document),
  });
  const thumbLoaded = activeThumb.status === 'ready' && Boolean(activeThumb.blobUrl);
  const cachedThumbnailUrl = thumbLoaded ? (activeThumb.blobUrl ?? undefined) : undefined;

  // Decode target preview offscreen with decoding='async' + Image.decode(); keep previous page visible until ready
  useEffect(() => {
    const docId = document?.document_id;
    if (!docId || !initialPreviewUrl) return;

    let cancelled = false;
    let idleTimer: number | null = null;
    let idleHandle: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const decodeAndSwap = (url: string, onDone?: () => void, onFail?: () => void) => {
      const img = new window.Image();
      img.decoding = 'async';
      img.src = url;
      const commit = () => {
        if (cancelled) return;
        setDisplayedPreviewUrl(url);
        setDisplayedDocId(docId);
        setImageLoaded(true);
        setImageError(false);
        onDone?.();
      };
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(commit)
          .catch(() => {
            if (cancelled) return;
            if (img.complete && img.naturalWidth > 0) commit();
            else onFail?.();
          });
      } else {
        img.onload = commit;
        img.onerror = () => {
          if (!cancelled) onFail?.();
        };
      }
    };

    const scheduleHiResUpgrade = () => {
      if (cancelled || hiResPreviewUrl === initialPreviewUrl) return;
      const runUpgrade = () => decodeAndSwap(hiResPreviewUrl);
      if (typeof win.requestIdleCallback === 'function') {
        idleHandle = win.requestIdleCallback(runUpgrade, { timeout: 1500 });
      } else {
        idleTimer = window.setTimeout(runUpgrade, 250);
      }
    };

    decodeAndSwap(
      initialPreviewUrl,
      scheduleHiResUpgrade,
      () => {
        if (hiResPreviewUrl !== initialPreviewUrl) {
          decodeAndSwap(hiResPreviewUrl, undefined, () => setImageError(true));
        } else {
          setImageError(true);
        }
      }
    );

    return () => {
      cancelled = true;
      if (idleHandle !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle);
      }
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
      }
    };
  }, [document?.document_id, initialPreviewUrl, hiResPreviewUrl]);

  // Idle prefetch of adjacent pages (page - 1, page + 1) at adaptive fit-width DPI
  useEffect(() => {
    const docId = document?.document_id;
    const totalPages = document?.total_pages || document?.pages?.length || 0;
    if (!docId || totalPages <= 1) return;

    const neighbors = [activePageNumber - 1, activePageNumber + 1].filter(
      (p) => p >= 1 && p <= totalPages
    );
    if (neighbors.length === 0) return;

    const prefetch = () => {
      for (const p of neighbors) {
        const url = getPagePreviewUrl(docId, p, adaptiveDpi);
        if (prefetchedUrlsRef.current.has(url)) continue;
        prefetchedUrlsRef.current.add(url);
        const img = new window.Image();
        img.decoding = 'async';
        img.src = url;
      }
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prefetch, { timeout: 1500 });
      return () => {
        if (typeof win.cancelIdleCallback === 'function') {
          win.cancelIdleCallback(idleId);
        }
      };
    }

    const timer = window.setTimeout(prefetch, 150);
    return () => window.clearTimeout(timer);
  }, [document?.document_id, document?.total_pages, document?.pages?.length, activePageNumber, adaptiveDpi]);

  if (!document) {
    return (
      <ViewportEmptyState
        isDragOver={isDragOver}
        isUploading={isUploading}
        isLoadingDocument={isDocumentLoading || !isInitialDocResolved}
        uploadError={uploadError}
        vaultDocCount={vaultDocuments.length}
        singleFileInputRef={singleFileInputRef}
        batchFileInputRef={batchFileInputRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onSingleFileInputChange={handleSingleFileInputChange}
        onBatchFileInputChange={handleBatchFileInputChange}
        onOpenVault={() => setVaultModal(true)}
      />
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
        backgroundColor: 'var(--bg-canvas-rail)',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <ViewportTopToolbar
        zoom={zoom}
        zoomReadoutRef={zoomReadoutRef}
        actionFlashes={actionFlashes}
        triggerActionFlash={triggerActionFlash}
        clearActionFlash={clearActionFlash}
        triggerAnimatedZoom={triggerAnimatedZoom}
        handleFitPage={handleFitPage}
        effectiveRotation={effectiveRotation}
        hasPageRotationOverride={hasPageRotationOverride}
        activePageNumber={activePageNumber}
        onRotateClockwise={() => {
          if (zoomMotionRef.current) settleZoomMotion('target');
          rotateClockwise();
        }}
        previewDpi={previewDpi}
        setPreviewDpi={setPreviewDpi}
        showHighlights={showHighlights}
        toggleHighlights={toggleHighlights}
        pageHitsCount={pageHits.length}
        exportMarkupStyle={exportMarkupStyle}
        setExportMarkupStyle={setExportMarkupStyle}
        allSidePanesCollapsed={allSidePanesCollapsed}
        toggleAllSidePanes={toggleAllSidePanes}
      />

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'row',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        <div
          ref={containerRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            overflow: 'auto',
            position: 'relative',
            display: 'flex',
            backgroundColor: '#E5E5EB',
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
                    : isHoveringWord || isSelectingText
                      ? 'text'
                      : 'default',
            userSelect: isDragging || Boolean(drawingBox) || Boolean(resizingState) || isSelectingText ? 'none' : 'auto',
          }}
        >
          <div
            style={{
              margin: 'auto',
              padding: `${VIEWPORT_MAT_PAD}px`,
              boxSizing: 'content-box',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              position: 'relative',
            }}
          >
            <div
              key={`page-sheet-${document?.document_id || 'none'}-${pageSwitchKey}`}
              ref={canvasOuterRef}
              className={
                pageSwitchKey > 0
                  ? pageSwitchDir === 'next'
                    ? 'pdf-page-switch-next'
                    : 'pdf-page-switch-prev'
                  : undefined
              }
              style={{
                width: `${visualWidth}px`,
                height: `${visualHeight}px`,
                position: 'relative',
                flexShrink: 0,
              }}
            >
              <div
                ref={canvasInnerRef}
                className="pdf-zoom-inner"
                data-panning={isDragging ? 'true' : undefined}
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
                  transform: `translate(-50%, -50%) rotate(${effectiveRotation}deg)`,
                  transformOrigin: 'center center',
                  overflow: 'hidden',
                }}
              >
                {!imageLoaded && !displayedPreviewUrl && !thumbLoaded && !imageError && (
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
                    <PixelSnakeLoader size="md" style={{ color: 'var(--primary)' }} />
                    <span style={{ fontSize: '13px', fontWeight: 500, fontFamily: 'var(--font-sans)' }}>
                      Rendering Page {activePageNumber}...
                    </span>
                  </div>
                )}

                <ViewportSvgOverlay
                  svgRef={svgRef}
                  previewUrl={displayedPreviewUrl}
                  thumbnailUrl={cachedThumbnailUrl}
                  imageLoaded={Boolean(displayedPreviewUrl)}
                  pageWidthPoints={currentPage.width_points}
                  pageHeightPoints={currentPage.height_points}
                  activePageNumber={activePageNumber}
                  documentId={document.document_id}
                  showHighlights={showHighlights}
                  pageHits={pageHits}
                  allSearchHits={allSearchHits}
                  activeHitIndex={activeHitIndex}
                  hoveredGlobalHitIdx={hoveredGlobalHitIdx}
                  setActiveHit={setActiveHit}
                  setHoveredGlobalHitIdx={setHoveredGlobalHitIdx}
                  excludedHitIndicesForExport={excludedHitIndicesForExport}
                  toggleHitExclusionForExport={toggleHitExclusionForExport}
                  exportMarkupStyle={exportMarkupStyle}
                  attachedMarkups={attachedMarkups}
                  showManualMarkups={showManualMarkups}
                  pageManualAnnotations={pageManualAnnotations}
                  selectedAnnotationId={selectedAnnotationId}
                  setSelectedAnnotationId={setSelectedAnnotationId}
                  canvasTool={canvasTool}
                  getSvgCoordinates={getSvgCoordinates}
                  setResizingState={setResizingState}
                  deleteManualAnnotation={deleteManualAnnotation}
                  drawingBox={drawingBox}
                  activeAnnotationColor={activeAnnotationColor}
                  activeAnnotationStyle={activeAnnotationStyle}
                  selectedWords={selectedWords}
                />
              </div>
            </div>
          </div>
        </div>

        {showHighlights && badgeHit && badgeGlobalIdx !== null && activeHitBadgePos && !isDragging && (
          <HitMetadataPill
            hitBadgeRef={hitBadgeRef}
            badgeHit={badgeHit}
            badgeGlobalIdx={badgeGlobalIdx}
            activePageNumber={activePageNumber}
            pos={activeHitBadgePos}
            isExcluded={excludedHitIndicesForExport.includes(badgeGlobalIdx)}
            exportMarkupStyle={exportMarkupStyle}
          />
        )}

        {canvasTool === 'select' && selectedText && textSelectionBarPos && (
          <TextSelectionBar
            text={selectedText}
            position={textSelectionBarPos}
            onCopy={async () => {
              if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(selectedText);
              }
            }}
            onSearch={() => {
              setSearchQuery(selectedText);
              expandSidePane('matches');
              void runSearch();
              setTextSelectionRange(null);
              setTextSelectionBarPos(null);
            }}
            onClear={() => {
              setTextSelectionRange(null);
              setTextSelectionBarPos(null);
            }}
          />
        )}

        <ViewportMarkupRail
          canvasTool={canvasTool}
          setCanvasTool={setCanvasTool}
          activeAnnotationColor={activeAnnotationColor}
          setActiveAnnotationColor={setActiveAnnotationColor}
          activeAnnotationStyle={activeAnnotationStyle}
          setActiveAnnotationStyle={setActiveAnnotationStyle}
          pageAnnotationsCount={pageManualAnnotations.length}
          activePageNumber={activePageNumber}
          showManualMarkups={showManualMarkups}
          toggleManualMarkups={toggleManualMarkups}
          selectedAnnotation={selectedAnnotation}
          deleteManualAnnotation={deleteManualAnnotation}
          clearManualAnnotations={clearManualAnnotations}
        />
      </div>
    </main>
  );
};
