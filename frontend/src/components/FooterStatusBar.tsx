'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  Zap,
} from 'lucide-react';
import {
  formatPageRouteLabel,
  getDocumentHealthState,
  getDocumentPageCounts,
  type DocumentHealthState,
} from '../lib/indexingStatus';
import { FooterIndexingBubble } from './FooterIndexingBubble';
import { RollingNumber } from './RollingNumber';

const AUTO_DISMISS_MS = 3000;

const kbdStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '0 6px',
  minWidth: '20px',
  height: '20px',
  fontSize: '11px',
  fontFamily: 'var(--font-mono)',
  fontWeight: 500,
  lineHeight: 1,
  borderRadius: 'var(--radius-xs)',
  backgroundColor: 'var(--canvas)',
  border: '1px solid var(--neutral-1)',
  color: 'var(--ink)',
};

export const FooterStatusBar: React.FC = () => {
  const {
    document,
    activePageNumber,
    previewDpi,
    isUploading,
    uploadProgress,
    uploadStage,
    uploadDetails,
    isBackgroundIndexing,
    indexingModalOpen,
    warningDrawerOpen,
    setIndexingModal,
    setWarningDrawer,
    startIndexingForDocument,
    cancelIndexing,
  } = useWorkstationStore();

  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [isJustCompleted, setIsJustCompleted] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [dismissedDocId, setDismissedDocId] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [tracked, setTracked] = useState<{
    docId: string | null;
    health: DocumentHealthState;
  }>({ docId: null, health: 'empty' });

  const pillRef = useRef<HTMLButtonElement>(null);
  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const health = getDocumentHealthState({
    document,
    isUploading,
    isBackgroundIndexing,
    uploadStage,
  });

  const { totalPages, indexedCount, warningCount } = getDocumentPageCounts(document);
  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber);
  const clampedProgress = Math.min(100, Math.max(0, Math.round(uploadProgress)));
  const isInteractive = health !== 'empty';
  const docId = document?.document_id ?? null;
  const hasExpandedIndexingModal = indexingModalOpen || warningDrawerOpen;

  if (hasExpandedIndexingModal && (bubbleOpen || isJustCompleted)) {
    setBubbleOpen(false);
    setIsJustCompleted(false);
  }

  // React's recommended render-time state adjustment when health/doc transitions occur
  if (tracked.docId !== docId || tracked.health !== health) {
    const prevHealth = tracked.health;
    const docChanged = tracked.docId !== docId;
    const nextDismissed = docChanged ? null : dismissedDocId;

    setTracked({ docId, health });
    if (docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(false);
      if (health !== 'indexing') {
        setBubbleOpen(false);
      }
    }

    if (health === 'indexing' && prevHealth !== 'indexing') {
      setIsJustCompleted(false);
      setLiveMessage(`Indexing started for ${document?.filename || 'PDF'}.`);
      if (nextDismissed !== docId) {
        setBubbleOpen(true);
      }
    } else if (prevHealth === 'indexing' && health === 'indexed' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(true);
      setBubbleOpen(true);
      setLiveMessage(
        `Indexing complete. ${totalPages} ${totalPages === 1 ? 'page' : 'pages'} ready to search.`
      );
    } else if (prevHealth === 'indexing' && health === 'warnings' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(false);
      setBubbleOpen(true);
      setLiveMessage(
        `Indexing complete with ${warningCount} unindexed ${warningCount === 1 ? 'page' : 'pages'}.`
      );
    } else if (prevHealth === 'indexing' && health === 'stopped' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(false);
      setBubbleOpen(true);
      setLiveMessage('Indexing stopped.');
    } else if (health === 'empty') {
      setBubbleOpen(false);
      setIsJustCompleted(false);
    }
  }

  const effectiveBubbleOpen = bubbleOpen && !hasExpandedIndexingModal && health !== 'empty';

  const clearAutoClose = useCallback(() => {
    if (autoCloseTimerRef.current) {
      clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  }, []);

  const closeBubble = useCallback(
    (restoreFocus = false) => {
      clearAutoClose();
      setBubbleOpen(false);
      setIsJustCompleted(false);
      if (health === 'indexing' && docId) {
        setDismissedDocId(docId);
      }
      if (restoreFocus) {
        pillRef.current?.focus();
      }
    },
    [clearAutoClose, docId, health]
  );

  // Auto-collapse completion bubble after 3s (paused on hover or keyboard focus)
  useEffect(() => {
    clearAutoClose();
    if (!effectiveBubbleOpen || !isJustCompleted || health !== 'indexed' || isInteracting) {
      return;
    }
    autoCloseTimerRef.current = setTimeout(() => {
      setBubbleOpen(false);
      setIsJustCompleted(false);
      autoCloseTimerRef.current = null;
    }, AUTO_DISMISS_MS);

    return clearAutoClose;
  }, [clearAutoClose, effectiveBubbleOpen, health, isInteracting, isJustCompleted]);

  useEffect(() => clearAutoClose, [clearAutoClose]);

  const pillLabel: React.ReactNode = (() => {
    switch (health) {
      case 'uploading':
        return (
          <>
            Uploading · <RollingNumber value={clampedProgress} suffix="%" ariaLive="off" />
          </>
        );
      case 'indexing':
        return totalPages > 0 ? (
          <>
            Indexing <RollingNumber value={indexedCount} ariaLive="off" />/
            <RollingNumber value={totalPages} ariaLive="off" /> ·{' '}
            <RollingNumber value={clampedProgress} suffix="%" ariaLive="off" />
          </>
        ) : (
          <>
            Indexing · <RollingNumber value={clampedProgress} suffix="%" ariaLive="off" />
          </>
        );
      case 'stopped':
        return 'Indexing stopped';
      case 'bypassed':
        return 'Not indexed';
      case 'warnings':
        return (
          <>
            <RollingNumber value={warningCount} ariaLive="off" /> unindexed
          </>
        );
      case 'indexed':
        return 'Indexed';
      case 'empty':
      default:
        return 'Ready';
    }
  })();

  const pillTone =
    health === 'indexed'
      ? 'success'
      : health === 'empty'
        ? 'neutral'
        : 'warning';

  const handlePillClick = () => {
    if (!isInteractive) return;
    if (effectiveBubbleOpen) {
      closeBubble(false);
    } else {
      clearAutoClose();
      setIsJustCompleted(false);
      setBubbleOpen(true);
    }
  };

  const showFooterProgressRail =
    health === 'uploading' ||
    health === 'indexing' ||
    health === 'stopped' ||
    (isJustCompleted && health === 'indexed');

  return (
    <footer
      style={{
        height: 'var(--footer-height)',
        backgroundColor: 'var(--surface-alt)',
        borderTop: '1px solid var(--neutral-1)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 20px',
        fontSize: '12px',
        color: 'var(--muted)',
        userSelect: 'none',
        position: 'relative',
        zIndex: 60,
        fontFamily: 'var(--font-sans)',
        gap: '12px',
      }}
    >
      {/* Ambient top-edge progress rail (stays visible even when bubble is minimized) */}
      {showFooterProgressRail && (
        <div className="footer-progress-rail" aria-hidden="true">
          <div
            className={`footer-progress-rail-fill${
              health === 'stopped'
                ? ' footer-progress-rail-fill--paused'
                : isJustCompleted && health === 'indexed'
                  ? ' footer-progress-rail-fill--complete'
                  : ''
            }`}
            style={{
              width: `${isJustCompleted && health === 'indexed' ? 100 : clampedProgress}%`,
            }}
          />
        </div>
      )}

      {/* Single atomic live region for indexing milestone announcements */}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </span>

      {/* Left: Indexing Status Pill (+ Popover Bubble) & Document Telemetry */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: '1 1 auto' }}>
        <div className="footer-status-anchor">
          {isInteractive ? (
            <button
              ref={pillRef}
              type="button"
              className={`footer-status-pill footer-status-pill--${pillTone}${effectiveBubbleOpen ? ' footer-status-pill--open' : ''}`}
              onClick={handlePillClick}
              aria-haspopup="dialog"
              aria-expanded={effectiveBubbleOpen}
              aria-controls="footer-indexing-bubble"
              title="Click for indexing status and controls"
            >
              {health === 'uploading' || health === 'indexing' ? (
                <Loader2 size={12} className="spin-slow" aria-hidden="true" />
              ) : health === 'bypassed' ? (
                <Zap size={12} aria-hidden="true" />
              ) : pillTone === 'warning' ? (
                <AlertTriangle size={12} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={12} aria-hidden="true" />
              )}
              <span>{pillLabel}</span>
            </button>
          ) : (
            <span className="footer-status-ready">
              <span className="footer-status-ready-dot" aria-hidden="true" />
              <span>{pillLabel}</span>
            </span>
          )}

          <FooterIndexingBubble
            isOpen={effectiveBubbleOpen}
            isJustCompleted={isJustCompleted}
            health={health}
            document={document}
            uploadProgress={uploadProgress}
            uploadStage={uploadStage}
            speedMBps={uploadDetails?.speedMBps}
            anchorRef={pillRef}
            onClose={closeBubble}
            onOpenDetails={() => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsJustCompleted(false);
              setIndexingModal(true);
            }}
            onOpenWarnings={() => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsJustCompleted(false);
              setWarningDrawer(true);
            }}
            onStartIndexing={() => {
              setDismissedDocId(null);
              startIndexingForDocument();
            }}
            onCancelIndexing={cancelIndexing}
            onInteractionChange={setIsInteracting}
          />
        </div>

        {document && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0,
              color: 'var(--body)',
              fontSize: '12px',
            }}
            title={`${document.filename} (${document.total_pages} pages)`}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: '220px',
                fontWeight: 500,
              }}
            >
              {document.filename}
            </span>
            <span style={{ color: 'var(--muted)', flexShrink: 0, fontSize: '11px' }}>
              (<RollingNumber value={document.total_pages} ariaLive="off" />{' '}
              {document.total_pages === 1 ? 'page' : 'pages'})
            </span>
          </div>
        )}

        {document && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              fontFamily: 'var(--font-mono)',
              flexShrink: 0,
            }}
          >
            <Lock size={12} color="var(--primary)" aria-hidden="true" />
            <span style={{ color: 'var(--muted)', fontSize: '11px' }}>
              SHA-256: {document.sha256.slice(0, 12)}...
            </span>
          </div>
        )}

        {currentPage && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              color: 'var(--muted)',
              fontSize: '11px',
              fontFamily: 'var(--font-mono)',
              flexShrink: 0,
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{ color: 'var(--neutral-1)' }}>|</span>
            <span>
              <RollingNumber value={Math.round(currentPage.width_points)} ariaLive="off" /> ×{' '}
              <RollingNumber value={Math.round(currentPage.height_points)} suffix=" pt" ariaLive="off" />
            </span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span>{formatPageRouteLabel(currentPage.route)}</span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span style={{ color: 'var(--body)', fontWeight: 500 }}>
              <RollingNumber value={previewDpi} suffix=" DPI" ariaLive="off" />
            </span>
          </div>
        )}
      </div>

      {/* Right: Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0, whiteSpace: 'nowrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <kbd style={kbdStyle}>J</kbd>
          <span style={{ color: 'var(--faint)', fontSize: '11px' }}>/</span>
          <kbd style={kbdStyle}>K</kbd>
          <span style={{ color: 'var(--muted)', marginLeft: '2px' }}>Next/prev match</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <kbd style={kbdStyle}>Space</kbd>
          <span style={{ color: 'var(--muted)' }}>Select page</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <kbd style={kbdStyle}>E</kbd>
          <span style={{ color: 'var(--muted)' }}>Export pack</span>
        </span>
      </div>
    </footer>
  );
};
