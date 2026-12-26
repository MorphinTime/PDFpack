'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { Accordion } from './ui/Accordion';
import { getNextRovingIndex } from './ui/helpers';
import { RollingNumber } from './RollingNumber';
import { SlidingPill } from './SlidingIndicator';
import { SpringWidth } from './SpringWidth';
import {
  formatIndexingStage,
  formatPageRouteLabel,
  getDocumentHealthState,
  getDocumentPageCounts,
} from '../lib/indexingStatus';
import type { DocumentPage } from '../types';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Info,
  Play,
  ScanText,
  ShieldAlert,
  StopCircle,
  X,
  Zap,
} from 'lucide-react';
import { SandTimerLoader } from './ui/CreativeLoaders';

type PageFilter = 'all' | 'native' | 'ocr' | 'pending' | 'warning';
type PageBucket = 'native' | 'ocr' | 'pending' | 'warning';

const OCR_ROUTES = new Set([
  'SCANNED_RASTER',
  'LARGE_DRAWING',
  'HYBRID_MIXED',
  'A0_DRAWING',
]);

function formatFileSize(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 1 : 2)} MB`;
}

function formatSheetSize(page?: DocumentPage): string | null {
  if (!page || !page.width_points || !page.height_points) return null;
  const ptToMm = 25.4 / 72;
  const w = Math.round(page.width_points * ptToMm);
  const h = Math.round(page.height_points * ptToMm);
  const maxDim = Math.max(w, h);
  const minDim = Math.min(w, h);

  let paper = '';
  if (maxDim >= 1150 && minDim >= 810) paper = 'A0';
  else if (maxDim >= 810 && minDim >= 570) paper = 'A1';
  else if (maxDim >= 570 && minDim >= 400) paper = 'A2';
  else if (maxDim >= 400 && minDim >= 285) paper = 'A3';
  else if (maxDim >= 285 && minDim >= 200 && maxDim <= 310) paper = 'A4';
  else if (maxDim >= 270 && maxDim <= 290 && minDim >= 205 && minDim <= 225) paper = 'Letter';

  return paper ? `${paper} · ${w} × ${h} mm` : `${w} × ${h} mm`;
}

interface PageEntry {
  pageNumber: number;
  record?: DocumentPage;
  bucket: PageBucket;
  routeLabel: string;
  statusLabel: string;
}

const PAGE_RANGE_SIZE = 100;

export const IndexingStatusModal: React.FC = () => {
  const {
    document,
    indexingModalOpen,
    setIndexingModal,
    setWarningDrawer,
    isUploading,
    isBackgroundIndexing,
    uploadProgress,
    uploadStage,
    uploadDetails,
    cancelIndexing,
    startIndexingForDocument,
    setActivePage,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
    indexingModalOpen: s.indexingModalOpen,
    setIndexingModal: s.setIndexingModal,
    setWarningDrawer: s.setWarningDrawer,
    isUploading: s.isUploading,
    isBackgroundIndexing: s.isBackgroundIndexing,
    uploadProgress: s.uploadProgress,
    uploadStage: s.uploadStage,
    uploadDetails: s.uploadDetails,
    cancelIndexing: s.cancelIndexing,
    startIndexingForDocument: s.startIndexingForDocument,
    setActivePage: s.setActivePage,
    }))
  );

  const docId = document?.document_id ?? '';
  const [copiedField, setCopiedField] = useState<'id' | 'sha256' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [activeFilterState, setActiveFilterState] = useState<{ docId: string; value: PageFilter }>({
    docId,
    value: 'all',
  });
  const [rangeIndexState, setRangeIndexState] = useState<{ docId: string; value: number }>({
    docId,
    value: 0,
  });
  const [hoveredPageState, setHoveredPageState] = useState<{ docId: string; value: number | null }>({
    docId,
    value: null,
  });
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [showAllWarningsState, setShowAllWarningsState] = useState<{ docId: string; value: boolean }>({
    docId,
    value: false,
  });
  const [jumpValueState, setJumpValueState] = useState<{ docId: string; value: string }>({
    docId,
    value: '',
  });
  const [filterAnimKey, setFilterAnimKey] = useState(0);

  const activeFilter: PageFilter = activeFilterState.docId === docId ? activeFilterState.value : 'all';
  const rangeIndex = rangeIndexState.docId === docId ? rangeIndexState.value : 0;
  const hoveredPage =
    indexingModalOpen && hoveredPageState.docId === docId ? hoveredPageState.value : null;
  const showAllWarnings =
    showAllWarningsState.docId === docId ? showAllWarningsState.value : false;
  const jumpValue = indexingModalOpen && jumpValueState.docId === docId ? jumpValueState.value : '';

  const setActiveFilter = (value: PageFilter) => {
    setActiveFilterState({ docId, value });
    setRangeIndexState({ docId, value: 0 });
  };
  const setRangeIndex = (value: number) => setRangeIndexState({ docId, value });
  const setHoveredPage = (value: number | null) => setHoveredPageState({ docId, value });
  const setShowAllWarnings = (value: boolean) => setShowAllWarningsState({ docId, value });
  const setJumpValue = (value: string) => setJumpValueState({ docId, value });

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const filterBarRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHoverClear = () => {
    if (hoverClearTimerRef.current) {
      clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
  };

  const handlePageHoverEnter = (pageNumber: number) => {
    cancelHoverClear();
    setHoveredPage(pageNumber);
  };

  const handlePageHoverLeave = () => {
    cancelHoverClear();
    hoverClearTimerRef.current = setTimeout(() => {
      setHoveredPage(null);
      hoverClearTimerRef.current = null;
    }, 120);
  };

  const { shouldRender, isExiting } = useModalPresence(indexingModalOpen);
  useModalFocusTrap(indexingModalOpen, dialogRef, { autoFocus: false });
  const showConfirmCancel = confirmCancel && indexingModalOpen && isBackgroundIndexing;

  const closeModal = () => {
    setConfirmCancel(false);
    setHoveredPage(null);
    setJumpValue('');
    setIndexingModal(false);
  };

  // Focus management on open/close
  useEffect(() => {
    if (!indexingModalOpen) return;

    previousFocusRef.current = window.document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      previousFocusRef.current?.focus?.();
    };
  }, [indexingModalOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (hoverClearTimerRef.current) clearTimeout(hoverClearTimerRef.current);
    };
  }, []);

  // Trap focus inside dialog & let Escape cancel inline stop-confirm before closing modal
  useEffect(() => {
    if (!indexingModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showConfirmCancel) {
        e.preventDefault();
        e.stopPropagation();
        setConfirmCancel(false);
        return;
      }

      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = window.document.activeElement;

      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => window.document.removeEventListener('keydown', handleKeyDown, true);
  }, [indexingModalOpen, showConfirmCancel]);

  // Build mutually exclusive page buckets so stacked bar + filter counts always add up to totalPages
  const { totalPages, indexedCount, unindexedPages, warningCount, pageEntries, bucketCounts } =
    useMemo(() => {
      const stats = getDocumentPageCounts(document);
      const unindexedSet = new Set(stats.unindexedPages);
      const recordMap = new Map<number, DocumentPage>();
      for (const p of stats.pages) {
        recordMap.set(p.page_number, p);
      }

      const entries: PageEntry[] = [];
      const counts = { native: 0, ocr: 0, pending: 0, warning: 0 };

      for (let pNum = 1; pNum <= stats.totalPages; pNum += 1) {
        const rec = recordMap.get(pNum);
        const isWarning = unindexedSet.has(pNum) || rec?.status === 'PARTIAL_WARNING';
        const isIndexed = rec?.status === 'INDEXED';
        const isOcrRoute = rec?.route ? OCR_ROUTES.has(rec.route) : false;

        let bucket: PageBucket = 'pending';
        let statusLabel = 'Pending';

        if (isWarning) {
          bucket = 'warning';
          statusLabel = 'Needs review';
        } else if (isIndexed) {
          if (isOcrRoute) {
            bucket = 'ocr';
            statusLabel = 'Indexed (OCR)';
          } else {
            bucket = 'native';
            statusLabel = 'Indexed (text)';
          }
        }

        counts[bucket] += 1;
        entries.push({
          pageNumber: pNum,
          record: rec,
          bucket,
          routeLabel: rec?.route ? formatPageRouteLabel(rec.route) : isIndexed ? 'Text layer' : 'Waiting',
          statusLabel,
        });
      }

      return {
        totalPages: stats.totalPages,
        indexedCount: stats.indexedCount,
        unindexedPages: stats.unindexedPages,
        warningCount: stats.warningCount,
        pageEntries: entries,
        bucketCounts: counts,
      };
    }, [document]);

  const filterOptions = useMemo(() => {
    const opts: { key: PageFilter; label: string; count: number }[] = [
      { key: 'all', label: 'All', count: totalPages },
      { key: 'native', label: 'Text', count: bucketCounts.native },
      { key: 'ocr', label: 'OCR', count: bucketCounts.ocr },
    ];
    if (bucketCounts.pending > 0) {
      opts.push({ key: 'pending', label: 'Pending', count: bucketCounts.pending });
    }
    if (bucketCounts.warning > 0) {
      opts.push({ key: 'warning', label: 'Warnings', count: bucketCounts.warning });
    }
    return opts;
  }, [totalPages, bucketCounts]);

  // Fall back to 'all' if a dynamic filter tab disappears when counts finish updating
  const effectiveFilter: PageFilter = filterOptions.some((o) => o.key === activeFilter)
    ? activeFilter
    : 'all';

  const filteredEntries = useMemo(() => {
    if (effectiveFilter === 'all') return pageEntries;
    return pageEntries.filter((entry) => entry.bucket === effectiveFilter);
  }, [pageEntries, effectiveFilter]);

  // Split very large PDFs (>100 filtered pages) into fast range slices (1–100, 101–200, ...)
  const showRanges = filteredEntries.length > PAGE_RANGE_SIZE;
  const totalRanges = showRanges ? Math.ceil(filteredEntries.length / PAGE_RANGE_SIZE) : 1;
  const safeRangeIndex = Math.min(rangeIndex, Math.max(0, totalRanges - 1));
  const visibleEntries = useMemo(() => {
    if (!showRanges) return filteredEntries;
    const start = safeRangeIndex * PAGE_RANGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_RANGE_SIZE);
  }, [filteredEntries, showRanges, safeRangeIndex]);

  if (!shouldRender) return null;

  const health = getDocumentHealthState({
    document,
    isUploading,
    isBackgroundIndexing,
    uploadStage,
  });

  const isUploadingState = health === 'uploading';
  const isIndexingState = health === 'indexing';
  const isActive = isUploadingState || isIndexingState;
  const isStopped = health === 'stopped';
  const isBypassed = health === 'bypassed';
  const isWarnings = health === 'warnings';
  const isCompleted = health === 'indexed';
  const isEmpty = health === 'empty';

  const clampedProgress = Math.min(100, Math.max(0, Math.round(uploadProgress)));
  const displayProgress = isBypassed ? 0 : isCompleted ? 100 : clampedProgress;

  const readableStage = isEmpty
    ? 'No document open'
    : isBypassed
      ? 'Not indexed yet'
      : isStopped
        ? 'Indexing paused'
        : isCompleted
          ? 'Ready to search'
          : isWarnings
            ? 'Indexed with warnings'
            : formatIndexingStage(uploadStage, indexedCount, totalPages);

  const toneClass = isCompleted
    ? 'success'
    : isActive
      ? 'active'
      : isEmpty
        ? 'neutral'
        : 'warning';

  // Verdict copy — plain, direct, tells the user what they can do right now
  const verdictCopy = (() => {
    switch (health) {
      case 'uploading':
        return 'Uploading to your local vault. You can browse pages as soon as the file loads.';
      case 'indexing':
        return 'Indexing runs in the background. Pages that finish are searchable right away.';
      case 'stopped':
        return `Paused before finishing. ${indexedCount} of ${totalPages} pages are searchable now. Resume anytime.`;
      case 'bypassed':
        return 'Opened without indexing for quick viewing. Start indexing when you need search.';
      case 'warnings':
        return warningCount === 1
          ? '1 page could not be indexed. Exports stay paused until you review or override it.'
          : `${warningCount} pages could not be indexed. Exports stay paused until you review or override them.`;
      case 'indexed':
        return totalPages === 1
          ? 'This page is ready to search and export.'
          : `All ${totalPages} pages are ready to search and export.`;
      default:
        return 'Open a PDF from your computer or vault to see its indexing status.';
    }
  })();

  // 4-step pipeline status mapping
  const stageUpper = (uploadStage || '').toUpperCase();
  const isScanning = stageUpper.includes('INVENTORY') || stageUpper.includes('VALIDAT');

  type StepState = 'done' | 'active' | 'warning' | 'idle';
  const steps: { label: string; state: StepState }[] = (() => {
    if (isEmpty) {
      return [
        { label: 'Upload', state: 'idle' },
        { label: 'Scan pages', state: 'idle' },
        { label: 'Index text', state: 'idle' },
        { label: 'Ready', state: 'idle' },
      ];
    }
    if (isUploadingState) {
      return [
        { label: 'Upload', state: isScanning ? 'done' : 'active' },
        { label: 'Scan pages', state: isScanning ? 'active' : 'idle' },
        { label: 'Index text', state: 'idle' },
        { label: 'Ready', state: 'idle' },
      ];
    }
    if (isBypassed) {
      return [
        { label: 'Upload', state: 'done' },
        { label: 'Scan pages', state: 'done' },
        { label: 'Index text', state: 'warning' },
        { label: 'Ready', state: 'idle' },
      ];
    }
    if (isStopped) {
      return [
        { label: 'Upload', state: 'done' },
        { label: 'Scan pages', state: 'done' },
        { label: 'Index text', state: 'warning' },
        { label: 'Ready', state: 'idle' },
      ];
    }
    if (isIndexingState) {
      return [
        { label: 'Upload', state: 'done' },
        { label: 'Scan pages', state: 'done' },
        { label: 'Index text', state: 'active' },
        { label: 'Ready', state: 'idle' },
      ];
    }
    if (isWarnings) {
      return [
        { label: 'Upload', state: 'done' },
        { label: 'Scan pages', state: 'done' },
        { label: 'Index text', state: 'done' },
        { label: 'Ready', state: 'warning' },
      ];
    }
    return [
      { label: 'Upload', state: 'done' },
      { label: 'Scan pages', state: 'done' },
      { label: 'Index text', state: 'done' },
      { label: 'Ready', state: 'done' },
    ];
  })();

  const handleCopy = async (value: string, field: 'id' | 'sha256') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedField(null), 1800);
    } catch {
      setCopiedField(null);
    }
  };

  const handleFilterChange = (next: PageFilter) => {
    if (next === effectiveFilter) {
      setActiveFilter('all');
    } else {
      setActiveFilter(next);
    }
    setFilterAnimKey((k) => k + 1);
    setHoveredPage(null);
  };

  const handleOpenPage = (pageNumber: number) => {
    setActivePage(pageNumber);
    closeModal();
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(jumpValue.trim(), 10);
    if (!Number.isNaN(num) && num >= 1 && num <= totalPages) {
      handleOpenPage(num);
    }
  };

  const handleOpenWarnings = () => {
    closeModal();
    setWarningDrawer(true);
  };

  const handleCancelIndexing = async () => {
    await cancelIndexing();
    setConfirmCancel(false);
  };

  const inspectedEntry =
    hoveredPage !== null ? pageEntries.find((e) => e.pageNumber === hoveredPage) ?? null : null;

  const formattedFileSize = formatFileSize(document?.file_size_bytes);
  const uploadedSize = formatFileSize(uploadDetails?.uploadedBytes);
  const totalUploadSize = formatFileSize(uploadDetails?.totalBytes);

  const visibleWarningPages = showAllWarnings ? unindexedPages : unindexedPages.slice(0, 8);
  const hiddenWarningCount = Math.max(0, unindexedPages.length - visibleWarningPages.length);

  // Stacked breakdown bar widths (percentage of totalPages)
  const nativePct = totalPages > 0 ? (bucketCounts.native / totalPages) * 100 : 0;
  const ocrPct = totalPages > 0 ? (bucketCounts.ocr / totalPages) * 100 : 0;
  const warningPct = totalPages > 0 ? (bucketCounts.warning / totalPages) * 100 : 0;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeModal();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="indexing-status-title"
        className={`modal-surface idx-dialog${isExiting ? ' modal-surface--exiting' : ''}`}
      >
        {/* Header */}
        <div className="idx-header">
          <div className="idx-header-left">
            <div
              className={`idx-header-icon${toneClass !== 'neutral' ? ` idx-header-icon--${toneClass}` : ''}`}
              aria-hidden="true"
            >
              {isCompleted ? (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 20 20"
                  fill="none"
                  className="indexing-success-tick"
                >
                  <circle
                    cx="10"
                    cy="10"
                    r="8"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className="indexing-success-tick-circle"
                  />
                  <path
                    d="M6.5 10.2L8.9 12.6L13.7 7.6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="indexing-success-tick-check"
                  />
                </svg>
              ) : isActive ? (
                <SandTimerLoader size="sm" />
              ) : isBypassed ? (
                <Zap size={17} />
              ) : isEmpty ? (
                <FileText size={17} />
              ) : (
                <AlertTriangle size={17} />
              )}
            </div>

            <div className="idx-header-title-row">
              <h3 id="indexing-status-title" className="idx-header-title">
                Indexing status
              </h3>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeModal}
            className="ui-modal-close"
            aria-label="Close indexing status"
            title={isActive ? 'Close (Esc) — indexing keeps running in the background' : 'Close (Esc)'}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="idx-body">
          {isEmpty && !isUploadingState ? (
            <div className="idx-card idx-empty">
              <FileText size={28} color="var(--faint)" aria-hidden="true" />
              <div style={{ fontWeight: 600, color: 'var(--ink)' }}>No PDF open</div>
              <div>{verdictCopy}</div>
            </div>
          ) : (
            <div className={`idx-layout${totalPages === 0 ? ' idx-layout--single' : ''}`}>
              {/* LEFT COLUMN: Document, Verdict, Pipeline, Coverage & File Details */}
              <div className="idx-col-left">
                {/* Hero Document + Verdict + Pipeline Stepper */}
                <div className="idx-card idx-hero">
                  <div className="idx-hero-top">
                    <div className="idx-doc-group">
                      <div className="idx-doc-icon" aria-hidden="true">
                        <FileText size={18} />
                      </div>
                      <div className="idx-doc-meta">
                        <div
                          className="idx-doc-name"
                          title={document?.filename || 'Uploading PDF'}
                        >
                          {document?.filename || 'Uploading PDF...'}
                        </div>
                        <div className="idx-doc-sub">
                          {totalPages > 0 ? (
                            <span>
                              <RollingNumber value={totalPages} ariaLive="off" />{' '}
                              {totalPages === 1 ? 'page' : 'pages'}
                            </span>
                          ) : null}
                          {totalPages > 0 && formattedFileSize ? (
                            <span className="idx-meta-sep" aria-hidden="true">·</span>
                          ) : null}
                          {formattedFileSize ? <span>{formattedFileSize}</span> : null}
                          {(totalPages > 0 || formattedFileSize) && document?.sha256 ? (
                            <span className="idx-meta-sep" aria-hidden="true">·</span>
                          ) : null}
                          {document?.sha256 ? (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                              SHA-256 verified
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Plain-English Verdict */}
                  <div
                    className={`idx-verdict-row${toneClass !== 'neutral' ? ` idx-verdict-row--${toneClass}` : ''}`}
                  >
                    <div className="idx-verdict-text">
                      {isWarnings ? (
                        <ShieldAlert size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                      ) : isCompleted ? (
                        <Check size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                      ) : (
                        <Info size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                      )}
                      <span>{verdictCopy}</span>
                    </div>
                    {isWarnings && (
                      <button
                        type="button"
                        onClick={handleOpenWarnings}
                        className="btn-secondary btn-press"
                        style={{
                          height: '26px',
                          padding: '0 9px',
                          fontSize: '11px',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        <span>Review & export</span>
                        <ChevronRight size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {/* 4-Step Pipeline Rail ("Checkout Steps — Draw, fill, wake") */}
                  <div className="idx-stepper" aria-label="Indexing pipeline stages">
                    {steps.map((step, idx) => {
                      const prevState = idx > 0 ? steps[idx - 1].state : null;
                      const fillScale =
                        prevState === 'done'
                          ? 1
                          : prevState === 'active' || prevState === 'warning'
                            ? 0.5
                            : 0;
                      const fillModifier =
                        step.state === 'warning' || prevState === 'warning'
                          ? ' idx-step-connector-fill--warning'
                          : step.state === 'active' || prevState === 'active'
                            ? ' idx-step-connector-fill--active'
                            : '';

                      return (
                        <div key={step.label} className="idx-step">
                          {idx > 0 && (
                            <div className="idx-step-connector" aria-hidden="true">
                              <div
                                className={`idx-step-connector-fill${fillModifier}`}
                                style={{ transform: `scaleX(${fillScale})` }}
                              />
                            </div>
                          )}
                          <div
                            className={`idx-step-node${
                              step.state !== 'idle' ? ` idx-step-node--${step.state}` : ''
                            }`}
                            aria-current={step.state === 'active' ? 'step' : undefined}
                          >
                            {step.state === 'done' ? (
                              <Check size={11} strokeWidth={2.8} className="motion-pop-check" aria-hidden="true" />
                            ) : step.state === 'warning' ? (
                              <AlertTriangle size={10} aria-hidden="true" />
                            ) : (
                              idx + 1
                            )}
                          </div>
                          <span
                            className={`idx-step-label${
                              step.state !== 'idle' ? ` idx-step-label--${step.state}` : ''
                            }`}
                          >
                            {step.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Coverage / Transfer Card */}
                <div className="idx-card idx-card--delay-1 idx-progress-card">
                  <div className="idx-progress-head">
                    <div>
                      <div className="idx-progress-label">
                        {isUploadingState ? 'Transfer' : 'Coverage'}
                      </div>
                      <div className="idx-progress-stage">{readableStage}</div>
                    </div>
                    <div
                      className="idx-progress-pct"
                      style={{
                        color: isCompleted
                          ? 'var(--success-text)'
                          : isStopped || isBypassed || isWarnings
                            ? '#92400E'
                            : 'var(--danger-text)',
                      }}
                    >
                      <RollingNumber value={displayProgress} suffix="%" ariaLive="polite" />
                    </div>
                  </div>

                  {/* Stacked Proportional Bar (post-upload) or Liquid Pill Bar (uploading) */}
                  <div
                    role="progressbar"
                    aria-label="Indexing progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={displayProgress}
                    className={`idx-bar-track${isActive ? ' idx-bar-track--live' : ''}`}
                  >
                    {isUploadingState || totalPages === 0 || (isActive && indexedCount === 0) ? (
                      <div
                        className="idx-bar-seg idx-bar-seg--active"
                        style={{
                          width: '100%',
                          transform: `scaleX(${Math.max(0, Math.min(1, displayProgress / 100))})`,
                          backgroundColor: isCompleted
                            ? 'var(--status-success)'
                            : isStopped || isWarnings
                              ? 'var(--status-warning)'
                              : 'var(--primary)',
                        }}
                      />
                    ) : (
                      <>
                        <div
                          className="idx-bar-seg idx-bar-seg--warning"
                          style={{
                            zIndex: 1,
                            transform: `scaleX(${Math.max(0, Math.min(1, (nativePct + ocrPct + warningPct) / 100))})`,
                          }}
                          title={`Warnings: ${bucketCounts.warning}`}
                        />
                        <div
                          className="idx-bar-seg idx-bar-seg--ocr"
                          style={{
                            zIndex: 2,
                            transform: `scaleX(${Math.max(0, Math.min(1, (nativePct + ocrPct) / 100))})`,
                          }}
                          title={`OCR: ${bucketCounts.ocr}`}
                        />
                        <div
                          className="idx-bar-seg idx-bar-seg--native"
                          style={{
                            zIndex: 3,
                            transform: `scaleX(${Math.max(0, Math.min(1, nativePct / 100))})`,
                          }}
                          title={`Text layer: ${bucketCounts.native}`}
                        />
                      </>
                    )}
                  </div>

                  <div className="idx-progress-foot">
                    <span>
                      {isUploadingState ? (
                        <>
                          {uploadedSize && totalUploadSize
                            ? `${uploadedSize} of ${totalUploadSize}`
                            : 'Sending file to local vault'}
                          {uploadDetails?.isChunked &&
                          uploadDetails.currentChunk &&
                          uploadDetails.totalChunks
                            ? ` · Chunk ${uploadDetails.currentChunk} of ${uploadDetails.totalChunks}`
                            : ''}
                        </>
                      ) : (
                        <>
                          <RollingNumber value={indexedCount} ariaLive="polite" /> of{' '}
                          <RollingNumber value={totalPages} ariaLive="off" />{' '}
                          {totalPages === 1 ? 'page' : 'pages'} searchable
                          {bucketCounts.pending > 0 && !isBypassed ? (
                            <>
                              {' · '}
                              <RollingNumber value={bucketCounts.pending} ariaLive="off" /> remaining
                            </>
                          ) : null}
                        </>
                      )}
                    </span>

                    {uploadDetails?.speedMBps && uploadDetails.speedMBps > 0 ? (
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                        <RollingNumber value={uploadDetails.speedMBps} suffix=" MB/s" ariaLive="off" />
                      </span>
                    ) : null}
                  </div>

                  {/* Click-to-filter Breakdown Legend */}
                  {!isUploadingState && totalPages > 0 && (
                    <div className="idx-legend-row">
                      <button
                        type="button"
                        className={`idx-legend-btn${
                          effectiveFilter === 'native' ? ' idx-legend-btn--active-native' : ''
                        }`}
                        onClick={() => handleFilterChange('native')}
                        aria-pressed={effectiveFilter === 'native'}
                      >
                        <span
                          className="idx-legend-dot"
                          style={{ backgroundColor: 'var(--tier-1-native)' }}
                          aria-hidden="true"
                        />
                        <span>Text layer</span>
                        <span className="idx-legend-count">
                          <RollingNumber value={bucketCounts.native} ariaLive="polite" />
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`idx-legend-btn${
                          effectiveFilter === 'ocr' ? ' idx-legend-btn--active-ocr' : ''
                        }`}
                        onClick={() => handleFilterChange('ocr')}
                        aria-pressed={effectiveFilter === 'ocr'}
                      >
                        <span
                          className="idx-legend-dot"
                          style={{ backgroundColor: 'var(--tier-2-ocr)' }}
                          aria-hidden="true"
                        />
                        <span>OCR</span>
                        <span className="idx-legend-count">
                          <RollingNumber value={bucketCounts.ocr} ariaLive="polite" />
                        </span>
                      </button>

                      {bucketCounts.pending > 0 && (
                        <button
                          type="button"
                          className={`idx-legend-btn${
                            effectiveFilter === 'pending' ? ' idx-legend-btn--active-pending' : ''
                          }`}
                          onClick={() => handleFilterChange('pending')}
                          aria-pressed={effectiveFilter === 'pending'}
                        >
                          <span
                            className="idx-legend-dot"
                            style={{ backgroundColor: 'var(--faint)' }}
                            aria-hidden="true"
                          />
                          <span>Pending</span>
                          <span className="idx-legend-count">
                            <RollingNumber value={bucketCounts.pending} ariaLive="polite" />
                          </span>
                        </button>
                      )}

                      {bucketCounts.warning > 0 && (
                        <button
                          type="button"
                          className={`idx-legend-btn${
                            effectiveFilter === 'warning' ? ' idx-legend-btn--active-warning' : ''
                          }`}
                          onClick={() => handleFilterChange('warning')}
                          aria-pressed={effectiveFilter === 'warning'}
                        >
                          <span
                            className="idx-legend-dot"
                            style={{ backgroundColor: '#D97706' }}
                            aria-hidden="true"
                          />
                          <span>Warnings</span>
                          <span className="idx-legend-count">
                            <RollingNumber value={bucketCounts.warning} ariaLive="polite" />
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Collapsible File Details Accordion (unified ui-accordion) */}
                {document && (
                  <div className="idx-card idx-card--delay-3 idx-accordion">
                    <Accordion
                      title="File details"
                      open={detailsOpen}
                      onToggle={() => setDetailsOpen((open) => !open)}
                      panelId="idx-file-details-panel"
                      triggerClassName="idx-accordion-trigger"
                    >
                      <div className="idx-accordion-content" style={{ opacity: 1, transform: 'none' }}>
                          {document.document_id && (
                            <div className="idx-detail-row">
                              <span className="idx-detail-label">Document ID</span>
                              <div className="idx-detail-value-group">
                                <span className="idx-detail-mono" title={document.document_id}>
                                  {document.document_id}
                                </span>
                                <SpringWidth contentKey={copiedField === 'id' ? 'copied' : 'copy'}>
                                  <button
                                    type="button"
                                    className={`idx-copy-btn${
                                      copiedField === 'id' ? ' idx-copy-btn--copied' : ''
                                    }`}
                                    onClick={() => handleCopy(document.document_id, 'id')}
                                    aria-label={
                                      copiedField === 'id' ? 'Document ID copied' : 'Copy document ID'
                                    }
                                  >
                                    {copiedField === 'id' ? (
                                      <Check size={11} className="motion-pop-check" aria-hidden="true" />
                                    ) : (
                                      <Copy size={11} aria-hidden="true" />
                                    )}
                                    <span>{copiedField === 'id' ? 'Copied' : 'Copy'}</span>
                                  </button>
                                </SpringWidth>
                              </div>
                            </div>
                          )}

                          {document.sha256 && (
                            <div className="idx-detail-row">
                              <span className="idx-detail-label">SHA-256</span>
                              <div className="idx-detail-value-group">
                                <span className="idx-detail-mono" title={document.sha256}>
                                  {document.sha256}
                                </span>
                                <SpringWidth contentKey={copiedField === 'sha256' ? 'copied' : 'copy'}>
                                  <button
                                    type="button"
                                    className={`idx-copy-btn${
                                      copiedField === 'sha256' ? ' idx-copy-btn--copied' : ''
                                    }`}
                                    onClick={() => handleCopy(document.sha256, 'sha256')}
                                    aria-label={
                                      copiedField === 'sha256'
                                        ? 'SHA-256 copied'
                                        : 'Copy SHA-256 checksum'
                                    }
                                  >
                                    {copiedField === 'sha256' ? (
                                      <Check size={11} className="motion-pop-check" aria-hidden="true" />
                                    ) : (
                                      <Copy size={11} aria-hidden="true" />
                                    )}
                                    <span>{copiedField === 'sha256' ? 'Copied' : 'Copy'}</span>
                                  </button>
                                </SpringWidth>
                              </div>
                            </div>
                          )}

                          <div className="idx-detail-row">
                            <span className="idx-detail-label">Pipeline state</span>
                            <span className="idx-detail-mono">{document.status || 'UNKNOWN'}</span>
                          </div>

                          {formattedFileSize && (
                            <div className="idx-detail-row">
                              <span className="idx-detail-label">File size</span>
                              <span className="idx-detail-mono">{formattedFileSize}</span>
                            </div>
                          )}
                        </div>
                    </Accordion>
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: Dedicated Page Browser with own scroll region */}
              {totalPages > 0 && (
                <div className="idx-col-right">
                  <div className="idx-card idx-card--delay-2 idx-pagemap-card">
                    <div className="idx-pagemap-head">
                      <div className="idx-pagemap-title-row">
                        <span className="idx-pagemap-title">Pages</span>
                        <span className="idx-pagemap-subtitle">
                          {filteredEntries.length === totalPages
                            ? `${totalPages} total`
                            : `${filteredEntries.length} of ${totalPages}`}
                        </span>
                      </div>

                      {totalPages > 12 && (
                        <form className="idx-jump-form" onSubmit={handleJumpSubmit}>
                          <input
                            type="number"
                            min={1}
                            max={totalPages}
                            value={jumpValue}
                            onChange={(e) => setJumpValue(e.target.value)}
                            placeholder="Page #"
                            aria-label="Jump to page number"
                            className="idx-jump-input"
                          />
                          <button
                            type="submit"
                            className="idx-jump-btn"
                            disabled={
                              !jumpValue.trim() ||
                              Number(jumpValue) < 1 ||
                              Number(jumpValue) > totalPages
                            }
                          >
                            Go
                          </button>
                        </form>
                      )}
                    </div>

                    <div className="idx-pagemap-toolbar">
                      <div
                        ref={filterBarRef}
                        className="idx-filter-bar"
                        role="tablist"
                        aria-label="Filter pages by indexing status"
                      >
                        <SlidingPill
                          containerRef={filterBarRef}
                          activeKey={`${effectiveFilter}-${filterOptions.length}`}
                          variant="fast"
                          borderRadius="var(--radius-xs)"
                        />
                        {filterOptions.map((opt, idx) => {
                          const isSelected = effectiveFilter === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              tabIndex={isSelected ? 0 : -1}
                              data-sliding-active={isSelected ? 'true' : undefined}
                              className="idx-filter-tab"
                              onClick={() => {
                                setActiveFilter(opt.key);
                                setFilterAnimKey((k) => k + 1);
                                setHoveredPage(null);
                              }}
                              onKeyDown={(e) => {
                                const nextIdx = getNextRovingIndex(idx, e.key, filterOptions.length, 'horizontal');
                                if (nextIdx === null) return;
                                e.preventDefault();
                                const nextOpt = filterOptions[nextIdx];
                                setActiveFilter(nextOpt.key);
                                setFilterAnimKey((k) => k + 1);
                                setHoveredPage(null);
                                const buttons = filterBarRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                                buttons?.[nextIdx]?.focus();
                              }}
                            >
                              <span>{opt.label}</span>
                              <span className="idx-filter-count">{opt.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Pinned warning jump chips when warnings exist */}
                    {warningCount > 0 && (
                      <div className="idx-warning-banner">
                        <AlertTriangle
                          size={14}
                          color="var(--warning-text)"
                          style={{ marginTop: '2px', flexShrink: 0 }}
                          aria-hidden="true"
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="idx-warning-banner-title">
                            {warningCount === 1
                              ? '1 page needs review before export'
                              : `${warningCount} pages need review before export`}
                          </div>
                          <div className="idx-warning-banner-pages">
                            {visibleWarningPages.map((pNum) => (
                              <button
                                key={pNum}
                                type="button"
                                className="ui-chip ui-chip--sm idx-warning-jump-chip"
                                onClick={() => handleOpenPage(pNum)}
                                title={`Open page ${pNum}`}
                              >
                                p.{pNum}
                              </button>
                            ))}
                            {hiddenWarningCount > 0 && (
                              <button
                                type="button"
                                className="ui-chip ui-chip--sm idx-warning-jump-chip"
                                onClick={() => setShowAllWarnings(true)}
                              >
                                +{hiddenWarningCount} more
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Page range selector for large PDFs (>100 pages) */}
                    {showRanges && (
                      <nav className="idx-range-row" aria-label="Page range">
                        {Array.from({ length: totalRanges }).map((_, rIdx) => {
                          const startItem = filteredEntries[rIdx * PAGE_RANGE_SIZE];
                          const endItem =
                            filteredEntries[
                              Math.min(filteredEntries.length - 1, (rIdx + 1) * PAGE_RANGE_SIZE - 1)
                            ];
                          const label =
                            startItem && endItem
                              ? `${startItem.pageNumber}–${endItem.pageNumber}`
                              : `${rIdx * PAGE_RANGE_SIZE + 1}`;
                          const isCurrent = safeRangeIndex === rIdx;
                          return (
                            <button
                              key={rIdx}
                              type="button"
                              aria-current={isCurrent ? 'page' : undefined}
                              className={`ui-page-item idx-range-pill${
                                isCurrent ? ' idx-range-pill--active' : ''
                              }`}
                              onClick={() => {
                                setRangeIndex(rIdx);
                                setFilterAnimKey((k) => k + 1);
                                setHoveredPage(null);
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </nav>
                    )}

                    {/* Dedicated scrollable page grid */}
                    <div className="idx-page-scroll">
                      {visibleEntries.length > 0 ? (
                        <div
                          className="idx-page-grid"
                          key={`grid-${effectiveFilter}-${safeRangeIndex}-${filterAnimKey}`}
                        >
                          {visibleEntries.map((entry, idx) => {
                            const shouldAnimate = idx < 24;
                            const staggerMs = shouldAnimate ? idx * 10 : 0;
                            return (
                              <button
                                key={entry.pageNumber}
                                type="button"
                                className={`idx-page-chip idx-page-chip--${entry.bucket}${
                                  shouldAnimate ? ' idx-page-chip--animated' : ''
                                }`}
                                style={shouldAnimate ? { animationDelay: `${staggerMs}ms` } : undefined}
                                onClick={() => handleOpenPage(entry.pageNumber)}
                                onMouseEnter={() => handlePageHoverEnter(entry.pageNumber)}
                                onFocus={() => handlePageHoverEnter(entry.pageNumber)}
                                onMouseLeave={handlePageHoverLeave}
                                onBlur={handlePageHoverLeave}
                                aria-label={`Open page ${entry.pageNumber} (${entry.statusLabel}, ${entry.routeLabel})`}
                              >
                                <span>p.{entry.pageNumber}</span>
                                {entry.bucket === 'native' && <Check size={10} aria-hidden="true" />}
                                {entry.bucket === 'ocr' && <ScanText size={10} aria-hidden="true" />}
                                {entry.bucket === 'warning' && (
                                  <AlertTriangle size={10} aria-hidden="true" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="idx-page-empty">
                          <span>
                            {effectiveFilter === 'ocr'
                              ? 'No OCR pages. All indexed pages used their built-in text layer.'
                              : effectiveFilter === 'native'
                                ? 'No text-layer pages in this document.'
                                : 'No pages match this filter.'}
                          </span>
                          <button
                            type="button"
                            className="btn-ghost btn-press"
                            style={{ height: '28px', padding: '0 10px', fontSize: '12px' }}
                            onClick={() => {
                              setActiveFilter('all');
                              setFilterAnimKey((k) => k + 1);
                            }}
                          >
                            Show all pages
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Live Page Inspector Strip (fixed 2-row height, zero jitter) */}
                    <div className="idx-inspector" aria-live="polite">
                      {inspectedEntry ? (
                        <div key={`p-${inspectedEntry.pageNumber}`} className="idx-inspector-main">
                          <div className="idx-inspector-row-top">
                            <span className="idx-inspector-page">
                              Page {inspectedEntry.pageNumber}
                            </span>
                            <span
                              className={`idx-inspector-tag${
                                inspectedEntry.bucket !== 'pending'
                                  ? ` idx-inspector-tag--${inspectedEntry.bucket}`
                                  : ''
                              }`}
                            >
                              {inspectedEntry.statusLabel}
                            </span>
                            <span className="idx-inspector-route">
                              {inspectedEntry.routeLabel}
                            </span>
                          </div>
                          <div className="idx-inspector-row-bottom">
                            {inspectedEntry.record?.warning_details ? (
                              <span
                                className="idx-inspector-warning"
                                title={inspectedEntry.record.warning_details}
                              >
                                {inspectedEntry.record.warning_details}
                              </span>
                            ) : (
                              <>
                                {formatSheetSize(inspectedEntry.record) ? (
                                  <span style={{ fontFamily: 'var(--font-mono)' }}>
                                    {formatSheetSize(inspectedEntry.record)}
                                  </span>
                                ) : (
                                  <span>Size pending</span>
                                )}
                                {inspectedEntry.record?.rotation_degrees ? (
                                  <>
                                    <span className="idx-meta-sep" aria-hidden="true">·</span>
                                    <span>{inspectedEntry.record.rotation_degrees}° rotated</span>
                                  </>
                                ) : null}
                                {(inspectedEntry.record?.native_char_count ?? 0) > 0 ? (
                                  <>
                                    <span className="idx-meta-sep" aria-hidden="true">·</span>
                                    <span style={{ fontFamily: 'var(--font-mono)' }}>
                                      {inspectedEntry.record?.native_char_count?.toLocaleString()} chars
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="idx-meta-sep" aria-hidden="true">·</span>
                                    <span>Click to open</span>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div key="idle" className="idx-inspector-main">
                          <div className="idx-inspector-row-top">
                            <span className="idx-inspector-idle-title">Hover a page</span>
                          </div>
                          <div className="idx-inspector-idle-sub">
                            Shows type, size, and status. Click to open it.
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="idx-footer">
          <div className="idx-footer-left">
            {isBackgroundIndexing && (
              <SpringWidth contentKey={showConfirmCancel ? 'confirm' : 'idle'}>
                {!showConfirmCancel ? (
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(true)}
                    className="btn-secondary btn-press"
                    style={{
                      height: '34px',
                      padding: '0 12px',
                      fontSize: '12px',
                    }}
                    title="Stop background indexing"
                  >
                    <StopCircle size={14} aria-hidden="true" />
                    <span>Stop indexing</span>
                  </button>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={handleCancelIndexing}
                      className="btn-primary btn-press"
                      style={{
                        height: '34px',
                        padding: '0 12px',
                        fontSize: '12px',
                      }}
                    >
                      <StopCircle size={14} aria-hidden="true" />
                      <span>Confirm stop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="btn-ghost btn-press"
                      style={{
                        height: '34px',
                        padding: '0 10px',
                        fontSize: '12px',
                      }}
                    >
                      Keep running
                    </button>
                  </div>
                )}
              </SpringWidth>
            )}

            {!isBackgroundIndexing && isStopped && document && (
              <button
                type="button"
                onClick={startIndexingForDocument}
                className="btn-secondary btn-press"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                }}
              >
                <Play size={13} aria-hidden="true" />
                <span>Resume indexing</span>
              </button>
            )}

            {!isBackgroundIndexing && isBypassed && document && (
              <button
                type="button"
                onClick={startIndexingForDocument}
                className="btn-secondary btn-press"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                }}
              >
                <Zap size={13} aria-hidden="true" />
                <span>Index now</span>
              </button>
            )}
          </div>

          <div className="idx-footer-right">
            {isActive && <span className="idx-footer-hint">Runs in background</span>}
            <button
              type="button"
              onClick={closeModal}
              className="btn-primary btn-press"
              style={{
                height: '36px',
                padding: '0 18px',
                fontSize: '13px',
              }}
            >
              <span>{isActive ? 'Back to viewer' : 'Done'}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
