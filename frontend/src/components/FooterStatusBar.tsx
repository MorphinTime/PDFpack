'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { Radio, Shield, CheckCircle2, Lock } from 'lucide-react';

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
        fontSize: '11px',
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
              width: '6px',
              height: '6px',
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
            <Lock size={11} color="#38bdf8" />
            <span style={{ color: 'var(--text-secondary)' }}>
              SHA-256: {document.sha256.slice(0, 12)}...
            </span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Shield size={12} color="#10b981" />
          <span>This app created by Janak Rathod</span>
        </div>
      </div>

      {/* Right: Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontFamily: 'var(--font-mono)' }}>
        <span>[J/K] Jump Hit</span>
        <span>[Space] Select Sheet</span>
        <span>[E] Export Pack</span>
      </div>
    </footer>
  );
};
