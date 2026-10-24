'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [emptyConfirmationText, setEmptyConfirmationText] = useState('');
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (vaultModalOpen) {
      refreshVaultDocuments();
      refreshVaultStats();
      setSelectedIds([]);
      setConfirmEmptyOpen(false);
      setEmptyConfirmationText('');
    }
  }, [vaultModalOpen, refreshVaultDocuments, refreshVaultStats]);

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
        if (!matchesName && !matchesId) return false;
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

  if (!vaultModalOpen) return null;

  // Toggle selection
  const handleToggleSelect = (docId: string) => {
    setSelectedIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleSelectAll = () => {
    if (selectedIds.length === filteredDocuments.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredDocuments.map((d) => d.document_id));
    }
  };

  const handleDownloadMaster = async (docId: string, filename: string) => {
    setDownloadingDocId(docId);
    try {
      await downloadMasterPdfBlob(docId, filename);
    } catch (err: any) {
      alert(`Download failed: ${err.message || err}`);
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handleDeleteSingle = async (docId: string, filename: string) => {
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

  return (
    <div className="modal-backdrop" onClick={() => setVaultModal(false)}>
      <div
        className="modal-surface"
        style={{
          width: '1040px',
          maxWidth: '96vw',
          height: '86vh',
          maxHeight: '920px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: 'var(--font-sans)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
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
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'rgba(229, 50, 45, 0.08)',
                border: '1px solid rgba(229, 50, 45, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
              }}
            >
              <Database size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--ink)', margin: 0, letterSpacing: '-0.01em' }}>
                  Industrial Vault Console &amp; Storage Lifecycle
                </h3>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: '4px',
                    backgroundColor: '#ECFDF5',
                    color: '#047857',
                    border: '1px solid #A7F3D0',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <ShieldCheck size={11} /> Air-Gapped Isolation
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Deterministic PDF master storage, vector search indices &amp; multi-tenant compliance lifecycle
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                refreshVaultDocuments();
                refreshVaultStats();
              }}
              className="btn-ghost"
              title="Refresh vault storage records"
              style={{ height: '32px', width: '32px', padding: 0 }}
            >
              <RefreshCw size={15} />
            </button>
            <button
              type="button"
              onClick={() => setVaultModal(false)}
              className="btn-ghost"
              title="Close Vault Console (Esc)"
              style={{ height: '32px', width: '32px', padding: 0 }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Telemetry Bar: 4 Metric Cards */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '12px',
            padding: '14px 24px',
            backgroundColor: 'var(--canvas)',
            borderBottom: '1px solid var(--neutral-1)',
          }}
        >
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Master Documents
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ink)', marginTop: '2px' }}>
              {vaultStats?.total_documents ?? vaultDocuments.length}
            </div>
          </div>

          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Audited Sheets
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ink)', marginTop: '2px' }}>
              {vaultStats?.total_pages ?? vaultDocuments.reduce((acc, d) => acc + (d.total_pages || 0), 0)}
            </div>
          </div>

          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Vault Disk Storage
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ink)', marginTop: '2px' }}>
              {formatBytes(vaultStats?.total_bytes || 0)}
            </div>
          </div>

          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              OSHA 1910 Audit Score
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#059669', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>{vaultStats?.coverage_percent ?? 100}%</span>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)' }}>Verified</span>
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
              gap: '12px',
              fontSize: '12px',
              color: '#B45309',
            }}
          >
            <Loader2 size={16} className="spin-slow" />
            <span>
              Ingesting Batch: Uploading file <strong>{batchUploadState.current}</strong> of <strong>{batchUploadState.total}</strong>: <em>{batchUploadState.currentFilename}</em>...
            </span>
          </div>
        )}

        {/* Action Toolbar */}
        <div
          style={{
            padding: '12px 24px',
            backgroundColor: 'var(--surface-alt)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          {/* Left: Search Box */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
              padding: '0 10px',
              height: '34px',
              width: '280px',
            }}
          >
            <Search size={14} color="var(--muted)" />
            <input
              type="text"
              placeholder="Filter by name or UUID..."
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              style={{
                border: 'none',
                background: 'transparent',
                outline: 'none',
                fontSize: '12px',
                color: 'var(--ink)',
                width: '100%',
              }}
            />
            {searchFilter && (
              <button
                type="button"
                onClick={() => setSearchFilter('')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 0 }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Center: Filter Tabs */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
              padding: '2px',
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
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: activeTab === 'ALL' ? 700 : 500,
                color: activeTab === 'ALL' ? 'var(--ink)' : 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              All ({tabCounts.total})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('AUDITED')}
              style={{
                background: activeTab === 'AUDITED' ? 'var(--surface-alt)' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: activeTab === 'AUDITED' ? 700 : 500,
                color: activeTab === 'AUDITED' ? '#047857' : 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              Audited ({tabCounts.audited})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('WARNINGS')}
              style={{
                background: activeTab === 'WARNINGS' ? 'var(--surface-alt)' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: activeTab === 'WARNINGS' ? 700 : 500,
                color: activeTab === 'WARNINGS' ? '#D97706' : 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              Warnings ({tabCounts.warnings})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('IN_PACK')}
              style={{
                background: activeTab === 'IN_PACK' ? 'var(--surface-alt)' : 'transparent',
                border: 'none',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: activeTab === 'IN_PACK' ? 700 : 500,
                color: activeTab === 'IN_PACK' ? 'var(--primary)' : 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              In WorkPack ({tabCounts.inPack})
            </button>
          </div>

          {/* Right Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {/* Batch Upload Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={Boolean(batchUploadState)}
              className="btn-primary"
              style={{
                height: '34px',
                padding: '0 12px',
                fontSize: '12px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Upload size={13} />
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

            {/* Bulk Delete Selected Button */}
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={isDeleting}
                className="btn-ghost"
                style={{
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '12px',
                  color: 'var(--primary)',
                  backgroundColor: 'rgba(229, 50, 45, 0.08)',
                  border: '1px solid rgba(229, 50, 45, 0.25)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <Trash2 size={13} />
                <span>Delete Selected ({selectedIds.length})</span>
              </button>
            )}

            {/* Empty Entire Vault Button */}
            <button
              type="button"
              onClick={() => setConfirmEmptyOpen(true)}
              disabled={isDeleting || vaultDocuments.length === 0}
              className="btn-ghost"
              style={{
                height: '34px',
                padding: '0 10px',
                fontSize: '12px',
                color: '#B91C1C',
                border: '1px solid #FECACA',
                backgroundColor: '#FEF2F2',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
              title="Empty entire vault storage and wipe all records"
            >
              <Flame size={13} />
              <span>Empty Vault</span>
            </button>
          </div>
        </div>

        {/* Document List / Data Table */}
        <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--canvas)' }}>
          {filteredDocuments.length === 0 ? (
            <div
              style={{
                padding: '60px 20px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '12px',
                color: 'var(--muted)',
              }}
            >
              <Database size={36} color="var(--neutral-1)" />
              <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)' }}>
                No Vault Documents Found
              </div>
              <p style={{ fontSize: '13px', maxWidth: '400px', lineHeight: '1.5', margin: 0 }}>
                {searchFilter
                  ? `No master PDFs match query "${searchFilter}". Clear search to view all vault files.`
                  : 'Your cryptographic vault is currently empty. Upload one or multiple engineering drawing PDFs to begin.'}
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-primary"
                style={{ marginTop: '8px', height: '36px', padding: '0 16px', fontSize: '13px' }}
              >
                <Upload size={14} style={{ marginRight: '6px' }} />
                Upload PDFs into Vault
              </button>
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12px' }}>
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
                  <th style={{ width: '40px', padding: '10px 14px' }}>
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--muted)' }}
                    >
                      {selectedIds.length === filteredDocuments.length ? (
                        <CheckSquare size={16} color="var(--primary)" />
                      ) : (
                        <Square size={16} />
                      )}
                    </button>
                  </th>
                  <th style={{ width: '60px', padding: '10px 8px', color: 'var(--muted)', fontWeight: 600 }}>PREVIEW</th>
                  <th style={{ padding: '10px 14px', color: 'var(--muted)', fontWeight: 600 }}>DOCUMENT / FILENAME</th>
                  <th style={{ width: '90px', padding: '10px 14px', color: 'var(--muted)', fontWeight: 600 }}>PAGES</th>
                  <th style={{ width: '160px', padding: '10px 14px', color: 'var(--muted)', fontWeight: 600 }}>AUDIT HEALTH</th>
                  <th style={{ width: '130px', padding: '10px 14px', color: 'var(--muted)', fontWeight: 600 }}>WORKPACK</th>
                  <th style={{ width: '220px', padding: '10px 14px', textAlign: 'right', color: 'var(--muted)', fontWeight: 600 }}>
                    MANAGEMENT ACTIONS
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((doc) => {
                  const isSelected = selectedIds.includes(doc.document_id);
                  const isCurrent = activeDoc?.document_id === doc.document_id;
                  const hasWarnings = (doc.unindexed_pages?.length || 0) > 0;
                  const packSheetsCount = workpackSheets.filter((s) => s.documentId === doc.document_id).length;

                  return (
                    <tr
                      key={doc.document_id}
                      style={{
                        borderBottom: '1px solid var(--neutral-1)',
                        backgroundColor: isSelected
                          ? 'rgba(229, 50, 45, 0.04)'
                          : isCurrent
                          ? '#FAF9FB'
                          : 'transparent',
                        transition: 'background-color 0.12s ease',
                      }}
                    >
                      {/* Checkbox */}
                      <td style={{ padding: '10px 14px' }}>
                        <button
                          type="button"
                          onClick={() => handleToggleSelect(doc.document_id)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'var(--muted)' }}
                        >
                          {isSelected ? (
                            <CheckSquare size={16} color="var(--primary)" />
                          ) : (
                            <Square size={16} />
                          )}
                        </button>
                      </td>

                      {/* Mini Thumbnail */}
                      <td style={{ padding: '8px' }}>
                        <div
                          style={{
                            width: '42px',
                            height: '32px',
                            borderRadius: '2px',
                            backgroundColor: '#EAEAF0',
                            border: '1px solid var(--neutral-1)',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <img
                            src={getPageThumbnailUrl(doc.document_id, 1)}
                            alt="thumb"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                      </td>

                      {/* Document Details */}
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span
                            style={{
                              fontSize: '13px',
                              fontWeight: 600,
                              color: isCurrent ? 'var(--primary)' : 'var(--ink)',
                              cursor: 'pointer',
                            }}
                            title={`Click to load into workstation\nID: ${doc.document_id}`}
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                          >
                            {doc.filename}
                          </span>
                          {isCurrent && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 700,
                                padding: '1px 5px',
                                borderRadius: '3px',
                                backgroundColor: 'rgba(229, 50, 45, 0.1)',
                                color: 'var(--primary)',
                                border: '1px solid rgba(229, 50, 45, 0.25)',
                              }}
                            >
                              Active Viewer
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px', fontFamily: 'monospace' }}>
                          UUID: {doc.document_id.slice(0, 16)}...
                        </div>
                      </td>

                      {/* Total Pages */}
                      <td style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--ink)' }}>
                        {doc.total_pages} pgs
                      </td>

                      {/* Audit Health */}
                      <td style={{ padding: '10px 14px' }}>
                        {hasWarnings ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              fontWeight: 600,
                              color: '#B45309',
                              backgroundColor: '#FEF9E7',
                              padding: '2px 7px',
                              borderRadius: '4px',
                              border: '1px solid #FCD34D',
                            }}
                          >
                            <ShieldAlert size={12} />
                            <span>{doc.unindexed_pages?.length} Warn</span>
                          </span>
                        ) : (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              fontWeight: 600,
                              color: '#047857',
                              backgroundColor: '#ECFDF5',
                              padding: '2px 7px',
                              borderRadius: '4px',
                              border: '1px solid #A7F3D0',
                            }}
                          >
                            <CheckCircle2 size={12} />
                            <span>100% Audited</span>
                          </span>
                        )}
                      </td>

                      {/* WorkPack Presence */}
                      <td style={{ padding: '10px 14px' }}>
                        {packSheetsCount > 0 ? (
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '4px',
                              backgroundColor: 'rgba(229, 50, 45, 0.08)',
                              color: 'var(--primary)',
                              border: '1px solid rgba(229, 50, 45, 0.2)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <Layers size={11} />
                            <span>{packSheetsCount} in Pack</span>
                          </span>
                        ) : (
                          <span style={{ fontSize: '11px', color: 'var(--faint)' }}>Not in pack</span>
                        )}
                      </td>

                      {/* Management Actions */}
                      <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          {/* Inspect / Open in Workstation */}
                          <button
                            type="button"
                            onClick={() => {
                              loadDocumentById(doc.document_id);
                              setVaultModal(false);
                            }}
                            className="btn-ghost"
                            style={{ height: '28px', padding: '0 8px', fontSize: '11px' }}
                            title="Inspect in CAD Workstation"
                          >
                            <ExternalLink size={12} />
                            <span>Inspect</span>
                          </button>

                          {/* Download Master PDF */}
                          <button
                            type="button"
                            onClick={() => handleDownloadMaster(doc.document_id, doc.filename)}
                            disabled={downloadingDocId === doc.document_id}
                            className="btn-ghost"
                            style={{ height: '28px', padding: '0 8px', fontSize: '11px' }}
                            title="Download original master PDF from vault"
                          >
                            {downloadingDocId === doc.document_id ? (
                              <Loader2 size={12} className="spin-slow" />
                            ) : (
                              <Download size={12} />
                            )}
                            <span>Download</span>
                          </button>

                          {/* Add All Sheets to WorkPack */}
                          <button
                            type="button"
                            onClick={() => addAllSheetsToWorkPack(doc.document_id)}
                            className="btn-ghost"
                            style={{ height: '28px', padding: '0 8px', fontSize: '11px', color: 'var(--primary)' }}
                            title={`Add all ${doc.total_pages} sheets to active WorkPack`}
                          >
                            <Layers size={12} />
                            <span>+ Pack</span>
                          </button>

                          {/* Delete from Vault */}
                          <button
                            type="button"
                            onClick={() => handleDeleteSingle(doc.document_id, doc.filename)}
                            disabled={isDeleting}
                            className="btn-ghost"
                            style={{ height: '28px', width: '28px', padding: 0, color: 'var(--primary)' }}
                            title="Purge master PDF and index from vault"
                          >
                            <Trash2 size={13} />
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

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '12px',
            color: 'var(--muted)',
          }}
        >
          <div>
            Showing <strong>{filteredDocuments.length}</strong> of <strong>{vaultDocuments.length}</strong> master document(s) in vault
          </div>
          <button
            type="button"
            onClick={() => setVaultModal(false)}
            className="btn-secondary"
            style={{ height: '34px', padding: '0 16px', fontSize: '12px' }}
          >
            Close Vault Console
          </button>
        </div>

        {/* Empty Vault Strict Confirmation Dialog */}
        {confirmEmptyOpen && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 200,
              backdropFilter: 'blur(2px)',
            }}
          >
            <div
              style={{
                width: '480px',
                backgroundColor: 'var(--surface-alt)',
                border: '2px solid var(--primary)',
                borderRadius: 'var(--radius-sm)',
                padding: '24px',
                boxShadow: '0 16px 36px rgba(0,0,0,0.25)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--primary)', marginBottom: '12px' }}>
                <Flame size={22} />
                <h4 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>
                  Hazard Warning: Purge Entire Vault
                </h4>
              </div>

              <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: '1.5', margin: '0 0 16px 0' }}>
                You are about to permanently delete <strong>ALL {vaultDocuments.length} master PDFs</strong>, their OCR and text indices, and all active WorkPack sheets. This action is irreversible.
              </p>

              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: 'var(--ink)', marginBottom: '6px' }}>
                  To confirm, type <strong>PURGE ALL</strong> below:
                </label>
                <input
                  type="text"
                  value={emptyConfirmationText}
                  onChange={(e) => setEmptyConfirmationText(e.target.value)}
                  placeholder="PURGE ALL"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    fontSize: '13px',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    outline: 'none',
                    fontWeight: 600,
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEmptyOpen(false);
                    setEmptyConfirmationText('');
                  }}
                  className="btn-secondary"
                  style={{ height: '34px', padding: '0 14px', fontSize: '12px' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={emptyConfirmationText.trim().toUpperCase() !== 'PURGE ALL' || isDeleting}
                  onClick={handleConfirmEmptyVault}
                  className="btn-primary"
                  style={{
                    height: '34px',
                    padding: '0 16px',
                    fontSize: '12px',
                    backgroundColor: emptyConfirmationText.trim().toUpperCase() === 'PURGE ALL' ? 'var(--primary)' : '#EAEAF0',
                    color: emptyConfirmationText.trim().toUpperCase() === 'PURGE ALL' ? '#FFF' : '#8E8E98',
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
