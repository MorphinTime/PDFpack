'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { alertDialog, confirmDialog } from './ConfirmModal';
import {
  Database,
  X,
  Search,
  Download,
  Trash2,
  Layers,
  FileText,
  Loader2,
  CheckSquare,
  Square,
  RefreshCw,
  Flame,
  Copy,
  Check,
  Eye,
  Plus,
  Upload,
  MoreVertical,
} from 'lucide-react';
import { getPageThumbnailUrl, downloadMasterPdfBlob } from '../lib/api';
import { formatBytes, getErrorMessage } from '../lib/format';
import { SlidingPill } from './SlidingIndicator';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { RollingNumber } from './RollingNumber';

export const VaultManagerModal: React.FC = () => {
  const {
    vaultModalOpen,
    setVaultModal,
    vaultDocuments,
    refreshVaultDocuments,
    refreshVaultStats,
    loadDocumentById,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
    emptyEntireVault,
    addAllSheetsToWorkPack,
    removeAllSheetsFromWorkPack,
    workpackSheets,
    uploadFile,
    batchUploadFiles,
    isOrientationModalOpen,
    batchModalOpen,
    document: activeDoc,
  } = useWorkstationStore(
    useShallow((s) => ({
      vaultModalOpen: s.vaultModalOpen,
      setVaultModal: s.setVaultModal,
      vaultDocuments: s.vaultDocuments,
      refreshVaultDocuments: s.refreshVaultDocuments,
      refreshVaultStats: s.refreshVaultStats,
      loadDocumentById: s.loadDocumentById,
      deleteVaultDocument: s.deleteVaultDocument,
      bulkDeleteVaultDocuments: s.bulkDeleteVaultDocuments,
      emptyEntireVault: s.emptyEntireVault,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      removeAllSheetsFromWorkPack: s.removeAllSheetsFromWorkPack,
      workpackSheets: s.workpackSheets,
      uploadFile: s.uploadFile,
      batchUploadFiles: s.batchUploadFiles,
      isOrientationModalOpen: s.isOrientationModalOpen,
      batchModalOpen: s.batchModalOpen,
      document: s.document,
    }))
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabGroupRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(vaultModalOpen && !isOrientationModalOpen && !batchModalOpen, dialogRef);

  const handleUploadInputChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;

      const pdfFiles = Array.from(files).filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      e.target.value = '';

      if (pdfFiles.length === 0) return;

      if (pdfFiles.length === 1) {
        uploadFile(pdfFiles[0]);
      } else {
        await batchUploadFiles(pdfFiles);
      }
    },
    [uploadFile, batchUploadFiles]
  );

  const [searchFilter, setSearchFilter] = useState('');
  const [activeTab, setActiveTab] = useState<'ALL' | 'AUDITED' | 'WARNINGS' | 'IN_PACK'>('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAddingBulkToPack, setIsAddingBulkToPack] = useState(false);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [emptyConfirmationText, setEmptyConfirmationText] = useState('');
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [hoveredRowId, setHoveredRowId] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<{
    docId: string;
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const closeActionMenu = useCallback(() => {
    setOpenMenu(null);
  }, []);

  const handleToggleActionMenu = useCallback((docId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const button = e.currentTarget;
    setOpenMenu((prev) => {
      if (prev?.docId === docId) return null;
      const rect = button.getBoundingClientRect();
      const estimatedMenuHeight = 176;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < estimatedMenuHeight + 16 && rect.top > estimatedMenuHeight;
      return {
        docId,
        top: openUp ? rect.top - 6 : rect.bottom + 6,
        right: Math.max(12, window.innerWidth - rect.right),
        openUp,
      };
    });
  }, []);

  const [prevVaultModalOpen, setPrevVaultModalOpen] = useState(false);

  // Reset transient modal state during render when opening/closing
  if (prevVaultModalOpen !== vaultModalOpen) {
    setPrevVaultModalOpen(vaultModalOpen);
    setOpenMenu(null);
    if (vaultModalOpen) {
      setSelectedIds([]);
      setConfirmEmptyOpen(false);
      setEmptyConfirmationText('');
      setSearchFilter('');
      setActiveTab('ALL');
    }
  }

  // Synchronize remote vault data on modal open
  useEffect(() => {
    if (vaultModalOpen) {
      refreshVaultDocuments();
      refreshVaultStats();
    }
  }, [vaultModalOpen, refreshVaultDocuments, refreshVaultStats]);

  // Close row action menu on outside click, scroll, or resize
  useEffect(() => {
    if (!openMenu) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target)) return;
      if (target?.closest('[data-vault-menu-trigger="true"]')) return;
      setOpenMenu(null);
    };

    const handleScrollOrResize = () => {
      setOpenMenu(null);
    };

    const scrollEl = tableScrollRef.current;
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', handleScrollOrResize);
    scrollEl?.addEventListener('scroll', handleScrollOrResize, { passive: true });

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', handleScrollOrResize);
      scrollEl?.removeEventListener('scroll', handleScrollOrResize);
    };
  }, [openMenu]);

  // Handle ESC key to dismiss menu or modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!vaultModalOpen || isOrientationModalOpen || batchModalOpen) return;
      if (e.key === 'Escape') {
        if (openMenu) {
          setOpenMenu(null);
        } else if (confirmEmptyOpen) {
          setConfirmEmptyOpen(false);
        } else {
          setVaultModal(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [vaultModalOpen, openMenu, confirmEmptyOpen, isOrientationModalOpen, batchModalOpen, setVaultModal]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([refreshVaultDocuments(), refreshVaultStats()]);
    } finally {
      setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  // Compute counts for tabs
  const tabCounts = useMemo(() => {
    const total = vaultDocuments.length;
    let audited = 0;
    let warnings = 0;
    let inPack = 0;

    for (const doc of vaultDocuments) {
      const hasWarning = (doc.unindexed_pages?.length || 0) > 0;
      if (hasWarning) {
        warnings++;
      } else {
        audited++;
      }
      if (workpackSheets.some((s) => s.documentId === doc.document_id)) {
        inPack++;
      }
    }

    return { total, audited, warnings, inPack };
  }, [vaultDocuments, workpackSheets]);

  // Filtered document list
  const filteredDocuments = useMemo(() => {
    return vaultDocuments.filter((doc) => {
      // Search query filter
      if (searchFilter.trim()) {
        const query = searchFilter.toLowerCase().trim();
        const matchesName = doc.filename.toLowerCase().includes(query);
        const matchesId = doc.document_id.toLowerCase().includes(query);
        const matchesSha = doc.sha256 ? doc.sha256.toLowerCase().includes(query) : false;
        if (!matchesName && !matchesId && !matchesSha) return false;
      }

      // Tab filter
      if (activeTab === 'AUDITED') {
        return (doc.unindexed_pages?.length || 0) === 0;
      }
      if (activeTab === 'WARNINGS') {
        return (doc.unindexed_pages?.length || 0) > 0;
      }
      if (activeTab === 'IN_PACK') {
        return workpackSheets.some((s) => s.documentId === doc.document_id);
      }
      return true;
    });
  }, [vaultDocuments, searchFilter, activeTab, workpackSheets]);



  // Toggle selection
  const handleToggleSelect = useCallback((docId: string) => {
    setSelectedIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }, []);

  const handleSelectAll = useCallback(() => {
    if (selectedIds.length === filteredDocuments.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredDocuments.map((d) => d.document_id));
    }
  }, [selectedIds.length, filteredDocuments]);

  const handleCopyHash = (text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 2000);
  };

  const handleDownloadMaster = async (docId: string, filename: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setDownloadingDocId(docId);
    try {
      await downloadMasterPdfBlob(docId, filename);
    } catch (err: unknown) {
      await alertDialog({
        title: 'Download failed',
        message: getErrorMessage(err, 'Download failed'),
        variant: 'danger',
      });
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handleDeleteSingle = async (docId: string, filename: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const sheetsInPack = workpackSheets.filter((s) => s.documentId === docId).length;
    const confirmed = await confirmDialog({
      title: 'Delete document?',
      message: `"${filename}" and its search index will be permanently removed from the vault.`,
      detail:
        sheetsInPack > 0
          ? `This also removes ${sheetsInPack} ${sheetsInPack === 1 ? 'sheet' : 'sheets'} from your WorkPack.`
          : undefined,
      confirmLabel: 'Delete',
      variant: 'danger',
    });

    if (!confirmed) return;

    setIsDeleting(true);
    try {
      await deleteVaultDocument(docId);
      setSelectedIds((prev) => prev.filter((id) => id !== docId));
    } catch (err: unknown) {
      await alertDialog({
        title: 'Delete failed',
        message: getErrorMessage(err, 'Delete failed'),
        variant: 'danger',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const affectedSheets = workpackSheets.filter((s) => selectedIds.includes(s.documentId)).length;
    const count = selectedIds.length;
    const confirmed = await confirmDialog({
      title: `Delete ${count} document${count === 1 ? '' : 's'}?`,
      message: `The selected document${count === 1 ? '' : 's'} will be permanently removed from the vault and disk storage.`,
      detail:
        affectedSheets > 0
          ? `This also removes ${affectedSheets} ${affectedSheets === 1 ? 'sheet' : 'sheets'} from your WorkPack.`
          : undefined,
      confirmLabel: 'Delete all',
      variant: 'danger',
    });

    if (!confirmed) return;

    setIsDeleting(true);
    try {
      await bulkDeleteVaultDocuments(selectedIds);
      setSelectedIds([]);
    } catch (err: unknown) {
      await alertDialog({
        title: 'Bulk delete failed',
        message: getErrorMessage(err, 'Bulk delete failed'),
        variant: 'danger',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkAddToWorkPack = async () => {
    if (selectedIds.length === 0) return;
    setIsAddingBulkToPack(true);
    try {
      for (const id of selectedIds) {
        await addAllSheetsToWorkPack(id);
      }
    } finally {
      setIsAddingBulkToPack(false);
    }
  };

  const handleConfirmEmptyVault = async () => {
    if (emptyConfirmationText.trim().toUpperCase() !== 'PURGE ALL') {
      await alertDialog({
        title: 'Confirmation required',
        message: 'Type "PURGE ALL" to empty the vault.',
        variant: 'warning',
      });
      return;
    }
    setIsDeleting(true);
    try {
      await emptyEntireVault();
      setConfirmEmptyOpen(false);
      setEmptyConfirmationText('');
      setSelectedIds([]);
    } catch (err: unknown) {
      await alertDialog({
        title: 'Could not empty vault',
        message: getErrorMessage(err, 'Could not empty vault'),
        variant: 'danger',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // (formatBytes imported from ../lib/format)

  const { shouldRender, isExiting } = useModalPresence(vaultModalOpen);

  if (!shouldRender) return null;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={() => setVaultModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: 'min(1240px, 96vw)',
          height: 'min(90vh, 920px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: 'var(--font-sans)',
          borderRadius: 'var(--radius-sm)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.22), 0 0 1px rgba(0, 0, 0, 0.3)',
          border: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ==========================================================================
            1. EXECUTIVE MODAL HEADER
            ========================================================================== */}
        <div
          style={{
            padding: '16px 24px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
            gap: '16px',
            flexShrink: 0,
          }}
        >
          {/* Left Title & Status */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '8px',
                backgroundColor: 'rgba(229, 50, 45, 0.08)',
                border: '1px solid rgba(229, 50, 45, 0.22)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
                flexShrink: 0,
              }}
            >
              <Database size={20} />
            </div>
            <div>
              <h2
                id="vault-modal-title"
                style={{
                  fontSize: '16px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  margin: 0,
                }}
              >
                Vault
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Manage PDFs stored in your local session
              </p>
            </div>
          </div>

          {/* Right Header Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="btn-ghost"
              title="Refresh vault storage and status"
              style={{
                height: '32px',
                padding: '0 10px',
                fontSize: '12px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'var(--muted)',
              }}
            >
              <RefreshCw size={13} className={isRefreshing ? 'spin-slow' : ''} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setVaultModal(false)}
              className="btn-ghost"
              title="Close Vault Console (Esc)"
              style={{
                height: '32px',
                width: '32px',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--muted)',
                borderRadius: '6px',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>





        {/* ==========================================================================
            3. COMMAND & ACTION TOOLBAR (Spacious & Cleanly Segmented)
            ========================================================================== */}
        <div
          style={{
            padding: '12px 24px',
            backgroundColor: 'var(--surface-alt)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            flexShrink: 0,
          }}
        >
          {/* Left: Search & Segmented Filter Tabs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
            {/* Search Box - 36px Height */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                padding: '0 12px',
                height: '36px',
                width: '320px',
                boxSizing: 'border-box',
                transition: 'border-color 0.15s ease',
              }}
            >
              <Search size={14} color="var(--muted)" style={{ flexShrink: 0 }} />
              <input
                type="text"
                placeholder="Search vault"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="cp-input"
                style={{
                  border: 'none',
                  background: 'transparent',
                  fontSize: '13px',
                  fontFamily: 'var(--font-sans)',
                  color: 'var(--ink)',
                  width: '100%',
                  height: '100%',
                  padding: 0,
                  margin: 0,
                  boxShadow: 'none',
                }}
              />
              {searchFilter && (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--muted)',
                    padding: '2px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                  title="Clear search filter"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Segmented Filter Pills - Exact 36px Height */}
            <div
              ref={tabGroupRef}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: 'var(--radius-sm)',
                padding: '3px',
                gap: '3px',
                height: '36px',
                boxSizing: 'border-box',
              }}
            >
              <SlidingPill
                containerRef={tabGroupRef}
                activeKey={activeTab}
                borderRadius="var(--radius-xs)"
              />
              <button
                type="button"
                data-sliding-active={activeTab === 'ALL' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveTab('ALL')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  height: '28px',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-xs)',
                  padding: '0 12px',
                  fontSize: '12.5px',
                  fontWeight: activeTab === 'ALL' ? 600 : 500,
                  color: activeTab === 'ALL' ? 'var(--ink)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                }}
              >
                <span>All documents</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    fontFamily: 'var(--font-mono)',
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: activeTab === 'ALL' ? 'var(--canvas)' : 'rgba(0,0,0,0.04)',
                    color: activeTab === 'ALL' ? 'var(--ink)' : 'var(--muted)',
                  }}
                >
                  <RollingNumber value={tabCounts.total} ariaLive="polite" />
                </span>
              </button>

              <button
                type="button"
                data-sliding-active={activeTab === 'AUDITED' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveTab('AUDITED')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  height: '28px',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-xs)',
                  padding: '0 12px',
                  fontSize: '12.5px',
                  fontWeight: activeTab === 'AUDITED' ? 600 : 500,
                  color: activeTab === 'AUDITED' ? 'var(--success-text)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--status-success)', flexShrink: 0 }} />
                <span>Audited</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    fontFamily: 'var(--font-mono)',
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: activeTab === 'AUDITED' ? 'var(--success-surface)' : 'rgba(0,0,0,0.04)',
                    color: activeTab === 'AUDITED' ? 'var(--success-text)' : 'var(--muted)',
                  }}
                >
                  <RollingNumber value={tabCounts.audited} ariaLive="polite" />
                </span>
              </button>

              <button
                type="button"
                data-sliding-active={activeTab === 'WARNINGS' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveTab('WARNINGS')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  height: '28px',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-xs)',
                  padding: '0 12px',
                  fontSize: '12.5px',
                  fontWeight: activeTab === 'WARNINGS' ? 600 : 500,
                  color: activeTab === 'WARNINGS' ? 'var(--status-warning)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--status-warning)', flexShrink: 0 }} />
                <span>Warnings</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    fontFamily: 'var(--font-mono)',
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: activeTab === 'WARNINGS' ? '#FEF3C7' : 'rgba(0,0,0,0.04)',
                    color: activeTab === 'WARNINGS' ? '#B45309' : 'var(--muted)',
                  }}
                >
                  <RollingNumber value={tabCounts.warnings} ariaLive="polite" />
                </span>
              </button>

              <button
                type="button"
                data-sliding-active={activeTab === 'IN_PACK' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setActiveTab('IN_PACK')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  height: '28px',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-xs)',
                  padding: '0 12px',
                  fontSize: '12.5px',
                  fontWeight: activeTab === 'IN_PACK' ? 600 : 500,
                  color: activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                }}
              >
                <Layers size={14} strokeWidth={1.5} color={activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)'} style={{ flexShrink: 0 }} />
                <span>In WorkPack</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    fontFamily: 'var(--font-mono)',
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: activeTab === 'IN_PACK' ? 'var(--danger-surface)' : 'rgba(0,0,0,0.04)',
                    color: activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)',
                  }}
                >
                  <RollingNumber value={tabCounts.inPack} ariaLive="polite" />
                </span>
              </button>
            </div>
          </div>

          {/* Right: Master Upload & Storage Utility */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              onChange={handleUploadInputChange}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 14px',
                fontSize: '12.5px',
                fontWeight: 600,
                color: 'var(--ink)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'var(--canvas)',
                boxSizing: 'border-box',
                whiteSpace: 'nowrap',
              }}
              title="Upload one or more PDF files"
            >
              <Upload size={14} style={{ flexShrink: 0 }} />
              <span>Upload PDF</span>
            </button>

            {/* Empty Vault Safe Utility Trigger - 36px Height */}
            <button
              type="button"
              onClick={() => setConfirmEmptyOpen(true)}
              disabled={isDeleting || vaultDocuments.length === 0}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 14px',
                fontSize: '13px',
                fontWeight: 500,
                color: 'var(--muted)',
                border: '1px solid var(--neutral-1)',
                borderRadius: 'var(--radius-sm)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'var(--canvas)',
                boxSizing: 'border-box',
                whiteSpace: 'nowrap',
              }}
              title="Empty all files from the vault"
            >
              <Flame size={14} strokeWidth={1.5} color="var(--muted)" style={{ flexShrink: 0 }} />
              <span>Empty vault</span>
            </button>
          </div>
        </div>

        {/* ==========================================================================
            4. CONTEXTUAL SELECTION ACTION BAR (Appears only when rows are checked)
            ========================================================================== */}
        {selectedIds.length > 0 && (
          <div
            style={{
              padding: '10px 24px',
              backgroundColor: 'var(--canvas)',
              borderBottom: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              flexShrink: 0,
              animation: 'fadeIn 150ms var(--ease-standard)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--ink)',
                }}
              >
                <CheckSquare size={15} color="var(--primary)" />
                <span>
                  <RollingNumber value={selectedIds.length} ariaLive="polite" /> document
                  {selectedIds.length === 1 ? '' : 's'} selected
                </span>
              </div>
              <span style={{ color: 'var(--neutral-1)' }}>|</span>
              <button
                type="button"
                onClick={handleSelectAll}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--primary)',
                  fontSize: '12px',
                  fontWeight: 500,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                {selectedIds.length === filteredDocuments.length ? (
                  'Deselect all'
                ) : (
                  <>
                    Select all (<RollingNumber value={filteredDocuments.length} ariaLive="off" />)
                  </>
                )}
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {/* Bulk Add to WorkPack */}
              <button
                type="button"
                onClick={handleBulkAddToWorkPack}
                disabled={isAddingBulkToPack}
                className="btn-ghost"
                style={{
                  height: '32px',
                  padding: '0 12px',
                  fontSize: '12px',
                  fontWeight: 500,
                  color: 'var(--ink)',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
                title="Add all pages from selected PDFs to the WorkPack"
              >
                {isAddingBulkToPack ? (
                  <Loader2 size={13} className="spin-slow" />
                ) : (
                  <Layers size={13} />
                )}
                <span>Add Selected Sheets to WorkPack</span>
              </button>

              {/* Bulk Delete */}
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={isDeleting}
                className="btn-ghost"
                style={{
                  height: '32px',
                  padding: '0 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#B91C1C',
                  backgroundColor: '#FEE2E2',
                  border: '1px solid #FECACA',
                  borderRadius: '5px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {isDeleting ? (
                  <Loader2 size={13} className="spin-slow" />
                ) : (
                  <Trash2 size={13} />
                )}
                <span>Purge Selected ({selectedIds.length})</span>
              </button>
            </div>
          </div>
        )}

        {/* ==========================================================================
            5. MASTER DATA GRID / TABLE (Clean, Spacious & Intuitive)
            ========================================================================== */}
        <div ref={tableScrollRef} style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--canvas)' }}>
          {filteredDocuments.length === 0 ? (
            <div
              style={{
                padding: '80px 24px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '14px',
                color: 'var(--muted)',
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--muted)',
                }}
              >
                <Database size={28} />
              </div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)' }}>
                {searchFilter ? 'No matching documents' : 'Vault is empty'}
              </div>
              <p style={{ fontSize: '13px', maxWidth: '440px', lineHeight: '1.6', margin: 0, color: 'var(--body)' }}>
                {searchFilter
                  ? `No PDFs in the vault match "${searchFilter}". Try another term or clear the filter.`
                  : 'No PDFs are stored yet. Use "Select PDF" or "Batch upload" on the main screen to add files.'}
              </p>
              {searchFilter ? (
                <button
                  type="button"
                  onClick={() => setSearchFilter('')}
                  className="btn-secondary"
                  style={{ marginTop: '8px', height: '36px', padding: '0 16px', fontSize: '12.5px' }}
                >
                  Clear Search Filter
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setVaultModal(false)}
                  className="btn-primary"
                  style={{ marginTop: '8px', height: '38px', padding: '0 18px', fontSize: '13px', fontWeight: 600 }}
                >
                  Return to Workstation to Upload
                </button>
              )}
            </div>
          ) : (
            <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--surface-alt)',
                    borderBottom: '1px solid var(--neutral-1)',
                    position: 'sticky',
                    top: 0,
                    zIndex: 10,
                  }}
                >
                  {/* Select All Checkbox */}
                  <th style={{ width: '48px', padding: '12px 0', textAlign: 'center' }}>
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        margin: '0 auto',
                        color: selectedIds.length > 0 ? 'var(--primary)' : 'var(--muted)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      title={selectedIds.length === filteredDocuments.length ? 'Deselect all' : 'Select all'}
                    >
                      {selectedIds.length === filteredDocuments.length && filteredDocuments.length > 0 ? (
                        <CheckSquare size={17} color="var(--primary)" />
                      ) : selectedIds.length > 0 ? (
                        <CheckSquare size={17} color="var(--primary)" />
                      ) : (
                        <Square size={17} />
                      )}
                    </button>
                  </th>

                  {/* Thumbnail */}
                  <th style={{ width: '78px', padding: '12px 8px', color: 'var(--muted)', fontWeight: 500, fontSize: '12px' }}>
                    Preview
                  </th>

                  {/* Document & Metadata */}
                  <th style={{ width: 'auto', padding: '12px 16px', color: 'var(--muted)', fontWeight: 500, fontSize: '12px' }}>
                    File name
                  </th>

                  {/* Sheets */}
                  <th style={{ width: '116px', padding: '12px 14px', color: 'var(--muted)', fontWeight: 500, fontSize: '12px', whiteSpace: 'nowrap' }}>
                    Sheets
                  </th>

                  {/* WorkPack Binder Status */}
                  <th style={{ width: '164px', padding: '12px 14px', color: 'var(--muted)', fontWeight: 500, fontSize: '12px', whiteSpace: 'nowrap' }}>
                    WorkPack
                  </th>

                  {/* Management Actions */}
                  <th style={{ width: '80px', padding: '12px 16px', textAlign: 'center', color: 'var(--muted)', fontWeight: 500, fontSize: '12px', whiteSpace: 'nowrap' }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((doc) => {
                  const isSelected = selectedIds.includes(doc.document_id);
                  const isCurrent = activeDoc?.document_id === doc.document_id;
                  const packSheetsCount = workpackSheets.filter((s) => s.documentId === doc.document_id).length;
                  const isHovered = hoveredRowId === doc.document_id;

                  const shaPreview = doc.sha256 ? `${doc.sha256.slice(0, 10)}...${doc.sha256.slice(-6)}` : null;

                  return (
                    <tr
                      key={doc.document_id}
                      onMouseEnter={() => setHoveredRowId(doc.document_id)}
                      onMouseLeave={() => setHoveredRowId(null)}
                      style={{
                        borderBottom: '1px solid var(--neutral-1)',
                        backgroundColor: isSelected
                          ? 'rgba(229, 50, 45, 0.04)'
                          : isCurrent
                            ? '#FBFBFE'
                            : isHovered
                              ? 'var(--surface-alt)'
                              : 'transparent',
                        transition: 'background-color 0.1s ease',
                      }}
                    >
                      {/* Checkbox */}
                      <td style={{ padding: '12px 0', textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleToggleSelect(doc.document_id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
                            margin: '0 auto',
                            color: isSelected ? 'var(--primary)' : 'var(--muted)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {isSelected ? (
                            <CheckSquare size={17} color="var(--primary)" />
                          ) : (
                            <Square size={17} />
                          )}
                        </button>
                      </td>

                      {/* Crisp Drawing Thumbnail */}
                      <td style={{ padding: '10px 8px' }}>
                        <div
                          onClick={() => {
                            loadDocumentById(doc.document_id);
                            setVaultModal(false);
                          }}
                          style={{
                            width: '52px',
                            height: '38px',
                            borderRadius: '4px',
                            backgroundColor: '#EAEAF0',
                            border: isCurrent ? '1.5px solid var(--primary)' : '1px solid var(--neutral-1)',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            position: 'relative',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                          }}
                          title="Click to open drawing in CAD workstation"
                        >
                          <img
                            src={getPageThumbnailUrl(doc.document_id, 1)}
                            alt="Drawing sheet preview"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                      </td>

                      {/* Document Details & Hash */}
                      <td style={{ padding: '12px 16px', overflow: 'hidden' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <span
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                            style={{
                              fontSize: '14px',
                              fontWeight: 500,
                              color: isCurrent ? 'var(--primary)' : 'var(--ink)',
                              cursor: 'pointer',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              minWidth: 0,
                            }}
                            title={doc.filename}
                          >
                            {doc.filename}
                          </span>

                          {isCurrent && (
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 500,
                                alignItems: 'center',
                                padding: '2px 6px',
                                borderRadius: 'var(--radius-xs)',
                                backgroundColor: 'var(--danger-surface)',
                                color: 'var(--primary)',
                                border: '1px solid var(--danger-border)',
                                flexShrink: 0,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Open
                            </span>
                          )}
                        </div>

                        {/* Subline: SHA-256, Size, UUID */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            marginTop: '4px',
                            fontSize: '11px',
                            color: 'var(--muted)',
                          }}
                        >
                          {doc.file_size_bytes ? (
                            <span style={{ fontWeight: 600 }}>{formatBytes(doc.file_size_bytes)}</span>
                          ) : null}

                          {shaPreview && (
                            <div
                              onClick={(e) => handleCopyHash(doc.sha256, e)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontFamily: 'var(--font-mono)',
                                cursor: 'pointer',
                                color: copiedText === doc.sha256 ? '#047857' : 'var(--muted)',
                              }}
                              title="Click to copy full SHA-256 checksum"
                            >
                              <span>SHA: {shaPreview}</span>
                              {copiedText === doc.sha256 ? (
                                <Check size={11} color="#047857" />
                              ) : (
                                <Copy size={11} />
                              )}
                            </div>
                          )}

                          <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--faint)' }}>
                            ID: {doc.document_id.slice(0, 8)}
                          </span>
                        </div>
                      </td>

                      {/* Total Sheets */}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 600, color: 'var(--ink)' }}>
                          <FileText size={14} color="var(--muted)" />
                          <span>
                            <RollingNumber value={doc.total_pages} ariaLive="off" /> sheet{doc.total_pages === 1 ? '' : 's'}
                          </span>
                        </div>
                      </td>

                      {/* WorkPack Presence */}
                      <td style={{ padding: '12px 14px' }}>
                        {packSheetsCount > 0 ? (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              padding: '3px 8px',
                              borderRadius: '4px',
                              backgroundColor: 'rgba(229, 50, 45, 0.08)',
                              color: 'var(--primary)',
                              border: '1px solid rgba(229, 50, 45, 0.22)',
                            }}
                          >
                            <Layers size={12} />
                            <span>
                              <RollingNumber value={packSheetsCount} ariaLive="polite" /> in Binder
                            </span>
                          </div>
                        ) : (
                          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>Not in binder</span>
                        )}
                      </td>

                      {/* Management Actions (Overflow Menu) */}
                      <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                        <button
                          type="button"
                          data-vault-menu-trigger="true"
                          onClick={(e) => handleToggleActionMenu(doc.document_id, e)}
                          className="vault-action-trigger"
                          aria-haspopup="menu"
                          aria-expanded={openMenu?.docId === doc.document_id}
                          aria-label={`Actions for ${doc.filename}`}
                          title="Actions"
                        >
                          {downloadingDocId === doc.document_id ? (
                            <Loader2 size={15} className="spin-slow" />
                          ) : (
                            <MoreVertical size={16} />
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Row Actions Popup Menu (Portal to avoid scroll container clipping) */}
        {openMenu &&
          typeof document !== 'undefined' &&
          (() => {
            const targetDoc = filteredDocuments.find((d) => d.document_id === openMenu.docId);
            if (!targetDoc) return null;
            const isDownloading = downloadingDocId === targetDoc.document_id;
            const inPackCount = new Set(
              workpackSheets
                .filter((s) => s.documentId === targetDoc.document_id)
                .map((s) => s.pageNumber)
            ).size;
            const totalPages = targetDoc.total_pages || 0;
            const remainingCount = Math.max(0, totalPages - inPackCount);
            const allInPack = totalPages > 0 && inPackCount >= totalPages;
            const partialInPack = inPackCount > 0 && remainingCount > 0;

            return createPortal(
              <div
                ref={menuRef}
                role="menu"
                aria-label={`Actions for ${targetDoc.filename}`}
                className={`vault-action-menu${openMenu.openUp ? ' vault-action-menu--up' : ''}`}
                style={{
                  top: openMenu.openUp ? undefined : `${openMenu.top}px`,
                  bottom: openMenu.openUp ? `${window.innerHeight - openMenu.top}px` : undefined,
                  right: `${openMenu.right}px`,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="vault-action-item"
                  onClick={() => {
                    closeActionMenu();
                    loadDocumentById(targetDoc.document_id);
                    setVaultModal(false);
                  }}
                >
                  <Eye size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
                  <span>Inspect</span>
                </button>

                {allInPack ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-action-item"
                    onClick={() => {
                      closeActionMenu();
                      removeAllSheetsFromWorkPack(targetDoc.document_id);
                    }}
                  >
                    <Check size={14} color="#059669" style={{ flexShrink: 0 }} />
                    <span>Remove from WorkPack</span>
                    <span className="vault-action-meta">
                      <RollingNumber value={inPackCount} ariaLive="off" />/
                      <RollingNumber value={totalPages} ariaLive="off" />
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-action-item"
                    onClick={() => {
                      closeActionMenu();
                      addAllSheetsToWorkPack(targetDoc.document_id);
                    }}
                  >
                    <Plus size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
                    <span>{partialInPack ? 'Add remaining' : 'Add to WorkPack'}</span>
                    <span className="vault-action-meta">
                      {partialInPack ? (
                        <>
                          <RollingNumber value={remainingCount} ariaLive="off" /> left
                        </>
                      ) : (
                        <>
                          <RollingNumber value={totalPages} ariaLive="off" /> {totalPages === 1 ? 'sheet' : 'sheets'}
                        </>
                      )}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  className="vault-action-item"
                  disabled={isDownloading}
                  onClick={(e) => {
                    closeActionMenu();
                    handleDownloadMaster(targetDoc.document_id, targetDoc.filename, e);
                  }}
                >
                  {isDownloading ? (
                    <Loader2 size={14} className="spin-slow" color="var(--muted)" style={{ flexShrink: 0 }} />
                  ) : (
                    <Download size={14} color="var(--muted)" style={{ flexShrink: 0 }} />
                  )}
                  <span>{isDownloading ? 'Downloading...' : 'Download PDF'}</span>
                </button>

                <div className="vault-action-divider" role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  className="vault-action-item vault-action-item--danger"
                  disabled={isDeleting}
                  onClick={(e) => {
                    closeActionMenu();
                    handleDeleteSingle(targetDoc.document_id, targetDoc.filename, e);
                  }}
                >
                  <Trash2 size={14} style={{ flexShrink: 0 }} />
                  <span>Delete from vault</span>
                </button>
              </div>,
              document.body
            );
          })()}

        {/* ==========================================================================
            6. MODAL FOOTER (Status & Close)
            ========================================================================== */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '12px',
            color: 'var(--muted)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>
              Showing <strong><RollingNumber value={filteredDocuments.length} ariaLive="polite" /></strong> of{' '}
              <strong><RollingNumber value={vaultDocuments.length} ariaLive="polite" /></strong> {vaultDocuments.length === 1 ? 'document' : 'documents'}
            </span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span style={{ fontSize: '12px', color: 'var(--faint)' }}>Press Esc to close</span>
          </div>

          <button
            type="button"
            onClick={() => setVaultModal(false)}
            className="btn-secondary"
            style={{
              height: '36px',
              padding: '0 16px',
              fontSize: '13px',
              fontWeight: 500,
              borderRadius: 'var(--radius-sm)',
            }}
          >
            Close
          </button>
        </div>

        {/* ==========================================================================
            7. SAFETY PURGE CONFIRMATION MODAL
            ========================================================================== */}
        {confirmEmptyOpen && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(22, 22, 22, 0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 300,
              animation: 'fadeIn 0.15s ease-out',
            }}
          >
            <div
              style={{
                width: '500px',
                maxWidth: '92vw',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--primary)',
                borderRadius: 'var(--radius-md)',
                padding: '24px',
                boxShadow: 'var(--shadow-popover)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', color: 'var(--danger-text)', marginBottom: '12px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--danger-surface)',
                    border: '1px solid var(--danger-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Flame size={18} strokeWidth={1.5} color="var(--primary)" />
                </div>
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: 600, margin: 0, color: 'var(--danger-text-strong)' }}>
                    Empty entire vault?
                  </h3>
                </div>
              </div>

              <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: '1.5', margin: '0 0 16px 0' }}>
                This permanently deletes <strong>all {vaultDocuments.length} PDFs</strong>, their checksums, search indexes, and WorkPack sheets. You cannot undo this action.
              </p>

              <div style={{ marginBottom: '20px', backgroundColor: 'var(--danger-surface)', padding: '12px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--danger-border)' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--danger-text-strong)', marginBottom: '8px' }}>
                  Type <strong>PURGE ALL</strong> to confirm
                </label>
                <input
                  type="text"
                  value={emptyConfirmationText}
                  onChange={(e) => setEmptyConfirmationText(e.target.value)}
                  placeholder="PURGE ALL"
                  autoFocus
                  className="cp-input"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    border: '1px solid var(--primary)',
                    borderRadius: 'var(--radius-xs)',
                    fontWeight: 600,
                    backgroundColor: 'var(--surface)',
                    color: 'var(--danger-text-strong)',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEmptyOpen(false);
                    setEmptyConfirmationText('');
                  }}
                  className="btn-secondary"
                  style={{ height: '36px', padding: '0 16px', fontSize: '12.5px' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={emptyConfirmationText.trim().toUpperCase() !== 'PURGE ALL' || isDeleting}
                  onClick={handleConfirmEmptyVault}
                  className="btn-primary"
                  style={{
                    height: '36px',
                    padding: '0 18px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    backgroundColor: emptyConfirmationText.trim().toUpperCase() === 'PURGE ALL' ? '#DC2626' : '#E5E7EB',
                    color: emptyConfirmationText.trim().toUpperCase() === 'PURGE ALL' ? '#FFFFFF' : '#9CA3AF',
                    border: 'none',
                    cursor: emptyConfirmationText.trim().toUpperCase() === 'PURGE ALL' ? 'pointer' : 'not-allowed',
                  }}
                >
                  {isDeleting ? 'Purging Vault...' : 'Confirm Total Vault Purge'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
