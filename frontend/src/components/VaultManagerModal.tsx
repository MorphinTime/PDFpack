'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Database,
  X,
  Search,
  Upload,
  Download,
  Trash2,
  CheckCircle2,
  ShieldAlert,
  Layers,
  FileText,
  AlertTriangle,
  Loader2,
  HardDrive,
  CheckSquare,
  Square,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Flame,
  Copy,
  Check,
  Eye,
  Plus,
  FileCheck2,
  Info,
} from 'lucide-react';
import { getPageThumbnailUrl, downloadMasterPdfBlob } from '../lib/api';

export const VaultManagerModal: React.FC = () => {
  const {
    vaultModalOpen,
    setVaultModal,
    vaultDocuments,
    vaultStats,
    refreshVaultDocuments,
    refreshVaultStats,
    loadDocumentById,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
    emptyEntireVault,
    batchUploadFiles,
    addAllSheetsToWorkPack,
    batchUploadState,
    workpackSheets,
    document: activeDoc,
  } = useWorkstationStore();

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

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Synchronize on modal open
  useEffect(() => {
    if (vaultModalOpen) {
      refreshVaultDocuments();
      refreshVaultStats();
      setSelectedIds([]);
      setConfirmEmptyOpen(false);
      setEmptyConfirmationText('');
      setSearchFilter('');
      setActiveTab('ALL');
    }
  }, [vaultModalOpen, refreshVaultDocuments, refreshVaultStats]);

  // Handle ESC key to dismiss modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!vaultModalOpen) return;
      if (e.key === 'Escape') {
        if (confirmEmptyOpen) {
          setConfirmEmptyOpen(false);
        } else {
          setVaultModal(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [vaultModalOpen, confirmEmptyOpen, setVaultModal]);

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

  // Telemetry statistics
  const totalMasterCount = vaultStats?.total_documents ?? vaultDocuments.length;
  const totalAuditedSheets = vaultStats?.total_pages ?? vaultDocuments.reduce((acc, d) => acc + (d.total_pages || 0), 0);
  const totalStorageBytes = vaultStats?.total_bytes ?? vaultDocuments.reduce((acc, d) => acc + (d.file_size_bytes || 0), 0);
  const auditCoveragePercent = useMemo(() => {
    if (vaultDocuments.length === 0) return 100;
    if (vaultStats?.coverage_percent !== undefined && vaultStats.coverage_percent > 0) {
      return vaultStats.coverage_percent;
    }
    const audited = vaultDocuments.filter((d) => (d.unindexed_pages?.length || 0) === 0).length;
    return Math.round((audited / vaultDocuments.length) * 100);
  }, [vaultStats, vaultDocuments]);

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
    } catch (err: any) {
      alert(`Download failed: ${err.message || err}`);
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handleDeleteSingle = async (docId: string, filename: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const sheetsInPack = workpackSheets.filter((s) => s.documentId === docId).length;
    const confirmPrompt =
      sheetsInPack > 0
        ? `CRITICAL AUDIT NOTICE:\n\n"${filename}" has ${sheetsInPack} sheet(s) compiled in your WorkPack binder.\n\nPurging it from the vault will permanently delete the master PDF and remove these sheets. Proceed with permanent purge?`
        : `Permanently delete "${filename}" and its vector index from the vault?`;

    if (!window.confirm(confirmPrompt)) return;

    setIsDeleting(true);
    try {
      await deleteVaultDocument(docId);
      setSelectedIds((prev) => prev.filter((id) => id !== docId));
    } catch (err: any) {
      alert(`Deletion failed: ${err.message || err}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const affectedSheets = workpackSheets.filter((s) => selectedIds.includes(s.documentId)).length;
    const confirmPrompt =
      affectedSheets > 0
        ? `WARNING: You are about to permanently purge ${selectedIds.length} document(s) from the vault.\n\n${affectedSheets} compiled sheet(s) in your WorkPack belong to these documents and will be removed.\n\nAre you sure you want to proceed?`
        : `Permanently purge ${selectedIds.length} selected document(s) from the vault and disk storage?`;

    if (!window.confirm(confirmPrompt)) return;

    setIsDeleting(true);
    try {
      await bulkDeleteVaultDocuments(selectedIds);
      setSelectedIds([]);
    } catch (err: any) {
      alert(`Bulk deletion failed: ${err.message || err}`);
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
      alert('Type "PURGE ALL" to confirm total vault purge.');
      return;
    }
    setIsDeleting(true);
    try {
      await emptyEntireVault();
      setConfirmEmptyOpen(false);
      setEmptyConfirmationText('');
      setSelectedIds([]);
    } catch (err: any) {
      alert(`Failed to empty vault: ${err.message || err}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const fileList = Array.from(files);
      e.target.value = '';
      await batchUploadFiles(fileList);
    }
  };

  // Format bytes
  const formatBytes = (bytes: number) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  if (!vaultModalOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={() => setVaultModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-modal-title"
    >
      <div
        className="modal-surface"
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
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <h2
                  id="vault-modal-title"
                  style={{
                    fontSize: '17px',
                    fontWeight: 700,
                    color: 'var(--ink)',
                    margin: 0,
                    letterSpacing: '-0.02em',
                  }}
                >
                  Engineering Vault &amp; Master Document Index
                </h2>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11px',
                    fontWeight: 600,
                    padding: '2px 8px',
                    borderRadius: '4px',
                    backgroundColor: '#ECFDF5',
                    color: '#047857',
                    border: '1px solid #A7F3D0',
                  }}
                >
                  <ShieldCheck size={12} />
                  <span>Air-Gapped Isolation</span>
                </div>
              </div>
              <p style={{ fontSize: '12.5px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Deterministic master PDF storage, cryptographic SHA-256 validation, and vector indices.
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
            2. TELEMETRY CARDS (Clean Metric Ribbon)
            ========================================================================== */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '12px',
            padding: '14px 24px',
            backgroundColor: 'var(--canvas)',
            borderBottom: '1px solid var(--neutral-1)',
            flexShrink: 0,
          }}
        >
          {/* Stat 1: Master Documents */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '6px',
                backgroundColor: 'rgba(22, 22, 22, 0.04)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ink)',
                flexShrink: 0,
              }}
            >
              <FileText size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Master Documents
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                <span style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                  {totalMasterCount}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--muted)' }}>PDF package{totalMasterCount === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>

          {/* Stat 2: Audited Sheets */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '6px',
                backgroundColor: '#EFF6FF',
                border: '1px solid #BFDBFE',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#1D4ED8',
                flexShrink: 0,
              }}
            >
              <Layers size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Audited Drawing Sheets
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                <span style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                  {totalAuditedSheets}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--muted)' }}>indexed pages</span>
              </div>
            </div>
          </div>

          {/* Stat 3: Vault Storage */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '6px',
                backgroundColor: '#FFFBEB',
                border: '1px solid #FDE68A',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#B45309',
                flexShrink: 0,
              }}
            >
              <HardDrive size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Encrypted Disk Storage
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                <span style={{ fontSize: '20px', fontWeight: 700, color: 'var(--ink)', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                  {formatBytes(totalStorageBytes)}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--muted)' }}>on local disk</span>
              </div>
            </div>
          </div>

          {/* Stat 4: Audit & Compliance Score */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '6px',
                backgroundColor: auditCoveragePercent >= 100 ? '#ECFDF5' : '#FEF3C7',
                border: `1px solid ${auditCoveragePercent >= 100 ? '#A7F3D0' : '#FDE68A'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: auditCoveragePercent >= 100 ? '#047857' : '#D97706',
                flexShrink: 0,
              }}
            >
              <ShieldCheck size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Audit Compliance Score
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                <span
                  style={{
                    fontSize: '20px',
                    fontWeight: 700,
                    color: auditCoveragePercent >= 100 ? '#047857' : '#D97706',
                    letterSpacing: '-0.02em',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {auditCoveragePercent}%
                </span>
                <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                  {auditCoveragePercent >= 100 ? 'Zero warnings' : `${tabCounts.warnings} warnings`}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Batch Upload Progress Indicator */}
        {batchUploadState && (
          <div
            style={{
              padding: '10px 24px',
              backgroundColor: '#FEF9E7',
              borderBottom: '1px solid #FCD34D',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '12.5px',
              color: '#B45309',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Loader2 size={16} className="spin-slow" />
              <span>
                Ingesting Batch: Uploading file <strong>{batchUploadState.current}</strong> of <strong>{batchUploadState.total}</strong>: <em>{batchUploadState.currentFilename}</em>...
              </span>
            </div>
            <span style={{ fontSize: '11px', fontWeight: 600 }}>
              {Math.round((batchUploadState.current / batchUploadState.total) * 100)}% Complete
            </span>
          </div>
        )}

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
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flex: 1 }}>
            {/* Search Box */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                padding: '0 12px',
                height: '36px',
                width: '320px',
                transition: 'border-color 0.15s ease',
              }}
            >
              <Search size={14} color="var(--muted)" />
              <input
                type="text"
                placeholder="Search drawings, UUID, or hash..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  outline: 'none',
                  fontSize: '12.5px',
                  color: 'var(--ink)',
                  width: '100%',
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
                    display: 'flex',
                    alignItems: 'center',
                  }}
                  title="Clear search filter"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Segmented Filter Pills */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                padding: '3px',
                gap: '2px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('ALL')}
                style={{
                  background: activeTab === 'ALL' ? 'var(--surface-alt)' : 'transparent',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: activeTab === 'ALL' ? 600 : 500,
                  color: activeTab === 'ALL' ? 'var(--ink)' : 'var(--muted)',
                  cursor: 'pointer',
                  boxShadow: activeTab === 'ALL' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span>All Documents</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '10px',
                    backgroundColor: activeTab === 'ALL' ? 'var(--canvas)' : 'rgba(0,0,0,0.05)',
                    color: activeTab === 'ALL' ? 'var(--ink)' : 'var(--muted)',
                  }}
                >
                  {tabCounts.total}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('AUDITED')}
                style={{
                  background: activeTab === 'AUDITED' ? 'var(--surface-alt)' : 'transparent',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: activeTab === 'AUDITED' ? 600 : 500,
                  color: activeTab === 'AUDITED' ? '#047857' : 'var(--muted)',
                  cursor: 'pointer',
                  boxShadow: activeTab === 'AUDITED' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#059669' }} />
                <span>Audited</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '10px',
                    backgroundColor: activeTab === 'AUDITED' ? '#ECFDF5' : 'rgba(0,0,0,0.05)',
                    color: activeTab === 'AUDITED' ? '#047857' : 'var(--muted)',
                  }}
                >
                  {tabCounts.audited}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('WARNINGS')}
                style={{
                  background: activeTab === 'WARNINGS' ? 'var(--surface-alt)' : 'transparent',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: activeTab === 'WARNINGS' ? 600 : 500,
                  color: activeTab === 'WARNINGS' ? '#D97706' : 'var(--muted)',
                  cursor: 'pointer',
                  boxShadow: activeTab === 'WARNINGS' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#D97706' }} />
                <span>Warnings</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '10px',
                    backgroundColor: activeTab === 'WARNINGS' ? '#FEF3C7' : 'rgba(0,0,0,0.05)',
                    color: activeTab === 'WARNINGS' ? '#B45309' : 'var(--muted)',
                  }}
                >
                  {tabCounts.warnings}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('IN_PACK')}
                style={{
                  background: activeTab === 'IN_PACK' ? 'var(--surface-alt)' : 'transparent',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: activeTab === 'IN_PACK' ? 600 : 500,
                  color: activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)',
                  cursor: 'pointer',
                  boxShadow: activeTab === 'IN_PACK' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Layers size={12} color={activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)'} />
                <span>In WorkPack</span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '10px',
                    backgroundColor: activeTab === 'IN_PACK' ? 'rgba(229, 50, 45, 0.1)' : 'rgba(0,0,0,0.05)',
                    color: activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)',
                  }}
                >
                  {tabCounts.inPack}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Master Upload & Storage Utility */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            {/* Primary Action: Upload PDFs */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={Boolean(batchUploadState)}
              className="btn-primary"
              style={{
                height: '36px',
                padding: '0 16px',
                fontSize: '12.5px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                borderRadius: '6px',
                boxShadow: '0 2px 6px rgba(229, 50, 45, 0.25)',
              }}
            >
              <Upload size={14} />
              <span>+ Batch Upload PDFs</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf"
              multiple
              onChange={handleFileInputChange}
              style={{ display: 'none' }}
            />

            {/* Empty Vault Safe Utility Trigger */}
            <button
              type="button"
              onClick={() => setConfirmEmptyOpen(true)}
              disabled={isDeleting || vaultDocuments.length === 0}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 12px',
                fontSize: '12px',
                color: 'var(--muted)',
                border: '1px solid var(--neutral-1)',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'var(--canvas)',
              }}
              title="Open total vault purge console"
            >
              <Flame size={14} color="#B91C1C" />
              <span>Empty Vault...</span>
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
              backgroundColor: '#EFF6FF',
              borderBottom: '1px solid #BFDBFE',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              flexShrink: 0,
              animation: 'fadeIn 0.15s ease-out',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#1E40AF',
                }}
              >
                <CheckSquare size={16} />
                <span>{selectedIds.length} document{selectedIds.length === 1 ? '' : 's'} selected</span>
              </div>
              <span style={{ color: '#93C5FD' }}>|</span>
              <button
                type="button"
                onClick={handleSelectAll}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: '#2563EB',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                {selectedIds.length === filteredDocuments.length ? 'Deselect All' : `Select All (${filteredDocuments.length})`}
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
                  fontWeight: 600,
                  color: '#1E40AF',
                  backgroundColor: '#DBEAFE',
                  border: '1px solid #BFDBFE',
                  borderRadius: '5px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
                title="Add all sheets from selected documents into active WorkPack"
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
        <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--canvas)' }}>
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
              <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--ink)' }}>
                {searchFilter ? 'No Matching Master Documents' : 'Deterministic Vault Is Empty'}
              </div>
              <p style={{ fontSize: '13px', maxWidth: '440px', lineHeight: '1.6', margin: 0, color: 'var(--body)' }}>
                {searchFilter
                  ? `No drawing masters in the vault match "${searchFilter}". Try adjusting your keywords or clearing the filter.`
                  : 'Upload single or multi-sheet engineering PDFs. They will be stored with cryptographic SHA-256 validation and vector-indexed for millisecond deterministic CAD search.'}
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
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-primary"
                  style={{ marginTop: '8px', height: '38px', padding: '0 18px', fontSize: '13px', fontWeight: 600 }}
                >
                  <Upload size={14} style={{ marginRight: '8px' }} />
                  Upload PDFs into Vault
                </button>
              )}
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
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
                  <th style={{ width: '48px', padding: '12px 16px', textAlign: 'center' }}>
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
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
                  <th style={{ width: '68px', padding: '12px 8px', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    PREVIEW
                  </th>

                  {/* Document & Metadata */}
                  <th style={{ padding: '12px 16px', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    DRAWING PACKAGE / MASTER FILENAME
                  </th>

                  {/* Sheets */}
                  <th style={{ width: '100px', padding: '12px 14px', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    SHEETS
                  </th>

                  {/* Audit Health */}
                  <th style={{ width: '150px', padding: '12px 14px', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    AUDIT INTEGRITY
                  </th>

                  {/* WorkPack Binder Status */}
                  <th style={{ width: '140px', padding: '12px 14px', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    WORKPACK BINDER
                  </th>

                  {/* Management Actions */}
                  <th style={{ width: '260px', padding: '12px 20px', textAlign: 'right', color: 'var(--muted)', fontWeight: 600, fontSize: '11px', letterSpacing: '0.04em' }}>
                    ACTIONS
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((doc) => {
                  const isSelected = selectedIds.includes(doc.document_id);
                  const isCurrent = activeDoc?.document_id === doc.document_id;
                  const hasWarnings = (doc.unindexed_pages?.length || 0) > 0;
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
                      <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleToggleSelect(doc.document_id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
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
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                            style={{
                              fontSize: '13.5px',
                              fontWeight: 600,
                              color: isCurrent ? 'var(--primary)' : 'var(--ink)',
                              cursor: 'pointer',
                              letterSpacing: '-0.01em',
                            }}
                            title="Click to load into CAD workstation"
                          >
                            {doc.filename}
                          </span>

                          {isCurrent && (
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 700,
                                padding: '1px 6px',
                                borderRadius: '3px',
                                backgroundColor: 'rgba(229, 50, 45, 0.1)',
                                color: 'var(--primary)',
                                border: '1px solid rgba(229, 50, 45, 0.22)',
                              }}
                            >
                              Active in Viewer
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
                          <span>{doc.total_pages} sheet{doc.total_pages === 1 ? '' : 's'}</span>
                        </div>
                      </td>

                      {/* Audit Health Pill */}
                      <td style={{ padding: '12px 14px' }}>
                        {hasWarnings ? (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              color: '#B45309',
                              backgroundColor: '#FEF3C7',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              border: '1px solid #FDE68A',
                            }}
                            title={`Pages with unindexed raster warnings: ${doc.unindexed_pages.join(', ')}`}
                          >
                            <AlertTriangle size={12} />
                            <span>{doc.unindexed_pages?.length} Warning{doc.unindexed_pages?.length === 1 ? '' : 's'}</span>
                          </div>
                        ) : (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              color: '#047857',
                              backgroundColor: '#ECFDF5',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              border: '1px solid #A7F3D0',
                            }}
                          >
                            <CheckCircle2 size={12} />
                            <span>100% Audited</span>
                          </div>
                        )}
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
                            <span>{packSheetsCount} in Binder</span>
                          </div>
                        ) : (
                          <span style={{ fontSize: '11.5px', color: 'var(--faint)' }}>Not in binder</span>
                        )}
                      </td>

                      {/* Management Actions (Spacious, Clear & Highly Practical) */}
                      <td style={{ padding: '12px 20px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          {/* 1. Open / Inspect in Viewer */}
                          <button
                            type="button"
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                            className="btn-ghost"
                            style={{
                              height: '30px',
                              padding: '0 10px',
                              fontSize: '12px',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              color: 'var(--ink)',
                              backgroundColor: 'var(--canvas)',
                              border: '1px solid var(--neutral-1)',
                              borderRadius: '5px',
                            }}
                            title="Load master PDF into CAD workstation"
                          >
                            <Eye size={13} color="var(--primary)" />
                            <span>Inspect</span>
                          </button>

                          {/* 2. Add All Sheets to Active WorkPack */}
                          <button
                            type="button"
                            onClick={() => addAllSheetsToWorkPack(doc.document_id)}
                            className="btn-ghost"
                            style={{
                              height: '30px',
                              padding: '0 10px',
                              fontSize: '12px',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              color: 'var(--primary)',
                              backgroundColor: 'rgba(229, 50, 45, 0.06)',
                              border: '1px solid rgba(229, 50, 45, 0.2)',
                              borderRadius: '5px',
                            }}
                            title={`Add all ${doc.total_pages} sheets to active WorkPack`}
                          >
                            <Plus size={13} />
                            <span>Pack</span>
                          </button>

                          {/* 3. Download Master PDF Blob */}
                          <button
                            type="button"
                            onClick={(e) => handleDownloadMaster(doc.document_id, doc.filename, e)}
                            disabled={downloadingDocId === doc.document_id}
                            className="btn-ghost"
                            style={{
                              height: '30px',
                              width: '30px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--muted)',
                              border: '1px solid var(--neutral-1)',
                              borderRadius: '5px',
                              backgroundColor: 'var(--surface-alt)',
                            }}
                            title="Download original master PDF from vault"
                          >
                            {downloadingDocId === doc.document_id ? (
                              <Loader2 size={13} className="spin-slow" />
                            ) : (
                              <Download size={13} />
                            )}
                          </button>

                          {/* 4. Delete / Purge Single Master */}
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSingle(doc.document_id, doc.filename, e)}
                            disabled={isDeleting}
                            className="btn-ghost"
                            style={{
                              height: '30px',
                              width: '30px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: '#B91C1C',
                              borderRadius: '5px',
                            }}
                            title="Permanently delete from vault"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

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
              Displaying <strong>{filteredDocuments.length}</strong> of <strong>{vaultDocuments.length}</strong> master document(s) in vault
            </span>
            <span style={{ color: 'var(--neutral-1)' }}>•</span>
            <span style={{ fontSize: '11px', color: 'var(--faint)' }}>Press ESC or click outside to dismiss</span>
          </div>

          <button
            type="button"
            onClick={() => setVaultModal(false)}
            className="btn-secondary"
            style={{
              height: '34px',
              padding: '0 18px',
              fontSize: '12.5px',
              fontWeight: 600,
              borderRadius: '6px',
            }}
          >
            Done &amp; Return to Workstation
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
              backdropFilter: 'blur(4px)',
              animation: 'fadeIn 0.15s ease-out',
            }}
          >
            <div
              style={{
                width: '500px',
                maxWidth: '92vw',
                backgroundColor: 'var(--surface-alt)',
                border: '1.5px solid #DC2626',
                borderRadius: '8px',
                padding: '24px',
                boxShadow: '0 20px 48px rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', color: '#B91C1C', marginBottom: '14px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '8px',
                    backgroundColor: '#FEE2E2',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Flame size={20} color="#DC2626" />
                </div>
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: '#991B1B' }}>
                    Hazard Warning: Purge Entire Vault
                  </h3>
                  <div style={{ fontSize: '11px', color: '#B91C1C', marginTop: '2px' }}>
                    Irreversible multi-tenant data deletion
                  </div>
                </div>
              </div>

              <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: '1.5', margin: '0 0 16px 0' }}>
                You are about to permanently delete <strong>ALL {vaultDocuments.length} master PDFs</strong>, their cryptographic hashes, OCR text indices, and all compiled WorkPack binder sheets. This action cannot be undone.
              </p>

              <div style={{ marginBottom: '20px', backgroundColor: '#FEF2F2', padding: '12px', borderRadius: '6px', border: '1px solid #FECACA' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#991B1B', marginBottom: '8px' }}>
                  To confirm destruction, type <strong>PURGE ALL</strong> below:
                </label>
                <input
                  type="text"
                  value={emptyConfirmationText}
                  onChange={(e) => setEmptyConfirmationText(e.target.value)}
                  placeholder="PURGE ALL"
                  autoFocus
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    fontSize: '13px',
                    border: '1.5px solid #F87171',
                    borderRadius: '5px',
                    outline: 'none',
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    backgroundColor: '#FFFFFF',
                    color: '#991B1B',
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
