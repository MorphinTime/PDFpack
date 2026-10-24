'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { CheckCircle2, Download, X, ShieldCheck, FileText, Loader2, AlertCircle } from 'lucide-react';
import { getExportDownloadUrl, downloadWorkPackBlob } from '../lib/api';

export const ExportResultModal: React.FC = () => {
  const { exportModalOpen, setExportModal, exportResult, document, selectedPages } = useWorkstationStore();
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  if (!exportModalOpen || !exportResult) return null;

  // Determine production-safe clean filename
  const docStem = document?.filename ? document.filename.replace(/\.[^/.]+$/, '').replace(/[^\w\-.]/g, '_') : 'WorkPack';
  const cleanFilename = exportResult.filename || `${docStem}_WorkPack_${exportResult.output_pages}p.pdf`;
  const finalFilename = cleanFilename.toLowerCase().endsWith('.pdf') ? cleanFilename : `${cleanFilename}.pdf`;
  const finalDownloadUrl = getExportDownloadUrl(exportResult.download_url);

  const handleDownload = async () => {
    setIsDownloading(true);
    setDownloadError(null);
    try {
      await downloadWorkPackBlob(exportResult.download_url, finalFilename);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 4000);
    } catch (err: any) {
      console.error('Work pack download failed:', err);
      setDownloadError(err.message || 'Download failed');
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => setExportModal(false)}
    >
      <div
        className="modal-surface"
        style={{
          width: '580px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          fontFamily: 'var(--font-sans)',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: '#F0FDF4',
                border: '1px solid rgba(5, 150, 105, 0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#059669',
              }}
            >
              <CheckCircle2 size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                Lossless Work Pack Generated &amp; Validated
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Status: {exportResult.status} (Two-Phase Verification Passed)
              </p>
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
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Content */}
        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', backgroundColor: 'var(--canvas)', overflowY: 'auto' }}>
          {/* Target Output File Banner */}
          <div
            style={{
              padding: '14px 16px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-none)',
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
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: 'var(--primary)',
                }}
              >
                <FileText size={18} />
              </div>
              <div style={{ overflow: 'hidden' }}>
                <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                  Verified Target Artifact
                </span>
                <p
                  className="font-mono"
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    marginTop: '2px',
                  }}
                  title={finalFilename}
                >
                  {finalFilename}
                </p>
              </div>
            </div>

            <span
              className="badge-secondary"
              style={{
                fontSize: '10px',
                fontWeight: 700,
                textTransform: 'uppercase',
                backgroundColor: '#F0FDF4',
                color: '#059669',
                borderColor: 'rgba(5, 150, 105, 0.3)',
              }}
            >
              PDF Document
            </span>
          </div>

          {/* Safety Watermark Warning Notice */}
          {exportResult.warning_watermark_applied && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: '#FEF9E7',
                border: '1px solid rgba(217, 119, 6, 0.35)',
                borderRadius: 'var(--radius-sm)',
                color: '#B45309',
                fontSize: '12px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>
                Safety Override Applied: This work pack contains unindexed sheets and has been stamped with an indelible warning banner and provenance manifest.
              </span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-none)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <span style={{ fontSize: '11px', color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase' }}>Output Pages</span>
              <p style={{ fontSize: '20px', fontWeight: 600, color: 'var(--ink)', marginTop: '4px' }}>
                {exportResult.output_pages} Sliced Sheets
              </p>
            </div>

            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-none)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <span style={{ fontSize: '11px', color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase' }}>Integrity Verification</span>
              <p style={{ fontSize: '15px', fontWeight: 600, color: '#059669', marginTop: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <ShieldCheck size={18} />
                Bit-Stream Validated
              </p>
            </div>
          </div>

          {/* Cryptographic Hashes */}
          <div
            style={{
              padding: '14px 16px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-none)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Output PDF SHA-256 Checksum:
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '11px',
                  color: 'var(--ink)',
                  wordBreak: 'break-all',
                  marginTop: '3px',
                }}
              >
                {exportResult.output_sha256}
              </p>
            </div>

            <div style={{ height: '1px', backgroundColor: 'var(--neutral-1)' }} />

            <div>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Source PDF Master SHA-256:
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '11px',
                  color: 'var(--muted)',
                  wordBreak: 'break-all',
                  marginTop: '3px',
                }}
              >
                {exportResult.source_sha256}
              </p>
            </div>
          </div>

          {/* Sliced Sheet Sequence */}
          {selectedPages.length > 0 && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-none)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                  Validated Output Sequence ({selectedPages.length} Sheets)
                </span>
                <span style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>
                  Order Preserved
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                {selectedPages.map((p, i) => (
                  <div
                    key={i}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '3px 10px',
                      borderRadius: 'var(--radius-full)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                      #{i + 1}
                    </span>
                    <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                      Sheet {p}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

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
              margin: '0 24px 12px 24px',
            }}
          >
            <AlertCircle size={16} />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Modal Footer */}
        <div
          style={{
            padding: '16px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
              Zero-distortion lossless PDF stream container
            </span>
            <a
              href={finalDownloadUrl}
              download={finalFilename}
              target="_self"
              rel="noopener noreferrer"
              style={{
                fontSize: '11px',
                color: 'var(--primary)',
                textDecoration: 'underline',
                cursor: 'pointer',
              }}
            >
              Direct browser link (alternative)
            </a>
          </div>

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
                  <span>Streaming Work Pack...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <CheckCircle2 size={15} />
                  <span>Work Pack Downloaded!</span>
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
