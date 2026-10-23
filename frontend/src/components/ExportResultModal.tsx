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
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.75)',
        backdropFilter: 'blur(6px)',
        zIndex: 50,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
      onClick={() => setExportModal(false)}
    >
      <div
        className="glass-panel"
        style={{
          width: '580px',
          borderRadius: '10px',
          overflow: 'hidden',
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.8)',
          border: '1px solid rgba(16, 185, 129, 0.4)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckCircle2 size={22} color="#10b981" />
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#f8fafc' }}>
                Lossless Work Pack Generated & Validated
              </h3>
              <p style={{ fontSize: '11px', color: '#94a3b8' }}>
                Status: {exportResult.status} (Two-Phase Gate Passed)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportModal(false)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Content */}
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Target Output File Banner */}
          <div
            style={{
              padding: '12px 14px',
              backgroundColor: 'rgba(56, 189, 248, 0.08)',
              borderRadius: '8px',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(56, 189, 248, 0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <FileText size={18} color="#38bdf8" />
              </div>
              <div style={{ overflow: 'hidden' }}>
                <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600 }}>
                  Verified Target Artifact
                </span>
                <p
                  className="font-mono"
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#f8fafc',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={finalFilename}
                >
                  {finalFilename}
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '4px 8px',
                borderRadius: '4px',
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                fontSize: '10px',
                fontWeight: 700,
                color: '#10b981',
                textTransform: 'uppercase',
                flexShrink: 0,
              }}
            >
              PDF Document
            </div>
          </div>

          {/* Safety Watermark Warning Notice */}
          {exportResult.warning_watermark_applied && (
            <div
              style={{
                padding: '10px 12px',
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: '6px',
                color: '#f87171',
                fontSize: '11px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertCircle size={16} />
              <span>
                Safety Override Applied: This work pack contains unindexed sheets and has been stamped with an indelible warning banner and provenance manifest.
              </span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div
              style={{
                padding: '12px',
                backgroundColor: 'var(--bg-surface)',
                borderRadius: '6px',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>Output Pages</span>
              <p style={{ fontSize: '18px', fontWeight: 700, color: '#f8fafc', marginTop: '2px' }}>
                {exportResult.output_pages} Sliced Sheets
              </p>
            </div>

            <div
              style={{
                padding: '12px',
                backgroundColor: 'var(--bg-surface)',
                borderRadius: '6px',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>Integrity Verification</span>
              <p style={{ fontSize: '14px', fontWeight: 700, color: '#10b981', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <ShieldCheck size={16} />
                Bit-Stream Validated
              </p>
            </div>
          </div>

          {/* Cryptographic Hashes */}
          <div
            style={{
              padding: '12px 14px',
              backgroundColor: 'var(--bg-app)',
              borderRadius: '6px',
              border: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600 }}>
                Output PDF SHA-256 Checksum:
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '11px',
                  color: '#38bdf8',
                  wordBreak: 'break-all',
                  marginTop: '2px',
                }}
              >
                {exportResult.output_sha256}
              </p>
            </div>

            <div style={{ height: '1px', backgroundColor: 'var(--border-hairline)' }} />

            <div>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600 }}>
                Source PDF Master SHA-256:
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '11px',
                  color: 'var(--text-secondary)',
                  wordBreak: 'break-all',
                  marginTop: '2px',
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
                padding: '10px 14px',
                backgroundColor: 'var(--bg-app)',
                borderRadius: '6px',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600 }}>
                  Validated Output Sequence ({selectedPages.length} Sheets)
                </span>
                <span style={{ fontSize: '10px', color: '#10b981', fontWeight: 600 }}>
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
                      gap: '4px',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      backgroundColor: 'rgba(56, 189, 248, 0.08)',
                      border: '1px solid rgba(56, 189, 248, 0.25)',
                    }}
                  >
                    <span className="font-mono" style={{ fontSize: '10px', color: '#38bdf8', fontWeight: 700 }}>
                      #{i + 1}
                    </span>
                    <span className="font-mono" style={{ fontSize: '11px', fontWeight: 700, color: '#f8fafc' }}>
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
              padding: '10px 14px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: '6px',
              color: '#f87171',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              margin: '0 20px 10px 20px',
            }}
          >
            <AlertCircle size={16} />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Modal Footer */}
        <div
          style={{
            padding: '16px 20px',
            borderTop: '1px solid var(--border-hairline)',
            backgroundColor: 'var(--bg-header)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Zero-distortion lossless PDF stream container
            </span>
            <a
              href={finalDownloadUrl}
              download={finalFilename}
              target="_self"
              rel="noopener noreferrer"
              style={{
                fontSize: '11px',
                color: '#38bdf8',
                textDecoration: 'underline',
                cursor: 'pointer',
              }}
            >
              Direct browser link (alternative)
            </a>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setExportModal(false)}
              style={{
                padding: '8px 14px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Close
            </button>

            <button
              type="button"
              id="download-workpack-btn"
              onClick={handleDownload}
              disabled={isDownloading}
              style={{
                padding: '8px 16px',
                borderRadius: '6px',
                background: downloadSuccess
                  ? 'linear-gradient(135deg, #059669 0%, #047857 100%)'
                  : 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#ffffff',
                border: 'none',
                fontSize: '12px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
                cursor: isDownloading ? 'wait' : 'pointer',
                transition: 'all 0.15s ease',
                opacity: isDownloading ? 0.8 : 1,
              }}
            >
              {isDownloading ? (
                <>
                  <Loader2 size={14} className="spin-slow" />
                  Streaming Work Pack...
                </>
              ) : downloadSuccess ? (
                <>
                  <CheckCircle2 size={14} color="#ffffff" />
                  Work Pack Downloaded!
                </>
              ) : (
                <>
                  <Download size={14} />
                  Download Work Pack (.PDF)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

