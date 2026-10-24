'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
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
  ShieldCheck,
} from 'lucide-react';

export const IndexingStatusModal: React.FC = () => {
  const {
    document,
    indexingModalOpen,
    setIndexingModal,
    isBackgroundIndexing,
    uploadProgress,
    uploadStage,
    uploadDetails,
    cancelIndexing,
    offloadActiveDocument,
    setActivePage,
  } = useWorkstationStore();

  const [copiedId, setCopiedId] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (!indexingModalOpen) return null;

  const pages = document?.pages || [];
  const totalPages = document?.total_pages || pages.length || 0;
  const indexedCount = pages.filter((p) => p.status === 'INDEXED').length;
  const warningCount = (document?.unindexed_pages?.length || 0) + pages.filter((p) => p.status === 'PARTIAL_WARNING').length;
  const nativeCount = pages.filter((p) => p.route === 'NATIVE_DIGITAL' || ((p.native_char_count ?? 0) > 50)).length;
  const ocrCount = pages.filter((p) => p.route === 'SCANNED_RASTER' || p.route === 'LARGE_DRAWING' || p.route === 'HYBRID_MIXED').length;

  const isCompleted = !isBackgroundIndexing && (document?.status === 'READY_FOR_SEARCH' || document?.status === 'COMPLETED_WITH_WARNINGS');

  const handleCopyId = () => {
    if (!document?.document_id) return;
    navigator.clipboard.writeText(document.document_id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleCancelIndexing = async () => {
    await cancelIndexing();
    setConfirmCancel(false);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setIndexingModal(false);
        }
      }}
    >
      <div
        className="modal-surface"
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
                backgroundColor: isCompleted ? '#F0FDF4' : '#FDF2F2',
                border: isCompleted ? '1px solid rgba(5, 150, 105, 0.3)' : '1px solid rgba(229, 50, 45, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: isCompleted ? '#059669' : 'var(--primary)',
              }}
            >
              {isCompleted ? <ShieldCheck size={20} /> : <Cpu size={20} className={isBackgroundIndexing ? 'spin-slow' : ''} />}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', letterSpacing: '-0.01em', margin: 0 }}>
                  Pipeline Ingestion &amp; Indexing Engine
                </h3>
                <span
                  className="badge-secondary"
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    padding: '2px 10px',
                    backgroundColor: isCompleted ? '#F0FDF4' : isBackgroundIndexing ? '#FEF9E7' : 'var(--canvas)',
                    color: isCompleted ? '#059669' : isBackgroundIndexing ? '#D97706' : 'var(--muted)',
                    borderColor: isCompleted ? 'rgba(5, 150, 105, 0.3)' : isBackgroundIndexing ? 'rgba(217, 119, 6, 0.3)' : 'var(--neutral-1)',
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      backgroundColor: isCompleted ? '#059669' : isBackgroundIndexing ? '#D97706' : 'var(--faint)',
                    }}
                  />
                  {isCompleted
                    ? 'Search Ready'
                    : isBackgroundIndexing
                    ? 'Active Air-Gapped Extraction'
                    : uploadStage || 'Idle'}
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Real-time concurrent extraction, dual-route vectorization &amp; fail-closed auditing
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIndexingModal(false)}
            className="btn-ghost"
            style={{
              height: '32px',
              width: '32px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            title="Close dialog (Indexing continues safely in background)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '24px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '18px', backgroundColor: 'var(--canvas)' }}>
          {/* Document Header Card */}
          <div
            style={{
              padding: '14px 18px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', overflow: 'hidden' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.25)',
                  color: 'var(--primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <FileText size={20} />
              </div>
              <div style={{ overflow: 'hidden' }}>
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
                  {document?.filename || 'Unknown Document'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '3px' }}>
                  {document?.document_id && (
                    <button
                      type="button"
                      onClick={handleCopyId}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--muted)',
                        cursor: 'pointer',
                        fontSize: '11px',
                        fontFamily: 'var(--font-mono)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: 0,
                      }}
                      title="Copy Document UUID"
                    >
                      <span>UUID: {document.document_id.slice(0, 8)}...</span>
                      {copiedId ? <Check size={12} color="#059669" /> : <Copy size={12} />}
                    </button>
                  )}
                  {document?.file_size_bytes ? (
                    <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                      {(document.file_size_bytes / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  ) : null}
                  <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                    {totalPages} total pages
                  </span>
                </div>
              </div>
            </div>

            {/* Quick action: View directly */}
            <button
              type="button"
              onClick={() => setIndexingModal(false)}
              className="btn-ghost"
              style={{
                height: '32px',
                padding: '0 12px',
                fontSize: '12px',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <Eye size={13} />
              <span>Inspect in Workstation</span>
            </button>
          </div>

          {/* Progress Section */}
          <div
            style={{
              padding: '18px 20px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 }}>
                  Extraction Pipeline Progress
                </span>
                <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)', marginTop: '2px' }}>
                  {uploadStage || (isCompleted ? 'INDEXED' : 'PROCESSING')}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span
                  style={{
                    fontSize: '28px',
                    fontWeight: 700,
                    fontFamily: 'var(--font-mono)',
                    color: isCompleted ? '#059669' : 'var(--primary)',
                  }}
                >
                  {uploadProgress}%
                </span>
              </div>
            </div>

            {/* Progress Bar */}
            <div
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
                  width: `${Math.min(100, Math.max(0, uploadProgress))}%`,
                  height: '100%',
                  backgroundColor: isCompleted ? '#059669' : 'var(--primary)',
                  borderRadius: 'var(--radius-full)',
                  transition: 'width 0.25s ease-out',
                }}
              />
            </div>

            {/* Sub-status and throughput */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: 'var(--muted)' }}>
              <span>
                {indexedCount} of {totalPages} sheets ready for coordinate search
              </span>
              {uploadDetails?.speedMBps ? (
                <span>Throughput: {uploadDetails.speedMBps} MB/s</span>
              ) : (
                <span>Progressive Unlock: Full workstation interactive</span>
              )}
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
            {/* Card 1: Total Sheets */}
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <Layers size={13} />
                <span>Total Sheets</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {totalPages}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--faint)', marginTop: '2px' }}>
                Engineering drawings
              </div>
            </div>

            {/* Card 2: Native Digital Vector */}
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: '#059669', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <Zap size={13} />
                <span>Native Vector</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: '#059669', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {nativeCount}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--faint)', marginTop: '2px' }}>
                Exact vector precision
              </div>
            </div>

            {/* Card 3: Tiled OCR Passes */}
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <RefreshCw size={13} />
                <span>Tiled OCR</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {ocrCount}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--faint)', marginTop: '2px' }}>
                Multi-angle rotated
              </div>
            </div>

            {/* Card 4: Audit & Warnings */}
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: warningCount > 0 ? '1px solid rgba(217, 119, 6, 0.4)' : '1px solid var(--neutral-1)',
              }}
            >
              <div style={{ fontSize: '11px', color: warningCount > 0 ? '#D97706' : 'var(--muted)', display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                <AlertTriangle size={13} />
                <span>Fail-Closed</span>
              </div>
              <div style={{ fontSize: '20px', fontWeight: 700, color: warningCount > 0 ? '#D97706' : 'var(--ink)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {warningCount}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--faint)', marginTop: '2px' }}>
                {warningCount === 0 ? 'Zero compliance flaws' : 'Audit gate applied'}
              </div>
            </div>
          </div>

          {/* Engineering & Safety Compliance Standards Strip */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <ShieldCheck size={14} color="var(--primary)" />
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    color: 'var(--ink)',
                  }}
                >
                  Audited Engineering &amp; Safety Standards
                </span>
              </div>
              <span
                style={{
                  fontSize: '10px',
                  color: '#059669',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#059669' }} />
                Active Pipeline Enforcement
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: '8px',
              }}
            >
              {/* Standard 1: OSHA 1910 PSM */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="OSHA 1910.119 Process Safety Management"
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  OSHA 1910 PSM
                </span>
                <span style={{ fontSize: '10px', color: 'var(--muted)' }}>Fail-Closed Isolation Gate</span>
              </div>

              {/* Standard 2: ISA-5.1 P&ID */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="ISA-5.1 Instrumentation Symbols & Identification"
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  ISA-5.1
                </span>
                <span style={{ fontSize: '10px', color: 'var(--muted)' }}>P&amp;ID Tag Grammar</span>
              </div>

              {/* Standard 3: FIPS 180-4 SHA-256 */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="FIPS 180-4 Cryptographic Hash Standard"
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  FIPS 180-4
                </span>
                <span style={{ fontSize: '10px', color: 'var(--muted)' }}>SHA-256 Tamper Proof</span>
              </div>

              {/* Standard 4: ISO 19005-1 PDF/A */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="ISO 19005-1 Archival PDF/A Standard"
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  ISO 19005-1
                </span>
                <span style={{ fontSize: '10px', color: 'var(--muted)' }}>Lossless PDF/A Stream</span>
              </div>
            </div>
          </div>

          {/* Interactive Sheet Grid Matrix */}
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                Sheet Matrix &amp; Route Allocation (Click sheet to inspect)
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '11px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#059669', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#059669' }} />
                  Native Vector
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--primary)', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} />
                  Tiled OCR
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#D97706', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#D97706' }} />
                  Warning
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--faint)', fontWeight: 500 }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--faint)' }} />
                  Pending
                </span>
              </div>
            </div>

            {/* Chips Grid */}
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
                  const isWarning = pageRec?.status === 'PARTIAL_WARNING' || document?.unindexed_pages?.includes(pNum);
                  const isNative = pageRec?.route === 'NATIVE_DIGITAL' || ((pageRec?.native_char_count ?? 0) > 50);

                  let bg = 'var(--canvas)';
                  let border = 'var(--neutral-1)';
                  let color = 'var(--muted)';

                  if (isWarning) {
                    bg = '#FEF9E7';
                    border = 'rgba(217, 119, 6, 0.4)';
                    color = '#D97706';
                  } else if (isIndexed) {
                    if (isNative) {
                      bg = '#F0FDF4';
                      border = 'rgba(5, 150, 105, 0.35)';
                      color = '#059669';
                    } else {
                      bg = '#FDF2F2';
                      border = 'rgba(229, 50, 45, 0.35)';
                      color = 'var(--primary)';
                    }
                  } else if (isBackgroundIndexing) {
                    bg = '#FEF9E7';
                    border = 'rgba(217, 119, 6, 0.2)';
                    color = '#D97706';
                  }

                  return (
                    <button
                      key={pNum}
                      type="button"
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
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                      title={`Page ${pNum} - ${isIndexed ? (isNative ? 'Native Digital' : 'Tiled OCR') : 'Processing'}. Click to view.`}
                    >
                      <span>p.{pNum}</span>
                      {isIndexed && <Check size={11} />}
                    </button>
                  );
                })
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--muted)', padding: '12px' }}>
                  Awaiting inventory stage...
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
            {isBackgroundIndexing && !confirmCancel ? (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="btn-secondary"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                }}
                title="Stop background indexing immediately"
              >
                <StopCircle size={14} />
                <span>Stop Indexing</span>
              </button>
            ) : isBackgroundIndexing && confirmCancel ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={handleCancelIndexing}
                  className="btn-primary"
                  style={{
                    height: '34px',
                    padding: '0 12px',
                    fontSize: '12px',
                  }}
                >
                  <StopCircle size={14} />
                  <span>Confirm Stop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  className="btn-ghost"
                  style={{
                    height: '34px',
                    padding: '0 10px',
                    fontSize: '12px',
                  }}
                >
                  Keep Running
                </button>
              </div>
            ) : null}

            {document && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Offload document? This immediately frees active RAM and aborts background work.')) {
                    offloadActiveDocument(false);
                    setIndexingModal(false);
                  }
                }}
                className="btn-ghost"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                }}
                title="Evicts memory and cancels indexing immediately"
              >
                <LogOut size={13} />
                <span>Offload &amp; Evict</span>
              </button>
            )}
          </div>

          {/* Right Action: Done / Continue working */}
          <button
            type="button"
            onClick={() => setIndexingModal(false)}
            className="btn-primary"
            style={{
              height: '36px',
              padding: '0 18px',
              fontSize: '13px',
            }}
          >
            <span>Continue Working</span>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
