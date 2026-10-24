'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Cpu,
  X,
  CheckCircle2,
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
import { PageRoute, PageStatus } from '../types';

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
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(3, 7, 18, 0.82)',
        backdropFilter: 'blur(8px)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        animation: 'fadeIn 0.15s ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setIndexingModal(false);
        }
      }}
    >
      <div
        className="glass-panel"
        style={{
          width: '780px',
          maxWidth: '96vw',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#0c1322',
          border: '1px solid rgba(56, 189, 248, 0.3)',
          boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.85), 0 0 35px rgba(56, 189, 248, 0.15)',
          borderRadius: '12px',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(90deg, rgba(16, 23, 40, 0.95), rgba(12, 19, 34, 0.95))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                backgroundColor: isCompleted ? 'rgba(16, 185, 129, 0.15)' : 'rgba(56, 189, 248, 0.15)',
                border: isCompleted ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(56, 189, 248, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: isCompleted ? '#10b981' : '#38bdf8',
              }}
            >
              {isCompleted ? <ShieldCheck size={18} /> : <Cpu size={18} className={isBackgroundIndexing ? 'spin-slow' : ''} />}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#f1f5f9', letterSpacing: '-0.01em' }}>
                  Pipeline Ingestion & Indexing Engine
                </h3>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    padding: '2px 8px',
                    borderRadius: '9999px',
                    backgroundColor: isCompleted
                      ? 'rgba(16, 185, 129, 0.15)'
                      : isBackgroundIndexing
                      ? 'rgba(56, 189, 248, 0.15)'
                      : 'rgba(148, 163, 184, 0.15)',
                    color: isCompleted ? '#10b981' : isBackgroundIndexing ? '#38bdf8' : '#94a3b8',
                    border: isCompleted
                      ? '1px solid rgba(16, 185, 129, 0.3)'
                      : isBackgroundIndexing
                      ? '1px solid rgba(56, 189, 248, 0.3)'
                      : '1px solid rgba(148, 163, 184, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      backgroundColor: isCompleted ? '#10b981' : isBackgroundIndexing ? '#38bdf8' : '#94a3b8',
                      boxShadow: isBackgroundIndexing ? '0 0 8px #38bdf8' : 'none',
                    }}
                  />
                  {isCompleted
                    ? 'Search Ready'
                    : isBackgroundIndexing
                    ? 'Active Air-Gapped Extraction'
                    : uploadStage || 'Idle'}
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                Real-time concurrent extraction, dual-route vectorization & fail-closed auditing
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIndexingModal(false)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-tertiary)',
              cursor: 'pointer',
              padding: '6px',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
              e.currentTarget.style.color = '#f1f5f9';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = 'var(--text-tertiary)';
            }}
            title="Close dialog (Indexing continues safely in background)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Document Header Card */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', overflow: 'hidden' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(56, 189, 248, 0.1)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  color: '#38bdf8',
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
                    color: '#f8fafc',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={document?.filename || 'No document loaded'}
                >
                  {document?.filename || 'Unknown Document'}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '3px' }}>
                  {document?.document_id && (
                    <button
                      type="button"
                      onClick={handleCopyId}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-tertiary)',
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
                      {copiedId ? <Check size={11} style={{ color: '#10b981' }} /> : <Copy size={11} />}
                    </button>
                  )}
                  {document?.file_size_bytes ? (
                    <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                      {(document.file_size_bytes / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  ) : null}
                  <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                    {totalPages} total pages
                  </span>
                </div>
              </div>
            </div>

            {/* Quick action: View directly */}
            <button
              type="button"
              onClick={() => setIndexingModal(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '6px',
                backgroundColor: 'rgba(56, 189, 248, 0.1)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                color: '#38bdf8',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.2)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.1)';
              }}
            >
              <Eye size={13} />
              <span>Inspect in Workstation</span>
            </button>
          </div>

          {/* Progress Section */}
          <div
            style={{
              padding: '16px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>
                  Extraction Pipeline Progress
                </span>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#e2e8f0', marginTop: '2px' }}>
                  {uploadStage || (isCompleted ? 'INDEXED' : 'PROCESSING')}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span
                  style={{
                    fontSize: '24px',
                    fontWeight: 700,
                    fontFamily: 'var(--font-mono)',
                    color: isCompleted ? '#10b981' : '#38bdf8',
                    textShadow: isCompleted ? '0 0 12px rgba(16, 185, 129, 0.3)' : '0 0 12px rgba(56, 189, 248, 0.3)',
                  }}
                >
                  {uploadProgress}%
                </span>
              </div>
            </div>

            {/* Glowing Shimmer Progress Bar */}
            <div
              style={{
                width: '100%',
                height: '8px',
                borderRadius: '4px',
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, uploadProgress))}%`,
                  height: '100%',
                  background: isCompleted
                    ? 'linear-gradient(90deg, #10b981, #059669)'
                    : 'linear-gradient(90deg, #0284c7, #38bdf8, #06b6d4)',
                  borderRadius: '4px',
                  boxShadow: isCompleted ? '0 0 10px #10b981' : '0 0 10px #38bdf8',
                  transition: 'width 0.25s ease-out',
                }}
              />
            </div>

            {/* Sub-status and throughput */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-tertiary)' }}>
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
              gap: '10px',
            }}
          >
            {/* Card 1: Total Sheets */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Layers size={12} />
                <span>Total Sheets</span>
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#f1f5f9', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {totalPages}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Engineering drawings
              </div>
            </div>

            {/* Card 2: Native Digital Vector */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid rgba(16, 185, 129, 0.2)',
              }}
            >
              <div style={{ fontSize: '11px', color: '#10b981', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Zap size={12} />
                <span>Native Vector</span>
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#10b981', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {nativeCount}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Exact vector precision
              </div>
            </div>

            {/* Card 3: Tiled OCR Passes */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid rgba(56, 189, 248, 0.2)',
              }}
            >
              <div style={{ fontSize: '11px', color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <RefreshCw size={12} />
                <span>Tiled OCR</span>
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#38bdf8', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {ocrCount}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Multi-angle rotated
              </div>
            </div>

            {/* Card 4: Audit & Warnings */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface)',
                border: warningCount > 0 ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid var(--border-hairline)',
              }}
            >
              <div style={{ fontSize: '11px', color: warningCount > 0 ? '#f59e0b' : 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <AlertTriangle size={12} />
                <span>Fail-Closed</span>
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: warningCount > 0 ? '#f59e0b' : '#94a3b8', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                {warningCount}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                {warningCount === 0 ? 'Zero compliance flaws' : 'Audit gate applied'}
              </div>
            </div>
          </div>

          {/* Engineering & Safety Compliance Standards Strip */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              border: '1px solid rgba(56, 189, 248, 0.18)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <ShieldCheck size={14} color="#38bdf8" />
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Audited Engineering & Safety Standards
                </span>
              </div>
              <span
                style={{
                  fontSize: '10px',
                  fontFamily: 'var(--font-mono)',
                  color: '#10b981',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#10b981' }} />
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
                  borderRadius: '6px',
                  backgroundColor: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="OSHA 1910.119 Process Safety Management: Enforces fail-closed export gates preventing incomplete hazardous isolation packages."
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#f8fafc', fontFamily: 'var(--font-mono)' }}>
                  OSHA 1910 PSM
                </span>
                <span style={{ fontSize: '10px', color: '#94a3b8' }}>Fail-Closed Isolation Gate</span>
              </div>

              {/* Standard 2: ISA-5.1 P&ID */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="ISA-5.1 Instrumentation Symbols & Identification: Automated vertical reassembly of P&ID stacked instrument balloons into compound tags."
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#f8fafc', fontFamily: 'var(--font-mono)' }}>
                  ISA-5.1
                </span>
                <span style={{ fontSize: '10px', color: '#94a3b8' }}>P&ID Tag Grammar</span>
              </div>

              {/* Standard 3: FIPS 180-4 SHA-256 */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="FIPS 180-4 Cryptographic Hash Standard: SHA-256 tamper-evident sealing with 0400 read-only file custody verification."
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#f8fafc', fontFamily: 'var(--font-mono)' }}>
                  FIPS 180-4
                </span>
                <span style={{ fontSize: '10px', color: '#94a3b8' }}>SHA-256 Tamper Proof</span>
              </div>

              {/* Standard 4: ISO 19005-1 PDF/A */}
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
                title="ISO 19005-1 Archival PDF/A Standard: Two-phase XREF table verification with lossless vector preservation (zero raster flattening)."
              >
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#f8fafc', fontFamily: 'var(--font-mono)' }}>
                  ISO 19005-1
                </span>
                <span style={{ fontSize: '10px', color: '#94a3b8' }}>Lossless PDF/A Stream</span>
              </div>
            </div>
          </div>

          {/* Interactive Sheet Grid Matrix */}
          <div
            style={{
              padding: '14px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: '#e2e8f0' }}>
                Sheet Matrix & Route Allocation (Click sheet to inspect)
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '10px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#10b981' }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981' }} />
                  Native Vector
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#38bdf8' }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#38bdf8' }} />
                  Tiled OCR
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#f59e0b' }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#f59e0b' }} />
                  Warning
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#64748b' }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#64748b' }} />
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
                  const isNative = pageRec?.route === 'NATIVE_DIGITAL' || (pageRec?.native_char_count && pageRec.native_char_count > 50);

                  let bg = 'rgba(255, 255, 255, 0.04)';
                  let border = 'rgba(255, 255, 255, 0.08)';
                  let color = '#64748b';

                  if (isWarning) {
                    bg = 'rgba(245, 158, 11, 0.15)';
                    border = 'rgba(245, 158, 11, 0.4)';
                    color = '#f59e0b';
                  } else if (isIndexed) {
                    if (isNative) {
                      bg = 'rgba(16, 185, 129, 0.15)';
                      border = 'rgba(16, 185, 129, 0.35)';
                      color = '#10b981';
                    } else {
                      bg = 'rgba(56, 189, 248, 0.15)';
                      border = 'rgba(56, 189, 248, 0.35)';
                      color = '#38bdf8';
                    }
                  } else if (isBackgroundIndexing) {
                    bg = 'rgba(56, 189, 248, 0.06)';
                    border = 'rgba(56, 189, 248, 0.2)';
                    color = '#7dd3fc';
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
                        borderRadius: '4px',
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
                        gap: '3px',
                      }}
                      title={`Page ${pNum} - ${isIndexed ? (isNative ? 'Native Digital' : 'Tiled OCR') : 'Processing'}. Click to view.`}
                    >
                      <span>p.{pNum}</span>
                      {isIndexed && <Check size={10} />}
                    </button>
                  );
                })
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', padding: '12px' }}>
                  Awaiting inventory stage...
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer Controls */}
        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid var(--border-hairline)',
            backgroundColor: 'var(--bg-panel)',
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
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#ef4444',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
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
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 12px',
                    borderRadius: '6px',
                    backgroundColor: '#ef4444',
                    border: '1px solid #ef4444',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <StopCircle size={14} />
                  <span>Confirm Stop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    background: 'transparent',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                    fontSize: '12px',
                    cursor: 'pointer',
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
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(148, 163, 184, 0.1)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                  fontSize: '12px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
                title="Evicts memory and cancels indexing immediately"
              >
                <LogOut size={13} />
                <span>Offload & Evict</span>
              </button>
            )}
          </div>

          {/* Right Action: Done / Continue working */}
          <button
            type="button"
            onClick={() => setIndexingModal(false)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 18px',
              borderRadius: '6px',
              backgroundColor: '#0284c7',
              border: '1px solid #38bdf8',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              boxShadow: '0 0 15px rgba(2, 132, 199, 0.4)',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = '#0369a1';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = '#0284c7';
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
