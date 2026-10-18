'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Download,
  Lock,
  ShieldCheck,
  Trash2,
  FileCheck,
  Layers,
  Sparkles,
} from 'lucide-react';

export const WorkPackManifest: React.FC = () => {
  const {
    document,
    selectedPages,
    removeSelectedPage,
    clearSelection,
    triggerExport,
    isExporting,
    setActivePage,
  } = useWorkstationStore();

  return (
    <aside
      style={{
        width: '320px',
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--bg-panel)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* Manifest Header */}
      <div
        style={{
          padding: '12px 14px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-tertiary)' }}>
            Work Pack Manifest
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
              {selectedPages.length} Sheets Selected
            </span>
          </div>
        </div>

        {selectedPages.length > 0 && (
          <button
            type="button"
            onClick={clearSelection}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              fontSize: '11px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <Trash2 size={12} />
            Clear
          </button>
        )}
      </div>

      {/* Selected Page Sequence List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {!document ? (
          <div
            style={{
              padding: '30px 10px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '12px',
              lineHeight: '1.5',
            }}
          >
            No active document. Upload a master PDF to select sheets for work pack export.
          </div>
        ) : selectedPages.length === 0 ? (
          <div
            style={{
              padding: '30px 10px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '12px',
              lineHeight: '1.5',
            }}
          >
            No pages selected. Use the checkbox on any sheet or press [Space] to add to the work pack manifest.
          </div>
        ) : (
          selectedPages.map((pageNum, idx) => {
            const pageData = document?.pages?.find((p) => p.page_number === pageNum);

            return (
              <div
                key={pageNum}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '6px',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
                  onClick={() => setActivePage(pageNum)}
                >
                  <span
                    className="font-mono"
                    style={{
                      fontSize: '11px',
                      color: 'var(--text-muted)',
                      width: '16px',
                    }}
                  >
                    #{idx + 1}
                  </span>
                  <div>
                    <span className="font-mono" style={{ fontSize: '13px', fontWeight: 700, color: '#f8fafc' }}>
                      Sheet {pageNum}
                    </span>
                    <span
                      style={{
                        display: 'block',
                        fontSize: '10px',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {pageData?.route === 'LARGE_DRAWING' ? 'A0 Engineering Drawing' : 'Technical Spec Sheet'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => removeSelectedPage(pageNum)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: '4px',
                  }}
                  title="Remove from Work Pack"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Integrity Guarantees Drawer */}
      <div
        style={{
          padding: '12px 14px',
          borderTop: '1px solid var(--border-hairline)',
          backgroundColor: 'var(--bg-header)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-tertiary)' }}>
          Integrity & Security Gate
        </span>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <Lock size={12} />
            <span>Source SHA-256 Locked (0400 Read-Only)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <ShieldCheck size={12} />
            <span>Byte-Level Vector Stream Preservation</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <FileCheck size={12} />
            <span>Two-Phase XREF Table Verification</span>
          </div>
        </div>

        {/* Primary Action Button */}
        <button
          type="button"
          onClick={triggerExport}
          disabled={!document || selectedPages.length === 0 || isExporting}
          style={{
            marginTop: '8px',
            width: '100%',
            padding: '10px 14px',
            borderRadius: '6px',
            background:
              !document || selectedPages.length === 0
                ? 'var(--bg-surface)'
                : 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            color: !document || selectedPages.length === 0 ? 'var(--text-muted)' : '#ffffff',
            border: 'none',
            fontSize: '13px',
            fontWeight: 700,
            cursor: !document || selectedPages.length === 0 ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            boxShadow:
              document && selectedPages.length > 0 ? '0 4px 14px rgba(16, 185, 129, 0.3)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          {isExporting ? (
            <>Slicing Stream Container...</>
          ) : (
            <>
              <Download size={15} />
              Export Work Pack ({selectedPages.length} Pgs)
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
