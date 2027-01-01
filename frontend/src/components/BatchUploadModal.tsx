'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkstationStore, type BatchUploadItem } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { formatBytes } from '../lib/format';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { getNextRovingIndex } from './ui/helpers';
import { RollingNumber } from './RollingNumber';
import { SlidingPill } from './SlidingIndicator';
import { SpringWidth } from './SpringWidth';
import { prefersReducedMotion } from '../lib/motion';
import {
  X,
  AlertTriangle,
  StopCircle,
  Clock,
  SkipForward,
  Eye,
  Plus,
  ShieldCheck,
  ChevronRight,
  Ban,
} from 'lucide-react';
import { LiquidPillLoader } from './ui/CreativeLoaders';

type BatchFilter = 'all' | 'active' | 'ready' | 'queued' | 'skipped' | 'failed';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatStageLabel(stage: string, status: BatchUploadItem['status'], speedMBps?: number): string {
  const raw = (stage || '').trim();
  const upper = raw.toUpperCase();

  if (status === 'completed') return 'Ready';
  if (status === 'pending') return 'Waiting in queue';
  if (status === 'cancelled') {
    if (upper.includes('STOP')) return 'Stopped';
    return 'Skipped';
  }
  if (status === 'error') return 'Failed';

  const pagesMatch = raw.match(/INDEXING\s+PAGES\s*\((\d+)\s*\/\s*(\d+|\?)\)/i);
  if (pagesMatch) {
    return `Indexing page ${pagesMatch[1]} of ${pagesMatch[2]}`;
  }

  const chunkMatch = raw.match(/UPLOADING\s+CHUNK\s*(\d+)\s*\/\s*(\d+)/i);
  if (chunkMatch) {
    const base = `Uploading part ${chunkMatch[1]} of ${chunkMatch[2]}`;
    return speedMBps && speedMBps > 0 ? `${base} · ${speedMBps} MB/s` : base;
  }

  if (upper === 'TRANSMITTING' || upper.startsWith('UPLOADING') || upper.includes('INITIAT')) {
    return speedMBps && speedMBps > 0 ? `Uploading · ${speedMBps} MB/s` : 'Uploading';
  }

  if (upper.includes('INVENTORY') || upper.includes('VALIDAT')) {
    return 'Scanning pages';
  }

  if (upper.includes('ASSEMBLING') || upper.includes('VERIFYING')) {
    return 'Checking file';
  }

  if (upper.includes('INDEXING')) {
    return 'Indexing pages';
  }

  return raw || 'Processing';
}

function getBucket(item: BatchUploadItem): Exclude<BatchFilter, 'all'> {
  if (item.status === 'uploading' || item.status === 'processing') return 'active';
  if (item.status === 'completed') return 'ready';
  if (item.status === 'pending') return 'queued';
  if (item.status === 'error') return 'failed';
  return 'skipped';
}

