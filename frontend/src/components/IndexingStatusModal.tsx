'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useModalPresence } from './useModalPresence';
import { confirmDialog } from './ConfirmModal';
import { RollingNumber } from './RollingNumber';
import {
  formatIndexingStage,
  getDocumentHealthState,
  getDocumentPageCounts,
} from '../lib/indexingStatus';
import {
  Cpu,
  X,
  AlertTriangle,
  Zap,
  Layers,
  FileText,
  StopCircle,
  LogOut,
  ChevronRight,
  Copy,
  Check,
  RefreshCw,
  Eye,
  Play,
} from 'lucide-react';

export const IndexingStatusModal: React.FC = () => {
  const {
    document,
    indexingModalOpen,
    setIndexingModal,
    isUploading,
    isBackgroundIndexing,
    uploadProgress,
    uploadStage,
    uploadDetails,
    cancelIndexing,
    startIndexingForDocument,
    offloadActiveDocument,
    setActivePage,
  } = useWorkstationStore();

  const [copiedId, setCopiedId] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { shouldRender, isExiting } = useModalPresence(indexingModalOpen);
  const showConfirmCancel = confirmCancel && indexingModalOpen && isBackgroundIndexing;

  const closeModal = () => {
    setConfirmCancel(false);
    setIndexingModal(false);
  };

  // Manage keyboard focus on modal open/close transitions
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
    };
  }, []);

  // Keep keyboard focus trapped inside the dialog while open
  useEffect(() => {
    if (!indexingModalOpen) return;

    const handleTab = (e: KeyboardEvent) => {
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

    window.document.addEventListener('keydown', handleTab);
    return () => window.document.removeEventListener('keydown', handleTab);
  }, [indexingModalOpen]);

  if (!shouldRender) return null;

  const { pages, totalPages, indexedCount, unindexedPages, warningCount, nativeCount, ocrCount } =
    getDocumentPageCounts(document);
  const unindexedSet = new Set(unindexedPages);

  const health = getDocumentHealthState({
    document,
    isUploading,
    isBackgroundIndexing,
    uploadStage,
  });

  const isActive = health === 'indexing' || health === 'uploading';
  const isStopped = health === 'stopped';
  const isBypassed = health === 'bypassed';
  const isCompleted = health === 'indexed';
  const clampedProgress = Math.min(100, Math.max(0, Math.round(uploadProgress)));
  const readableStage = isBypassed
    ? 'Not indexed yet'
    : isStopped
      ? 'Indexing stopped'
      : isCompleted
        ? 'Ready to search'
        : health === 'warnings'
          ? 'Indexed with warnings'
          : formatIndexingStage(uploadStage, indexedCount, totalPages);

  const handleCopyId = async () => {
    if (!document?.document_id) return;
    try {
      await navigator.clipboard.writeText(document.document_id);
      setCopiedId(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(false), 1800);
    } catch {
      setCopiedId(false);
    }
  };

  const handleCancelIndexing = async () => {
    await cancelIndexing();
    setConfirmCancel(false);
  };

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
        role="dialog"
        aria-modal="true"
        aria-labelledby="indexing-status-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '780px',
          maxWidth: '96vw',
          maxHeight: '90vh',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 24px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: isCompleted
                  ? 'var(--success-surface)'
                  : isActive
                    ? 'var(--danger-surface)'
                    : '#FEF9E7',
                border: isCompleted
                  ? '1px solid #A7F3D0'
                  : isActive
                    ? '1px solid var(--danger-border)'
                    : '1px solid #FCD34D',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: isCompleted
                  ? 'var(--success-text)'
                  : isActive
                    ? 'var(--danger-text)'
                    : '#B45309',
              }}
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
                <Cpu size={20} className="spin-slow" />
              ) : isBypassed ? (
                <Zap size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
            </div>
            <div>
              <h3
                id="indexing-status-title"
                style={{ fontSize: '16px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}
              >
                Indexing status
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: '2px 0 0' }}>
                {isCompleted
                  ? 'All pages are ready to search.'
                  : isBypassed
                    ? 'Index this PDF to search text and scanned drawings.'
                    : isStopped
                      ? 'Indexing was paused before all pages finished.'
                      : health === 'warnings'
                        ? 'Some pages could not be indexed. Review them before exporting.'
                        : 'Reading text and preparing pages for search.'}
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeModal}
            className="btn-ghost"
            style={{
              height: '32px',
              width: '32px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            aria-label="Close indexing status"
            title={isActive ? 'Close (indexing keeps running in the background)' : 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Modal Body */}
        <div
          style={{
            padding: '24px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
            backgroundColor: 'var(--canvas)',
          }}
        >
          {/* Document Header Card */}
          <div
            style={{
              padding: '14px 18px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', overflow: 'hidden', minWidth: 0 }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--danger-surface)',
                  border: '1px solid var(--danger-border)',
                  color: 'var(--danger-text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
                aria-hidden="true"
              >
                <FileText size={20} />
              </div>
              <div style={{ overflow: 'hidden', minWidth: 0 }}>
                <div
                  style={{
                    fontSize: '14px',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={document?.filename || 'No document loaded'}
                >
                  {document?.filename || 'Unknown document'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '3px', flexWrap: 'wrap' }}>
                  {document?.document_id && (
                    <button
                      type="button"
                      className="btn-press btn-hit-expand"
                      onClick={handleCopyId}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: copiedId ? 'var(--success-text)' : 'var(--muted)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        fontFamily: 'var(--font-mono)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: 0,
                      }}
                      aria-label={copiedId ? 'Document ID copied' : 'Copy document ID'}
                      title="Copy document ID"
                    >
                      <span>ID: {document.document_id.slice(0, 8)}...</span>
                      {copiedId ? (
                        <Check key="check" size={12} color="var(--success-text)" className="motion-pop-check" aria-hidden="true" />
                      ) : (
                        <Copy key="copy" size={12} aria-hidden="true" />
                      )}
                    </button>
                  )}
                  {document?.file_size_bytes ? (
                    <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                      <RollingNumber
                        value={(document.file_size_bytes / (1024 * 1024)).toFixed(2)}
                        suffix=" MB"
                        ariaLive="off"
                      />
                    </span>
                  ) : null}
                  <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                    <RollingNumber value={totalPages} ariaLive="off" /> {totalPages === 1 ? 'page' : 'pages'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={closeModal}
              className="btn-ghost btn-press"
              style={{
                height: '32px',
                padding: '0 12px',
                fontSize: '12px',
                borderRadius: 'var(--radius-xs)',
                flexShrink: 0,
                whiteSpace: 'nowrap',
              }}
            >
              <Eye size={13} aria-hidden="true" />
              <span>Back to viewer</span>
            </button>
          </div>

          {/* Progress Section */}
          <div
            style={{
              padding: '18px 20px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div>
                <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                  Progress
                </span>
                <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                  {readableStage}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span
                  style={{
                    fontSize: '28px',
                    fontWeight: 700,
                    fontFamily: 'var(--font-mono)',
                    color: isCompleted
                      ? 'var(--success-text)'
                      : isStopped || isBypassed || health === 'warnings'
                        ? '#B45309'
                        : 'var(--danger-text)',
                  }}
                >
                  <RollingNumber
                    value={isBypassed ? 0 : clampedProgress}
                    suffix="%"
                    ariaLive="polite"
                  />
                </span>
              </div>
            </div>

            {/* Progress Bar */}
            <div
              role="progressbar"
              aria-label="Indexing progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isBypassed ? 0 : clampedProgress}
              style={{
                width: '100%',
                height: '8px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--canvas)',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  transform: `scaleX(${Math.max(0, Math.min(1, (isBypassed ? 0 : clampedProgress) / 100))})`,
                  transformOrigin: 'left center',
                  backgroundColor: isCompleted
                    ? 'var(--status-success)'
                    : isStopped || health === 'warnings'
                      ? 'var(--status-warning)'
                      : 'var(--primary)',
                  borderRadius: 'var(--radius-full)',
                  transition: 'transform 200ms var(--ease-standard)',
                }}
              />
            </div>

            {/* Sub-status and throughput */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: 'var(--muted)' }}>
              <span>
                <RollingNumber value={indexedCount} ariaLive="polite" /> of{' '}
                <RollingNumber value={totalPages} ariaLive="off" /> {totalPages === 1 ? 'page' : 'pages'} searchable
              </span>
              {uploadDetails?.speedMBps ? (
                <span>
                  <RollingNumber value={uploadDetails.speedMBps} suffix=" MB/s" ariaLive="off" />
                </span>
              ) : null}
            </div>
          </div>

          {/* Metric Cards Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: '12px',
            }}
          >
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <Layers size={13} aria-hidden="true" />
                <span>Total pages</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                <RollingNumber value={totalPages} ariaLive="polite" />
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--success-text)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <Zap size={13} aria-hidden="true" />
                <span>Text layer</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                <RollingNumber value={nativeCount} ariaLive="polite" />
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--danger-text)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <RefreshCw size={13} aria-hidden="true" />
                <span>OCR</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                <RollingNumber value={ocrCount} ariaLive="polite" />
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: warningCount > 0 ? '1px solid #FCD34D' : '1px solid var(--neutral-1)',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  color: warningCount > 0 ? '#B45309' : 'var(--muted)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontWeight: 600,
                }}
              >
                <AlertTriangle size={13} aria-hidden="true" />
                <span>Warnings</span>
              </div>
              <div
                style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  color: warningCount > 0 ? '#B45309' : 'var(--ink)',
                  marginTop: '4px',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                <RollingNumber value={warningCount} ariaLive="polite" />
              </div>
            </div>
          </div>

          {/* Interactive Page Grid */}
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                Pages (click to open)
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '11px' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--success-text)', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--status-success)' }} aria-hidden="true" />
                  Text layer
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--danger-text)', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} aria-hidden="true" />
                  OCR
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#B45309', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--status-warning)' }} aria-hidden="true" />
                  Warning
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--muted)', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--faint)' }} aria-hidden="true" />
                  Pending
                </span>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px',
                maxHeight: '140px',
                overflowY: 'auto',
                padding: '4px',
              }}
            >
              {totalPages > 0 ? (
                Array.from({ length: totalPages }).map((_, i) => {
                  const pNum = i + 1;
                  const pageRec = pages.find((p) => p.page_number === pNum);
                  const isIndexed = pageRec?.status === 'INDEXED';
                  const isWarning = unindexedSet.has(pNum);
                  const isNative =
                    pageRec?.route === 'NATIVE_DIGITAL' || (pageRec?.native_char_count ?? 0) > 50;

                  let bg = 'var(--canvas)';
                  let border = 'var(--neutral-1)';
                  let color = 'var(--muted)';
                  let stateLabel = 'pending';

                  if (isWarning) {
                    bg = '#FEF9E7';
                    border = '#FCD34D';
                    color = '#B45309';
                    stateLabel = 'unindexed warning';
                  } else if (isIndexed) {
                    if (isNative) {
                      bg = 'var(--success-surface)';
                      border = '#A7F3D0';
                      color = 'var(--success-text)';
                      stateLabel = 'indexed, text layer';
                    } else {
                      bg = 'var(--danger-surface)';
                      border = 'var(--danger-border)';
                      color = 'var(--danger-text)';
                      stateLabel = 'indexed, OCR';
                    }
                  }

                  return (
                    <button
                      key={pNum}
                      type="button"
                      className="btn-press"
                      onClick={() => {
                        setActivePage(pNum);
                        setIndexingModal(false);
                      }}
                      style={{
                        padding: '4px 8px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: bg,
                        border: `1px solid ${border}`,
                        color,
                        fontSize: '11px',
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                        transition:
                          'background-color 150ms var(--ease-standard), border-color 150ms var(--ease-standard), color 150ms var(--ease-standard)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                      aria-label={`Open page ${pNum} (${stateLabel})`}
                      title={`Page ${pNum}: ${stateLabel}`}
                    >
                      <span>p.{pNum}</span>
                      {isIndexed && !isWarning && <Check size={11} aria-hidden="true" />}
                      {isWarning && <AlertTriangle size={10} aria-hidden="true" />}
                    </button>
                  );
                })
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--muted)', padding: '12px' }}>
                  Waiting for pages...
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer Controls */}
        <div
          style={{
            padding: '16px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          {/* Left Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isBackgroundIndexing && !showConfirmCancel && (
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
            )}

            {isBackgroundIndexing && showConfirmCancel && (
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

            {document && (
              <button
                type="button"
                onClick={async () => {
                  const confirmed = await confirmDialog({
                    title: 'Close PDF?',
                    message:
                      'This frees active memory and stops indexing. Your PDF stays in the vault.',
                    confirmLabel: 'Close PDF',
                    variant: 'warning',
                  });
                  if (confirmed) {
                    offloadActiveDocument(false);
                    setIndexingModal(false);
                  }
                }}
                className="btn-ghost btn-press"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                }}
                title="Close this PDF and keep it in your vault"
              >
                <LogOut size={13} aria-hidden="true" />
                <span>Close PDF</span>
              </button>
            )}
          </div>

          {/* Right Action */}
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
            <span>Done</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
