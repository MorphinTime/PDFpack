'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { Lock } from 'lucide-react';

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
    isBackgroundIndexing,
    setIndexingModal,
  } = useWorkstationStore();

  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber);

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
        zIndex: 20,
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Left: Engine & Real Document Telemetry */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <button
          type="button"
          className={document || isBackgroundIndexing ? 'btn-press-soft' : undefined}
          onClick={() => {
            if (document || isBackgroundIndexing) {
              setIndexingModal(true);
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: 'transparent',
            border: 'none',
            borderRadius: 'var(--radius-xs)',
            padding: '2px 6px',
            margin: '-2px -6px',
            cursor: document || isBackgroundIndexing ? 'pointer' : 'default',
          }}
          title={document || isBackgroundIndexing ? 'Click to open indexing and pipeline diagnostics' : undefined}
        >
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: isUploading || isBackgroundIndexing ? 'var(--status-warning)' : document ? 'var(--status-success)' : 'var(--faint)',
            }}
          />
          <span
            style={{
              color: isUploading || isBackgroundIndexing ? 'var(--status-warning)' : 'var(--body)',
              fontWeight: isUploading || isBackgroundIndexing ? 600 : 500,
            }}
          >
            {isUploading
              ? `Uploading: ${uploadStage || 'Sending'} (${uploadProgress}%)`
              : isBackgroundIndexing
                ? `Indexing: ${uploadStage || 'Processing pages'} (${uploadProgress}%)`
                : document
                  ? `${document.filename} (${document.total_pages} pages)`
                  : 'Ready'}
          </span>
        </button>

        {document && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'var(--font-mono)' }}>
            <Lock size={12} color="var(--primary)" />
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
            }}
          >
            <span style={{ color: 'var(--neutral-1)' }}>|</span>
            <span>{Math.round(currentPage.width_points)} × {Math.round(currentPage.height_points)} pt</span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span>
              {currentPage.route === 'A0_DRAWING'
                ? 'A0 Drawing'
                : currentPage.route === 'SCANNED_RASTER'
                ? 'Scanned Raster'
                : 'Native Vector'}
            </span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span style={{ color: 'var(--body)', fontWeight: 500 }}>{previewDpi} DPI</span>
          </div>
        )}
      </div>

      {/* Right: Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <kbd style={kbdStyle}>J</kbd>
          <span style={{ color: 'var(--faint)', fontSize: '11px' }}>/</span>
          <kbd style={kbdStyle}>K</kbd>
          <span style={{ color: 'var(--muted)', marginLeft: '2px' }}>Next/prev match</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <kbd style={kbdStyle}>Space</kbd>
          <span style={{ color: 'var(--muted)' }}>Select page</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <kbd style={kbdStyle}>E</kbd>
          <span style={{ color: 'var(--muted)' }}>Export pack</span>
        </span>
      </div>
    </footer>
  );
};
