'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Play,
  StopCircle,
  X,
  Zap,
} from 'lucide-react';
import type { DocumentMeta } from '../types';
import {
  formatIndexingStage,
  getDocumentPageCounts,
  type DocumentHealthState,
} from '../lib/indexingStatus';
import { isConfirmDialogOpen } from './ConfirmModal';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';

interface FooterIndexingBubbleProps {
  isOpen: boolean;
  isJustCompleted: boolean;
  health: DocumentHealthState;
  document: DocumentMeta | null;
  uploadProgress: number;
  uploadStage: string;
  speedMBps?: number;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: (restoreFocus?: boolean) => void;
  onOpenDetails: () => void;
  onOpenWarnings: () => void;
  onStartIndexing: () => void;
  onCancelIndexing: () => Promise<void>;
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
  anchorRef,
  onClose,
  onOpenDetails,
  onOpenWarnings,
  onStartIndexing,
  onCancelIndexing,
  onInteractionChange,
}) => {
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [coords, setCoords] = useState<{ left: number; bottom: number; caretLeft: number }>({
    left: 20,
    bottom: 48,
    caretLeft: 24,
  });
  const { shouldRender, isExiting } = useModalPresence(isOpen, 155);
  const showConfirmStop = confirmStop && isOpen && health === 'indexing';

  const handleClose = (restoreFocus = false) => {
    setConfirmStop(false);
    onClose(restoreFocus);
  };

  // Position bubble in viewport coordinates above the footer pill (escaped from any stacking context)
  useEffect(() => {
    if (!shouldRender) return;

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const bubbleWidth = Math.min(340, window.innerWidth - 32);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - bubbleWidth - 12));
      const bottom = Math.max(44, window.innerHeight - rect.top + 12);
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
  }, [shouldRender, anchorRef, health, uploadProgress]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (bubbleRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      if (isConfirmDialogOpen()) return;
      setConfirmStop(false);
      onClose(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isConfirmDialogOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        setConfirmStop(false);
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

  return createPortal(
    <div
      id="footer-indexing-bubble"
      ref={bubbleRef}
      role="dialog"
      aria-label={title}
      aria-modal="false"
      className={`footer-indexing-bubble${isExiting ? ' footer-indexing-bubble--exiting' : ''}`}
      style={{
        left: `${coords.left}px`,
        bottom: `${coords.bottom}px`,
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
      {/* Top Progress Rail during active upload / indexing */}
      {(health === 'uploading' || health === 'indexing' || health === 'stopped') && (
        <div
          className="footer-bubble-rail"
          role="progressbar"
          aria-label="Indexing progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedProgress}
        >
          <div
            className={`footer-bubble-rail-fill${health === 'stopped' ? ' footer-bubble-rail-fill--paused' : ''}`}
            style={{ width: `${clampedProgress}%` }}
          />
        </div>
      )}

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
            className="footer-bubble-close btn-press"
            onClick={() => handleClose(true)}
            aria-label="Close indexing status"
            title="Minimize to footer"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        {/* Status Description & Progress Details */}
        <p className="footer-bubble-desc">{subtitle}</p>

        {(health === 'uploading' || health === 'indexing' || health === 'stopped') && (
          <div className="footer-bubble-meta">
            <span className="footer-bubble-stage">
              {readableStage}
              {speedMBps && speedMBps > 0 ? (
                <>
                  {' '}· <RollingNumber value={speedMBps} suffix=" MB/s" ariaLive="off" />
                </>
              ) : null}
            </span>
            <span className="footer-bubble-pct">
              <RollingNumber value={clampedProgress} suffix="%" ariaLive="polite" />
            </span>
          </div>
        )}

        {/* Quick Page Counts */}
        {document && health !== 'uploading' && totalPages > 0 && (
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

        {/* Contextual Action Row */}
        {health !== 'uploading' && (
          <div className="footer-bubble-actions">
            <div className="footer-bubble-actions-left">
              {health === 'indexing' && !showConfirmStop && (
                <button
                  type="button"
                  className="btn-secondary btn-press footer-bubble-btn"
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
                    className="btn-primary btn-press footer-bubble-btn"
                    onClick={handleConfirmStop}
                  >
                    <StopCircle size={13} aria-hidden="true" />
                    <span>Confirm stop</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-press footer-bubble-btn"
                    onClick={() => setConfirmStop(false)}
                  >
                    Keep
                  </button>
                </>
              )}

              {health === 'stopped' && (
                <button
                  type="button"
                  className="btn-primary btn-press footer-bubble-btn"
                  onClick={onStartIndexing}
                >
                  <Play size={12} aria-hidden="true" />
                  <span>Resume</span>
                </button>
              )}

              {health === 'bypassed' && (
                <button
                  type="button"
                  className="btn-primary btn-press footer-bubble-btn"
                  onClick={onStartIndexing}
                >
                  <Zap size={12} aria-hidden="true" />
                  <span>Index now</span>
                </button>
              )}

              {health === 'warnings' && (
                <button
                  type="button"
                  className="btn-primary btn-press footer-bubble-btn"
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
                className="btn-ghost btn-press footer-bubble-btn footer-bubble-btn--details"
                onClick={onOpenDetails}
              >
                <span>View details</span>
                <ArrowRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom-left caret pointing back to the footer pill */}
      <span
        className="footer-indexing-bubble-caret"
        style={{ left: `${coords.caretLeft}px` }}
        aria-hidden="true"
      />
    </div>,
    window.document.body
  );
};
