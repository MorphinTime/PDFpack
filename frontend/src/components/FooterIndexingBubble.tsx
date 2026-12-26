'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Loader2,
  Play,
  StopCircle,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { DocumentMeta } from '../types';
import type { BatchUploadState } from '../store/useWorkstationStore';
import {
  formatIndexingStage,
  getDocumentPageCounts,
  type DocumentHealthState,
} from '../lib/indexingStatus';
import { isConfirmDialogOpen } from './ConfirmModal';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import { formatBytes } from '../lib/format';

interface FooterIndexingBubbleProps {
  isOpen: boolean;
  isJustCompleted: boolean;
  health: DocumentHealthState;
  document: DocumentMeta | null;
  uploadProgress: number;
  uploadStage: string;
  speedMBps?: number;
  batchUploadState: BatchUploadState | null;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: (restoreFocus?: boolean) => void;
  onOpenDetails: () => void;
  onOpenWarnings: () => void;
  onStartIndexing: () => void;
  onCancelIndexing: () => Promise<void>;
  onOpenBatchModal: () => void;
  onCancelBatch: () => void;
  onClearBatch: () => void;
  onOpenBatchDocument: (docId: string) => void;
  onInteractionChange: (interacting: boolean) => void;
}

export const FooterIndexingBubble: React.FC<FooterIndexingBubbleProps> = ({
  isOpen,
  isJustCompleted,
  health,
  document,
  uploadProgress,
  uploadStage,
  speedMBps,
  batchUploadState,
  anchorRef,
  onClose,
  onOpenDetails,
  onOpenWarnings,
  onStartIndexing,
  onCancelIndexing,
  onOpenBatchModal,
  onCancelBatch,
  onClearBatch,
  onOpenBatchDocument,
  onInteractionChange,
}) => {
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmBatchStop, setConfirmBatchStop] = useState(false);
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [coords, setCoords] = useState<{ left: number; bottom: number; caretLeft: number }>({
    left: 20,
    bottom: 48,
    caretLeft: 24,
  });
  const { shouldRender, isExiting } = useModalPresence(isOpen, 155);
  const showConfirmStop = confirmStop && isOpen && health === 'indexing';
  const showConfirmBatchStop = confirmBatchStop && isOpen && Boolean(batchUploadState?.isActive);

  const handleClose = (restoreFocus = false) => {
    setConfirmStop(false);
    setConfirmBatchStop(false);
    onClose(restoreFocus);
  };

  // Position bubble in viewport coordinates above the footer pill (escaped from any stacking context)
  useEffect(() => {
    if (!shouldRender) return;

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const bubbleWidth = Math.min(360, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - bubbleWidth - 12));
      // Clear the 36px footer top hairline/progress rail by ~2px beneath the rotated caret tip
      const bottom = Math.max(48, window.innerHeight - rect.top + 16);
      const anchorCenter = rect.left + rect.width / 2;
      const caretLeft = Math.max(16, Math.min(anchorCenter - left - 5, bubbleWidth - 26));
      setCoords({ left, bottom, caretLeft });
    };

    const rafId = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    const observer =
      typeof ResizeObserver !== 'undefined' && anchorRef.current
        ? new ResizeObserver(updatePosition)
        : null;
    if (observer && anchorRef.current) {
      observer.observe(anchorRef.current);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      observer?.disconnect();
    };
  }, [
    shouldRender,
    anchorRef,
    health,
    uploadProgress,
    batchUploadState?.isActive,
    batchUploadState?.overallPercent,
    batchUploadState?.items.length,
    queueExpanded,
  ]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (bubbleRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      if (isConfirmDialogOpen()) return;
      setConfirmStop(false);
      setConfirmBatchStop(false);
      onClose(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isConfirmDialogOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        setConfirmStop(false);
        setConfirmBatchStop(false);
        onClose(true);
      }
    };

    window.document.addEventListener('mousedown', handleMouseDown);
    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.document.removeEventListener('mousedown', handleMouseDown);
      window.document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, anchorRef, onClose]);

  if (!shouldRender || typeof window === 'undefined') return null;

  const { totalPages, indexedCount, warningCount, nativeCount, ocrCount } =
    getDocumentPageCounts(document);
  const clampedProgress = Math.min(100, Math.max(0, Math.round(uploadProgress)));
  const readableStage = formatIndexingStage(uploadStage, indexedCount, totalPages);

  const hasBatch = Boolean(batchUploadState);
  const isBatchActive = Boolean(batchUploadState?.isActive);
  const batchPrimary = Boolean(batchUploadState && (isBatchActive || health === 'empty'));
  const batchPct = batchUploadState
    ? Math.min(100, Math.max(0, Math.round(batchUploadState.overallPercent)))
    : 0;
  const batchCancelledCount = batchUploadState
    ? batchUploadState.items.filter((i) => i.status === 'cancelled').length
    : 0;

  const batchTitle = (() => {
    if (!batchUploadState) return '';
    if (isBatchActive) {
      return `Uploading batch (${batchUploadState.current} of ${batchUploadState.total})`;
    }
    if (batchUploadState.failedCount > 0) {
      return batchUploadState.failedCount === 1
        ? '1 file failed'
        : `${batchUploadState.failedCount} files failed`;
    }
    return 'Batch complete';
  })();

  const isAmber =
    health === 'uploading' ||
    health === 'indexing' ||
    health === 'stopped' ||
    health === 'bypassed' ||
    health === 'warnings';
  const isGreen = health === 'indexed';

  const title = (() => {
    switch (health) {
      case 'uploading':
        return 'Uploading PDF';
      case 'indexing':
        return 'Indexing pages';
      case 'stopped':
        return 'Indexing stopped';
      case 'bypassed':
        return 'Not indexed yet';
      case 'warnings':
        return warningCount === 1 ? '1 page unindexed' : `${warningCount} pages unindexed`;
      case 'indexed':
      default:
        return isJustCompleted ? 'Indexing complete' : 'Indexed and ready';
    }
  })();

  const subtitle: React.ReactNode = (() => {
    switch (health) {
      case 'uploading':
        return 'You can browse pages as soon as the file loads.';
      case 'indexing':
        return (
          <>
            <RollingNumber value={indexedCount} ariaLive="polite" /> of{' '}
            {totalPages > 0 ? <RollingNumber value={totalPages} ariaLive="off" /> : '?'} pages searchable
          </>
        );
      case 'stopped':
        return (
          <>
            <RollingNumber value={indexedCount} ariaLive="polite" /> of{' '}
            {totalPages > 0 ? <RollingNumber value={totalPages} ariaLive="off" /> : '?'} pages indexed before pause.
          </>
        );
      case 'bypassed':
        return 'Opened without OCR. Index it when you need search.';
      case 'warnings':
        return 'Export is paused until you review or override these pages.';
      case 'indexed':
      default:
        return totalPages === 1 ? (
          '1 page is ready to search.'
        ) : (
          <>
            All <RollingNumber value={totalPages} ariaLive="polite" /> pages are ready to search.
          </>
        );
    }
  })();

  const handleConfirmStop = async () => {
    await onCancelIndexing();
    setConfirmStop(false);
  };

  const handleConfirmBatchStop = () => {
    onCancelBatch();
    setConfirmBatchStop(false);
  };

  const renderBatchQueue = () => {
    if (!batchUploadState || !queueExpanded) return null;
    return (
      <div className="footer-bubble-queue" role="list" aria-label="Batch upload queue">
        {batchUploadState.items.map((item) => {
          const isActiveItem = item.status === 'uploading' || item.status === 'processing';
          return (
            <div
              key={item.id}
              role="listitem"
              className={`footer-bubble-queue-item${isActiveItem ? ' footer-bubble-queue-item--active' : ''}`}
            >
              <span
                className={`footer-bubble-queue-icon footer-bubble-queue-icon--${item.status}`}
                aria-hidden="true"
              >
                {item.status === 'completed' && <CheckCircle2 size={13} strokeWidth={1.75} />}
                {(item.status === 'uploading' || item.status === 'processing') && (
                  <Loader2 size={13} strokeWidth={1.75} className="spin-slow" />
                )}
                {item.status === 'pending' && <Clock size={12} />}
                {item.status === 'error' && <AlertTriangle size={12} />}
                {item.status === 'cancelled' && <XCircle size={12} />}
              </span>

              <div className="footer-bubble-queue-main">
                <span
                  className={`footer-bubble-queue-name${item.status === 'error' ? ' footer-bubble-queue-name--error' : ''}`}
                  title={item.error ? `${item.name}: ${item.error}` : item.name}
                >
                  {item.name}
                </span>
                <span className="footer-bubble-queue-size">{formatBytes(item.size)}</span>
              </div>

              <div className="footer-bubble-queue-right">
                {isActiveItem && (
                  <span className="footer-bubble-pct">
                    <RollingNumber value={item.progressPercent} suffix="%" ariaLive="off" />
                  </span>
                )}
                {item.status === 'error' && (
                  <span className="footer-bubble-queue-tag footer-bubble-queue-tag--error">
                    Failed
                  </span>
                )}
                {item.status === 'completed' && item.documentId && (
                  <button
                    type="button"
                    className="footer-bubble-queue-open"
                    onClick={() => onOpenBatchDocument(item.documentId!)}
                    title={`Open ${item.name}`}
                  >
                    <Eye size={11} aria-hidden="true" />
                    <span>Open</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderBatchChips = () => {
    if (!batchUploadState) return null;
    const queuedCount = batchUploadState.items.filter((i) => i.status === 'pending').length;
    return (
      <div className="footer-bubble-counts">
        <span className="footer-bubble-chip footer-bubble-chip--success">
          <RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> ready
        </span>
        {queuedCount > 0 && (
          <span className="footer-bubble-chip footer-bubble-chip--neutral">
            <RollingNumber value={queuedCount} ariaLive="off" /> queued
          </span>
        )}
        {batchUploadState.failedCount > 0 && (
          <span className="footer-bubble-chip footer-bubble-chip--warning">
            <RollingNumber value={batchUploadState.failedCount} ariaLive="polite" /> failed
          </span>
        )}
        {batchCancelledCount > 0 && (
          <span className="footer-bubble-chip footer-bubble-chip--neutral">
            <RollingNumber value={batchCancelledCount} ariaLive="off" /> cancelled
          </span>
        )}
      </div>
    );
  };

  const renderBatchActions = () => {
    if (!batchUploadState) return null;
    return (
      <div className="footer-bubble-actions">
        <div className="footer-bubble-actions-left">
          {isBatchActive && !showConfirmBatchStop && (
            <button
              type="button"
              className="btn-secondary footer-bubble-btn"
              onClick={() => setConfirmBatchStop(true)}
            >
              <StopCircle size={13} aria-hidden="true" />
              <span>Stop</span>
            </button>
          )}

          {isBatchActive && showConfirmBatchStop && (
            <>
              <button
                type="button"
                className="btn-primary footer-bubble-btn"
                onClick={handleConfirmBatchStop}
              >
                <StopCircle size={13} aria-hidden="true" />
                <span>Confirm stop</span>
              </button>
              <button
                type="button"
                className="btn-ghost footer-bubble-btn"
                onClick={() => setConfirmBatchStop(false)}
              >
                Keep
              </button>
            </>
          )}

          {!isBatchActive && (
            <button
              type="button"
              className="btn-secondary footer-bubble-btn"
              onClick={onClearBatch}
            >
              Dismiss
            </button>
          )}

          {!showConfirmBatchStop && (
            <button
              type="button"
              className="btn-ghost footer-bubble-btn"
              onClick={() => setQueueExpanded((prev) => !prev)}
              aria-expanded={queueExpanded}
            >
              <span>Queue ({batchUploadState.items.length})</span>
              {queueExpanded ? (
                <ChevronUp size={12} aria-hidden="true" />
              ) : (
                <ChevronDown size={12} aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        <button
          type="button"
          className="btn-ghost footer-bubble-btn footer-bubble-btn--details"
          onClick={onOpenBatchModal}
        >
          <span>Open modal</span>
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    );
  };

  const showDocProgress =
    health === 'uploading' || health === 'indexing' || health === 'stopped';
  const hasDocCounts = Boolean(document && health !== 'uploading' && totalPages > 0);
  const bubbleTone = batchPrimary
    ? !isBatchActive && batchUploadState && batchUploadState.failedCount === 0
      ? 'success'
      : 'warning'
    : isGreen
      ? 'success'
      : isAmber
        ? 'warning'
        : 'neutral';

  return createPortal(
    <div
      id="footer-indexing-bubble"
      ref={bubbleRef}
      role="dialog"
      aria-label={batchPrimary ? batchTitle : title}
      aria-modal="false"
      data-tone={bubbleTone}
      className={`footer-indexing-bubble${isExiting ? ' footer-indexing-bubble--exiting' : ''}`}
      style={{
        left: `${coords.left}px`,
        bottom: `${coords.bottom}px`,
        transformOrigin: `${coords.caretLeft + 5}px calc(100% + 6px)`,
      }}
      onMouseEnter={() => onInteractionChange(true)}
      onMouseLeave={() => onInteractionChange(false)}
      onFocusCapture={() => onInteractionChange(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onInteractionChange(false);
        }
      }}
    >
      {batchPrimary && batchUploadState ? (
        <div className="footer-bubble-body">
          {/* Batch Header Row */}
          <div className="footer-bubble-header">
            <div
              className={`footer-bubble-icon${
                !isBatchActive && batchUploadState.failedCount === 0
                  ? ' footer-bubble-icon--success'
                  : ' footer-bubble-icon--warning'
              }`}
              aria-hidden="true"
            >
              {isBatchActive ? (
                <Loader2 size={15} className="spin-slow" />
              ) : batchUploadState.failedCount > 0 ? (
                <AlertTriangle size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}
            </div>

            <div className="footer-bubble-heading">
              <div className="footer-bubble-title">{batchTitle}</div>
              <div
                className="footer-bubble-filename"
                title={isBatchActive ? batchUploadState.currentFilename : undefined}
              >
                {isBatchActive
                  ? batchUploadState.currentFilename
                  : batchUploadState.failedCount === 0
                    ? `${batchUploadState.completedCount} ${batchUploadState.completedCount === 1 ? 'file' : 'files'} indexed and ready.`
                    : `${batchUploadState.completedCount} of ${batchUploadState.total} files succeeded.`}
              </div>
            </div>

            <button
              type="button"
              className="footer-bubble-close"
              onClick={() => handleClose(true)}
              aria-label="Minimize batch status"
              title="Minimize to footer"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="footer-bubble-well">
            {isBatchActive && (
              <>
                <div className="footer-bubble-meta">
                  <span className="footer-bubble-stage">
                    {batchUploadState.currentStage || 'Uploading files'}
                    {batchUploadState.speedMBps !== undefined && batchUploadState.speedMBps > 0 ? (
                      <>
                        {' '}·{' '}
                        <RollingNumber
                          value={batchUploadState.speedMBps}
                          suffix={'\u00A0MB/s'}
                          ariaLive="off"
                        />
                      </>
                    ) : null}
                  </span>
                  <span className="footer-bubble-pct">
                    <RollingNumber value={batchPct} suffix="%" ariaLive="polite" />
                  </span>
                </div>

                <div
                  className="footer-bubble-progress"
                  role="progressbar"
                  aria-label="Batch upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={batchPct}
                >
                  <div
                    className="footer-bubble-progress-fill"
                    style={{ transform: `scaleX(${batchPct / 100})` }}
                  />
                </div>
              </>
            )}

            {renderBatchChips()}
          </div>

          {renderBatchQueue()}
          {renderBatchActions()}

          {/* Compact link back to open document status while batch is active */}
          {document && health !== 'empty' && (
            <div className="footer-bubble-doc-row">
              <span className="footer-bubble-doc-text" title={document.filename}>
                {title} · {document.filename}
              </span>
              <button
                type="button"
                className="footer-bubble-doc-link"
                onClick={health === 'warnings' ? onOpenWarnings : onOpenDetails}
              >
                {health === 'warnings' ? 'Review' : 'Details'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="footer-bubble-body">
          {/* Header Row */}
          <div className="footer-bubble-header">
            <div
              className={`footer-bubble-icon${isGreen ? ' footer-bubble-icon--success' : isAmber ? ' footer-bubble-icon--warning' : ''}`}
              aria-hidden="true"
            >
              {health === 'uploading' || health === 'indexing' ? (
                <Loader2 size={15} className="spin-slow" />
              ) : health === 'bypassed' ? (
                <Zap size={14} />
              ) : isAmber ? (
                <AlertTriangle size={15} />
              ) : isJustCompleted ? (
                <svg
                  width="16"
                  height="16"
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
              ) : (
                <CheckCircle2 size={15} />
              )}
            </div>

            <div className="footer-bubble-heading">
              <div className="footer-bubble-title">{title}</div>
              {document?.filename && (
                <div className="footer-bubble-filename" title={document.filename}>
                  {document.filename}
                </div>
              )}
            </div>

            <button
              type="button"
              className="footer-bubble-close"
              onClick={() => handleClose(true)}
              aria-label="Close indexing status"
              title="Minimize to footer"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          {/* Recessed Status & Progress Readout */}
          <div className="footer-bubble-well">
            {showDocProgress && (
              <>
                <div className="footer-bubble-meta">
                  <span className="footer-bubble-stage">
                    {health === 'stopped' ? 'Paused' : readableStage}
                    {speedMBps && speedMBps > 0 ? (
                      <>
                        {' '}·{' '}
                        <RollingNumber value={speedMBps} suffix={'\u00A0MB/s'} ariaLive="off" />
                      </>
                    ) : null}
                  </span>
                  <span className="footer-bubble-pct">
                    <RollingNumber value={clampedProgress} suffix="%" ariaLive="polite" />
                  </span>
                </div>

                <div
                  className="footer-bubble-progress"
                  role="progressbar"
                  aria-label="Indexing progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={clampedProgress}
                >
                  <div
                    className={`footer-bubble-progress-fill${health === 'stopped' ? ' footer-bubble-progress-fill--paused' : ''}`}
                    style={{ transform: `scaleX(${clampedProgress / 100})` }}
                  />
                </div>
              </>
            )}

            <div className={`footer-bubble-summary${showDocProgress ? ' footer-bubble-summary--spaced' : ''}`}>
              <p className="footer-bubble-desc">{subtitle}</p>

              {/* Quick Page Counts */}
              {hasDocCounts && (
                <div className="footer-bubble-counts">
                  {nativeCount > 0 && (
                    <span className="footer-bubble-chip footer-bubble-chip--success">
                      <RollingNumber value={nativeCount} ariaLive="polite" /> text
                    </span>
                  )}
                  {ocrCount > 0 && (
                    <span className="footer-bubble-chip footer-bubble-chip--neutral">
                      <RollingNumber value={ocrCount} ariaLive="polite" /> OCR
                    </span>
                  )}
                  {warningCount > 0 && (
                    <span className="footer-bubble-chip footer-bubble-chip--warning">
                      <RollingNumber value={warningCount} ariaLive="polite" /> unindexed
                    </span>
                  )}
                  {nativeCount === 0 && ocrCount === 0 && warningCount === 0 && (
                    <span className="footer-bubble-chip footer-bubble-chip--neutral">
                      <RollingNumber value={totalPages} ariaLive="off" /> {totalPages === 1 ? 'page' : 'pages'}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Contextual Action Row */}
          {health !== 'uploading' && (
            <div className="footer-bubble-actions">
              <div className="footer-bubble-actions-left">
                {health === 'indexing' && !showConfirmStop && (
                  <button
                    type="button"
                    className="btn-secondary footer-bubble-btn"
                    onClick={() => setConfirmStop(true)}
                  >
                    <StopCircle size={13} aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}

                {health === 'indexing' && showConfirmStop && (
                  <>
                    <button
                      type="button"
                      className="btn-primary footer-bubble-btn"
                      onClick={handleConfirmStop}
                    >
                      <StopCircle size={13} aria-hidden="true" />
                      <span>Confirm stop</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost footer-bubble-btn"
                      onClick={() => setConfirmStop(false)}
                    >
                      Keep
                    </button>
                  </>
                )}

                {health === 'stopped' && (
                  <button
                    type="button"
                    className="btn-primary footer-bubble-btn"
                    onClick={onStartIndexing}
                  >
                    <Play size={12} aria-hidden="true" />
                    <span>Resume</span>
                  </button>
                )}

                {health === 'bypassed' && (
                  <button
                    type="button"
                    className="btn-primary footer-bubble-btn"
                    onClick={onStartIndexing}
                  >
                    <Zap size={12} aria-hidden="true" />
                    <span>Index now</span>
                  </button>
                )}

                {health === 'warnings' && (
                  <button
                    type="button"
                    className="btn-primary footer-bubble-btn"
                    onClick={onOpenWarnings}
                  >
                    <AlertTriangle size={12} aria-hidden="true" />
                    <span>Review pages</span>
                  </button>
                )}
              </div>

              {document && (
                <button
                  type="button"
                  className="btn-ghost footer-bubble-btn footer-bubble-btn--details"
                  onClick={onOpenDetails}
                >
                  <span>View details</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* Secondary Batch Summary when a batch has finished while a PDF is open */}
          {hasBatch && batchUploadState && !isBatchActive && (
            <div className="footer-bubble-batch-divider">
              <div className="footer-bubble-batch-head">
                <span
                  className={`footer-bubble-batch-icon${
                    batchUploadState.failedCount > 0
                      ? ' footer-bubble-batch-icon--warning'
                      : ' footer-bubble-batch-icon--success'
                  }`}
                  aria-hidden="true"
                >
                  {batchUploadState.failedCount > 0 ? (
                    <AlertTriangle size={13} />
                  ) : (
                    <CheckCircle2 size={13} />
                  )}
                </span>
                <span className="footer-bubble-batch-title">{batchTitle}</span>
              </div>
              {renderBatchChips()}
              {renderBatchQueue()}
              {renderBatchActions()}
            </div>
          )}
        </div>
      )}

      {/* Bottom caret pointing back to the footer pill */}
      <span
        className="footer-indexing-bubble-caret"
        style={{ left: `${coords.caretLeft}px` }}
        aria-hidden="true"
      />
    </div>,
    window.document.body
  );
};
