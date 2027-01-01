'use client';

import React, { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Database,
  FileText,
  XCircle,
  Zap,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  getIndexedFileStatus,
  readWorkPackStripState,
  resolveWorkPackStripSelection,
  writeWorkPackStripState,
  type IndexedFileStatusKind,
  type WorkPackScopeMode,
  type WorkPackStripState,
} from '../lib/workpackVaultStrip';
import { sameDocId } from '../store/workstationHelpers';
import type { DocumentMeta } from '../types';

function StatusIcon({ kind }: { kind: IndexedFileStatusKind }) {
  switch (kind) {
    case 'indexed':
      return <CheckCircle2 size={12} strokeWidth={2} aria-hidden="true" />;
    case 'warnings':
      return <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" />;
    case 'indexing':
      return <Clock size={12} strokeWidth={2} aria-hidden="true" />;
    case 'bypassed':
      return <Zap size={12} strokeWidth={2} aria-hidden="true" />;
    case 'failed':
      return <XCircle size={12} strokeWidth={2} aria-hidden="true" />;
    case 'pending':
    default:
      return <Clock size={12} strokeWidth={2} aria-hidden="true" />;
  }
}

export const WorkPackVaultStrip: React.FC = () => {
  const {
    document,
    vaultDocuments,
    isVaultLoading,
    hasLoadedVault,
    workpackSheets,
    refreshVaultDocuments,
    loadDocumentById,
    addAllSheetsToWorkPack,
    addMultipleDocsToWorkPack,
    removeMultipleDocsFromWorkPack,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      vaultDocuments: s.vaultDocuments,
      isVaultLoading: s.isVaultLoading,
      hasLoadedVault: s.hasLoadedVault,
      workpackSheets: s.workpackSheets,
      refreshVaultDocuments: s.refreshVaultDocuments,
      loadDocumentById: s.loadDocumentById,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      addMultipleDocsToWorkPack: s.addMultipleDocsToWorkPack,
      removeMultipleDocsFromWorkPack: s.removeMultipleDocsFromWorkPack,
    }))
  );

  const [isOpen, setIsOpen] = useState(false);
  const [stripState, setStripState] = useState<WorkPackStripState>(() =>
    readWorkPackStripState()
  );

  const resolved = useMemo(
    () =>
      resolveWorkPackStripSelection(
        stripState,
        document?.document_id ?? null,
        vaultDocuments
      ),
    [stripState, document?.document_id, vaultDocuments]
  );

  const activeDocStatus = useMemo(
    () => getIndexedFileStatus(document),
    [document]
  );

  const indexedCount = useMemo(
    () =>
      vaultDocuments.filter((doc) => getIndexedFileStatus(doc).kind === 'indexed')
        .length,
    [vaultDocuments]
  );

  const selectedDoc = useMemo(() => {
    if (!resolved.selectedDocId) return document ?? null;
    if (document && sameDocId(document.document_id, resolved.selectedDocId)) {
      return document;
    }
    return (
      vaultDocuments.find((d) =>
        sameDocId(d.document_id, resolved.selectedDocId)
      ) ?? document ?? null
    );
  }, [resolved.selectedDocId, document, vaultDocuments]);

  const selectedDocStatus = useMemo(
    () => getIndexedFileStatus(selectedDoc),
    [selectedDoc]
  );

  const persistAndSet = (next: WorkPackStripState) => {
    setStripState(next);
    writeWorkPackStripState(next);
  };

  const handleToggleOpen = () => {
    const nextOpen = !isOpen;
    if (nextOpen) {
      // Restore saved selection/status cleanly on reopen
      setStripState(readWorkPackStripState());
      if (!hasLoadedVault && !isVaultLoading) {
        refreshVaultDocuments();
      }
    }
    setIsOpen(nextOpen);
  };

  const handleSelectSingleDoc = async (doc: DocumentMeta) => {
    const next: WorkPackStripState = {
      scope: 'ACTIVE_DOC',
      selectedDocId: doc.document_id,
    };
    persistAndSet(next);

    // Keep WorkPack sheets aligned when switching away from another doc or All vault
    const otherDocIds = Array.from(
      new Set(
        workpackSheets
          .map((s) => s.documentId)
          .filter((id) => !sameDocId(id, doc.document_id))
      )
    );
    const hasSheetsForDoc = workpackSheets.some((s) =>
      sameDocId(s.documentId, doc.document_id)
    );

    if (otherDocIds.length > 0) {
      removeMultipleDocsFromWorkPack(otherDocIds);
    }
    if (!hasSheetsForDoc && doc.total_pages > 0) {
      await addAllSheetsToWorkPack(doc.document_id);
    }
    if (!document || !sameDocId(document.document_id, doc.document_id)) {
      await loadDocumentById(doc.document_id);
    }
  };

  const handleScopeChange = async (nextScope: WorkPackScopeMode) => {
    if (nextScope === 'ALL_VAULT') {
      const next: WorkPackStripState = {
        scope: 'ALL_VAULT',
        selectedDocId: resolved.selectedDocId ?? document?.document_id ?? null,
      };
      persistAndSet(next);
      const docIds = vaultDocuments
        .filter((d) => d.total_pages > 0)
        .map((d) => d.document_id);
      if (docIds.length > 0) {
        await addMultipleDocsToWorkPack(docIds);
      }
      return;
    }

    // Switching back to single/Active PDF
    const targetDoc =
      document ??
      vaultDocuments.find((d) =>
        sameDocId(d.document_id, resolved.selectedDocId)
      ) ??
      vaultDocuments[0] ??
      null;

    if (targetDoc) {
      await handleSelectSingleDoc(targetDoc);
    } else {
      persistAndSet({ scope: 'ACTIVE_DOC', selectedDocId: null });
    }
  };

  const isAllVault = resolved.scope === 'ALL_VAULT';
  const summaryLabel = isAllVault
    ? `All vault (${vaultDocuments.length})`
    : selectedDoc
      ? selectedDoc.filename
      : 'No PDF open';

  const summaryStatusText = isAllVault
    ? `${indexedCount}/${vaultDocuments.length} indexed`
    : selectedDocStatus.label;
  const summaryStatusKind: IndexedFileStatusKind = isAllVault
    ? vaultDocuments.length > 0 && indexedCount === vaultDocuments.length
      ? 'indexed'
      : vaultDocuments.length === 0
        ? 'pending'
        : 'warnings'
    : selectedDocStatus.kind;

  return (
    <div className="wp-strip-wrap">
      <button
        type="button"
        id="workpack-vault-strip-toggle"
        className="wp-strip-trigger"
        onClick={handleToggleOpen}
        aria-expanded={isOpen}
        aria-controls="workpack-vault-strip-panel"
        data-scope={resolved.scope}
        title={isOpen ? 'Close PDF scope strip' : 'Reopen PDF scope strip'}
      >
        <span className="wp-strip-trigger-left">
          {isAllVault ? (
            <Database size={14} className="wp-strip-trigger-icon" aria-hidden="true" />
          ) : (
            <FileText size={14} className="wp-strip-trigger-icon" aria-hidden="true" />
          )}
          <span className="wp-strip-trigger-text">
            <span className="wp-strip-trigger-kicker">PDF scope</span>
            <span className="wp-strip-trigger-value" title={summaryLabel}>
              {summaryLabel}
            </span>
          </span>
        </span>

        <span className="wp-strip-trigger-right">
          <span
            className={`wp-strip-status wp-strip-status--${summaryStatusKind}`}
            title={
              isAllVault
                ? `${indexedCount} of ${vaultDocuments.length} vault PDFs indexed`
                : selectedDocStatus.detail
            }
          >
            <StatusIcon kind={summaryStatusKind} />
            <span>{summaryStatusText}</span>
          </span>
          <ChevronDown
            size={15}
            className={`wp-strip-chevron${isOpen ? ' wp-strip-chevron--open' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      <div
        id="workpack-vault-strip-panel"
        className="wp-strip-drawer"
        data-open={isOpen ? 'true' : 'false'}
        aria-hidden={!isOpen}
      >
        <div className="wp-strip-drawer-clip">
          <div className="wp-strip-drawer-inner">
            {/* Active PDF readout */}
            <div className="wp-strip-active-row">
              <div className="wp-strip-active-main">
                <span className="wp-strip-active-label">Active PDF</span>
                <span
                  className="wp-strip-active-name"
                  title={document?.filename ?? 'No PDF open'}
                >
                  {document ? document.filename : 'No PDF open'}
                </span>
              </div>
              {document && (
                <span
                  className={`wp-strip-status wp-strip-status--${activeDocStatus.kind}`}
                  title={activeDocStatus.detail}
                >
                  <StatusIcon kind={activeDocStatus.kind} />
                  <span>{activeDocStatus.label}</span>
                </span>
              )}
            </div>

            {/* One PDF (Active PDF) vs All vault toggle */}
            <div
              className="wp-strip-scope"
              role="group"
              aria-label="WorkPack PDF scope"
            >
              <button
                type="button"
                tabIndex={isOpen ? 0 : -1}
                aria-pressed={!isAllVault}
                className={`wp-strip-scope-btn${!isAllVault ? ' wp-strip-scope-btn--active' : ''}`}
                onClick={() => void handleScopeChange('ACTIVE_DOC')}
              >
                <FileText size={13} aria-hidden="true" />
                <span>Active PDF</span>
              </button>
              <button
                type="button"
                tabIndex={isOpen ? 0 : -1}
                aria-pressed={isAllVault}
                className={`wp-strip-scope-btn${isAllVault ? ' wp-strip-scope-btn--active' : ''}`}
                onClick={() => void handleScopeChange('ALL_VAULT')}
                disabled={vaultDocuments.length === 0}
              >
                <Database size={13} aria-hidden="true" />
                <span>All vault ({vaultDocuments.length})</span>
              </button>
            </div>

            {/* Vault file list with indexed status on each file */}
            <div
              className="wp-strip-file-list"
              role="group"
              aria-label="Vault PDFs"
            >
              {isVaultLoading && vaultDocuments.length === 0 ? (
                <div className="wp-strip-empty" role="status" aria-busy="true">
                  Loading vault files…
                </div>
              ) : vaultDocuments.length === 0 ? (
                <div className="wp-strip-empty">
                  No PDFs in the vault yet.
                </div>
              ) : (
                vaultDocuments.map((doc) => {
                  const status = getIndexedFileStatus(doc);
                  const isActiveDoc = sameDocId(
                    document?.document_id,
                    doc.document_id
                  );
                  const isSelected = isAllVault
                    ? true
                    : sameDocId(resolved.selectedDocId, doc.document_id);

                  return (
                    <button
                      key={doc.document_id}
                      type="button"
                      tabIndex={isOpen ? 0 : -1}
                      aria-pressed={isSelected}
                      className={`wp-strip-file-row${isSelected ? ' wp-strip-file-row--selected' : ''}`}
                      onClick={() => void handleSelectSingleDoc(doc)}
                      title={`${doc.filename} · ${status.detail}`}
                    >
                      <span
                        className={`wp-strip-check${isSelected ? ' wp-strip-check--checked' : ''}`}
                        aria-hidden="true"
                      >
                        {isSelected && <Check size={11} strokeWidth={2.5} />}
                      </span>
                      <span className="wp-strip-file-info">
                        <span className="wp-strip-file-name">
                          {doc.filename}
                        </span>
                        {isActiveDoc && (
                          <span className="wp-strip-active-tag">Active</span>
                        )}
                      </span>
                      <span
                        className={`wp-strip-status wp-strip-status--${status.kind}`}
                        title={status.detail}
                      >
                        <StatusIcon kind={status.kind} />
                        <span>{status.label}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
