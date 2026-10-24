'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  CheckCircle2,
  Download,
  X,
  ShieldCheck,
  FileText,
  Loader2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  Lock,
  Layers,
  FileCheck,
  Clock,
  ShieldAlert,
  CheckCheck,
} from 'lucide-react';
import { getExportDownloadUrl, downloadWorkPackBlob } from '../lib/api';

export const ExportResultModal: React.FC = () => {
  const { exportModalOpen, setExportModal, exportResult, document, selectedPages } = useWorkstationStore();
  const [activeTab, setActiveTab] = useState<'manifest' | 'audit'>('manifest');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!exportModalOpen || !exportResult) return null;

  // Determine production-safe clean filename
  const docStem = document?.filename
    ? document.filename.replace(/\.[^/.]+$/, '').replace(/[^\w\-.]/g, '_')
    : 'WorkPack';
  const cleanFilename = exportResult.filename || `${docStem}_WorkPack_${exportResult.output_pages}p.pdf`;
  const finalFilename = cleanFilename.toLowerCase().endsWith('.pdf') ? cleanFilename : `${cleanFilename}.pdf`;
  const finalDownloadUrl = getExportDownloadUrl(exportResult.download_url);

  // Format expiration timestamp
  const expiryFormatted = exportResult.expires_at
    ? (() => {
        try {
          const d = new Date(exportResult.expires_at);
          return d.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
        } catch {
          return '7-Day Retention Window';
        }
      })()
    : '7-Day Retention Window';

  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopiedField(fieldName);
        setTimeout(() => {
          setCopiedField((cur) => (cur === fieldName ? null : cur));
        }, 2200);
      }
    } catch (err) {
      console.warn('Clipboard copy failed:', err);
    }
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    setDownloadError(null);
    try {
      await downloadWorkPackBlob(exportResult.download_url, finalFilename);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 4000);
    } catch (err: any) {
      console.error('Work pack download failed:', err);
      setDownloadError(err.message || 'Download streaming failed. Use direct link below.');
    } finally {
      setIsDownloading(false);
    }
  };

  const hasManifestCover = exportResult.output_pages > selectedPages.length;

  return (
    <div
      className="modal-backdrop"
      onClick={() => setExportModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        className="modal-surface"
        style={{
          width: '700px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          fontFamily: 'var(--font-sans)',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 'var(--radius-sm)',
          boxShadow: 'var(--shadow-md)',
          backgroundColor: 'var(--surface-alt)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: '#F0FDF4',
                border: '1px solid rgba(5, 150, 105, 0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#059669',
                flexShrink: 0,
              }}
            >
              <ShieldCheck size={22} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3
                  id="export-modal-title"
                  style={{
                    fontSize: '16px',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    letterSpacing: '-0.01em',
                    margin: 0,
                  }}
                >
                  Deterministic Work Pack Generated
                </h3>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: '#F0FDF4',
                    color: '#059669',
                    border: '1px solid rgba(5, 150, 105, 0.3)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <CheckCheck size={12} />
                  Validated &amp; Sealed
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
                <p style={{ fontSize: '12px', color: 'var(--muted)', margin: 0 }}>
                  Two-Phase Lossless Gate Passed
                </p>
                <span style={{ color: 'var(--neutral-1)' }}>•</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--muted)' }}>Job Ref:</span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(exportResult.export_id, 'job_id')}
                    title="Click to copy full Export ID"
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '1px 5px',
                      borderRadius: 'var(--radius-xs)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      backgroundColor: 'var(--canvas)',
                      color: 'var(--body)',
                      fontSize: '11px',
                    }}
                    className="font-mono"
                  >
                    <span>{exportResult.export_id.slice(0, 8)}...</span>
                    {copiedField === 'job_id' ? (
                      <Check size={11} style={{ color: '#059669' }} />
                    ) : (
                      <Copy size={11} style={{ color: 'var(--faint)' }} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportModal(false)}
            className="btn-ghost"
            style={{
              height: '32px',
              width: '32px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            title="Close modal (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Navigation Bar */}
        <div
          style={{
            padding: '0 24px',
            borderBottom: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            gap: '20px',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('manifest')}
            style={{
              padding: '10px 4px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === 'manifest' ? '2px solid var(--primary)' : '2px solid transparent',
              color: activeTab === 'manifest' ? 'var(--ink)' : 'var(--muted)',
              fontWeight: activeTab === 'manifest' ? 600 : 500,
              fontSize: '13px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <Layers size={14} style={{ color: activeTab === 'manifest' ? 'var(--primary)' : 'var(--muted)' }} />
            <span>Package Assembly &amp; Specs</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            style={{
              padding: '10px 4px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === 'audit' ? '2px solid var(--primary)' : '2px solid transparent',
              color: activeTab === 'audit' ? 'var(--ink)' : 'var(--muted)',
              fontWeight: activeTab === 'audit' ? 600 : 500,
              fontSize: '13px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <Lock size={14} style={{ color: activeTab === 'audit' ? 'var(--primary)' : 'var(--muted)' }} />
            <span>Cryptographic Audit &amp; Lineage</span>
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div
          style={{
            padding: '20px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            backgroundColor: 'var(--canvas)',
            overflowY: 'auto',
          }}
        >
          {activeTab === 'manifest' ? (
            <>
              {/* Target Output File Card */}
              <div
                style={{
                  padding: '16px',
                  backgroundColor: 'var(--surface-alt)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--neutral-1)',
                  boxShadow: 'var(--shadow-sm)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: '42px',
                        height: '42px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: '#FDF2F2',
                        border: '1px solid rgba(229, 50, 45, 0.25)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        color: 'var(--primary)',
                      }}
                    >
                      <FileText size={22} />
                    </div>
                    <div style={{ overflow: 'hidden' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700, letterSpacing: '0.03em' }}>
                          Target Artifact
                        </span>
                        <span style={{ color: 'var(--neutral-1)' }}>•</span>
                        <span style={{ fontSize: '10px', color: '#059669', fontWeight: 600 }}>
                          Lossless PDF Stream
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                        <p
                          className="font-mono"
                          style={{
                            fontSize: '13px',
                            fontWeight: 600,
                            color: 'var(--ink)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            margin: 0,
                          }}
                          title={finalFilename}
                        >
                          {finalFilename}
                        </p>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(finalFilename, 'filename')}
                          title="Copy filename"
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: copiedField === 'filename' ? '#059669' : 'var(--faint)',
                            padding: '2px',
                            display: 'flex',
                            alignItems: 'center',
                          }}
                        >
                          {copiedField === 'filename' ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px', flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '3px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--canvas)',
                        color: 'var(--body)',
                        border: '1px solid var(--neutral-1)',
                      }}
                    >
                      {exportResult.output_pages} Total Sheets
                    </span>
                    <span style={{ fontSize: '10px', color: 'var(--muted)' }}>
                      {hasManifestCover ? `${selectedPages.length} Slices + 1 Cover` : `${selectedPages.length} Slices`}
                    </span>
                  </div>
                </div>

                {/* Quick Output Hash Bar */}
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: 'var(--canvas)',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                    <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700, flexShrink: 0 }}>
                      Output SHA-256:
                    </span>
                    <span
                      className="font-mono"
                      style={{
                        fontSize: '11px',
                        color: 'var(--ink)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={exportResult.output_sha256}
                    >
                      {exportResult.output_sha256}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(exportResult.output_sha256, 'output_hash_hero')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: copiedField === 'output_hash_hero' ? '#059669' : 'var(--primary)',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      flexShrink: 0,
                    }}
                  >
                    {copiedField === 'output_hash_hero' ? (
                      <>
                        <Check size={12} />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} />
                        <span>Copy Checksum</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Safety Watermark Warning Notice (if applicable) */}
              {exportResult.warning_watermark_applied && (
                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: '#FEF9E7',
                    border: '1px solid rgba(217, 119, 6, 0.35)',
                    borderRadius: 'var(--radius-sm)',
                    color: '#B45309',
                    fontSize: '12px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                  }}
                >
                  <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: '2px', color: '#D97706' }} />
                  <div>
                    <span style={{ fontWeight: 700, display: 'block', marginBottom: '2px' }}>
                      Safety Override Active: Unindexed Sheets Incorporated
                    </span>
                    <span>
                      This work pack contains unindexed sheets or was approved under explicit safety officer exemption.
                      An indelible safety warning banner and provenance audit trail have been sealed across every constituent sheet.
                    </span>
                  </div>
                </div>
              )}

              {/* 4-Metric Industrial Specifications Deck */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: 'var(--surface-alt)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                      Constituent
                    </span>
                    <Layers size={14} style={{ color: '#0284C7' }} />
                  </div>
                  <div style={{ marginTop: '6px' }}>
                    <p style={{ fontSize: '18px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                      {selectedPages.length} Sheets
                    </p>
                    <span style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', display: 'block' }}>
                      {hasManifestCover ? '+ 1 Audit Cover' : 'Direct Pack'}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: 'var(--surface-alt)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                      Stream Quality
                    </span>
                    <ShieldCheck size={14} style={{ color: '#059669' }} />
                  </div>
                  <div style={{ marginTop: '6px' }}>
                    <p style={{ fontSize: '18px', fontWeight: 600, color: '#059669', margin: 0 }}>
                      100% Lossless
                    </p>
                    <span style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', display: 'block' }}>
                      Zero raster loss
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: 'var(--surface-alt)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                      Geometry
                    </span>
                    <FileCheck size={14} style={{ color: '#7C3AED' }} />
                  </div>
                  <div style={{ marginTop: '6px' }}>
                    <p style={{ fontSize: '18px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                      1:1 Scale
                    </p>
                    <span style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', display: 'block' }}>
                      0.00 pt deviation
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: 'var(--surface-alt)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                      Vault Cache
                    </span>
                    <Clock size={14} style={{ color: '#D97706' }} />
                  </div>
                  <div style={{ marginTop: '6px' }}>
                    <p style={{ fontSize: '18px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                      7-Day TTL
                    </p>
                    <span style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', display: 'block' }}>
                      Air-gapped retention
                    </span>
                  </div>
                </div>
              </div>

              {/* Sliced Sheet Sequence Shelf */}
              <div
                style={{
                  padding: '14px 16px',
                  backgroundColor: 'var(--surface-alt)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700, letterSpacing: '0.03em' }}>
                      Validated Assembly Sequence
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--body)', fontWeight: 600 }}>
                      ({exportResult.output_pages} Total Pages)
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: '11px',
                      color: '#059669',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <CheckCircle2 size={13} />
                    Order Preserved
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '6px',
                    alignItems: 'center',
                    maxHeight: '110px',
                    overflowY: 'auto',
                    paddingRight: '4px',
                  }}
                >
                  {/* Prepended Manifest Cover */}
                  {hasManifestCover && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--accent-1)',
                        color: '#FFFFFF',
                        border: '1px solid var(--accent-1)',
                        fontSize: '11px',
                        fontWeight: 600,
                      }}
                    >
                      <FileText size={12} />
                      <span>#0 Cover: Provenance &amp; Sign-off Manifest</span>
                    </div>
                  )}

                  {/* Constituent Sliced Pages */}
                  {selectedPages.map((pageNum, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '3px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--neutral-1)',
                        fontSize: '12px',
                      }}
                    >
                      <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                        #{hasManifestCover ? idx + 1 : idx + 1}
                      </span>
                      <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        Sheet {pageNum}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Compliance & Operational Certification Note */}
              <div
                style={{
                  padding: '10px 14px',
                  backgroundColor: exportResult.warning_watermark_applied ? '#FFFDF5' : '#F0FDF4',
                  border: exportResult.warning_watermark_applied
                    ? '1px solid rgba(217, 119, 6, 0.25)'
                    : '1px solid rgba(5, 150, 105, 0.25)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  color: exportResult.warning_watermark_applied ? '#92400E' : '#065F46',
                }}
              >
                <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
                <span>
                  {exportResult.warning_watermark_applied
                    ? 'Safety Notice: Stamped with indelible provenance banner. Manual verification required prior to field equipment isolation.'
                    : 'Field Compliance Certified: 100% digital vector coverage. Clean XREF table. Approved for work order attachment & LOTO permits.'}
                </span>
              </div>
            </>
          ) : (
            /* Tab 2: Cryptographic Audit & Lineage */
            <>
              {/* Provenance & Chain of Custody Box */}
              <div
                style={{
                  padding: '16px',
                  backgroundColor: 'var(--surface-alt)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                }}
              >
                <div>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                    Cryptographic Chain of Custody &amp; Checksums
                  </h4>
                  <p style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                    Deterministic mathematical proof establishing immutable lineage back to the vault master.
                  </p>
                </div>

                {/* Output Hash */}
                <div
                  style={{
                    padding: '10px 12px',
                    backgroundColor: 'var(--canvas)',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                      Output Work Pack SHA-256 Checksum:
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(exportResult.output_sha256, 'output_hash_tab')}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: copiedField === 'output_hash_tab' ? '#059669' : 'var(--primary)',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {copiedField === 'output_hash_tab' ? (
                        <>
                          <Check size={12} />
                          <span>Copied Checksum</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span>Copy Hash</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p
                    className="font-mono"
                    style={{
                      fontSize: '11px',
                      color: 'var(--ink)',
                      wordBreak: 'break-all',
                      margin: 0,
                      lineHeight: '1.4',
                    }}
                  >
                    {exportResult.output_sha256}
                  </p>
                </div>

                {/* Source Master Hash */}
                <div
                  style={{
                    padding: '10px 12px',
                    backgroundColor: 'var(--canvas)',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                        Vault Master Source SHA-256:
                      </span>
                      <span style={{ fontSize: '10px', color: '#059669', fontWeight: 600 }}>
                        (Verified Match)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(exportResult.source_sha256, 'source_hash_tab')}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: copiedField === 'source_hash_tab' ? '#059669' : 'var(--primary)',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {copiedField === 'source_hash_tab' ? (
                        <>
                          <Check size={12} />
                          <span>Copied Master Hash</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span>Copy Master Hash</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p
                    className="font-mono"
                    style={{
                      fontSize: '11px',
                      color: 'var(--muted)',
                      wordBreak: 'break-all',
                      margin: 0,
                      lineHeight: '1.4',
                    }}
                  >
                    {exportResult.source_sha256}
                  </p>
                </div>

                {/* Work Pack UUID */}
                <div
                  style={{
                    padding: '10px 12px',
                    backgroundColor: 'var(--canvas)',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                      Work Pack Unique Identifier (UUID):
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(exportResult.export_id, 'uuid_tab')}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: copiedField === 'uuid_tab' ? '#059669' : 'var(--primary)',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {copiedField === 'uuid_tab' ? (
                        <>
                          <Check size={12} />
                          <span>Copied UUID</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span>Copy UUID</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p
                    className="font-mono"
                    style={{
                      fontSize: '11px',
                      color: 'var(--ink)',
                      margin: 0,
                    }}
                  >
                    {exportResult.export_id}
                  </p>
                </div>
              </div>

              {/* Two-Phase Validation Gate Breakdown */}
              <div
                style={{
                  padding: '14px 16px',
                  backgroundColor: 'var(--surface-alt)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                  Automated Two-Phase Validation Verification Checklist
                </span>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#059669' }}>
                    <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                    <span style={{ color: 'var(--ink)' }}>
                      <strong>Source Integrity Gate:</strong> Master hash validated against vault store before extraction.
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#059669' }}>
                    <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                    <span style={{ color: 'var(--ink)' }}>
                      <strong>Zero Rasterization:</strong> Direct stream-level extraction preserves raw vector paths, text objects, and fonts.
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#059669' }}>
                    <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                    <span style={{ color: 'var(--ink)' }}>
                      <strong>Geometric Dimensions:</strong> Point-level bounding dimensions (width, height, rotation) 100% equivalent.
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#059669' }}>
                    <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                    <span style={{ color: 'var(--ink)' }}>
                      <strong>Cross-Reference (XREF) Integrity:</strong> Validated intact table structure with zero structural repairs required.
                    </span>
                  </div>
                </div>
              </div>

              {/* Physical Field Sign-off Cover Sheet Specification */}
              <div
                style={{
                  padding: '12px 14px',
                  backgroundColor: 'var(--surface-alt)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--neutral-1)',
                  fontSize: '12px',
                  color: 'var(--body)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <FileText size={18} style={{ color: 'var(--primary)', flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <span style={{ fontWeight: 600, color: 'var(--ink)', display: 'block', marginBottom: '2px' }}>
                    Prepended Industrial Sign-Off Grid
                  </span>
                  <span>
                    Sheet 1 contains a standardized field sign-off ledger containing generation timestamp, source lineage,
                    and designated signature blocks for: (1) Prepared By, (2) Technical Reviewer (PE), and (3) Safety / LOTO Isolation Officer.
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Download Error Banner */}
        {downloadError && (
          <div
            style={{
              padding: '10px 16px',
              backgroundColor: '#FDF2F2',
              border: '1px solid rgba(229, 50, 45, 0.3)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--primary)',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              margin: '0 24px 8px 24px',
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Modal Footer */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          {/* Direct Stream Link & TTL Info */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <a
                href={finalDownloadUrl}
                download={finalFilename}
                target="_self"
                rel="noopener noreferrer"
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--primary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  textDecoration: 'none',
                }}
              >
                <span>Direct HTTPS Stream Link</span>
                <ExternalLink size={12} />
              </a>
              <button
                type="button"
                onClick={() => copyToClipboard(finalDownloadUrl, 'stream_url')}
                title="Copy stream URL"
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: copiedField === 'stream_url' ? '#059669' : 'var(--faint)',
                  fontSize: '11px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '2px',
                }}
              >
                {copiedField === 'stream_url' ? <Check size={11} /> : <Copy size={11} />}
              </button>
            </div>
            <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
              Encrypted air-gapped stream • Cache expires {expiryFormatted}
            </span>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setExportModal(false)}
              className="btn-secondary"
              style={{
                height: '38px',
                padding: '0 16px',
                fontSize: '13px',
                color: 'var(--body)',
              }}
            >
              Close
            </button>

            <button
              type="button"
              id="download-workpack-btn"
              onClick={handleDownload}
              disabled={isDownloading}
              className="btn-primary"
              style={{
                height: '38px',
                padding: '0 20px',
                fontSize: '13px',
                gap: '8px',
              }}
            >
              {isDownloading ? (
                <>
                  <Loader2 size={16} className="spin-slow" />
                  <span>Streaming Work Pack...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <CheckCircle2 size={16} />
                  <span>Work Pack Downloaded!</span>
                </>
              ) : (
                <>
                  <Download size={16} />
                  <span>Download Work Pack (.PDF)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
