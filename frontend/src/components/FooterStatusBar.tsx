'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { getTrustSummary } from '../lib/trustStatus';
import { GooeyOrbitLoader } from './ui/CreativeLoaders';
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
    batchUploadState,
    batchModalOpen,
    vaultStats,
    setIndexingModal,
    setWarningDrawer,
    setBatchModal,
    setDataPrivacyModal,
    refreshVaultStats,
    startIndexingForDocument,
    cancelIndexing,
    cancelBatchUpload,
    clearBatchUploadState,
    loadDocumentById,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
    activePageNumber: s.activePageNumber,
    previewDpi: s.previewDpi,
    isUploading: s.isUploading,
    uploadProgress: s.uploadProgress,
    uploadStage: s.uploadStage,
    uploadDetails: s.uploadDetails,
    isBackgroundIndexing: s.isBackgroundIndexing,
    indexingModalOpen: s.indexingModalOpen,
    warningDrawerOpen: s.warningDrawerOpen,
    batchUploadState: s.batchUploadState,
    batchModalOpen: s.batchModalOpen,
    vaultStats: s.vaultStats,
    setIndexingModal: s.setIndexingModal,
    setWarningDrawer: s.setWarningDrawer,
    setBatchModal: s.setBatchModal,
    setDataPrivacyModal: s.setDataPrivacyModal,
    refreshVaultStats: s.refreshVaultStats,
    startIndexingForDocument: s.startIndexingForDocument,
    cancelIndexing: s.cancelIndexing,
    cancelBatchUpload: s.cancelBatchUpload,
    clearBatchUploadState: s.clearBatchUploadState,
    loadDocumentById: s.loadDocumentById,
    }))
  );

  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [isJustCompleted, setIsJustCompleted] = useState(false);
  const [isBatchJustCompleted, setIsBatchJustCompleted] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [dismissedDocId, setDismissedDocId] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [tracked, setTracked] = useState<{
    docId: string | null;
    health: DocumentHealthState;
  }>({ docId: null, health: 'empty' });
  const [trackedBatch, setTrackedBatch] = useState<{
    modalOpen: boolean;
    active: boolean;
    startedAt: number | null;
  }>({ modalOpen: false, active: false, startedAt: null });

  const pillRef = useRef<HTMLButtonElement>(null);
  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasRequestedVaultStatsRef = useRef(false);

  useEffect(() => {
    if (vaultStats === null && !hasRequestedVaultStatsRef.current) {
      hasRequestedVaultStatsRef.current = true;
      refreshVaultStats();
    }
  }, [vaultStats, refreshVaultStats]);

  const trustSummary = getTrustSummary({
    hostname: typeof window !== 'undefined' ? window.location.hostname : '',
    airgapMode: vaultStats ? vaultStats.airgap_mode : null,
  });

  const health = getDocumentHealthState({
    document,
    isUploading,
    isBackgroundIndexing,
    uploadStage,
  });

  const { totalPages, indexedCount, warningCount } = getDocumentPageCounts(document);
  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber);
  const clampedProgress = Math.min(100, Math.max(0, Math.round(uploadProgress)));
  const hasBatch = Boolean(batchUploadState);
  const isBatchActive = Boolean(batchUploadState?.isActive);
  const batchStartedAt = batchUploadState?.startedAt ?? null;
  const batchFailedCount = batchUploadState?.failedCount ?? 0;
  const batchCompletedCount = batchUploadState?.completedCount ?? 0;
  const batchTotal = batchUploadState?.total ?? 0;
  const batchPercent = Math.min(100, Math.max(0, Math.round(batchUploadState?.overallPercent ?? 0)));
  const isInteractive = health !== 'empty' || hasBatch;
  const docId = document?.document_id ?? null;
  const hasExpandedIndexingModal = indexingModalOpen || warningDrawerOpen || batchModalOpen;

  if (hasExpandedIndexingModal && (bubbleOpen || isJustCompleted || isBatchJustCompleted)) {
    setBubbleOpen(false);
    setIsJustCompleted(false);
    setIsBatchJustCompleted(false);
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
      if (health !== 'indexing' && !isBatchActive) {
        setBubbleOpen(false);
      }
    }

    if (health === 'indexing' && prevHealth !== 'indexing') {
      setIsJustCompleted(false);
      setLiveMessage(`Indexing started for ${document?.filename || 'PDF'}.`);
      if (nextDismissed !== docId && !hasExpandedIndexingModal) {
        setBubbleOpen(true);
      }
    } else if (prevHealth === 'indexing' && health === 'indexed' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(true);
      if (!hasExpandedIndexingModal) {
        setBubbleOpen(true);
      }
      setLiveMessage(
        `Indexing complete. ${totalPages} ${totalPages === 1 ? 'page' : 'pages'} ready to search.`
      );
    } else if (prevHealth === 'indexing' && health === 'warnings' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(false);
      if (!hasExpandedIndexingModal) {
        setBubbleOpen(true);
      }
      setLiveMessage(
        `Indexing complete with ${warningCount} unindexed ${warningCount === 1 ? 'page' : 'pages'}.`
      );
    } else if (prevHealth === 'indexing' && health === 'stopped' && !docChanged) {
      setDismissedDocId(null);
      setIsJustCompleted(false);
      if (!hasExpandedIndexingModal) {
        setBubbleOpen(true);
      }
      setLiveMessage('Indexing stopped.');
    } else if (health === 'empty' && !hasBatch) {
      setBubbleOpen(false);
      setIsJustCompleted(false);
    }
  }

  // React to batch modal closing (hand off to bottom footer bubble) and batch completion
  if (
    trackedBatch.modalOpen !== batchModalOpen ||
    trackedBatch.active !== isBatchActive ||
    trackedBatch.startedAt !== batchStartedAt
  ) {
    const batchModalJustClosed = trackedBatch.modalOpen && !batchModalOpen;
    const batchJustFinished =
      trackedBatch.active &&
      !isBatchActive &&
      trackedBatch.startedAt === batchStartedAt &&
      batchStartedAt !== null;
    const batchJustStarted =
      batchStartedAt !== null && trackedBatch.startedAt !== batchStartedAt;

    setTrackedBatch({
      modalOpen: batchModalOpen,
      active: isBatchActive,
      startedAt: batchStartedAt,
    });

    if (batchStartedAt === null) {
      setIsBatchJustCompleted(false);
      if (health === 'empty') {
        setBubbleOpen(false);
      }
    } else {
      if (batchJustStarted) {
        setIsBatchJustCompleted(false);
      }

      if (batchModalJustClosed && !indexingModalOpen && !warningDrawerOpen) {
        setIsBatchJustCompleted(!isBatchActive && batchFailedCount === 0);
        setBubbleOpen(true);
        if (isBatchActive && batchUploadState) {
          setLiveMessage(`Uploading batch: ${batchUploadState.current} of ${batchTotal} files.`);
        }
      } else if (batchJustFinished) {
        if (batchFailedCount === 0) {
          setIsBatchJustCompleted(true);
          if (!hasExpandedIndexingModal) {
            setBubbleOpen(true);
          }
          setLiveMessage(
            `Batch upload complete. ${batchCompletedCount} ${batchCompletedCount === 1 ? 'file' : 'files'} ready.`
          );
        } else {
          setIsBatchJustCompleted(false);
          if (!hasExpandedIndexingModal) {
            setBubbleOpen(true);
          }
          setLiveMessage(
            `Batch upload finished with ${batchFailedCount} failed ${batchFailedCount === 1 ? 'file' : 'files'}.`
          );
        }
      }
    }
  }

  const effectiveBubbleOpen = bubbleOpen && !hasExpandedIndexingModal && isInteractive;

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
      setIsBatchJustCompleted(false);
      if (health === 'indexing' && docId) {
        setDismissedDocId(docId);
      }
      if (restoreFocus) {
        pillRef.current?.focus();
      }
    },
    [clearAutoClose, docId, health]
  );

  // Auto-collapse clean completion bubble after 3s (paused on hover or keyboard focus)
  useEffect(() => {
    clearAutoClose();
    const shouldAutoDismissDoc =
      isJustCompleted && health === 'indexed' && !isBatchActive;
    const shouldAutoDismissBatch =
      isBatchJustCompleted &&
      !isBatchActive &&
      batchFailedCount === 0 &&
      health !== 'indexing' &&
      health !== 'uploading' &&
      health !== 'warnings';

    if (!effectiveBubbleOpen || isInteracting || (!shouldAutoDismissDoc && !shouldAutoDismissBatch)) {
      return;
    }
    autoCloseTimerRef.current = setTimeout(() => {
      setBubbleOpen(false);
      setIsJustCompleted(false);
      setIsBatchJustCompleted(false);
      autoCloseTimerRef.current = null;
    }, AUTO_DISMISS_MS);

    return clearAutoClose;
  }, [
    batchFailedCount,
    clearAutoClose,
    effectiveBubbleOpen,
    health,
    isBatchActive,
    isBatchJustCompleted,
    isInteracting,
    isJustCompleted,
  ]);

  useEffect(() => clearAutoClose, [clearAutoClose]);

  const showBatchInPill =
    hasBatch &&
    (isBatchActive ||
      health === 'empty' ||
      (batchFailedCount > 0 && health !== 'uploading' && health !== 'indexing') ||
      (isBatchJustCompleted && health === 'indexed'));

  const pillLabel: React.ReactNode = (() => {
    if (showBatchInPill && batchUploadState) {
      if (isBatchActive) {
        return (
          <>
            Batch <RollingNumber value={batchUploadState.current} ariaLive="off" />/
            <RollingNumber value={batchTotal} ariaLive="off" /> ·{' '}
            <RollingNumber value={batchPercent} suffix="%" ariaLive="off" />
          </>
        );
      }
      if (batchFailedCount > 0) {
        return (
          <>
            Batch: <RollingNumber value={batchFailedCount} ariaLive="off" /> failed
          </>
        );
      }
      return health === 'empty' ? (
        <>
          Batch: <RollingNumber value={batchCompletedCount} ariaLive="off" /> ready
        </>
      ) : (
        'Batch ready'
      );
    }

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
        return 'Index status';
      case 'empty':
      default:
        return 'Ready';
    }
  })();

  const pillTone = showBatchInPill
    ? isBatchActive || batchFailedCount > 0
      ? 'warning'
      : 'success'
    : health === 'indexed'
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
      setIsBatchJustCompleted(false);
      setBubbleOpen(true);
    }
  };

  const showFooterProgressRail =
    isBatchActive ||
    (isBatchJustCompleted && batchFailedCount === 0) ||
    health === 'uploading' ||
    health === 'indexing' ||
    health === 'stopped' ||
    (isJustCompleted && health === 'indexed');

  const footerRailComplete =
    (isBatchJustCompleted && !isBatchActive && batchFailedCount === 0) ||
    (!isBatchActive && isJustCompleted && health === 'indexed');
  const footerRailPaused = !isBatchActive && health === 'stopped';
  const footerRailPercent = isBatchActive
    ? batchPercent
    : footerRailComplete
      ? 100
      : clampedProgress;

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
              footerRailPaused
                ? ' footer-progress-rail-fill--paused'
                : footerRailComplete
                  ? ' footer-progress-rail-fill--complete'
                  : ''
            }`}
            style={{
              transform: `scaleX(${Math.max(0, Math.min(1, footerRailPercent / 100))})`,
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
              title={
                hasBatch
                  ? 'Click for batch and indexing status'
                  : 'Click for indexing status and controls'
              }
            >
              {(showBatchInPill && isBatchActive) ||
              (!showBatchInPill && (health === 'uploading' || health === 'indexing')) ? (
                <GooeyOrbitLoader size="xs" />
              ) : !showBatchInPill && health === 'bypassed' ? (
                <Zap size={16} aria-hidden="true" />
              ) : pillTone === 'warning' ? (
                <AlertTriangle size={16} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={16} aria-hidden="true" />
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
            batchUploadState={batchUploadState}
            anchorRef={pillRef}
            onClose={closeBubble}
            onOpenDetails={() => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsJustCompleted(false);
              setIsBatchJustCompleted(false);
              setIndexingModal(true);
            }}
            onOpenWarnings={() => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsJustCompleted(false);
              setIsBatchJustCompleted(false);
              setWarningDrawer(true);
            }}
            onStartIndexing={() => {
              setDismissedDocId(null);
              startIndexingForDocument();
            }}
            onCancelIndexing={cancelIndexing}
            onOpenBatchModal={() => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsJustCompleted(false);
              setIsBatchJustCompleted(false);
              setBatchModal(true);
            }}
            onCancelBatch={cancelBatchUpload}
            onClearBatch={() => {
              clearAutoClose();
              clearBatchUploadState();
              setIsBatchJustCompleted(false);
              if (health === 'empty') {
                setBubbleOpen(false);
              }
            }}
            onOpenBatchDocument={(targetDocId) => {
              clearAutoClose();
              setBubbleOpen(false);
              setIsBatchJustCompleted(false);
              loadDocumentById(targetDocId);
            }}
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
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <RollingNumber key={`w-${docId}`} value={Math.round(currentPage.width_points)} ariaLive="off" />
              <span aria-hidden="true">×</span>
              <RollingNumber key={`h-${docId}`} value={Math.round(currentPage.height_points)} suffix=" pt" ariaLive="off" />
            </span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span>{formatPageRouteLabel(currentPage.route)}</span>
          </div>
        )}
      </div>

      {/* Right: Privacy Status Pill & Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0, whiteSpace: 'nowrap' }}>
        <button
          type="button"
          className={`footer-status-pill footer-status-pill--${trustSummary.tone}`}
          onClick={() => setDataPrivacyModal(true)}
          title="View where files are stored and how to verify"
          aria-haspopup="dialog"
        >
          {trustSummary.tone === 'warning' ? (
            <AlertTriangle size={14} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>{trustSummary.shortLabel}</span>
        </button>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <kbd style={kbdStyle}>J</kbd>
          <span style={{ color: 'var(--faint)', fontSize: '11px' }}>/</span>
          <kbd style={kbdStyle}>K</kbd>
          <span style={{ color: 'var(--muted)', marginLeft: '2px' }}>Next/prev match</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <kbd style={kbdStyle}>Space</kbd>
          <span style={{ color: 'var(--muted)' }}>Select sheet</span>
        </span>
      </div>
    </footer>
  );
};
