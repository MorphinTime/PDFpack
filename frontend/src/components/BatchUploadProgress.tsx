'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { RollingNumber } from './RollingNumber';
import {
  Loader2,
  CheckCircle2,
  AlertTriangle,
  StopCircle,
  X,
  ChevronDown,
  ChevronUp,
  Clock,
  XCircle,
  Eye,
  UploadCloud,
  Plus,
} from 'lucide-react';

interface BatchUploadProgressProps {
  variant?: 'landing' | 'compact';
  onAddMore?: () => void;
  onOpenDocument?: (docId: string) => void;
}

export const BatchUploadProgress: React.FC<BatchUploadProgressProps> = ({
  variant = 'landing',
  onAddMore,
  onOpenDocument,
}) => {
  const {
    batchUploadState,
    cancelBatchUpload,
    clearBatchUploadState,
    loadDocumentById,
    setVaultModal,
    setBatchModal,
  } = useWorkstationStore();

  const [queueExpanded, setQueueExpanded] = useState(true);

  if (!batchUploadState) return null;

  const formatBytes = (bytes: number) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleOpenDoc = (docId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (onOpenDocument) {
      onOpenDocument(docId);
    } else {
      loadDocumentById(docId);
    }
  };

  // --------------------------------------------------------------------------
  // COMPACT VARIANT (Rendered as sleek docking strip atop active PDF viewport)
  // --------------------------------------------------------------------------
  if (variant === 'compact') {
    return (
      <div
        style={{
          width: '100%',
          backgroundColor: batchUploadState.isActive
            ? '#FFFFFF'
            : batchUploadState.failedCount > 0
              ? '#FFFBEB'
              : '#F0FDF4',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          zIndex: 20,
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.06)',
          transition: 'background-color 160ms var(--ease-standard)',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Top Progress Rail */}
        <div
          style={{
            height: '3px',
            width: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.06)',
            position: 'relative',
            overflow: 'hidden',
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

        {/* Compact Strip */}
        <div
          style={{
            height: '36px',
            padding: '0 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '12px',
          }}
        >
          {/* Left info */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
            {batchUploadState.isActive ? (
              <Loader2 size={14} className="spin-slow" color="var(--primary)" />
            ) : batchUploadState.failedCount > 0 ? (
              <AlertTriangle size={14} color="#D97706" />
            ) : (
              <CheckCircle2 size={14} color="#059669" />
            )}

            <span style={{ fontWeight: 600, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
              {batchUploadState.isActive
                ? `Ingesting (${batchUploadState.current}/${batchUploadState.total})`
                : batchUploadState.failedCount > 0
                  ? `Batch Complete with Warnings (${batchUploadState.completedCount}/${batchUploadState.total})`
                  : `Batch Ingestion Complete (${batchUploadState.completedCount} Files)`}
            </span>

            {batchUploadState.isActive && (
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--muted)',
                  fontSize: '11px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {batchUploadState.currentFilename}
              </span>
            )}

            {batchUploadState.speedMBps !== undefined && batchUploadState.speedMBps > 0 && (
              <span
                style={{
                  fontSize: '11px',
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--faint)',
                  whiteSpace: 'nowrap',
                }}
              >
                • {batchUploadState.speedMBps} MB/s
              </span>
            )}
          </div>

          {/* Right controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontWeight: 700,
                fontSize: '11px',
                color: 'var(--ink)',
              }}
            >
              {batchUploadState.overallPercent}%
            </span>

            <button
              type="button"
              onClick={() => setBatchModal(true)}
              style={{
                height: '24px',
                padding: '0 8px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--primary)',
                backgroundColor: 'rgba(229, 50, 45, 0.08)',
                border: '1px solid rgba(229, 50, 45, 0.2)',
                borderRadius: '4px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                cursor: 'pointer',
              }}
              title="Open full Batch Ingestion Modal"
            >
              <span>View Modal</span>
            </button>

            <button
              type="button"
              onClick={() => setQueueExpanded(!queueExpanded)}
              style={{
                height: '24px',
                padding: '0 8px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--body)',
                backgroundColor: queueExpanded ? 'rgba(0, 0, 0, 0.06)' : 'transparent',
                border: '1px solid var(--neutral-1)',
                borderRadius: '4px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                cursor: 'pointer',
              }}
            >
              <span>Queue ({batchUploadState.items.length})</span>
              {queueExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>

            {batchUploadState.isActive ? (
              <button
                type="button"
                onClick={cancelBatchUpload}
                style={{
                  height: '24px',
                  padding: '0 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#DC2626',
                  backgroundColor: '#FEF2F2',
                  border: '1px solid #FECACA',
                  borderRadius: '4px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
                title="Cancel batch ingestion"
              >
                <StopCircle size={12} />
                <span>Cancel</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={clearBatchUploadState}
                style={{
                  height: '24px',
                  padding: '0 8px',
                  fontSize: '11px',
                  fontWeight: 500,
                  color: 'var(--muted)',
                  backgroundColor: 'transparent',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: '4px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
                title="Dismiss status"
              >
                <X size={12} />
                <span>Dismiss</span>
              </button>
            )}
          </div>
        </div>

        {/* Floating Queue Drawer if expanded */}
        {queueExpanded && (
          <div
            style={{
              maxHeight: '180px',
              overflowY: 'auto',
              borderTop: '1px solid var(--neutral-1)',
              backgroundColor: '#FAFAFC',
            }}
          >
            {batchUploadState.items.map((item, index) => {
              const isActiveItem = item.status === 'uploading' || item.status === 'processing';
              return (
                <div
                  key={item.id}
                  style={{
                    padding: '6px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '11.5px',
                    gap: '10px',
                    borderBottom:
                      index < batchUploadState.items.length - 1
                        ? '1px solid rgba(0, 0, 0, 0.04)'
                        : 'none',
                    backgroundColor: isActiveItem ? 'rgba(229, 50, 45, 0.04)' : 'transparent',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                    {item.status === 'completed' && <CheckCircle2 size={14} strokeWidth={1.5} color="var(--status-success)" />}
                    {item.status === 'uploading' && <Loader2 size={14} strokeWidth={1.5} className="spin-slow" color="var(--primary)" />}
                    {item.status === 'processing' && <Loader2 size={14} strokeWidth={1.5} className="spin-slow" color="var(--status-warning)" />}
                    {item.status === 'pending' && <Clock size={13} color="var(--faint)" />}
                    {item.status === 'error' && <AlertTriangle size={13} color="#DC2626" />}
                    {item.status === 'cancelled' && <XCircle size={13} color="var(--faint)" />}

                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontWeight: isActiveItem ? 600 : 500,
                        color: item.status === 'error' ? '#DC2626' : 'var(--ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.name}
                    </span>
                    <span style={{ fontSize: '10.5px', color: 'var(--muted)', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>
                      {formatBytes(item.size)}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    {isActiveItem && (
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--primary)', fontWeight: 600 }}>
                        {item.progressPercent}%
                      </span>
                    )}

                    {item.status === 'completed' && item.documentId && (
                      <button
                        type="button"
                        onClick={(e) => handleOpenDoc(item.documentId!, e)}
                        style={{
                          height: '20px',
                          padding: '0 6px',
                          fontSize: '10.5px',
                          fontWeight: 600,
                          backgroundColor: '#DCFCE7',
                          color: '#166534',
                          border: 'none',
                          borderRadius: '3px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          cursor: 'pointer',
                        }}
                        title="Open in Viewport"
                      >
                        <Eye size={10} />
                        <span>Open</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // LANDING VARIANT (Full Cockpit placed directly in main workstation landing)
  // --------------------------------------------------------------------------
  return (
    <div
      style={{
        width: '100%',
        backgroundColor: batchUploadState.isActive
          ? 'var(--surface-alt)'
          : batchUploadState.failedCount > 0
            ? '#FFFBEB'
            : '#F0FDF4',
        border: '1px solid var(--neutral-1)',
        borderRadius: 'var(--radius-sm)',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        boxShadow: '0 4px 18px rgba(0, 0, 0, 0.06)',
        overflow: 'hidden',
        marginTop: '20px',
        animation: 'fadeIn 0.2s ease-out',
        textAlign: 'left',
        fontFamily: 'var(--font-sans)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Progress Rail */}
      <div
        style={{
          height: '4px',
          width: '100%',
          backgroundColor: 'rgba(0, 0, 0, 0.06)',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${batchUploadState.overallPercent}%`,
            backgroundColor:
              !batchUploadState.isActive && batchUploadState.failedCount > 0
                ? '#D97706'
                : !batchUploadState.isActive
                  ? '#059669'
                  : 'var(--primary)',
            transition: 'width 240ms var(--ease-standard)',
          }}
        />
      </div>

      {/* Main Metric Strip */}
      <div
        style={{
          padding: '14px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
        }}
      >
        {/* Left: Status Icon & Telemetry */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: 1 }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '8px',
              backgroundColor: batchUploadState.isActive
                ? 'rgba(229, 50, 45, 0.08)'
                : batchUploadState.failedCount > 0
                  ? 'rgba(217, 119, 6, 0.12)'
                  : 'rgba(5, 150, 105, 0.12)',
              border: `1px solid ${
                batchUploadState.isActive
                  ? 'rgba(229, 50, 45, 0.25)'
                  : batchUploadState.failedCount > 0
                    ? 'rgba(217, 119, 6, 0.3)'
                    : 'rgba(5, 150, 105, 0.3)'
              }`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              color: batchUploadState.isActive
                ? 'var(--primary)'
                : batchUploadState.failedCount > 0
                  ? '#D97706'
                  : '#059669',
            }}
          >
            {batchUploadState.isActive ? (
              <Loader2 size={20} className="spin-slow" />
            ) : batchUploadState.failedCount > 0 ? (
              <AlertTriangle size={20} />
            ) : (
              <CheckCircle2 size={20} />
            )}
          </div>

          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '14px',
                  fontWeight: 700,
                  color: 'var(--ink)',
                  letterSpacing: '-0.01em',
                }}
              >
                {batchUploadState.isActive ? (
                  <>
                    Batch Ingestion Active (<RollingNumber value={batchUploadState.current} ariaLive="polite" /> of{' '}
                    <RollingNumber value={batchUploadState.total} ariaLive="off" />)
                  </>
                ) : batchUploadState.failedCount > 0 ? (
                  <>
                    Batch Finished with Warnings (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" />/
                    <RollingNumber value={batchUploadState.total} ariaLive="off" /> Succeeded)
                  </>
                ) : (
                  <>
                    Batch Ingestion Complete (<RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> Files Verified)
                  </>
                )}
              </span>

              {batchUploadState.isActive ? (
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: 'rgba(229, 50, 45, 0.08)',
                    color: 'var(--primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      backgroundColor: 'var(--primary)',
                      display: 'inline-block',
                    }}
                  />
                  Uploading
                </span>
              ) : (
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor:
                      batchUploadState.failedCount > 0 ? '#FEF3C7' : '#DCFCE7',
                    color:
                      batchUploadState.failedCount > 0 ? '#92400E' : '#166534',
                  }}
                >
                  {batchUploadState.failedCount > 0 ? 'Finished with errors' : 'Done'}
                </span>
              )}
            </div>

            <div
              style={{
                fontSize: '12px',
                color: 'var(--muted)',
                marginTop: '3px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              {batchUploadState.isActive ? (
                <>
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--ink)',
                      fontWeight: 600,
                    }}
                  >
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
                  <span>•</span>
                  <span style={{ color: '#059669', fontWeight: 600 }}>
                    <RollingNumber value={batchUploadState.completedCount} ariaLive="polite" /> ready
                  </span>
                  {batchUploadState.failedCount > 0 && (
                    <>
                      <span>•</span>
                      <span style={{ color: '#DC2626', fontWeight: 600 }}>
                        <RollingNumber value={batchUploadState.failedCount} ariaLive="polite" /> failed
                      </span>
                    </>
                  )}
                </>
              ) : (
                <span>
                  {batchUploadState.failedCount === 0
                    ? 'All files passed SHA-256 verification and are indexed in local storage.'
                    : `${batchUploadState.failedCount} ${batchUploadState.failedCount === 1 ? 'file' : 'files'} failed during upload or indexing. Check the list below.`}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Percent, Toggle Queue, Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Monospace Overall Progress Badge */}
          <div
            style={{
              padding: '5px 12px',
              borderRadius: '6px',
              backgroundColor: 'rgba(0, 0, 0, 0.04)',
              border: '1px solid var(--neutral-1)',
              fontSize: '13px',
              fontWeight: 700,
              fontFamily: 'var(--font-mono)',
              color: 'var(--ink)',
              letterSpacing: '-0.02em',
            }}
          >
            <RollingNumber value={batchUploadState.overallPercent} suffix="%" ariaLive="polite" />
          </div>

          {/* Toggle Detailed Queue Drawer */}
          <button
            type="button"
            onClick={() => setQueueExpanded(!queueExpanded)}
            style={{
              height: '34px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              color: 'var(--body)',
              backgroundColor: queueExpanded ? 'rgba(0, 0, 0, 0.06)' : 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: '6px',
              cursor: 'pointer',
            }}
            title={queueExpanded ? 'Collapse queue drawer' : 'Expand queue details'}
          >
            <span>Queue ({batchUploadState.items.length})</span>
            {queueExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {/* Add more button if onAddMore provided */}
          {onAddMore && (
            <button
              type="button"
              onClick={onAddMore}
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
              title="Add more files to batch"
            >
              <Plus size={14} />
              <span>Add More</span>
            </button>
          )}

          {/* Stop / Cancel Batch (if active) */}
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
                gap: '5px',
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
              style={{
                height: '34px',
                padding: '0 14px',
                fontSize: '12px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'var(--muted)',
                borderRadius: '6px',
                border: '1px solid var(--neutral-1)',
                backgroundColor: 'var(--surface-alt)',
                cursor: 'pointer',
              }}
              title="Dismiss batch summary"
            >
              <X size={14} />
              <span>Dismiss</span>
            </button>
          )}
        </div>
      </div>

      {/* Expandable Queue Items Drawer */}
      {queueExpanded && (
        <div
          style={{
            borderTop: '1px solid var(--neutral-1)',
            maxHeight: '260px',
            overflowY: 'auto',
            backgroundColor: 'rgba(0, 0, 0, 0.015)',
          }}
        >
          <div style={{ padding: '2px 0' }}>
            {batchUploadState.items.map((item, index) => {
              const isActiveItem = item.status === 'uploading' || item.status === 'processing';
              return (
                <div
                  key={item.id}
                  style={{
                    padding: '9px 20px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '14px',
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
                      {item.status === 'pending' && <Clock size={16} color="var(--faint)" />}
                      {item.status === 'error' && <AlertTriangle size={16} color="#DC2626" />}
                      {item.status === 'cancelled' && <XCircle size={16} color="var(--faint)" />}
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
                            {item.totalPages ? (
                              <>
                                <RollingNumber value={item.totalPages} ariaLive="off" /> page(s) indexed
                              </>
                            ) : (
                              'Indexed & Ready'
                            )}
                            {item.unindexedPagesCount ? (
                              <>
                                {' '}• <RollingNumber value={item.unindexedPagesCount} ariaLive="off" /> warning(s)
                              </>
                            ) : null}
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
                            transition: 'transform 200ms var(--ease-standard)',
                            transform: `scaleX(${Math.max(0, Math.min(1, item.progressPercent / 100))})`,
                            transformOrigin: 'left center',
                            width: '100%',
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

                    {item.status === 'completed' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 600,
                            color: '#059669',
                            backgroundColor: '#DCFCE7',
                            padding: '2px 8px',
                            borderRadius: '4px',
                          }}
                        >
                          READY
                        </span>

                        {item.documentId && (
                          <button
                            type="button"
                            onClick={(e) => handleOpenDoc(item.documentId!, e)}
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
                            title="Open document in workstation viewport"
                          >
                            <Eye size={12} />
                            <span>Open</span>
                          </button>
                        )}
                      </div>
                    )}

                    {item.status === 'error' && (
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 600,
                          color: '#DC2626',
                          backgroundColor: '#FEE2E2',
                          padding: '2px 8px',
                          borderRadius: '4px',
                        }}
                      >
                        FAILED
                      </span>
                    )}

                    {item.status === 'cancelled' && (
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 500,
                          color: 'var(--faint)',
                          backgroundColor: 'rgba(0, 0, 0, 0.04)',
                          padding: '2px 8px',
                          borderRadius: '4px',
                        }}
                      >
                        CANCELLED
                      </span>
                    )}

                    {item.status === 'pending' && (
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 500,
                          color: 'var(--faint)',
                          backgroundColor: 'rgba(0, 0, 0, 0.04)',
                          padding: '2px 8px',
                          borderRadius: '4px',
                        }}
                      >
                        QUEUED
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
