'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  CheckCircle2,
  Download,
  X,
  FileText,
  Loader2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  Layers,
  Sparkles,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { getExportDownloadUrl, downloadWorkPackBlob } from '../lib/api';

export const ExportResultModal: React.FC = () => {
  const { exportModalOpen, setExportModal, exportResult, document, selectedPages, workpackSheets } = useWorkstationStore();
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!exportModalOpen || !exportResult) return null;

  // Determine production-safe clean filename
  const docStem = document?.filename
    ? document.filename.replace(/\.[^/.]+$/, '').replace(/[^\w\-.]/g, '_')
    : workpackSheets.length > 0
    ? 'MultiSource_WorkPack'
    : 'WorkPack';
  const cleanFilename = exportResult.filename || `${docStem}_${exportResult.output_pages}p.pdf`;
  const finalFilename = cleanFilename.toLowerCase().endsWith('.pdf') ? cleanFilename : `${cleanFilename}.pdf`;
  const finalDownloadUrl = getExportDownloadUrl(exportResult.download_url);

  // Copy helper with brief visual confirmation
  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopiedField(fieldName);
        setTimeout(() => {
          setCopiedField((cur) => (cur === fieldName ? null : cur));
        }, 2000);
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
      setDownloadError(err.message || 'Download streaming failed. You can use the direct link below.');
    } finally {
      setIsDownloading(false);
    }
  };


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
          width: '740px',
          maxWidth: '94vw',
          maxHeight: '90vh',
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
            padding: '20px 28px',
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
                width: '42px',
                height: '42px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: '#F0FDF4',
                border: '1px solid rgba(5, 150, 105, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#059669',
                flexShrink: 0,
              }}
            >
              <CheckCircle2 size={24} />
            </div>
            <div>
              <h3
                id="export-modal-title"
                style={{
                  fontSize: '17px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  margin: 0,
                  letterSpacing: '-0.01em',
                }}
              >
                Work Pack Ready for Download
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '3px', margin: 0 }}>
                Your selected pages have been sliced and verified with zero quality loss.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportModal(false)}
            className="btn-ghost"
            style={{
              height: '34px',
              width: '34px',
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

        {/* Modal Content */}
        <div
          style={{
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
            backgroundColor: 'var(--canvas)',
            overflowY: 'auto',
          }}
        >
          {/* Target File Card */}
          <div
            style={{
              padding: '18px 20px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              boxShadow: 'var(--shadow-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: 1 }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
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
              <div style={{ minWidth: 0, flex: 1 }}>
                <span
                  style={{
                    fontSize: '11px',
                    textTransform: 'uppercase',
                    color: 'var(--muted)',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                  }}
                >
                  Exported PDF Document
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
                  <p
                    className="font-mono"
                    style={{
                      fontSize: '14px',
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
                      padding: '2px 4px',
                      borderRadius: 'var(--radius-xs)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                    }}
                  >
                    {copiedField === 'filename' ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
                {document?.filename && (
                  <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                    Source: {document.filename}
                  </p>
                )}
                {exportResult.markup_style_applied && exportResult.markup_style_applied !== 'NONE' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: '10px',
                        backgroundColor: exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB',
                        color: exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#DC2626' : '#D97706',
                        border: `1px solid ${exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`,
                      }}
                    >
                      ✓ {exportResult.annotations_count || 0} {exportResult.markup_style_applied === 'CALLOUT_BOX' ? 'CAD Callout Boxes' : 'Highlights'} Embedded
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                justifyContent: 'center',
                flexShrink: 0,
                borderLeft: '1px solid var(--neutral-1)',
                paddingLeft: '16px',
              }}
            >
              <span
                style={{
                  fontSize: '18px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                }}
              >
                {exportResult.output_pages} Pages
              </span>
              <span style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                {exportResult.output_pages === 1 ? '1 sheet selected' : `${exportResult.output_pages} sheets selected`}
              </span>
            </div>
          </div>

          {/* Safety Notice (Only shown if unindexed pages or override applied) */}
          {exportResult.warning_watermark_applied && (
            <div
              style={{
                padding: '12px 16px',
                backgroundColor: '#FEF9E7',
                border: '1px solid rgba(217, 119, 6, 0.35)',
                borderRadius: 'var(--radius-sm)',
                color: '#92400E',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <ShieldAlert size={18} style={{ flexShrink: 0, color: '#D97706' }} />
              <span>
                <strong>Safety Notice:</strong> Some sheets have partial coverage or were exported with an override. An indelible warning banner is stamped on those sheets.
              </span>
            </div>
          )}

          {/* Key Facts (Clean 3-Column Deck) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#F0F9FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#0284C7',
                  flexShrink: 0,
                }}
              >
                <Layers size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Compiled Sheets
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)', margin: '2px 0 0 0' }}>
                  {workpackSheets.length > 0 ? workpackSheets.length : selectedPages.length} Sheets Included
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#F0FDF4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#059669',
                  flexShrink: 0,
                }}
              >
                <Sparkles size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Vector Quality
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: '#059669', margin: '2px 0 0 0' }}>
                  100% Lossless
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#FFFBEB',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#D97706',
                  flexShrink: 0,
                }}
              >
                <Clock size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Storage Window
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)', margin: '2px 0 0 0' }}>
                  Available 7 Days
                </p>
              </div>
            </div>
          </div>

          {/* Included Sheets Sequence */}
          {(workpackSheets.length > 0 || selectedPages.length > 0) && (
            <div
              style={{
                padding: '14px 18px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                  Included Sheets in Order
                </span>
                <span style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>
                  Sequence preserved
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px',
                  alignItems: 'center',
                  maxHeight: '120px',
                  overflowY: 'auto',
                }}
              >
                {workpackSheets.length > 0
                  ? workpackSheets.map((sheet, i) => (
                      <div
                        key={sheet.id || i}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 10px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--canvas)',
                          border: '1px solid var(--neutral-1)',
                          fontSize: '11.5px',
                        }}
                      >
                        <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                          #{i + 1}
                        </span>
                        <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 600 }}>
                          [{sheet.documentName.length > 14 ? sheet.documentName.slice(0, 12) + '...' : sheet.documentName}]
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Sheet {sheet.pageNumber}</span>
                      </div>
                    ))
                  : selectedPages.map((pageNumber, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 10px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--canvas)',
                          border: '1px solid var(--neutral-1)',
                          fontSize: '12px',
                        }}
                      >
                        <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                          #{i + 1}
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Sheet {pageNumber}</span>
                      </div>
                    ))}
              </div>
            </div>
          )}

          {/* SHA-256 Checksum Box (Clean & simple copy) */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '14px',
            }}
          >
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase' }}>
                SHA-256 Verification Hash
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '12px',
                  color: 'var(--ink)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  marginTop: '2px',
                  margin: '2px 0 0 0',
                }}
                title={exportResult.output_sha256}
              >
                {exportResult.output_sha256}
              </p>
            </div>

            <button
              type="button"
              onClick={() => copyToClipboard(exportResult.output_sha256, 'sha256')}
              className="btn-ghost"
              style={{
                height: '32px',
                padding: '0 12px',
                fontSize: '12px',
                gap: '6px',
                flexShrink: 0,
                color: copiedField === 'sha256' ? '#059669' : 'var(--ink)',
                borderColor: copiedField === 'sha256' ? '#059669' : 'var(--neutral-1)',
              }}
            >
              {copiedField === 'sha256' ? (
                <>
                  <Check size={13} style={{ color: '#059669' }} />
                  <span style={{ color: '#059669', fontWeight: 600 }}>Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={13} />
                  <span>Copy Hash</span>
                </>
              )}
            </button>
          </div>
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
              margin: '0 28px 10px 28px',
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Modal Footer */}
        <div
          style={{
            padding: '16px 28px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          {/* Direct link alternative */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>Trouble downloading?</span>
            <a
              href={finalDownloadUrl}
              download={finalFilename}
              target="_self"
              rel="noopener noreferrer"
              style={{
                fontSize: '12px',
                color: 'var(--primary)',
                textDecoration: 'underline',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              Direct Link
              <ExternalLink size={11} />
            </a>
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: '10px' }}>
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
              }}
            >
              {isDownloading ? (
                <>
                  <Loader2 size={15} className="spin-slow" />
                  <span>Downloading...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <CheckCircle2 size={15} />
                  <span>Downloaded!</span>
                </>
              ) : (
                <>
                  <Download size={15} />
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
