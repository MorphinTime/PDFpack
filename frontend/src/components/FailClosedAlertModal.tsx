'use client';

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
    workpackSheets,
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
      className="modal-backdrop"
      onClick={() => setWarningDrawer(false)}
    >
      <div
        className="modal-surface"
        style={{
          width: '620px',
          maxWidth: '96vw',
          maxHeight: '90vh',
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
                backgroundColor: '#FEF9E7',
                border: '1px solid rgba(217, 119, 6, 0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#D97706',
              }}
            >
              <ShieldAlert size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                Fail-Closed Policy: Coverage Diagnostic &amp; Safety Gate
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Document Status: {document.status} | Unindexed Sheets: {unindexed.length}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setWarningDrawer(false)}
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
        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto', backgroundColor: 'var(--canvas)' }}>
          <div
            style={{
              padding: '14px 16px',
              backgroundColor: '#FEF9E7',
              borderRadius: 'var(--radius-none)',
              border: '1px solid rgba(217, 119, 6, 0.3)',
              fontSize: '13px',
              color: '#78350F',
              lineHeight: '1.5',
            }}
          >
            <strong style={{ color: '#B45309' }}>Industrial Integrity Axiom:</strong> In accordance with strict OSHA 1910 PSM protocols, work-pack export is blocked by default when unindexed sheets exist to prevent incomplete field isolation packages.
          </div>

          {/* Unindexed Pages List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>
              Unindexed Sheets ({unindexed.length})
            </span>

            {unindexed.length === 0 ? (
              <div style={{ padding: '20px', color: '#059669', fontSize: '13px', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', backgroundColor: 'var(--surface-alt)', borderRadius: 'var(--radius-none)', border: '1px solid var(--neutral-1)' }}>
                <CheckCircle2 size={18} /> All pages in this document have been fully verified with 100% deterministic coverage.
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
                      padding: '12px 14px',
                      backgroundColor: 'var(--surface-alt)',
                      borderRadius: 'var(--radius-none)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <FileQuestion size={18} color="#D97706" />
                      <div>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)' }}>
                          Sheet {pageNum}
                        </span>
                        <span
                          className="font-mono"
                          style={{
                            display: 'block',
                            fontSize: '11px',
                            color: '#D97706',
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
                      className="btn-ghost"
                      style={{
                        height: '30px',
                        padding: '0 10px',
                        fontSize: '11px',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      <span>Inspect Sheet {pageNum}</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Safety Override Protocol Form */}
          {unindexed.length > 0 && (selectedPages.length > 0 || workpackSheets.length > 0) && (
            <div
              style={{
                marginTop: '10px',
                padding: '16px',
                backgroundColor: '#FDF2F2',
                borderRadius: 'var(--radius-none)',
                border: '1px solid rgba(229, 50, 45, 0.3)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Lock size={16} color="var(--primary)" />
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--primary)' }}>
                  Safety Officer Dual-Authorization Protocol
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--body)', lineHeight: '1.45' }}>
                To override the export block and generate this work-pack with a permanent red safety banner and audit certificate, provide formal justification:
              </p>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink)', marginBottom: '4px' }}>
                  Authorized Signer / Title:
                </label>
                <input
                  type="text"
                  value={authorizedBy}
                  onChange={(e) => setAuthorizedBy(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    backgroundColor: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink)',
                    outline: 'none',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink)', marginBottom: '4px' }}>
                  Override Justification / Field Verification Details:
                </label>
                <textarea
                  rows={2}
                  value={overrideReason}
                  placeholder="e.g., Physical line walk-down completed; valve isolation confirmed in field."
                  onChange={(e) => setOverrideReason(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    backgroundColor: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink)',
                    outline: 'none',
                    resize: 'none',
                  }}
                />
              </div>

              {overrideError && (
                <div style={{ color: 'var(--primary)', fontSize: '12px', fontWeight: 600 }}>
                  {overrideError}
                </div>
              )}

              <button
                type="button"
                disabled={isExporting}
                onClick={handleAuthorizedExport}
                className="btn-primary"
                style={{
                  alignSelf: 'flex-start',
                  height: '38px',
                  padding: '0 16px',
                  fontSize: '13px',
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
            padding: '14px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={() => setWarningDrawer(false)}
            className="btn-secondary"
            style={{
              height: '36px',
              padding: '0 18px',
              fontSize: '13px',
              color: 'var(--body)',
            }}
          >
            Acknowledge &amp; Close
          </button>
        </div>
      </div>
    </div>
  );
};
