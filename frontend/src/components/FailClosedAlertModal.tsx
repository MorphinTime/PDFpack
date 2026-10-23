import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { ShieldAlert, X, FileQuestion, ArrowRight, Lock, CheckCircle2 } from 'lucide-react';

export const FailClosedAlertModal: React.FC = () => {
  const {
    warningDrawerOpen,
    setWarningDrawer,
    document,
    setActivePage,
    triggerExport,
    selectedPages,
    isExporting,
  } = useWorkstationStore();

  const [authorizedBy, setAuthorizedBy] = useState('Lead Project Engineer');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);

  if (!warningDrawerOpen || !document) return null;

  const unindexed = document.unindexed_pages || [];

  const handleAuthorizedExport = async () => {
    if (!overrideReason || overrideReason.trim().length < 8) {
      setOverrideError('A detailed justification (minimum 8 characters) is required by process safety compliance.');
      return;
    }
    setOverrideError(null);
    try {
      await triggerExport({
        reason: overrideReason.trim(),
        authorizedBy: authorizedBy.trim(),
      });
      setWarningDrawer(false);
    } catch (err: any) {
      setOverrideError(err.message || 'Export failed');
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
      onClick={() => setWarningDrawer(false)}
    >
      <div
        className="glass-panel"
        style={{
          width: '620px',
          maxHeight: '90vh',
          borderRadius: '10px',
          overflowY: 'auto',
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
                Fail-Closed Policy: Coverage Diagnostic & Safety Gate
              </h3>
              <p style={{ fontSize: '11px', color: '#94a3b8' }}>
                Document Status: {document.status} | Unindexed Sheets: {unindexed.length}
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
            <strong style={{ color: '#f59e0b' }}>Industrial Integrity Axiom:</strong> In accordance with strict OSHA 1910 PSM protocols, work-pack export is blocked by default when unindexed sheets exist to prevent incomplete field isolation packages.
          </div>

          {/* Unindexed Pages List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
              Unindexed Sheets ({unindexed.length})
            </span>

            {unindexed.length === 0 ? (
              <div style={{ padding: '16px', color: '#10b981', fontSize: '12px', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                <CheckCircle2 size={16} /> All pages in this document have been fully verified with 100% deterministic coverage.
              </div>
            ) : (
              unindexed.map((pageNum) => {
                const pg = (document.pages || []).find((p) => p.page_number === pageNum);
                const warningMsg = pg?.warning_details || 'EXTRACTION_TIMEOUT_OR_UNINDEXED';

                return (
                  <div
                    key={pageNum}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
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
                          {warningMsg}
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
                );
              })
            )}
          </div>

          {/* Safety Override Protocol Form */}
          {unindexed.length > 0 && selectedPages.length > 0 && (
            <div
              style={{
                marginTop: '10px',
                padding: '14px',
                backgroundColor: 'rgba(239, 68, 68, 0.06)',
                borderRadius: '8px',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Lock size={16} color="#ef4444" />
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#ef4444' }}>
                  Safety Officer Dual-Authorization Protocol
                </span>
              </div>
              <p style={{ fontSize: '11px', color: '#cbd5e1', lineHeight: '1.4' }}>
                To override the export block and generate this work-pack with a permanent red safety banner and audit certificate, provide formal justification:
              </p>

              <div>
                <label style={{ display: 'block', fontSize: '10px', color: '#94a3b8', marginBottom: '4px' }}>
                  Authorized Signer / Title:
                </label>
                <input
                  type="text"
                  value={authorizedBy}
                  onChange={(e) => setAuthorizedBy(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    fontSize: '12px',
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '4px',
                    color: '#f8fafc',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '10px', color: '#94a3b8', marginBottom: '4px' }}>
                  Override Justification / Field Verification Details:
                </label>
                <textarea
                  rows={2}
                  value={overrideReason}
                  placeholder="e.g., Physical line walk-down completed; valve isolation confirmed in field."
                  onChange={(e) => setOverrideReason(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    fontSize: '12px',
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '4px',
                    color: '#f8fafc',
                    resize: 'none',
                  }}
                />
              </div>

              {overrideError && (
                <div style={{ color: '#ef4444', fontSize: '11px', fontWeight: 600 }}>
                  {overrideError}
                </div>
              )}

              <button
                type="button"
                disabled={isExporting}
                onClick={handleAuthorizedExport}
                style={{
                  alignSelf: 'flex-start',
                  padding: '8px 14px',
                  borderRadius: '6px',
                  backgroundColor: '#dc2626',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: isExporting ? 'not-allowed' : 'pointer',
                  opacity: isExporting ? 0.6 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {isExporting ? 'Exporting with Watermark...' : 'Authorize Quarantine Release & Export Work-Pack'}
              </button>
            </div>
          )}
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