export const BatchUploadModal: React.FC = () => {
  const {
    batchModalOpen,
    setBatchModal,
    batchUploadState,
    cancelBatchItem,
    cancelBatchUpload,
    clearBatchUploadState,
    loadDocumentById,
    batchUploadFiles,
  } = useWorkstationStore(
    useShallow((s) => ({
      batchModalOpen: s.batchModalOpen,
    setBatchModal: s.setBatchModal,
    batchUploadState: s.batchUploadState,
    cancelBatchItem: s.cancelBatchItem,
    cancelBatchUpload: s.cancelBatchUpload,
    clearBatchUploadState: s.clearBatchUploadState,
    loadDocumentById: s.loadDocumentById,
    batchUploadFiles: s.batchUploadFiles,
    }))
  );

  const batchStartedAt = batchUploadState?.startedAt ?? 0;
  const [filterState, setFilterState] = useState<{ batchId: number; value: BatchFilter }>({
    batchId: batchStartedAt,
    value: 'all',
  });
  const [confirmState, setConfirmState] = useState<{ batchId: number; open: boolean }>({
    batchId: batchStartedAt,
    open: false,
  });
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState('');

  const activeFilter: BatchFilter = filterState.batchId === batchStartedAt ? filterState.value : 'all';
  const confirmStopAll = confirmState.batchId === batchStartedAt ? confirmState.open : false;
  const setActiveFilter = (value: BatchFilter) => setFilterState({ batchId: batchStartedAt, value });
  const setConfirmStopAll = (open: boolean) => setConfirmState({ batchId: batchStartedAt, open });

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const addMoreInputRef = useRef<HTMLInputElement>(null);
  const filterBarRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const lastActiveIdRef = useRef<string | null>(null);
  const prevSettledRef = useRef<{ ready: number; skipped: number; failed: number; isActive: boolean }>({
    ready: 0,
    skipped: 0,
    failed: 0,
    isActive: false,
  });

  const { shouldRender, isExiting } = useModalPresence(batchModalOpen);
  useModalFocusTrap(batchModalOpen, dialogRef, { autoFocus: false });
  const isActive = Boolean(batchUploadState?.isActive);
  const showConfirmStop = confirmStopAll && batchModalOpen && isActive;

  // Tick elapsed clock once per second only while modal is open and batch is running
  useEffect(() => {
    if (!batchModalOpen || !isActive) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [batchModalOpen, isActive]);

  // Focus management on open/close
  useEffect(() => {
    if (!batchModalOpen) return;
    previousFocusRef.current = window.document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(t);
      previousFocusRef.current?.focus?.();
    };
  }, [batchModalOpen]);

  // Escape backs out of inline confirm first, then closes dialog; trap Tab focus inside dialog
  useEffect(() => {
    if (!batchModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showConfirmStop) {
          setConfirmState({ batchId: batchStartedAt, open: false });
        } else {
          setBatchModal(false);
        }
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
      const current = window.document.activeElement;

      if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => window.document.removeEventListener('keydown', handleKeyDown, true);
  }, [batchModalOpen, showConfirmStop, batchStartedAt, setBatchModal]);

  // Reset last-scrolled active item whenever a brand new batch starts
  useEffect(() => {
    lastActiveIdRef.current = null;
  }, [batchStartedAt]);

  // Compute counts & filter tabs
  const stats = useMemo(() => {
    const items = batchUploadState?.items ?? [];
    const counts = {
      all: items.length,
      active: 0,
      ready: 0,
      queued: 0,
      skipped: 0,
      failed: 0,
    };
    let activeItem: BatchUploadItem | null = null;
    for (const item of items) {
      const b = getBucket(item);
      counts[b] += 1;
      if (b === 'active' && !activeItem) {
        activeItem = item;
      }
    }
    return { counts, activeItem };
  }, [batchUploadState?.items]);

  // Single atomic screen-reader announcement on meaningful milestones
  useEffect(() => {
    if (!batchUploadState) return;
    const prev = prevSettledRef.current;
    const nextReady = stats.counts.ready;
    const nextSkipped = stats.counts.skipped;
    const nextFailed = stats.counts.failed;

    if (prev.isActive && !batchUploadState.isActive) {
      const parts: string[] = [];
      if (nextReady > 0) parts.push(`${nextReady} ready`);
      if (nextSkipped > 0) parts.push(`${nextSkipped} skipped`);
      if (nextFailed > 0) parts.push(`${nextFailed} failed`);
      setAnnouncement(`Batch finished. ${parts.join(', ')}.`);
    } else if (nextSkipped > prev.skipped) {
      setAnnouncement(`File skipped. ${nextSkipped} skipped so far.`);
    } else if (nextFailed > prev.failed) {
      setAnnouncement(`A file failed. ${nextFailed} failed so far.`);
    }

    prevSettledRef.current = {
      ready: nextReady,
      skipped: nextSkipped,
      failed: nextFailed,
      isActive: batchUploadState.isActive,
    };
  }, [batchUploadState, stats.counts.ready, stats.counts.skipped, stats.counts.failed]);

  // Keep the newly active row comfortably in view without yanking if user is browsing a specific filter
  const activeItemId = stats.activeItem?.id ?? null;
  useEffect(() => {
    if (!batchModalOpen || !activeItemId || activeItemId === lastActiveIdRef.current) return;
    if (activeFilter !== 'all' && activeFilter !== 'active') return;
    lastActiveIdRef.current = activeItemId;

    const container = listRef.current;
    if (!container) return;
    const rowEl = container.querySelector<HTMLElement>(`[data-batch-item-id="${CSS.escape(activeItemId)}"]`);
    if (!rowEl) return;

    const prefersReduced = prefersReducedMotion();
    rowEl.scrollIntoView({ block: 'nearest', behavior: prefersReduced ? 'auto' : 'smooth' });
  }, [batchModalOpen, activeItemId, activeFilter]);

  const filterTabs = useMemo(() => {
    const tabs: { key: BatchFilter; label: string; count: number; dotColor?: string }[] = [
      { key: 'all', label: 'All', count: stats.counts.all },
    ];
    if (stats.counts.active > 0) {
      tabs.push({ key: 'active', label: 'Active', count: stats.counts.active, dotColor: 'var(--primary)' });
    }
    if (stats.counts.ready > 0) {
      tabs.push({ key: 'ready', label: 'Ready', count: stats.counts.ready, dotColor: 'var(--status-success)' });
    }
    if (stats.counts.queued > 0) {
      tabs.push({ key: 'queued', label: 'Queued', count: stats.counts.queued, dotColor: 'var(--faint)' });
    }
    if (stats.counts.skipped > 0) {
      tabs.push({ key: 'skipped', label: 'Skipped', count: stats.counts.skipped, dotColor: '#9E9EA8' });
    }
    if (stats.counts.failed > 0) {
      tabs.push({ key: 'failed', label: 'Failed', count: stats.counts.failed, dotColor: 'var(--status-warning)' });
    }
    return tabs;
  }, [stats.counts]);

  const effectiveFilter: BatchFilter = filterTabs.some((t) => t.key === activeFilter)
    ? activeFilter
    : 'all';

  const visibleItems = useMemo(() => {
    const items = batchUploadState?.items ?? [];
    if (effectiveFilter === 'all') return items;
    return items.filter((item) => getBucket(item) === effectiveFilter);
  }, [batchUploadState?.items, effectiveFilter]);

  // Stacked GPU-composited rail segments (fractions of total item count or byte share)
  const railSegments = useMemo(() => {
    const items = batchUploadState?.items ?? [];
    const totalBytes = items.reduce((acc, it) => acc + Math.max(1, it.size || 0), 0);
    if (totalBytes <= 0 || items.length === 0) {
      return { ready: 0, active: 0, failed: 0, skipped: 0 };
    }

    let readyBytes = 0;
    let activeBytes = 0;
    let failedBytes = 0;
    let skippedBytes = 0;

    for (const item of items) {
      const w = Math.max(1, item.size || 0);
      if (item.status === 'completed') {
        readyBytes += w;
      } else if (item.status === 'error') {
        failedBytes += w;
      } else if (item.status === 'cancelled') {
        skippedBytes += w;
      } else if (item.status === 'uploading' || item.status === 'processing') {
        activeBytes += w * Math.max(0, Math.min(1, item.progressPercent / 100));
      }
    }

    return {
      ready: readyBytes / totalBytes,
      active: activeBytes / totalBytes,
      failed: failedBytes / totalBytes,
      skipped: skippedBytes / totalBytes,
    };
  }, [batchUploadState?.items]);

  if (!shouldRender || !batchUploadState) return null;

  const { counts, activeItem } = stats;
  const overallPercent = Math.min(100, Math.max(0, Math.round(batchUploadState.overallPercent)));
  const settledCount = counts.ready + counts.skipped + counts.failed;
  const isCleanComplete =
    !batchUploadState.isActive && counts.failed === 0 && counts.skipped === 0 && counts.ready > 0;
  const hasIssues = !batchUploadState.isActive && counts.failed > 0;
  const isAllSkipped =
    !batchUploadState.isActive && counts.ready === 0 && counts.failed === 0 && counts.skipped > 0;

  const headerTone = batchUploadState.isActive
    ? 'active'
    : isCleanComplete
      ? 'success'
      : hasIssues
        ? 'warning'
        : 'neutral';

  const headerTitle = batchUploadState.isActive
    ? 'Adding PDFs'
    : isCleanComplete
      ? counts.ready === 1
        ? '1 PDF ready'
        : `All ${counts.ready} PDFs ready`
      : isAllSkipped
        ? 'Batch stopped'
        : 'Batch finished';

  const elapsedMs = Math.max(
    0,
    (batchUploadState.finishedAt ?? nowTick) - batchUploadState.startedAt
  );

  const headerSubtitleText = (() => {
    const sizeSummary = `${formatBytes(batchUploadState.uploadedBytes)} of ${formatBytes(batchUploadState.totalBytes)}`;
    const speedVal = activeItem?.speedMBps ?? batchUploadState.speedMBps;
    if (speedVal && speedVal > 0) {
      return `${sizeSummary} · ${speedVal} MB/s`;
    }
    if (counts.queued > 0) {
      return `${sizeSummary} · ${counts.queued} waiting after this`;
    }
    return `${sizeSummary} · Last file in queue`;
  })();

  const handleClose = () => {
    setConfirmStopAll(false);
    setBatchModal(false);
  };

  const handleAddMoreFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleOpenDocument = (docId: string) => {
    loadDocumentById(docId);
    handleClose();
  };

  const handleSkipItem = (itemId: string) => {
    cancelBatchItem(itemId);
  };

  const handleConfirmStopAll = () => {
    cancelBatchUpload();
    setConfirmStopAll(false);
  };

  const readyPctOffset = 0;
  const activePctOffset = railSegments.ready * 100;
  const failedPctOffset = (railSegments.ready + railSegments.active) * 100;
  const skippedPctOffset = (railSegments.ready + railSegments.active + railSegments.failed) * 100;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      style={{ zIndex: 1100 }}
    >
      <input
        ref={addMoreInputRef}
        type="file"
        accept=".pdf"
        multiple
        style={{ display: 'none' }}
        onChange={handleAddMoreFiles}
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-modal-title"
        className={`modal-surface batch-dialog${isExiting ? ' modal-surface--exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Single atomic live region for meaningful state milestones */}
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>

        {/* 1. HEADER */}
        <div className="batch-header">
          <div className="batch-header-left">
            <div className={`batch-header-icon batch-header-icon--${headerTone}`} aria-hidden="true">
              {batchUploadState.isActive ? (
                <LiquidPillLoader size="sm" style={{ color: 'currentColor' }} />
              ) : isCleanComplete ? (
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
              ) : hasIssues ? (
                <AlertTriangle size={18} />
              ) : (
                <Ban size={17} />
              )}
            </div>

            <div className="batch-title-block">
              <div className="batch-title-row">
                <h2 id="batch-modal-title" className="batch-title">
                  {headerTitle}
                </h2>
                {batchUploadState.isActive && (
                  <span className="batch-step-pill">
                    <RollingNumber value={Math.min(batchUploadState.total, settledCount + 1)} ariaLive="off" />
                    {' of '}
                    <RollingNumber value={batchUploadState.total} ariaLive="off" />
                  </span>
                )}
              </div>

              <p className="batch-subtitle">
                {batchUploadState.isActive ? (
                  <span>{headerSubtitleText}</span>
                ) : isCleanComplete ? (
                  <span>Ready to search and add to your pack.</span>
                ) : (
                  <span>{batchUploadState.currentStage || 'Batch ended.'}</span>
                )}
              </p>
            </div>
          </div>

          <div className="batch-header-right">
            <div className={`batch-pct-badge batch-pct-badge--${headerTone === 'neutral' ? 'active' : headerTone}`}>
              <RollingNumber value={overallPercent} suffix="%" ariaLive="off" />
            </div>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={handleClose}
              className="ui-modal-close"
              aria-label="Close batch dialog"
              title={
                batchUploadState.isActive
                  ? 'Close (Esc) — uploads keep running in the background'
                  : 'Close (Esc)'
              }
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* 2. STACKED GPU-COMPOSITED LIQUID PROGRESS RAIL */}
        <div
          role="progressbar"
          aria-label="Batch progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={overallPercent}
          className={`batch-rail${batchUploadState.isActive ? ' batch-rail--live' : ''}`}
        >
          <div
            className="batch-rail-seg batch-rail-seg--ready"
            style={{ transform: `translate3d(${readyPctOffset}%, 0, 0) scaleX(${railSegments.ready})` }}
          />
          <div
            className="batch-rail-seg batch-rail-seg--active"
            style={{ transform: `translate3d(${activePctOffset}%, 0, 0) scaleX(${railSegments.active})` }}
          />
          <div
            className="batch-rail-seg batch-rail-seg--failed"
            style={{ transform: `translate3d(${failedPctOffset}%, 0, 0) scaleX(${railSegments.failed})` }}
          />
          <div
            className="batch-rail-seg batch-rail-seg--skipped"
            style={{ transform: `translate3d(${skippedPctOffset}%, 0, 0) scaleX(${railSegments.skipped})` }}
          />
        </div>

        {/* 3. FILTER & STATUS TOOLBAR */}
        <div className="batch-toolbar">
          <div ref={filterBarRef} className="batch-filter-bar" role="tablist" aria-label="Filter batch files">
            <SlidingPill
              containerRef={filterBarRef}
              activeKey={`${effectiveFilter}-${filterTabs.length}`}
              variant="default"
              borderRadius="var(--radius-xs)"
            />
            {filterTabs.map((tab, idx) => {
              const isSelected = tab.key === effectiveFilter;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-sliding-active={isSelected ? 'true' : undefined}
                  onClick={() => setActiveFilter(tab.key)}
                  onKeyDown={(e) => {
                    const nextIdx = getNextRovingIndex(idx, e.key, filterTabs.length, 'horizontal');
                    if (nextIdx === null) return;
                    e.preventDefault();
                    const nextTab = filterTabs[nextIdx];
                    setActiveFilter(nextTab.key);
                    const buttons = filterBarRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                    buttons?.[nextIdx]?.focus();
                  }}
                  className="batch-filter-btn"
                >
                  {tab.dotColor && (
                    <span
                      className="batch-filter-dot"
                      style={{ backgroundColor: tab.dotColor }}
                      aria-hidden="true"
                    />
                  )}
                  <span>{tab.label}</span>
                  <span className="batch-filter-count">
                    <RollingNumber value={tab.count} ariaLive="off" />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="batch-toolbar-meta" title={batchUploadState.isActive ? 'Elapsed time' : 'Total time'}>
            <Clock size={12} aria-hidden="true" />
            <span>{formatDuration(elapsedMs)}</span>
          </div>
        </div>

        {/* 4. SCROLLABLE QUEUE */}
        <div ref={listRef} className="batch-list" role="list" aria-label="PDF files in batch">
          {visibleItems.length === 0 ? (
            <div className="batch-empty">
              <span>No files in this view.</span>
              <button
                type="button"
                onClick={() => setActiveFilter('all')}
                className="btn-ghost btn-press"
                style={{ fontSize: '12px', padding: '4px 10px' }}
              >
                Show all files
              </button>
            </div>
          ) : (
            visibleItems.map((item, idx) => {
              const isActiveItem = item.status === 'uploading' || item.status === 'processing';
              const isCompleted = item.status === 'completed';
              const isPending = item.status === 'pending';
              const isError = item.status === 'error';
              const isCancelled = item.status === 'cancelled';
              const roundedPct = Math.min(100, Math.max(0, Math.round(item.progressPercent)));
              const staggerMs = Math.min(idx, 10) * 45;
              const itemDurationMs =
                item.startedAt && item.finishedAt ? item.finishedAt - item.startedAt : null;

              const rowClasses = [
                'batch-row',
                'batch-row-enter',
                isActiveItem ? 'batch-row--active' : '',
                item.status === 'processing' ? 'batch-row--processing' : '',
                isError ? 'batch-row--error' : '',
                isCancelled ? 'batch-row--cancelled' : '',
              ]
                .filter(Boolean)
                .join(' ');

              const statusText = (() => {
                if (isError) return item.error ? item.error : 'Upload or indexing failed';
                if (isCompleted) {
                  const pageLabel = item.totalPages
                    ? `${item.totalPages} ${item.totalPages === 1 ? 'page' : 'pages'}`
                    : 'Indexed';
                  if (item.unindexedPagesCount && item.unindexedPagesCount > 0) {
                    const warnLabel =
                      item.unindexedPagesCount === 1
                        ? '1 warning'
                        : `${item.unindexedPagesCount} warnings`;
                    return `${pageLabel} · ${warnLabel}`;
                  }
                  return pageLabel;
                }
                return formatStageLabel(item.stage, item.status, item.speedMBps);
              })();

              return (
                <div
                  key={item.id}
                  role="listitem"
                  data-batch-item-id={item.id}
                  className={rowClasses}
                  style={{ animationDelay: `${staggerMs}ms` }}
                >
                  {/* Left: State icon + File name & status */}
                  <div className="batch-row-left">
                    <div
                      className={`batch-row-icon${isActiveItem || isCompleted ? ' batch-row-icon--wake' : ''}`}
                      aria-hidden="true"
                    >
                      {isCompleted && (
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 20 20"
                          fill="none"
                          className="indexing-success-tick"
                          style={{ color: 'var(--status-success)' }}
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
                      )}
                      {isActiveItem && (
                        <LiquidPillLoader size="xs" style={{ color: 'var(--primary)' }} />
                      )}
                      {isPending && <Clock size={15} strokeWidth={1.6} color="var(--faint)" />}
                      {isError && <AlertTriangle size={16} strokeWidth={1.8} color="var(--status-warning)" />}
                      {isCancelled && <SkipForward size={15} strokeWidth={1.7} color="var(--faint)" />}
                    </div>

                    <div className="batch-row-body">
                      <div className="batch-row-name-line">
                        <span className="batch-row-name" title={item.name}>
                          {item.name}
                        </span>
                        <span className="batch-row-size">{formatBytes(item.size)}</span>
                      </div>
                      <div
                        className={`batch-row-status batch-row-status--${
                          isActiveItem ? 'active' : item.status
                        }`}
                        title={isError && item.error ? item.error : undefined}
                      >
                        {isActiveItem && <span className="batch-row-phase-dot" aria-hidden="true" />}
                        <span>{statusText}</span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Contextual controls */}
                  <div className="batch-row-right">
                    {isActiveItem && (
                      <>
                        <div className="batch-row-progress">
                          <div className="batch-row-track" aria-hidden="true">
                            <div
                              className="batch-row-fill"
                              style={{ transform: `scaleX(${Math.max(0.02, roundedPct / 100)})` }}
                            />
                          </div>
                          <span className="batch-row-pct">
                            <RollingNumber value={roundedPct} suffix="%" ariaLive="off" />
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSkipItem(item.id)}
                          className="batch-skip-btn"
                          aria-label={`Skip ${item.name} and start next file`}
                          title="Cancel this file and move to the next one"
                        >
                          <SkipForward size={16} aria-hidden="true" />
                          <span>Skip</span>
                        </button>
                      </>
                    )}

                    {isPending && (
                      <>
                        <span className="ui-chip ui-chip--sm batch-status-chip batch-status-chip--queued">Queued</span>
                        <button
                          type="button"
                          onClick={() => handleSkipItem(item.id)}
                          className="batch-remove-btn"
                          aria-label={`Remove ${item.name} from queue`}
                          title="Skip this file"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </>
                    )}

                    {isCompleted && (
                      <>
                        {itemDurationMs !== null && itemDurationMs >= 1000 && (
                          <span className="batch-row-duration">{formatDuration(itemDurationMs)}</span>
                        )}
                        {item.documentId && (
                          <button
                            type="button"
                            onClick={() => handleOpenDocument(item.documentId!)}
                            className="batch-open-btn"
                            title={`Open ${item.name}`}
                          >
                            <Eye size={16} aria-hidden="true" />
                            <span>Open</span>
                          </button>
                        )}
                      </>
                    )}

                    {isError && (
                      <span className="ui-chip ui-chip--sm batch-status-chip batch-status-chip--failed">Failed</span>
                    )}

                    {isCancelled && (
                      <span className="ui-chip ui-chip--sm batch-status-chip batch-status-chip--skipped">
                        {item.stage === 'Stopped' ? 'Stopped' : 'Skipped'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 5. FOOTER */}
        <div className="batch-footer">
          <div className="batch-footer-left">
            <ShieldCheck size={14} color="var(--muted)" aria-hidden="true" />
            <span className="batch-footer-note">
              {batchUploadState.isActive
                ? 'Uploading to server · close anytime to keep running'
                : 'Stored and processed on the PDFpack server'}
            </span>
          </div>

          <div className="batch-footer-right">
            <button
              type="button"
              onClick={() => addMoreInputRef.current?.click()}
              className="btn-secondary btn-press"
              style={{
                height: '34px',
                padding: '0 12px',
                fontSize: '12px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
              title={
                batchUploadState.isActive
                  ? 'Add more PDFs to the running queue'
                  : 'Add more PDFs'
              }
            >
              <Plus size={16} aria-hidden="true" />
              <span>Add PDFs</span>
            </button>

            {batchUploadState.isActive ? (
              <SpringWidth contentKey={showConfirmStop ? 'confirm' : 'idle'}>
                {!showConfirmStop ? (
                  <button
                    type="button"
                    onClick={() => setConfirmStopAll(true)}
                    className="btn-secondary btn-press"
                    style={{
                      height: '34px',
                      padding: '0 13px',
                      fontSize: '12px',
                      gap: '6px',
                    }}
                    title="Stop the current file and remaining queue"
                  >
                    <StopCircle size={16} aria-hidden="true" />
                    <span>Cancel all</span>
                  </button>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={handleConfirmStopAll}
                      className="btn-primary btn-press"
                      style={{
                        height: '34px',
                        padding: '0 12px',
                        fontSize: '12px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <StopCircle size={16} aria-hidden="true" />
                      <span>Confirm stop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmStopAll(false)}
                      className="btn-ghost btn-press"
                      style={{
                        height: '34px',
                        padding: '0 10px',
                        fontSize: '12px',
                      }}
                    >
                      Keep going
                    </button>
                  </div>
                )}
              </SpringWidth>
            ) : (
              <button
                type="button"
                onClick={clearBatchUploadState}
                className="btn-primary btn-press"
                style={{
                  height: '34px',
                  padding: '0 16px',
                  fontSize: '13px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span>Done</span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
