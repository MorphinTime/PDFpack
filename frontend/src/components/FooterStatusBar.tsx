'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { Radio, Shield, CheckCircle2, Lock } from 'lucide-react';

const kbdStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1px 5px',
  minWidth: '18px',
  height: '18px',
  fontSize: '10.5px',
  fontFamily: 'var(--font-mono)',
  fontWeight: 500,
  lineHeight: 1,
  borderRadius: '4px',
  backgroundColor: 'rgba(255, 255, 255, 0.06)',
  border: '1px solid rgba(255, 255, 255, 0.14)',
  boxShadow: '0 1px 0 rgba(0, 0, 0, 0.4)',
  color: 'var(--text-secondary)',
};

export const FooterStatusBar: React.FC = () => {
  const { document, isUploading, uploadProgress, uploadStage, isBackgroundIndexing, setIndexingModal } = useWorkstationStore();

  return (
    <footer
      style={{
        height: 'var(--footer-height)',
        backgroundColor: '#070a12',
        borderTop: '1px solid var(--border-hairline)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        fontSize: '12px',
        color: 'var(--text-tertiary)',
        userSelect: 'none',
        zIndex: 20,
      }}
    >
      {/* Left: Engine & Real Document Telemetry */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <button
          type="button"
          onClick={() => {
            if (document || isBackgroundIndexing) {
              setIndexingModal(true);
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: document || isBackgroundIndexing ? 'pointer' : 'default',
          }}
          title={document || isBackgroundIndexing ? 'Click to open indexing and pipeline diagnostics' : undefined}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: isUploading || isBackgroundIndexing ? '#38bdf8' : document ? '#10b981' : '#64748b',
            }}
          />
          <span style={{ color: isUploading || isBackgroundIndexing ? '#38bdf8' : 'var(--text-secondary)', fontWeight: isUploading || isBackgroundIndexing ? 600 : 400 }}>
            {isUploading
              ? `Uploading: ${uploadStage || 'Transmitting'} (${uploadProgress}%)`
              : isBackgroundIndexing
                ? `Indexing: ${uploadStage || 'Processing pages'} (${uploadProgress}%)`
                : document
                  ? `Doc: ${document.filename} (${document.total_pages} pgs)`
                  : 'Workstation Ready'}
          </span>
        </button>

        {document && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'var(--font-mono)' }}>
            <Lock size={12} color="#38bdf8" />
            <span style={{ color: 'var(--text-secondary)' }}>
              SHA-256: {document.sha256.slice(0, 12)}...
            </span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Shield size={13} color="#10b981" />
          <span>This app created by Janak Rathod</span>
        </div>
      </div>

      {/* Right: Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <kbd style={kbdStyle}>J</kbd>
          <span style={{ color: 'var(--text-tertiary)', fontSize: '10px' }}>/</span>
          <kbd style={kbdStyle}>K</kbd>
          <span style={{ color: 'var(--text-tertiary)', marginLeft: '2px' }}>Jump Hit</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <kbd style={kbdStyle}>Space</kbd>
          <span style={{ color: 'var(--text-tertiary)' }}>Select Sheet</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <kbd style={kbdStyle}>E</kbd>
          <span style={{ color: 'var(--text-tertiary)' }}>Export Pack</span>
        </span>
      </div>
    </footer>
  );
};
