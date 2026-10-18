'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { AlertTriangle, ShieldAlert, X, FileQuestion, ArrowRight } from 'lucide-react';

export const FailClosedAlertModal: React.FC = () => {
  const { warningDrawerOpen, setWarningDrawer, document, setActivePage } = useWorkstationStore();

  if (!warningDrawerOpen) return null;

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
      onClick={() => setWarningDrawer(false)}
    >
      <div
        className="glass-panel"
        style={{
          width: '560px',
          borderRadius: '10px',
          overflow: 'hidden',
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.8)',
          border: '1px solid rgba(245, 158, 11, 0.4)',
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
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldAlert size={20} color="#f59e0b" />
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#f8fafc' }}>
                Fail-Closed Policy: Coverage Diagnostic Report
              </h3>
              <p style={{ fontSize: '11px', color: '#94a3b8' }}>
                Document Status: {document.status}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setWarningDrawer(false)}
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
          <div
            style={{
              padding: '12px 14px',
              backgroundColor: 'rgba(245, 158, 11, 0.08)',
              borderRadius: '6px',
              border: '1px solid rgba(245, 158, 11, 0.25)',
              fontSize: '12px',
              color: '#f8fafc',
              lineHeight: '1.5',
            }}
          >
            <strong style={{ color: '#f59e0b' }}>Axiom 4 Compliance:</strong> In accordance with strict industrial safety protocols, PDFpack prohibits misleading 100% search coverage claims when any page extraction has degraded or timed out.
          </div>

          {/* Unindexed Pages Card */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
              Unindexed Pages ({document.unindexed_pages?.length || 0})
            </span>

            {document.unindexed_pages?.map((pageNum) => (
              <div
                key={pageNum}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px',
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '6px',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <FileQuestion size={18} color="#f59e0b" />
                  <div>
                    <span className="font-mono" style={{ fontSize: '13px', fontWeight: 700, color: '#f8fafc' }}>
                      Sheet {pageNum}
                    </span>
                    <span
                      className="font-mono"
                      style={{
                        display: 'block',
                        fontSize: '10px',
                        color: '#f59e0b',
                        marginTop: '2px',
                      }}
                    >
                      ERR_CODE: OCR_TIMEOUT_DENSE_DRAWING_EXCEEDED_45S
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setActivePage(pageNum);
                    setWarningDrawer(false);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 10px',
                    borderRadius: '4px',
                    background: 'var(--bg-surface-active)',
                    border: '1px solid var(--border-subtle)',
                    color: '#38bdf8',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Inspect Sheet {pageNum}
                  <ArrowRight size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-hairline)',
            backgroundColor: 'var(--bg-header)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={() => setWarningDrawer(false)}
            style={{
              padding: '8px 16px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Acknowledge & Close
          </button>
        </div>
      </div>
    </div>
  );
};
