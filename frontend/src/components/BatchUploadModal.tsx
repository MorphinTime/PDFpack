'use client';

import React, { useRef, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import {
  X,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  StopCircle,
  Clock,
  XCircle,
  Eye,
  Plus,
  ShieldCheck,
} from 'lucide-react';

export const BatchUploadModal: React.FC = () => {
  const {
    batchModalOpen,
    setBatchModal,
    batchUploadState,
    cancelBatchUpload,
    clearBatchUploadState,
    loadDocumentById,
    batchUploadFiles,
  } = useWorkstationStore();

  const addMoreInputRef = useRef<HTMLInputElement>(null);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!batchModalOpen) return;
      if (e.key === 'Escape') {
        setBatchModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [batchModalOpen, setBatchModal]);

  const { shouldRender, isExiting } = useModalPresence(batchModalOpen);

  if (!shouldRender || !batchUploadState) return null;

  const formatBytes = (bytes: number) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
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
    setBatchModal(false);
  };

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={() => setBatchModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-modal-title"
      style={{
        zIndex: 1100,
      }}
    >
      {/* Hidden File Input for Adding More Files */}
      <input
        ref={addMoreInputRef}
        type="file"
        accept=".pdf"
        multiple
        style={{ display: 'none' }}
        onChange={handleAddMoreFiles}
      />

      <div
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: 'min(760px, 94vw)',
          maxHeight: 'min(86vh, 720px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: 'var(--font-sans)',
          borderRadius: 'var(--radius-sm)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.22), 0 0 1px rgba(0, 0, 0, 0.3)',
          border: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ======================================================================
            1. EXECUTIVE MODAL HEADER
            ====================================================================== */}
        <div
          style={{
            padding: '16px 22px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
            gap: '14px',
            flexShrink: 0,
          }}
        >
          {/* Left: Icon & Title */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '8px',
                backgroundColor: batchUploadState.isActive
                  ? 'rgba(229, 50, 45, 0.08)'
                  : batchUploadState.failedCount > 0
                    ? 'rgba(217, 119, 6, 0.12)'
                    : 'rgba(5, 150, 105, 0.12)',
                border: `1px solid ${batchUploadState.isActive
                  ? 'rgba(229, 50, 45, 0.25)'
                  : batchUploadState.failedCount > 0
                    ? 'rgba(217, 119, 6, 0.3)'
                    : 'rgba(5, 150, 105, 0.3)'
                  }`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: batchUploadState.isActive
                  ? 'var(--primary)'
                  : batchUploadState.failedCount > 0
                    ? '#D97706'
                    : '#059669',
                flexShrink: 0,
              }}
            >
              {batchUploadState.isActive ? (
                <Loader2 size={18} className="spin-slow" />
              ) : batchUploadState.failedCount > 0 ? (
                <AlertTriangle size={18} />
              ) : (
                <CheckCircle2 size={18} />
              )}
            </div>

            <div>
              <h2
                id="batch-modal-title"
                style={{
                  fontSize: '16px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  margin: 0,
                }}
              >
                {batchUploadState.isActive ? (
                  <>
                    Batch PDF Ingestion (<RollingNumber value={batchUploadState.current} ariaLive="polite" /> of{' '}
                    <RollingNumber value={batchUploadState.total} ariaLive="off" />)
                  </>
                ) : batchUploadState.failedCount > 0 ? (
                  <>
                    Batch Ingestion Finished (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" />/
                    <RollingNumber value={batchUploadState.total} ariaLive="off" /> Succeeded)
                  </>
                ) : (
                  <>
                    Batch Ingestion Complete (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> Files Verified)
                  </>
                )}
              </h2>
            </div>
          </div>

          {/* Right: Percent Badge & Close Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <div
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(0, 0, 0, 0.04)',
                border: '1px solid var(--neutral-1)',
                fontSize: '13px',
                fontWeight: 500,
                fontFamily: 'var(--font-mono)',
                color: 'var(--ink)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <RollingNumber value={batchUploadState.overallPercent} suffix="%" ariaLive="polite" />
            </div>

            <button
              type="button"
              onClick={() => setBatchModal(false)}
              className="btn-ghost"
              title="Close Dialog (Esc) — Ingestion continues in background"
              style={{
                height: '32px',
                width: '32px',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--muted)',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Top Progress Rail */}
        <div
          style={{
            height: '4px',
            width: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.06)',
            position: 'relative',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              height: '100%',
              width: '100%',
              transform: `scaleX(${Math.max(0, Math.min(1, batchUploadState.overallPercent / 100))})`,
              transformOrigin: 'left center',
              backgroundColor:
                !batchUploadState.isActive && batchUploadState.failedCount > 0
                  ? 'var(--status-warning)'
                  : !batchUploadState.isActive
                    ? 'var(--status-success)'
                    : 'var(--primary)',
              transition: 'transform 200ms var(--ease-standard)',
            }}
          />
        </div>

        {/* ======================================================================
            2. LIVE TELEMETRY STRIP
            ====================================================================== */}
        <div
          style={{
            padding: '10px 22px',
            backgroundColor: 'var(--canvas)',
            borderBottom: '1px solid var(--neutral-1)',
            fontSize: '12px',
            color: 'var(--body)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
            {batchUploadState.isActive ? (
              <>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--ink)' }}>
                  {batchUploadState.currentFilename}
                </span>
                <span>•</span>
                <span style={{ color: 'var(--primary)', fontWeight: 500 }}>
                  {batchUploadState.currentStage || 'Processing...'}
                </span>
                <span>•</span>
                <span>
                  {formatBytes(batchUploadState.uploadedBytes)} of {formatBytes(batchUploadState.totalBytes)}
                </span>
                {batchUploadState.speedMBps !== undefined && batchUploadState.speedMBps > 0 && (
                  <>
                    <span>•</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--ink)' }}>
                      <RollingNumber value={batchUploadState.speedMBps} suffix=" MB/s" ariaLive="off" />
                    </span>
                  </>
                )}
              </>
            ) : (
              <span>
                {batchUploadState.failedCount === 0
                  ? 'All documents successfully indexed and ready for search.'
                  : `${batchUploadState.failedCount} drawing(s) encountered errors during ingestion. See details below.`}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: '#059669',
                backgroundColor: '#DCFCE7',
                padding: '2px 8px',
                borderRadius: '4px',
              }}
            >
              <RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> Ready
            </span>
            {batchUploadState.failedCount > 0 && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#DC2626',
                  backgroundColor: '#FEE2E2',
                  padding: '2px 8px',
                  borderRadius: '4px',
                }}
              >
                <RollingNumber value={batchUploadState.failedCount} ariaLive="polite" /> Failed
              </span>
            )}
          </div>
        </div>

        {/* ======================================================================
            3. SCROLLABLE QUEUE ITEMS LIST
            ====================================================================== */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '4px 0',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          {batchUploadState.items.map((item, index) => {
            const isActiveItem = item.status === 'uploading' || item.status === 'processing';
            return (
              <div
                key={item.id}
                style={{
                  padding: '10px 22px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  fontSize: '12.5px',
                  borderBottom:
                    index < batchUploadState.items.length - 1
                      ? '1px solid rgba(0, 0, 0, 0.04)'
                      : 'none',
                  backgroundColor: isActiveItem ? 'rgba(229, 50, 45, 0.04)' : 'transparent',
                  transition: 'background-color 0.15s ease',
                }}
              >
                {/* Left: Status Icon & File Info */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div style={{ flexShrink: 0 }}>
                    {item.status === 'completed' && <CheckCircle2 size={16} strokeWidth={1.5} color="var(--status-success)" />}
                    {item.status === 'uploading' && <Loader2 size={16} strokeWidth={1.5} className="spin-slow" color="var(--primary)" />}
                    {item.status === 'processing' && <Loader2 size={16} strokeWidth={1.5} className="spin-slow" color="var(--status-warning)" />}
                    {item.status === 'pending' && <Clock size={16} strokeWidth={1.5} color="var(--faint)" />}
                    {item.status === 'error' && <AlertTriangle size={16} strokeWidth={1.5} color="var(--danger-text)" />}
                    {item.status === 'cancelled' && <XCircle size={16} strokeWidth={1.5} color="var(--faint)" />}
                  </div>

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          fontWeight: isActiveItem ? 600 : 500,
                          color: item.status === 'error' ? '#DC2626' : 'var(--ink)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: '12.5px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.name}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          color: 'var(--muted)',
                          fontFamily: 'var(--font-mono)',
                          flexShrink: 0,
                        }}
                      >
                        {formatBytes(item.size)}
                      </span>
                    </div>

                    <div
                      style={{
                        fontSize: '11.5px',
                        marginTop: '2px',
                        color:
                          item.status === 'error'
                            ? '#DC2626'
                            : item.status === 'completed'
                              ? '#059669'
                              : isActiveItem
                                ? 'var(--primary)'
                                : 'var(--faint)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      {item.error ? (
                        <span>Error: {item.error}</span>
                      ) : item.status === 'completed' ? (
                        <span>
                          {item.totalPages ? `${item.totalPages} page(s) indexed` : 'Indexed & Ready'}
                          {item.unindexedPagesCount ? ` • ${item.unindexedPagesCount} warning(s)` : ''}
                        </span>
                      ) : (
                        <span>{item.stage}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Progress bar or status badge or quick action */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
                  {isActiveItem && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div
                        style={{
                          width: '120px',
                          height: '6px',
                          borderRadius: '3px',
                          backgroundColor: 'rgba(0, 0, 0, 0.08)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: '100%',
                            transform: `scaleX(${Math.max(0, Math.min(1, item.progressPercent / 100))})`,
                            transformOrigin: 'left center',
                            backgroundColor: 'var(--primary)',
                            borderRadius: '3px',
                            transition: 'transform 200ms var(--ease-standard)',
                          }}
                        />
                      </div>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '11px',
                          fontWeight: 600,
                          color: 'var(--ink)',
                          minWidth: '34px',
                          textAlign: 'right',
                        }}
                      >
                        {item.progressPercent}%
                      </span>
                    </div>
                  )}

                  {item.status === 'completed' && item.documentId && (
                    <button
                      type="button"
                      onClick={() => handleOpenDocument(item.documentId!)}
                      style={{
                        height: '26px',
                        padding: '0 10px',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        color: 'var(--surface-alt)',
                        backgroundColor: 'var(--primary)',
                        borderRadius: '4px',
                        border: 'none',
                        cursor: 'pointer',
                        boxShadow: 'var(--shadow-sm)',
                      }}
                      title="Open document immediately in workstation viewport"
                    >
                      <Eye size={12} />
                      <span>Open</span>
                    </button>
                  )}

                  {item.status === 'error' && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        color: 'var(--danger-text)',
                        backgroundColor: 'var(--danger-surface)',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      Failed
                    </span>
                  )}

                  {item.status === 'cancelled' && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        color: 'var(--faint)',
                        backgroundColor: 'rgba(0, 0, 0, 0.04)',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      Cancelled
                    </span>
                  )}

                  {item.status === 'pending' && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        color: 'var(--faint)',
                        backgroundColor: 'rgba(0, 0, 0, 0.04)',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      Queued
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* ======================================================================
            4. MODAL FOOTER ACTION CONTROLS
            ====================================================================== */}
        <div
          style={{
            padding: '12px 22px',
            backgroundColor: 'var(--surface-alt)',
            borderTop: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          {/* Left: Local processing note */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--muted)' }}>
            <ShieldCheck size={14} color="var(--muted)" />
            <span>Processed in your local session</span>
          </div>

          {/* Right: Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={() => addMoreInputRef.current?.click()}
              disabled={batchUploadState.isActive}
              style={{
                height: '34px',
                padding: '0 12px',
                fontSize: '12px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                color: 'var(--body)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                cursor: batchUploadState.isActive ? 'not-allowed' : 'pointer',
                opacity: batchUploadState.isActive ? 0.6 : 1,
              }}
              title="Add more PDF files to batch"
            >
              <Plus size={14} />
              <span>Add More</span>
            </button>

            {batchUploadState.isActive ? (
              <button
                type="button"
                onClick={cancelBatchUpload}
                style={{
                  height: '34px',
                  padding: '0 14px',
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  color: '#DC2626',
                  borderRadius: '6px',
                  border: '1px solid #FECACA',
                  backgroundColor: '#FEF2F2',
                  cursor: 'pointer',
                }}
                title="Stop processing remaining queued files"
              >
                <StopCircle size={14} />
                <span>Cancel Batch</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={clearBatchUploadState}
                className="btn-primary"
                style={{
                  height: '34px',
                  padding: '0 16px',
                  fontSize: '12px',
                  fontWeight: 600,
                  borderRadius: '6px',
                  cursor: 'pointer',
                }}
                title="Dismiss and close"
              >
                <span>Done</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
