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
  CheckSquare,
  RefreshCw,
  Flame,
  Copy,
  Check,
  ChevronRight,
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
import { Checkbox, cycleSortDirection, type SortDirection } from './ui';
import {
  deriveAllVaultSelectionState,
  deriveDocumentSelectionState,
  deriveGroupSelectionState,
  normalizeDocId,
} from '../store/selectionHelpers';
import {
  buildBulkDeleteConfirmCopy,
  buildDeleteConfirmCopy,
  formatVaultDate,
  groupVaultDocumentsBySha,
  normalizeSha256,
  shortSha256,
} from '../lib/vaultDuplicates';
import { prefersReducedMotion } from '../lib/motion';
import { SlidingPuzzleLoader } from './ui/CreativeLoaders';
import { ButtonProgressFill } from './ui/InteractiveEffects';
import { RollingNumber } from './RollingNumber';

export const VaultManagerModal: React.FC = () => {
  const {
    vaultModalOpen,
    setVaultModal,
    vaultDocuments,
    isVaultLoading,
    hasLoadedVault,
    refreshVaultDocuments,
    refreshVaultStats,
    loadDocumentById,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
    emptyEntireVault,
    addAllSheetsToWorkPack,
    removeAllSheetsFromWorkPack,
    addMultipleDocsToWorkPack,
    removeMultipleDocsFromWorkPack,
    clearWorkpack,
    workpackSheets,
    uploadFile,
    batchUploadFiles,
    isOrientationModalOpen,
    batchModalOpen,
    document: activeDoc,
    highlightedVaultDocId,
  } = useWorkstationStore(
    useShallow((s) => ({
      vaultModalOpen: s.vaultModalOpen,
      setVaultModal: s.setVaultModal,
      vaultDocuments: s.vaultDocuments,
      isVaultLoading: s.isVaultLoading,
      hasLoadedVault: s.hasLoadedVault,
      refreshVaultDocuments: s.refreshVaultDocuments,
      refreshVaultStats: s.refreshVaultStats,
      loadDocumentById: s.loadDocumentById,
      deleteVaultDocument: s.deleteVaultDocument,
      bulkDeleteVaultDocuments: s.bulkDeleteVaultDocuments,
      emptyEntireVault: s.emptyEntireVault,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      removeAllSheetsFromWorkPack: s.removeAllSheetsFromWorkPack,
      addMultipleDocsToWorkPack: s.addMultipleDocsToWorkPack,
      removeMultipleDocsFromWorkPack: s.removeMultipleDocsFromWorkPack,
      clearWorkpack: s.clearWorkpack,
      workpackSheets: s.workpackSheets,
      uploadFile: s.uploadFile,
      batchUploadFiles: s.batchUploadFiles,
      isOrientationModalOpen: s.isOrientationModalOpen,
      batchModalOpen: s.batchModalOpen,
      document: s.document,
      highlightedVaultDocId: s.highlightedVaultDocId,
    }))
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabGroupRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmEmptyDialogRef = useRef<HTMLDivElement>(null);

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
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAddingBulkToPack, setIsAddingBulkToPack] = useState(false);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const confirmEmptyPresence = useModalPresence(confirmEmptyOpen);
  useModalFocusTrap(vaultModalOpen && !isOrientationModalOpen && !batchModalOpen && !confirmEmptyOpen, dialogRef);
  useModalFocusTrap(confirmEmptyOpen, confirmEmptyDialogRef, { autoFocus: false });
  const [emptyConfirmationText, setEmptyConfirmationText] = useState('');
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<'filename' | 'pages' | 'pack' | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>('none');
  const [collapsedDupGroups, setCollapsedDupGroups] = useState<Record<string, boolean>>({});
  const toggleDupGroup = useCallback((sha: string) => {
    setCollapsedDupGroups((prev) => ({ ...prev, [sha]: !prev[sha] }));
  }, []);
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
      if (
        deriveDocumentSelectionState(workpackSheets, doc.document_id, doc.total_pages)
          .selectedCount > 0
      ) {
        inPack++;
      }
    }

    return { total, audited, warnings, inPack };
  }, [vaultDocuments, workpackSheets]);

  // Filtered + sorted document list
  const filteredDocuments = useMemo(() => {
    const filtered = vaultDocuments.filter((doc) => {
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
        return (
          deriveDocumentSelectionState(workpackSheets, doc.document_id, doc.total_pages)
            .selectedCount > 0
        );
      }
      return true;
    });

    if (!sortKey || sortDir === 'none') return filtered;
    const mult = sortDir === 'ascending' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === 'filename') return a.filename.localeCompare(b.filename) * mult;
      if (sortKey === 'pages') return ((a.total_pages || 0) - (b.total_pages || 0)) * mult;
      const aPack = deriveDocumentSelectionState(workpackSheets, a.document_id, a.total_pages).selectedCount;
      const bPack = deriveDocumentSelectionState(workpackSheets, b.document_id, b.total_pages).selectedCount;
      return (aPack - bPack) * mult;
    });
  }, [vaultDocuments, searchFilter, activeTab, workpackSheets, sortKey, sortDir]);

  const vaultGrouping = useMemo(
    () => groupVaultDocumentsBySha(filteredDocuments),
    [filteredDocuments]
  );

  const fullCountsBySha = useMemo(
    () => groupVaultDocumentsBySha(vaultDocuments).countsBySha,
    [vaultDocuments]
  );

  const highlightedSha = useMemo(() => {
    if (!highlightedVaultDocId) return null;
    const normId = normalizeDocId(highlightedVaultDocId);
    const targetDoc = vaultDocuments.find((d) => normalizeDocId(d.document_id) === normId);
    return targetDoc?.sha256 ? normalizeSha256(targetDoc.sha256) : null;
  }, [highlightedVaultDocId, vaultDocuments]);

  // Scroll highlighted document into view when triggered by "Open existing"
  useEffect(() => {
    if (!vaultModalOpen || !highlightedVaultDocId) return;
    const raf = requestAnimationFrame(() => {
      const el = tableScrollRef.current?.querySelector<HTMLElement>(
        `[data-vault-doc-id="${CSS.escape(highlightedVaultDocId)}"]`
      );
      el?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [vaultModalOpen, highlightedVaultDocId, vaultDocuments]);

  const handleSort = useCallback((key: 'filename' | 'pages' | 'pack') => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('ascending');
      return;
    }
    const next = cycleSortDirection(sortDir);
    setSortDir(next);
    if (next === 'none') setSortKey(null);
  }, [sortKey, sortDir]);

  const filteredSelection = useMemo(
    () => deriveGroupSelectionState(workpackSheets, filteredDocuments),
    [workpackSheets, filteredDocuments]
  );

  const globalSelection = useMemo(
    () => deriveAllVaultSelectionState(workpackSheets, vaultDocuments, activeDoc),
    [workpackSheets, vaultDocuments, activeDoc]
  );

  const selectAllState = filteredSelection.state;
  const selectedIds = globalSelection.selectedDocIds;

  // Toggle document selection against single source of truth (workpackSheets)
  const handleToggleSelect = useCallback(
    async (doc: { document_id: string; total_pages: number }) => {
      const summary = deriveDocumentSelectionState(
        workpackSheets,
        doc.document_id,
        doc.total_pages
      );
      if (summary.state === 'checked') {
        removeAllSheetsFromWorkPack(doc.document_id);
      } else if (doc.total_pages > 0) {
        await addAllSheetsToWorkPack(doc.document_id);
      }
    },
    [workpackSheets, addAllSheetsToWorkPack, removeAllSheetsFromWorkPack]
  );

  const handleSelectAll = useCallback(async () => {
    if (filteredDocuments.length === 0) return;
    if (filteredSelection.state === 'checked') {
      removeMultipleDocsFromWorkPack(filteredDocuments.map((d) => d.document_id));
    } else {
      const selectableIds = filteredDocuments
        .filter((d) => d.total_pages > 0)
        .map((d) => d.document_id);
      if (selectableIds.length > 0) {
        await addMultipleDocsToWorkPack(selectableIds);
      }
    }
  }, [
    filteredDocuments,
    filteredSelection.state,
    addMultipleDocsToWorkPack,
    removeMultipleDocsFromWorkPack,
  ]);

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
    const targetDoc =
      vaultDocuments.find((d) => normalizeDocId(d.document_id) === normalizeDocId(docId)) ?? {
        document_id: docId,
        filename,
        sha256: '',
      };
    const sheetsInPack = deriveDocumentSelectionState(workpackSheets, docId).selectedCount;
    const copy = buildDeleteConfirmCopy(targetDoc, vaultDocuments, sheetsInPack);
    const confirmed = await confirmDialog({
      title: copy.title,
      message: copy.message,
      detail: copy.detail,
      confirmLabel: 'Delete',
      variant: 'danger',
    });

    if (!confirmed) return;

    setIsDeleting(true);
    try {
      await deleteVaultDocument(docId);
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
    const affectedSheets = globalSelection.selectedSheetCount;
    const copy = buildBulkDeleteConfirmCopy(selectedIds, vaultDocuments, affectedSheets);
    const confirmed = await confirmDialog({
      title: copy.title,
      message: copy.message,
      detail: copy.detail,
      confirmLabel: 'Delete all',
      variant: 'danger',
    });

    if (!confirmed) return;

    setIsDeleting(true);
    try {
      await bulkDeleteVaultDocuments(selectedIds);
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
    const partialIds = globalSelection.partiallySelectedDocIds;
    if (partialIds.length === 0) return;
    setIsAddingBulkToPack(true);
    try {
      await addMultipleDocsToWorkPack(partialIds);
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
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--danger-surface)',
                border: '1px solid var(--danger-border)',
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
                Manage PDFs stored on the server for your session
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
              <RefreshCw size={16} className={isRefreshing ? 'spin-slow' : ''} aria-hidden="true"/>
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setVaultModal(false)}
              className="ui-modal-close"
              aria-label="Close vault"
              title="Close (Esc)"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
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
                transition: 'border-color var(--dur-fast) var(--ease-standard)',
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
                  fontSize: '13px',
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
                  fontSize: '13px',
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
                  fontSize: '13px',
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
                  fontSize: '13px',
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
                <Layers size={16} strokeWidth={1.5} color={activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)'} style={{ flexShrink: 0 }} aria-hidden="true"/>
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
                fontSize: '13px',
                whiteSpace: 'nowrap',
              }}
              title="Upload one or more PDF files"
            >
              <Upload size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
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
                color: 'var(--muted)',
                whiteSpace: 'nowrap',
              }}
              title="Empty all files from the vault"
            >
              <Flame size={16} strokeWidth={1.5} aria-hidden="true" style={{ flexShrink: 0 }} />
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
              animation: 'fadeIn var(--dur-fast) var(--ease-standard)',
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
                  {selectedIds.length === 1 ? '' : 's'} selected (
                  <RollingNumber value={globalSelection.selectedSheetCount} ariaLive="polite" />{' '}
                  {globalSelection.selectedSheetCount === 1 ? 'sheet' : 'sheets'})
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
                {filteredSelection.state === 'checked' ? (
                  'Deselect all'
                ) : (
                  <>
                    Select all (<RollingNumber value={filteredDocuments.length} ariaLive="off" />)
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={clearWorkpack}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--muted)',
                  fontSize: '12px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Clear all
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {/* Bulk Add Remaining Sheets to WorkPack (only when partially selected) */}
              {globalSelection.partiallySelectedDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleBulkAddToWorkPack}
                  disabled={isAddingBulkToPack}
                  className="btn-ghost"
                  style={{
                    height: '32px',
                    padding: '0 12px',
                    fontSize: '12px',
                    gap: '6px',
                  }}
                  title="Add remaining sheets from selected PDFs to the WorkPack"
                >
                  <ButtonProgressFill active={isAddingBulkToPack} />
                  {isAddingBulkToPack ? (
                    <SlidingPuzzleLoader size="xs" />
                  ) : (
                    <Layers size={16} aria-hidden="true" />
                  )}
                  <span>Add remaining sheets to WorkPack</span>
                </button>
              )}

              {/* Bulk Delete */}
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={isDeleting}
                className="btn-secondary"
                style={{
                  height: '32px',
                  padding: '0 12px',
                  fontSize: '12px',
                  gap: '6px',
                }}
              >
                <ButtonProgressFill active={isDeleting} />
                {isDeleting ? (
                  <SlidingPuzzleLoader size="xs" />
                ) : (
                  <Trash2 size={16} aria-hidden="true" />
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
          {!hasLoadedVault || (isVaultLoading && vaultDocuments.length === 0) ? (
            <div
              className="vault-modal-skeleton-list"
              role="status"
              aria-busy="true"
              aria-label="Loading Vault files"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="vault-modal-skeleton-row" aria-hidden="true">
                  <div className="ui-skeleton vault-skeleton-title" style={{ width: idx % 2 === 0 ? '42%' : '34%' }} />
                  <div className="ui-skeleton vault-skeleton-meta" style={{ width: '12%' }} />
                  <div className="ui-skeleton vault-skeleton-meta" style={{ width: '16%' }} />
                  <div className="ui-skeleton vault-skeleton-meta" style={{ width: '10%' }} />
                </div>
              ))}
            </div>
          ) : filteredDocuments.length === 0 ? (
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
                  style={{ marginTop: '8px', height: '36px', padding: '0 16px', fontSize: '13px' }}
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
            <table className="ui-datatable">
              <thead>
                <tr>
                  {/* Select All Checkbox (supports unchecked / checked / indeterminate) */}
                  <th style={{ width: '48px', padding: '12px 0', textAlign: 'center' }}>
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      <Checkbox
                        checked={selectAllState === 'checked'}
                        indeterminate={selectAllState === 'indeterminate'}
                        disabled={filteredDocuments.length === 0}
                        ariaLabel={selectAllState === 'checked' ? 'Deselect all documents' : 'Select all documents'}
                        onChange={handleSelectAll}
                      />
                    </div>
                  </th>

                  {/* Thumbnail */}
                  <th style={{ width: '78px', padding: '12px 8px' }}>
                    Preview
                  </th>

                  {/* Document & Metadata (Sortable) */}
                  <th
                    style={{ width: 'auto', padding: '12px 16px' }}
                    aria-sort={sortKey === 'filename' ? sortDir : 'none'}
                  >
                    <button
                      type="button"
                      className="ui-sort-btn"
                      data-active={sortKey === 'filename' && sortDir !== 'none' ? 'true' : undefined}
                      onClick={() => handleSort('filename')}
                    >
                      <span>File name</span>
                      <span aria-hidden="true" style={{ fontSize: '11px' }}>
                        {sortKey === 'filename' && sortDir === 'ascending' ? '↑' : sortKey === 'filename' && sortDir === 'descending' ? '↓' : '↕'}
                      </span>
                    </button>
                  </th>

                  {/* Sheets (Sortable) */}
                  <th
                    style={{ width: '116px', padding: '12px 14px' }}
                    aria-sort={sortKey === 'pages' ? sortDir : 'none'}
                  >
                    <button
                      type="button"
                      className="ui-sort-btn"
                      data-active={sortKey === 'pages' && sortDir !== 'none' ? 'true' : undefined}
                      onClick={() => handleSort('pages')}
                    >
                      <span>Sheets</span>
                      <span aria-hidden="true" style={{ fontSize: '11px' }}>
                        {sortKey === 'pages' && sortDir === 'ascending' ? '↑' : sortKey === 'pages' && sortDir === 'descending' ? '↓' : '↕'}
                      </span>
                    </button>
                  </th>

                  {/* WorkPack Binder Status (Sortable) */}
                  <th
                    style={{ width: '164px', padding: '12px 14px' }}
                    aria-sort={sortKey === 'pack' ? sortDir : 'none'}
                  >
                    <button
                      type="button"
                      className="ui-sort-btn"
                      data-active={sortKey === 'pack' && sortDir !== 'none' ? 'true' : undefined}
                      onClick={() => handleSort('pack')}
                    >
                      <span>WorkPack</span>
                      <span aria-hidden="true" style={{ fontSize: '11px' }}>
                        {sortKey === 'pack' && sortDir === 'ascending' ? '↑' : sortKey === 'pack' && sortDir === 'descending' ? '↓' : '↕'}
                      </span>
                    </button>
                  </th>

                  {/* Management Actions */}
                  <th style={{ width: '80px', padding: '12px 16px', textAlign: 'center' }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {vaultGrouping.entries.map((entry) => {
                  const renderRow = (
                    doc: (typeof filteredDocuments)[number],
                    options?: { inCluster?: boolean; copyIndex?: number; clusterCount?: number }
                  ) => {
                    const docSelection = deriveDocumentSelectionState(
                      workpackSheets,
                      doc.document_id,
                      doc.total_pages
                    );
                    const isSelected = docSelection.state === 'checked';
                    const isIndeterminate = docSelection.state === 'indeterminate';
                    const isCurrent =
                      normalizeDocId(activeDoc?.document_id) === normalizeDocId(doc.document_id);
                    const isHighlighted =
                      Boolean(highlightedVaultDocId) &&
                      normalizeDocId(highlightedVaultDocId) === normalizeDocId(doc.document_id);
                    const packSheetsCount = docSelection.selectedCount;
                    const shaPreview = doc.sha256 ? `${doc.sha256.slice(0, 10)}...${doc.sha256.slice(-6)}` : null;
                    const dateLabel = formatVaultDate(doc.created_at);

                    const shaNorm = normalizeSha256(doc.sha256);
                    const totalDupCount = Math.max(
                      doc.duplicate_count ?? 1,
                      shaNorm ? (fullCountsBySha.get(shaNorm) ?? 1) : 1
                    );
                    const showSplitDupBadge = !options?.inCluster && (doc.is_duplicate || totalDupCount > 1);

                    return (
                      <tr
                        key={doc.document_id}
                        data-vault-doc-id={doc.document_id}
                        className={`ui-tr${options?.inCluster ? ' vault-dup-member-row' : ''}${isHighlighted ? ' vault-row--highlighted' : ''}`}
                        data-selected={isSelected ? 'true' : undefined}
                        data-pack-state={docSelection.state !== 'unchecked' ? docSelection.state : undefined}
                        data-current={isCurrent ? 'true' : undefined}
                        data-duplicate={options?.inCluster || showSplitDupBadge ? 'true' : undefined}
                      >
                        {/* Checkbox */}
                        <td style={{ padding: '12px 0', textAlign: 'center' }}>
                          <div style={{ display: 'flex', justifyContent: 'center' }}>
                            <Checkbox
                              checked={isSelected}
                              indeterminate={isIndeterminate}
                              disabled={doc.total_pages <= 0 && packSheetsCount === 0}
                              ariaLabel={`Select ${doc.filename}`}
                              onChange={() => void handleToggleSelect(doc)}
                            />
                          </div>
                        </td>

                        {/* Crisp Drawing Thumbnail */}
                        <td style={{ padding: '10px 8px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                            style={{
                              width: '52px',
                              height: '38px',
                              padding: 0,
                              borderRadius: '4px',
                              backgroundColor: '#EAEAF0',
                              border: isCurrent ? '1.5px solid var(--primary)' : '1px solid var(--neutral-1)',
                              overflow: 'hidden',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              position: 'relative',
                              boxShadow: 'var(--shadow-sm)',
                            }}
                            aria-label={`Open ${doc.filename}`}
                            title="Click to open drawing in CAD workstation"
                          >
                            <img
                              src={getPageThumbnailUrl(doc.document_id, 1)}
                              alt=""
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          </button>
                        </td>

                        {/* Document Details & Hash */}
                        <td style={{ padding: '12px 16px', overflow: 'hidden' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => {
                                loadDocumentById(doc.document_id);
                                setVaultModal(false);
                              }}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                padding: 0,
                                textAlign: 'left',
                                fontFamily: 'var(--font-sans)',
                                fontSize: '14px',
                                fontWeight: 500,
                                color: isCurrent ? 'var(--primary)' : 'var(--ink)',
                                cursor: 'pointer',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                minWidth: 0,
                                borderRadius: '2px',
                              }}
                              title={doc.filename}
                            >
                              {doc.filename}
                            </button>

                            {isCurrent && (
                              <span className="ui-chip ui-chip--sm" data-selected="true">
                                Open
                              </span>
                            )}
                            {options?.inCluster && options.copyIndex !== undefined && options.clusterCount !== undefined && (
                              <span
                                className="vault-dup-badge"
                                title={`Identical content to ${options.clusterCount - 1} other ${options.clusterCount - 1 === 1 ? 'copy' : 'copies'}`}
                              >
                                Copy {options.copyIndex + 1} of {options.clusterCount}
                              </span>
                            )}
                            {showSplitDupBadge && (
                              <span
                                className="vault-dup-badge"
                                title={`${totalDupCount} identical copies exist in your vault (some hidden by current filter)`}
                              >
                                {totalDupCount} copies
                              </span>
                            )}
                          </div>

                          {/* Subline: Size, Date, SHA-256, UUID */}
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '8px 10px',
                              marginTop: '4px',
                              fontSize: '11px',
                              color: 'var(--muted)',
                            }}
                          >
                            {doc.file_size_bytes ? (
                              <span style={{ fontWeight: 600 }}>{formatBytes(doc.file_size_bytes)}</span>
                            ) : null}

                            {dateLabel ? <span>{dateLabel}</span> : null}

                            {shaPreview && (
                              <button
                                type="button"
                                onClick={(e) => handleCopyHash(doc.sha256, e)}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  padding: 0,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                  color: copiedText === doc.sha256 ? 'var(--success-text)' : 'var(--muted)',
                                  borderRadius: '2px',
                                }}
                                aria-label={`Copy SHA-256 checksum for ${doc.filename}`}
                                title="Click to copy full SHA-256 checksum"
                              >
                                <span>SHA: {shaPreview}</span>
                                {copiedText === doc.sha256 ? (
                                  <Check size={14} color="var(--success-text)" aria-hidden="true" />
                                ) : (
                                  <Copy size={14} aria-hidden="true" />
                                )}
                              </button>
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
                                fontSize: '12px',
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
                              <SlidingPuzzleLoader size="xs" />
                            ) : (
                              <MoreVertical size={16} />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  };

                  if (entry.kind === 'single') {
                    return renderRow(entry.doc);
                  }

                  const isCollapsed =
                    highlightedSha === entry.sha256
                      ? false
                      : Boolean(collapsedDupGroups[entry.sha256]);
                  const clusterSha = shortSha256(entry.sha256);
                  const firstSize = entry.docs[0]?.file_size_bytes;
                  const clusterGroupSel = deriveGroupSelectionState(workpackSheets, entry.docs);
                  const toggleClusterSelect = async () => {
                    if (clusterGroupSel.state === 'checked') {
                      removeMultipleDocsFromWorkPack(entry.docs.map((d) => d.document_id));
                    } else {
                      const selectableIds = entry.docs
                        .filter((d) => d.total_pages > 0)
                        .map((d) => d.document_id);
                      if (selectableIds.length > 0) {
                        await addMultipleDocsToWorkPack(selectableIds);
                      }
                    }
                  };

                  return (
                    <React.Fragment key={`dup-${entry.sha256}`}>
                      <tr className="vault-dup-cluster-row" data-collapsed={isCollapsed ? 'true' : 'false'}>
                        <td style={{ padding: '8px 0', textAlign: 'center' }}>
                          <div style={{ display: 'flex', justifyContent: 'center' }}>
                            <Checkbox
                              compact
                              checked={clusterGroupSel.state === 'checked'}
                              indeterminate={clusterGroupSel.state === 'indeterminate'}
                              ariaLabel={`Select all ${entry.count} duplicate copies`}
                              onChange={() => void toggleClusterSelect()}
                            />
                          </div>
                        </td>
                        <td colSpan={5} style={{ padding: '8px 16px 8px 8px' }}>
                          <button
                            type="button"
                            className="vault-dup-expand-btn"
                            aria-expanded={!isCollapsed}
                            onClick={() => toggleDupGroup(entry.sha256)}
                          >
                            <ChevronRight
                              size={15}
                              className={`vault-dup-cluster-chevron${isCollapsed ? '' : ' vault-dup-cluster-chevron--open'}`}
                              aria-hidden="true"
                            />
                            <span className="vault-dup-badge vault-dup-badge--strong">
                              {entry.count} identical copies
                            </span>
                            <span className="vault-dup-cluster-meta">
                              {clusterSha ? `SHA ${clusterSha}` : ''}
                              {firstSize ? ` · ${formatBytes(firstSize)} shared` : ''}
                              {` · Delete one copy safely`}
                            </span>
                          </button>
                        </td>
                      </tr>
                      {!isCollapsed &&
                        entry.docs.map((doc, copyIndex) =>
                          renderRow(doc, { inCluster: true, copyIndex, clusterCount: entry.count })
                        )}
                    </React.Fragment>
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
            const inPackCount = deriveDocumentSelectionState(
              workpackSheets,
              targetDoc.document_id,
              targetDoc.total_pages
            ).selectedCount;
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
                  <Eye size={16} color="var(--primary)" style={{ flexShrink: 0 }} aria-hidden="true"/>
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
                    <Check size={16} color="#059669" style={{ flexShrink: 0 }} aria-hidden="true"/>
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
                    <Plus size={16} color="var(--primary)" style={{ flexShrink: 0 }} aria-hidden="true"/>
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
                    <SlidingPuzzleLoader size="xs" style={{ color: 'var(--muted)', flexShrink: 0 }} />
                  ) : (
                    <Download size={16} color="var(--muted)" style={{ flexShrink: 0 }} aria-hidden="true"/>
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
                  <Trash2 size={16} style={{ flexShrink: 0 }} aria-hidden="true"/>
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
            7. SAFETY PURGE CONFIRMATION MODAL (portaled to body to escape transform trap)
            ========================================================================== */}
        {confirmEmptyPresence.shouldRender &&
          typeof window !== 'undefined' &&
          createPortal(
            <div
              className={`modal-backdrop${confirmEmptyPresence.isExiting ? ' modal-backdrop--exiting' : ''}`}
              style={{ zIndex: 'var(--z-confirm)' }}
              onClick={() => {
                if (!isDeleting) {
                  setConfirmEmptyOpen(false);
                  setEmptyConfirmationText('');
                }
              }}
            >
              <div
                ref={confirmEmptyDialogRef}
                tabIndex={-1}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="vault-purge-title"
                className={`modal-surface${confirmEmptyPresence.isExiting ? ' modal-surface--exiting' : ''}`}
                style={{
                  width: '440px',
                  maxWidth: '94vw',
                  fontFamily: 'var(--font-sans)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header (matches ConfirmModal / WipeDataModal anatomy) */}
                <div
                  style={{
                    padding: '16px 20px',
                    borderBottom: '1px solid var(--neutral-1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    backgroundColor: 'var(--surface-alt)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--danger-surface)',
                        border: '1px solid var(--danger-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--primary)',
                        flexShrink: 0,
                      }}
                    >
                      <Flame size={17} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <h3
                      id="vault-purge-title"
                      style={{ fontSize: '16px', fontWeight: 600, margin: 0, color: 'var(--ink)' }}
                    >
                      Empty entire vault?
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => {
                      setConfirmEmptyOpen(false);
                      setEmptyConfirmationText('');
                    }}
                    className="ui-modal-close"
                    aria-label="Close confirmation dialog"
                    title="Close (Esc)"
                  >
                    <X size={18} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>

                {/* Body */}
                <div
                  style={{
                    padding: '18px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    backgroundColor: 'var(--canvas)',
                  }}
                >
                  <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: 1.5, margin: 0 }}>
                    This permanently deletes <strong>all {vaultDocuments.length} PDFs</strong>, their checksums, search indexes, and WorkPack sheets.
                  </p>

                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--danger-surface-soft)',
                      border: '1px solid var(--danger-border)',
                      fontSize: '12px',
                      color: 'var(--danger-text)',
                      lineHeight: 1.45,
                    }}
                  >
                    You cannot undo this.
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <label
                      htmlFor="vault-purge-input"
                      style={{ fontSize: '12px', fontWeight: 500, color: 'var(--body)' }}
                    >
                      Type <strong>PURGE ALL</strong> to confirm
                    </label>
                    <input
                      id="vault-purge-input"
                      type="text"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      value={emptyConfirmationText}
                      onChange={(e) => setEmptyConfirmationText(e.target.value)}
                      placeholder="PURGE ALL"
                      autoFocus
                      className="cp-input"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        fontSize: '13px',
                        fontFamily: 'var(--font-mono)',
                        fontWeight: 500,
                        backgroundColor: 'var(--surface)',
                        color: 'var(--ink)',
                      }}
                    />
                  </div>
                </div>

                {/* Footer */}
                <div
                  style={{
                    padding: '12px 20px',
                    borderTop: '1px solid var(--neutral-1)',
                    backgroundColor: 'var(--surface-alt)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: '8px',
                  }}
                >
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => {
                      setConfirmEmptyOpen(false);
                      setEmptyConfirmationText('');
                    }}
                    className="btn-ghost"
                    style={{ height: '34px', padding: '0 14px', fontSize: '13px' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={emptyConfirmationText.trim().toUpperCase() !== 'PURGE ALL' || isDeleting}
                    onClick={handleConfirmEmptyVault}
                    className="btn-primary"
                    style={{ height: '34px', padding: '0 16px', fontSize: '13px' }}
                  >
                    {isDeleting ? 'Emptying...' : 'Empty vault'}
                  </button>
                </div>
              </div>
            </div>,
            window.document.body
          )}
      </div>
    </div>
  );
};
