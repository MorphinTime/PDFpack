'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { sameDocId } from '../store/workstationHelpers';
import { getErrorMessage } from '../lib/format';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import type { UnindexedHazardItem } from '../types';
import { ShieldAlert, X, FileQuestion, ArrowRight, Lock, CheckCircle2 } from 'lucide-react';

const MIN_OVERRIDE_REASON_LENGTH = 10;

export const FailClosedAlertModal: React.FC = () => {
  const {
    warningDrawerOpen,
    setWarningDrawer,
    exportCoverageHazards,
    exportBlockedMessage,
    document,
    setActivePage,
    switchDocumentAndPage,
    triggerExport,
    workpackSheets,
    isExporting,
  } = useWorkstationStore(
    useShallow((s) => ({
      warningDrawerOpen: s.warningDrawerOpen,
      setWarningDrawer: s.setWarningDrawer,
      exportCoverageHazards: s.exportCoverageHazards,
      exportBlockedMessage: s.exportBlockedMessage,
      document: s.document,
      setActivePage: s.setActivePage,
      switchDocumentAndPage: s.switchDocumentAndPage,
      triggerExport: s.triggerExport,
      workpackSheets: s.workpackSheets,
      isExporting: s.isExporting,
    }))
  );

  const [authorizedBy, setAuthorizedBy] = useState('Lead Project Engineer');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(warningDrawerOpen, dialogRef);

  const { shouldRender, isExiting } = useModalPresence(warningDrawerOpen);

  useEffect(() => {
    if (!warningDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setWarningDrawer(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [warningDrawerOpen, setWarningDrawer]);

  if (!shouldRender || !document) return null;

  const activeDocUnindexed: UnindexedHazardItem[] = (document.unindexed_pages || []).map((pageNum) => {
    const pg = (document.pages || []).find((p) => p.page_number === pageNum);
    return {
      document_id: document.document_id,
      filename: document.filename || 'Active document',
      page_number: pageNum,
      reason: pg?.warning_details || 'EXTRACTION_TIMEOUT_OR_UNINDEXED',
    };
  });

  const isExportBlocked = Boolean(exportBlockedMessage) || exportCoverageHazards.length > 0;
  const rawHazards = exportCoverageHazards.length > 0 ? exportCoverageHazards : activeDocUnindexed;
  const seenHazards = new Set<string>();
  const hazards = rawHazards.filter((h) => {
    const key = `${h.document_id}:${h.page_number}`;
    if (seenHazards.has(key)) return false;
    seenHazards.add(key);
    return true;
  });

  const distinctDocCount = new Set(hazards.map((h) => h.document_id)).size;
  const hasOtherDocHazards = hazards.some((h) => !sameDocId(h.document_id, document.document_id));
  const hasIssues = hazards.length > 0 || isExportBlocked;

  const subtitle = isExportBlocked
    ? hazards.length > 0
      ? distinctDocCount > 1
        ? `Export blocked · ${hazards.length} page${hazards.length === 1 ? '' : 's'} across ${distinctDocCount} documents`
        : `Export blocked · ${hazards.length} page${hazards.length === 1 ? '' : 's'} not indexed`
      : 'Export blocked by coverage check'
    : `Status: ${document.status} · ${hazards.length} page${hazards.length === 1 ? '' : 's'} not indexed`;

  const handleInspectHazard = async (item: UnindexedHazardItem) => {
    setWarningDrawer(false);
    if (sameDocId(item.document_id, document.document_id)) {
      setActivePage(item.page_number);
    } else {
      await switchDocumentAndPage(item.document_id, item.page_number);
    }
  };

  const handleAuthorizedExport = async () => {
    if (!overrideReason || overrideReason.trim().length < MIN_OVERRIDE_REASON_LENGTH) {
      setOverrideError(`Enter at least ${MIN_OVERRIDE_REASON_LENGTH} characters explaining why this override is needed.`);
      return;
    }
    setOverrideError(null);
    try {
      await triggerExport({
        reason: overrideReason.trim(),
        authorizedBy: authorizedBy.trim(),
      });
      setWarningDrawer(false);
    } catch (err: unknown) {
      setOverrideError(getErrorMessage(err, 'Export failed'));
    }
  };

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={() => setWarningDrawer(false)}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fail-closed-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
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
                backgroundColor: hasIssues ? 'var(--warning-surface)' : 'var(--success-surface, var(--surface-alt))',
                border: hasIssues ? '1px solid var(--warning-border)' : '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: hasIssues ? 'var(--status-warning)' : 'var(--success-text)',
              }}
            >
              {hasIssues ? <ShieldAlert size={20} /> : <CheckCircle2 size={20} />}
            </div>
            <div>
              <h3 id="fail-closed-title" style={{ fontSize: '16px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
                {hasIssues ? 'Unindexed pages found' : 'All pages indexed'}
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                {subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setWarningDrawer(false)}
            className="ui-modal-close"
            title="Close (Esc)"
            aria-label="Close dialog"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Modal Content */}
        <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto', backgroundColor: 'var(--canvas)' }}>
          {hasIssues && (
            <div
              style={{
                padding: '12px 16px',
                backgroundColor: 'var(--warning-surface)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--warning-border)',
                fontSize: '13px',
                color: 'var(--warning-text)',
                lineHeight: '1.5',
              }}
            >
              {hazards.length === 0 && exportBlockedMessage
                ? exportBlockedMessage
                : 'Export is paused when unindexed pages exist so you do not ship an incomplete pack by mistake. Review the pages below, or record an override to export anyway.'}
            </div>
          )}

          {/* Unindexed Pages List */}
          {(hazards.length > 0 || !isExportBlocked) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--muted)' }}>
              Unindexed pages ({hazards.length})
            </span>

            {hazards.length === 0 ? (
              <div style={{ padding: '20px', color: 'var(--success-text)', fontSize: '13px', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', backgroundColor: 'var(--surface-alt)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--neutral-1)' }}>
                <CheckCircle2 size={18} strokeWidth={1.5} /> All pages in this document are indexed and ready to search.
              </div>
            ) : (
              hazards.map((item) => {
                const showFilename = hasOtherDocHazards || distinctDocCount > 1;
                return (
                  <div
                    key={`${item.document_id}:${item.page_number}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      padding: '12px 16px',
                      backgroundColor: 'var(--surface-alt)',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                      <FileQuestion size={18} strokeWidth={1.5} color="var(--status-warning)" style={{ flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--ink)' }}>
                          Sheet {item.page_number}
                          {showFilename ? ` · ${item.filename}` : ''}
                        </span>
                        <span
                          className="font-mono"
                          style={{
                            display: 'block',
                            fontSize: '12px',
                            color: 'var(--status-warning)',
                            marginTop: '2px',
                          }}
                        >
                          {item.reason}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleInspectHazard(item)}
                      className="btn-ghost"
                      style={{
                        height: '30px',
                        padding: '0 10px',
                        fontSize: '11px',
                        borderRadius: 'var(--radius-xs)',
                        flexShrink: 0,
                      }}
                    >
                      <span>Inspect Sheet {item.page_number}</span>
                      <ArrowRight size={16} aria-hidden="true"/>
                    </button>
                  </div>
                );
              })
            )}
          </div>
          )}

          {/* Safety Override Protocol Form */}
          {hasIssues && workpackSheets.length > 0 && (
            <div
              style={{
                marginTop: '10px',
                padding: '16px',
                backgroundColor: 'var(--danger-surface)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--danger-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Lock size={16} color="var(--primary)" />
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--primary)' }}>
                  Override and export
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--body)', lineHeight: '1.5', margin: 0 }}>
                Add a short reason below to export with a warning banner stamped on unindexed pages.
              </p>

              <div>
                <label
                  htmlFor="fail-closed-signer"
                  style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink)', marginBottom: '4px' }}
                >
                  Authorized Signer / Title:
                </label>
                <input
                  id="fail-closed-signer"
                  type="text"
                  value={authorizedBy}
                  onChange={(e) => setAuthorizedBy(e.target.value)}
                  className="cp-input"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    backgroundColor: 'var(--surface-alt)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="fail-closed-reason"
                  style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--ink)', marginBottom: '4px' }}
                >
                  Override reason
                </label>
                <textarea
                  id="fail-closed-reason"
                  rows={2}
                  value={overrideReason}
                  placeholder="Example: field check completed and valve isolation confirmed"
                  onChange={(e) => {
                    setOverrideReason(e.target.value);
                    if (overrideError) setOverrideError(null);
                  }}
                  aria-invalid={overrideError ? true : undefined}
                  aria-describedby="fail-closed-reason-msg"
                  className="cp-input"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    backgroundColor: 'var(--surface-alt)',
                    resize: 'none',
                  }}
                />
                <p
                  id="fail-closed-reason-msg"
                  role={overrideError ? 'alert' : undefined}
                  className={`ui-field-helper${overrideError ? ' ui-field-helper--error' : ''}`}
                >
                  {overrideError ?? `Minimum ${MIN_OVERRIDE_REASON_LENGTH} characters required.`}
                </p>
              </div>

              <button
                type="button"
                disabled={isExporting}
                onClick={handleAuthorizedExport}
                className="btn-primary"
                style={{
                  alignSelf: 'flex-start',
                  height: '36px',
                  padding: '0 16px',
                  fontSize: '13px',
                }}
              >
                {isExporting ? 'Exporting...' : 'Export with warning banner'}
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
            Acknowledge &amp; close
          </button>
        </div>
      </div>
    </div>
  );
};
