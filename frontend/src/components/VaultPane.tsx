'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FilePlus,
  FileText,
  FolderOpen,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { downloadMasterPdfBlob } from '../lib/api';
import { ConfirmModal } from './ConfirmModal';
import { RollingNumber } from './RollingNumber';
import { DocumentMeta } from '../types';

type VaultTab = 'ALL' | 'INDEXED' | 'IN_PACK';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const VaultPane: React.FC = () => {
  const {
    document,
    vaultDocuments,
    workpackSheets,
    isVaultPaneCollapsed,
    toggleVaultPane,
    refreshVaultDocuments,
    loadDocumentById,
    batchUploadFiles,
    addAllSheetsToWorkPack,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
    isUploading,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      vaultDocuments: s.vaultDocuments,
      workpackSheets: s.workpackSheets,
      isVaultPaneCollapsed: s.isVaultPaneCollapsed,
      toggleVaultPane: s.toggleVaultPane,
      refreshVaultDocuments: s.refreshVaultDocuments,
      loadDocumentById: s.loadDocumentById,
      batchUploadFiles: s.batchUploadFiles,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      deleteVaultDocument: s.deleteVaultDocument,
      bulkDeleteVaultDocuments: s.bulkDeleteVaultDocuments,
      isUploading: s.isUploading,
    }))
  );

  const [filterText, setFilterText] = useState('');
  const [activeTab, setActiveTab] = useState<VaultTab>('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: string[]; label: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isVaultPaneCollapsed && vaultDocuments.length === 0) {
      refreshVaultDocuments();
    }
  }, [isVaultPaneCollapsed, vaultDocuments.length, refreshVaultDocuments]);

  useEffect(() => {
    if (!openMenuId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuId]);

  const packPagesByDoc = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of workpackSheets) {
      map.set(s.documentId, (map.get(s.documentId) ?? 0) + 1);
    }
    return map;
  }, [workpackSheets]);

  const filteredDocs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return vaultDocuments.filter((doc) => {
      if (activeTab === 'INDEXED' && doc.status !== 'READY_FOR_SEARCH') return false;
      if (activeTab === 'IN_PACK' && !packPagesByDoc.has(doc.document_id)) return false;
      if (q && !doc.filename.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [vaultDocuments, filterText, activeTab, packPagesByDoc]);

  const handleUploadChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []).filter((f) =>
        f.name.toLowerCase().endsWith('.pdf')
      );
      e.target.value = '';
      if (files.length === 0) return;
      await batchUploadFiles(files);
    },
    [batchUploadFiles]
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refreshVaultDocuments();
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshVaultDocuments]);

  const toggleSelect = useCallback((docId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  }, []);

  const handleSelectAllFiltered = useCallback(() => {
    setSelectedIds((prev) => {
      if (filteredDocs.length > 0 && filteredDocs.every((d) => prev.has(d.document_id))) {
        return new Set();
      }
      return new Set(filteredDocs.map((d) => d.document_id));
    });
  }, [filteredDocs]);

  const handleAddDocToPack = useCallback(
    async (doc: DocumentMeta) => {
      setOpenMenuId(null);
      if ((doc.total_pages || 0) <= 0) return;
      await addAllSheetsToWorkPack(doc.document_id);
    },
    [addAllSheetsToWorkPack]
  );

  const handleBulkAddToPack = useCallback(async () => {
    for (const doc of vaultDocuments) {
      if (!selectedIds.has(doc.document_id)) continue;
      if (doc.total_pages > 0) {
        await addAllSheetsToWorkPack(doc.document_id);
      }
    }
    setSelectedIds(new Set());
  }, [vaultDocuments, selectedIds, addAllSheetsToWorkPack]);

  const handleConfirmDelete = useCallback(async () => {
    if (!confirmDelete) return;
    const { ids } = confirmDelete;
    setConfirmDelete(null);
    if (ids.length === 1) {
      await deleteVaultDocument(ids[0]);
    } else if (ids.length > 1) {
      await bulkDeleteVaultDocuments(ids);
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });
  }, [confirmDelete, deleteVaultDocument, bulkDeleteVaultDocuments]);

  return (
    <aside
      className={isVaultPaneCollapsed ? 'side-pane side-pane--collapsed' : 'side-pane'}
      data-collapsed={isVaultPaneCollapsed ? 'true' : 'false'}
      aria-label="Vault"
      style={{
        width: isVaultPaneCollapsed ? '44px' : 'clamp(240px, 20vw, 300px)',
        minWidth: isVaultPaneCollapsed ? '44px' : 'clamp(240px, 20vw, 300px)',
        flexShrink: 0,
        height: '100%',
        backgroundColor: 'var(--surface)',
        borderRight: '1px solid var(--neutral-1)',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        overflow: 'hidden',
        transition:
          'width 260ms var(--ease-out-expo), min-width 260ms var(--ease-out-expo)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        onChange={handleUploadChange}
        style={{ display: 'none' }}
      />

      {/* Collapsed Vertical Strip */}
      <button
        type="button"
        className="side-pane-strip"
        onClick={toggleVaultPane}
        tabIndex={isVaultPaneCollapsed ? 0 : -1}
        aria-hidden={!isVaultPaneCollapsed}
        title="Expand Vault panel"
        aria-label="Expand Vault panel"
      >
        <span className="pane-expand-icon" aria-hidden="true">
          <PanelLeftOpen size={15} />
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            fontSize: '12px',
            fontWeight: 600,
            letterSpacing: '0.02em',
            color: 'var(--ink-2)',
            userSelect: 'none',
          }}
        >
          Vault
        </span>
        {vaultDocuments.length > 0 && (
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: 'var(--primary)',
              backgroundColor: 'var(--primary-surface)',
              border: '1px solid var(--primary-border)',
              borderRadius: 'var(--radius-xs)',
              padding: '2px 5px',
              lineHeight: 1.1,
            }}
          >
            <RollingNumber value={vaultDocuments.length} ariaLive="polite" />
          </span>
        )}
      </button>

      {/* Expanded Pane Content */}
      <div
        className="side-pane-inner"
        aria-hidden={isVaultPaneCollapsed}
        style={{ width: 'clamp(240px, 20vw, 300px)' }}
      >
        {/* Header */}
        <div
          style={{
            height: 'var(--pane-header-height)',
            minHeight: 'var(--pane-header-height)',
            flexShrink: 0,
            boxSizing: 'border-box',
            padding: '0 10px 0 14px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
            <FolderOpen size={14} color="var(--primary)" />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
              Vault
            </span>
            <span
              style={{
                fontSize: '11px',
                fontFamily: 'var(--font-mono)',
                color: 'var(--muted)',
              }}
            >
              (<RollingNumber value={vaultDocuments.length} ariaLive="off" />)
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="ui-btn-press"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '5px 9px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                backgroundColor: 'var(--primary)',
                color: '#ffffff',
                fontSize: '11.5px',
                fontWeight: 600,
                cursor: isUploading ? 'wait' : 'pointer',
                opacity: isUploading ? 0.7 : 1,
              }}
              title="Upload PDFs to Vault"
            >
              <Upload size={12} />
              <span>{isUploading ? 'Uploading…' : 'Upload PDF'}</span>
            </button>

            <button
              type="button"
              onClick={handleRefresh}
              className="ui-icon-btn"
              title="Refresh Vault list"
              aria-label="Refresh Vault list"
              style={{
                padding: '5px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                backgroundColor: 'var(--surface)',
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
            </button>

            <button
              type="button"
              onClick={toggleVaultPane}
              className="ui-icon-btn"
              title="Collapse Vault panel"
              aria-label="Collapse Vault panel"
              style={{
                padding: '5px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                backgroundColor: 'var(--surface)',
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <PanelLeftClose size={13} />
            </button>
          </div>
        </div>

        {/* 1-2-3 Workflow Guide Banner (shown when no doc open or vault empty) */}
        {(!document || vaultDocuments.length === 0) && (
          <div
            style={{
              padding: '8px 12px',
              borderBottom: '1px solid var(--neutral-1)',
              backgroundColor: 'var(--canvas)',
              fontSize: '11.5px',
              color: 'var(--ink-2)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ fontWeight: 600, color: 'var(--ink)' }}>Quick workflow</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', color: 'var(--muted)' }}>
              <span>1. Upload or select a PDF below</span>
              <span>2. Search tags or phrases across Vault</span>
              <span>3. Add sheets and export your WorkPack</span>
            </div>
          </div>
        )}

        {/* Search Filter + Tabs */}
        <div
          style={{
            padding: '8px 10px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            backgroundColor: 'var(--surface)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 8px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              backgroundColor: 'var(--canvas)',
            }}
          >
            <Search size={12} color="var(--muted)" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter files..."
              aria-label="Filter Vault files"
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                fontSize: '12px',
                color: 'var(--ink)',
              }}
            />
            {filterText && (
              <button
                type="button"
                onClick={() => setFilterText('')}
                aria-label="Clear filter"
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  padding: 0,
                  display: 'flex',
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
            <div style={{ display: 'flex', gap: '4px' }}>
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'INDEXED', label: 'Indexed' },
                  { id: 'IN_PACK', label: 'In WorkPack' },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontWeight: active ? 600 : 500,
                      borderRadius: 'var(--radius-xs)',
                      border: active ? '1px solid var(--primary-border)' : '1px solid transparent',
                      backgroundColor: active ? 'var(--primary-surface)' : 'transparent',
                      color: active ? 'var(--primary)' : 'var(--muted)',
                      cursor: 'pointer',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {filteredDocs.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                style={{
                  border: 'none',
                  background: 'transparent',
                  fontSize: '11px',
                  fontWeight: 500,
                  color: 'var(--muted)',
                  cursor: 'pointer',
                }}
              >
                {filteredDocs.every((d) => selectedIds.has(d.document_id)) ? 'Deselect' : 'Select all'}
              </button>
            )}
          </div>
        </div>

        {/* Bulk Action Bar */}
        {selectedIds.size > 0 && (
          <div
            style={{
              padding: '6px 10px',
              borderBottom: '1px solid var(--neutral-1)',
              backgroundColor: 'var(--surface-alt)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
            }}
          >
            <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ink)' }}>
              {selectedIds.size} selected
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={handleBulkAddToPack}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 7px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  border: '1px solid var(--primary-border)',
                  backgroundColor: 'var(--primary-surface)',
                  color: 'var(--primary)',
                  cursor: 'pointer',
                }}
              >
                <FilePlus size={11} />
                Add to WorkPack
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfirmDelete({
                    ids: Array.from(selectedIds),
                    label: `${selectedIds.size} selected files`,
                  })
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 7px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  border: '1px solid var(--danger-border)',
                  backgroundColor: 'var(--danger-surface)',
                  color: 'var(--danger)',
                  cursor: 'pointer',
                }}
              >
                <Trash2 size={11} />
                Delete
              </button>
            </div>
          </div>
        )}

        {/* File List */}
        <div
          ref={menuContainerRef}
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '6px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          {filteredDocs.length === 0 ? (
            <div
              style={{
                padding: '24px 12px',
                textAlign: 'center',
                color: 'var(--muted)',
                fontSize: '12px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <FileText size={24} color="var(--muted)" />
              <span>
                {vaultDocuments.length === 0
                  ? 'No PDFs in Vault yet.'
                  : 'No files match this filter.'}
              </span>
              {vaultDocuments.length === 0 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: 'none',
                    backgroundColor: 'var(--primary)',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Upload PDF
                </button>
              )}
            </div>
          ) : (
            filteredDocs.map((doc) => {
              const isActive = document?.document_id === doc.document_id;
              const isSelected = selectedIds.has(doc.document_id);
              const inPackCount = packPagesByDoc.get(doc.document_id) ?? 0;
              const menuOpen = openMenuId === doc.document_id;

              return (
                <div
                  key={doc.document_id}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 8px 8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: isActive
                      ? '1px solid var(--primary-border)'
                      : '1px solid var(--neutral-1)',
                    borderLeft: isActive ? '3px solid var(--primary)' : '1px solid var(--neutral-1)',
                    backgroundColor: isActive ? 'var(--primary-surface)' : 'var(--surface)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => toggleSelect(doc.document_id)}
                    aria-label={`Select ${doc.filename}`}
                    aria-pressed={isSelected}
                    style={{
                      width: '15px',
                      height: '15px',
                      flexShrink: 0,
                      borderRadius: '3px',
                      border: isSelected
                        ? '1px solid var(--primary)'
                        : '1px solid var(--neutral-2)',
                      backgroundColor: isSelected ? 'var(--primary)' : 'transparent',
                      color: '#ffffff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    {isSelected && <Check size={10} strokeWidth={3} />}
                  </button>

                  <button
                    type="button"
                    onClick={() => loadDocumentById(doc.document_id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: 'left',
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '2px',
                    }}
                    title={`Open ${doc.filename}`}
                  >
                    <div
                      style={{
                        fontSize: '12px',
                        fontWeight: isActive ? 700 : 600,
                        color: 'var(--ink)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {doc.filename}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '4px 6px',
                        fontSize: '10.5px',
                        color: 'var(--muted)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      <span>{doc.total_pages} {doc.total_pages === 1 ? 'sheet' : 'sheets'}</span>
                      <span>•</span>
                      <span>{formatBytes(doc.file_size_bytes)}</span>
                      {isActive && (
                        <span
                          style={{
                            fontFamily: 'var(--font-sans)',
                            fontWeight: 600,
                            color: 'var(--primary)',
                          }}
                        >
                          Active
                        </span>
                      )}
                      {inPackCount > 0 && (
                        <span
                          style={{
                            fontFamily: 'var(--font-sans)',
                            fontWeight: 600,
                            color: 'var(--success, #16a34a)',
                          }}
                        >
                          {inPackCount} in WorkPack
                        </span>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOpenMenuId(menuOpen ? null : doc.document_id)}
                    aria-label={`Actions for ${doc.filename}`}
                    aria-expanded={menuOpen}
                    style={{
                      padding: '4px',
                      borderRadius: 'var(--radius-xs)',
                      border: 'none',
                      backgroundColor: menuOpen ? 'var(--surface-alt)' : 'transparent',
                      color: 'var(--muted)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <MoreVertical size={14} />
                  </button>

                  {menuOpen && (
                    <div
                      role="menu"
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '36px',
                        zIndex: 40,
                        minWidth: '185px',
                        backgroundColor: 'var(--surface)',
                        border: '1px solid var(--neutral-1)',
                        borderRadius: 'var(--radius-md)',
                        boxShadow: 'var(--shadow-lg)',
                        padding: '4px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="ui-menu-item"
                        onClick={() => {
                          setOpenMenuId(null);
                          loadDocumentById(doc.document_id);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          borderRadius: 'var(--radius-xs)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>Open in viewer</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        className="ui-menu-item"
                        onClick={() => handleAddDocToPack(doc)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          borderRadius: 'var(--radius-xs)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <FilePlus size={13} />
                        <span>Add all sheets to WorkPack</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        className="ui-menu-item"
                        onClick={async () => {
                          setOpenMenuId(null);
                          await navigator.clipboard.writeText(doc.document_id);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          borderRadius: 'var(--radius-xs)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <Copy size={13} />
                        <span>Copy Document ID</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        className="ui-menu-item"
                        onClick={async () => {
                          setOpenMenuId(null);
                          try {
                            await downloadMasterPdfBlob(doc.document_id, doc.filename);
                          } catch {
                            // Error toast handled by download helper / browser
                          }
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          borderRadius: 'var(--radius-xs)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <Download size={13} />
                        <span>Download original PDF</span>
                      </button>

                      <div style={{ height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

                      <button
                        type="button"
                        role="menuitem"
                        className="ui-menu-item"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirmDelete({ ids: [doc.document_id], label: doc.filename });
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          fontSize: '12px',
                          fontWeight: 600,
                          borderRadius: 'var(--radius-xs)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--danger)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <Trash2 size={13} />
                        <span>Delete from Vault</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {confirmDelete && (
        <ConfirmModal
          isOpen={true}
          title="Delete from Vault"
          message={`Permanently delete ${confirmDelete.label}? This cannot be undone.`}
          confirmLabel="Delete"
          variant="danger"
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </aside>
  );
};
