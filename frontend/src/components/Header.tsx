'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import packageJson from '../../package.json';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Search,
  X,
  ShieldAlert,
  CheckCircle2,
  FileText,
  ArrowRight,
  Loader2,
  LogOut,
  Trash2,
  Info,
  HelpCircle,
  Lock,
  ChevronDown,
  Check,
  FolderOpen,
  Database,
  Zap,
} from 'lucide-react';
import { logoutWorkstation } from '../lib/api';
import { SlidingPill } from './SlidingIndicator';
import { confirmDialog } from './ConfirmModal';
import { SpringWidth } from './SpringWidth';

export const Header: React.FC = () => {
  const {
    document,
    searchQuery,
    searchScope,
    setSearchScope,
    setSearchQuery,
    clearSearch,
    runSearch,
    setWarningDrawer,
    isUploading,
    uploadProgress,
    uploadStage,
    offloadActiveDocument,
    isBackgroundIndexing,
    setIndexingModal,
    setAboutModal,
    setTutorialModal,
    setVaultModal,
    workpackSheets,
    vaultDocuments,
    loadDocumentById,
    refreshVaultDocuments,
    startIndexingForDocument,
  } = useWorkstationStore();

  const [inputVal, setInputVal] = useState(searchQuery);
  const [vaultDropdownOpen, setVaultDropdownOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const scopeGroupRef = useRef<HTMLDivElement>(null);

  // Sync input value when searchQuery changes externally
  useEffect(() => {
    setInputVal(searchQuery);
  }, [searchQuery]);

  // Refresh vault documents list on mount and when active document changes
  useEffect(() => {
    refreshVaultDocuments();
  }, [document?.document_id, isUploading, refreshVaultDocuments]);

  // Close vault selector dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setVaultDropdownOpen(false);
      }
    };
    window.document.addEventListener('mousedown', handleClickOutside);
    return () => window.document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleClear = () => {
    setInputVal('');
    clearSearch();
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleClear();
    }
  };

  const isSearchDisabled =
    searchScope === 'ACTIVE_DOC'
      ? !document || Boolean(document.indexing_bypassed)
      : vaultDocuments.length === 0;

  const searchPlaceholder = useMemo(() => {
    if (searchScope === 'ALL_VAULT') {
      if (vaultDocuments.length === 0) {
        return 'Vault empty. Upload PDFs...';
      }
      const count = vaultDocuments.length;
      return `Search ${count} vault ${count === 1 ? 'PDF' : 'PDFs'}...`;
    }

    if (!document) {
      return 'Open a PDF to search...';
    }

    if (document.indexing_bypassed) {
      return 'Click Index Now to search';
    }

    return 'Search active PDF...';
  }, [searchScope, vaultDocuments.length, document]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSearchDisabled) return;
    if (inputVal.trim()) {
      setSearchQuery(inputVal.trim());
      runSearch();
    } else {
      handleClear();
    }
  };

  const hasWarnings = (document?.unindexed_pages?.length || 0) > 0;
  const coveragePercent =
    document && document.total_pages > 0
      ? (((document.total_pages - (document.unindexed_pages?.length || 0)) / document.total_pages) * 100).toFixed(1)
      : '100.0';

  return (
    <header className="header-container">
      {/* Brand & Document Identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
        {/* Brand Group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '15px',
              color: '#FFFFFF',
              flexShrink: 0,
            }}
          >
            P
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                fontWeight: 600,
                fontSize: '16px',
                color: 'var(--ink)',
                lineHeight: 1,
              }}
            >
              PDFpack
            </span>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 500,
                fontFamily: 'var(--font-mono)',
                padding: '2px 6px',
                borderRadius: 'var(--radius-xs)',
                backgroundColor: 'var(--canvas)',
                color: 'var(--faint)',
                border: '1px solid var(--neutral-1)',
                lineHeight: 1,
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              v{packageJson.version}
            </span>
          </div>
        </div>

        {/* Vertical Divider */}
        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

        {/* Master Document Identity Capsule & Vault Selector */}
        <div style={{ position: 'relative' }} ref={dropdownRef}>
          <SpringWidth
            contentKey={
              document
                ? `doc-${document.document_id}`
                : vaultDocuments.length > 0
                  ? 'vault-idle'
                  : 'empty'
            }
          >
            {document ? (
              <div className="header-doc-capsule">
                <FileText size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 500,
                    color: 'var(--ink)',
                    maxWidth: '240px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    lineHeight: 1,
                  }}
                  title={document.filename}
                >
                  {document.filename}
                </span>

                {/* Vault Switcher Toggle (if multiple docs in vault) */}
                {vaultDocuments.length > 1 && (
                  <button
                    type="button"
                    className="btn-press btn-hit-expand"
                    onClick={() => setVaultDropdownOpen(!vaultDropdownOpen)}
                    title={`Switch document (${vaultDocuments.length} files in Vault)`}
                    style={{
                      background: vaultDropdownOpen ? 'var(--neutral-1)' : 'transparent',
                      border: 'none',
                      borderRadius: 'var(--radius-xs)',
                      color: 'var(--muted)',
                      cursor: 'pointer',
                      height: '24px',
                      padding: '0 5px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      fontSize: '11px',
                      fontWeight: 500,
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.color = 'var(--ink)';
                      e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.color = 'var(--muted)';
                      e.currentTarget.style.backgroundColor = vaultDropdownOpen ? 'var(--neutral-1)' : 'transparent';
                    }}
                  >
                    <span>Vault</span>
                    <ChevronDown
                      size={11}
                      style={{
                        transform: vaultDropdownOpen ? 'rotate(180deg)' : 'none',
                        transition: 'transform var(--dur-normal) var(--ease-spring-soft)',
                      }}
                    />
                  </button>
                )}

                {/* Hairline Capsule Divider */}
                <div style={{ height: '16px', width: '1px', backgroundColor: 'var(--neutral-1)', margin: '0 2px' }} />

                {/* Action: Offload active memory */}
                <button
                  type="button"
                  className="btn-press btn-hit-expand"
                  onClick={() => offloadActiveDocument(false)}
                  title="Offload Document: Instantly frees workstation RAM and backend memory while preserving vault cache"
                  style={{
                    background: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    color: 'var(--muted)',
                    borderRadius: 'var(--radius-xs)',
                    cursor: 'pointer',
                    height: '24px',
                    padding: '0 8px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11px',
                    fontWeight: 500,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = 'var(--ink)';
                    e.currentTarget.style.backgroundColor = 'var(--canvas)';
                    e.currentTarget.style.borderColor = 'var(--border-hover)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = 'var(--muted)';
                    e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                    e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  }}
                >
                  <LogOut size={11} />
                  <span>Offload</span>
                </button>

                {/* Action: Purge master from vault */}
                <button
                  type="button"
                  className="btn-press btn-danger-icon btn-hit-expand"
                  onClick={async () => {
                    const sheetsInPack = workpackSheets.filter((s) => s.documentId === document.document_id).length;
                    const confirmed = await confirmDialog({
                      title: 'Delete PDF from vault?',
                      message: `"${document.filename}" will be removed from the vault and disk storage.`,
                      detail:
                        sheetsInPack > 0
                          ? `This also removes ${sheetsInPack} ${sheetsInPack === 1 ? 'sheet' : 'sheets'} from your WorkPack.`
                          : undefined,
                      confirmLabel: 'Delete',
                      variant: 'danger',
                    });
                    if (confirmed) {
                      offloadActiveDocument(true);
                    }
                  }}
                  title="Delete PDF from vault"
                  style={{
                    background: 'transparent',
                    border: '1px solid transparent',
                    borderRadius: 'var(--radius-xs)',
                    color: 'var(--faint)',
                    cursor: 'pointer',
                    height: '24px',
                    width: '24px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = 'var(--primary)';
                    e.currentTarget.style.backgroundColor = 'var(--danger-surface-soft)';
                    e.currentTarget.style.borderColor = 'var(--danger-border)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = 'var(--faint)';
                    e.currentTarget.style.backgroundColor = 'transparent';
                    e.currentTarget.style.borderColor = 'transparent';
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ) : vaultDocuments.length > 0 ? (
              /* No active document loaded, but vault documents exist */
              <div
                className="header-doc-capsule"
                onClick={() => setVaultDropdownOpen(!vaultDropdownOpen)}
                style={{
                  cursor: 'pointer',
                  backgroundColor: '#FAF9FB',
                  border: '1px solid var(--neutral-1)',
                }}
                title="Click to select a document from the vault"
              >
                <FolderOpen size={14} color="var(--primary)" />
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)', lineHeight: 1 }}>
                  Vault ({vaultDocuments.length} PDF{vaultDocuments.length > 1 ? 's' : ''})
                </span>
                {workpackSheets.length > 0 && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 500,
                      padding: '2px 6px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: 'rgba(229, 50, 45, 0.08)',
                      color: 'var(--primary)',
                      border: '1px solid rgba(229, 50, 45, 0.2)',
                      lineHeight: 1,
                    }}
                  >
                    {workpackSheets.length} in pack
                  </span>
                )}
                <ChevronDown
                  size={12}
                  color="var(--muted)"
                  style={{
                    transform: vaultDropdownOpen ? 'rotate(180deg)' : 'none',
                    transition: 'transform 0.15s ease',
                  }}
                />
              </div>
            ) : (
              <div
                className="header-doc-placeholder"
                onClick={() => setVaultModal(true)}
                title="No master PDF loaded. Click to open Vault Console to select or upload a document."
              >
                <FileText size={14} color="var(--primary)" />
                <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--ink)', lineHeight: 1 }}>
                  No PDF open
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    padding: '2px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: 'rgba(229, 50, 45, 0.08)',
                    color: 'var(--primary)',
                    border: '1px solid rgba(229, 50, 45, 0.2)',
                    lineHeight: 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  Open vault
                </span>
              </div>
            )}
          </SpringWidth>

          {/* Vault Dropdown Menu */}
          {vaultDropdownOpen && vaultDocuments.length > 0 && (
            <div
              className="motion-dropdown-tl"
              style={{
                position: 'absolute',
                top: 'calc(100% + 6px)',
                left: 0,
                width: '320px',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                borderRadius: 'var(--radius-sm)',
                boxShadow: 'var(--shadow-popover)',
                zIndex: 100,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '8px 12px',
                  backgroundColor: 'var(--canvas)',
                  borderBottom: '1px solid var(--neutral-1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--muted)' }}>
                  Vault documents ({vaultDocuments.length})
                </span>
                <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                  Click to inspect
                </span>
              </div>

              <div style={{ maxHeight: '240px', overflowY: 'auto' }}>
                {vaultDocuments.map((doc) => {
                  const isCurrent = document?.document_id === doc.document_id;
                  const docSheetsCount = workpackSheets.filter((s) => s.documentId === doc.document_id).length;

                  return (
                    <div
                      key={doc.document_id}
                      onClick={async () => {
                        if (!isCurrent) {
                          await loadDocumentById(doc.document_id);
                        }
                        setVaultDropdownOpen(false);
                      }}
                      style={{
                        padding: '9px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        cursor: 'pointer',
                        backgroundColor: isCurrent ? 'rgba(229, 50, 45, 0.04)' : 'transparent',
                        borderLeft: isCurrent ? '3px solid var(--primary)' : '3px solid transparent',
                        borderBottom: '1px solid #F0EFF4',
                        transition: 'background-color 0.12s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (!isCurrent) e.currentTarget.style.backgroundColor = '#F5F4F8';
                      }}
                      onMouseLeave={(e) => {
                        if (!isCurrent) e.currentTarget.style.backgroundColor = isCurrent ? 'rgba(229, 50, 45, 0.04)' : 'transparent';
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                        <FileText size={13} color={isCurrent ? 'var(--primary)' : 'var(--muted)'} style={{ flexShrink: 0 }} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: '12px',
                              fontWeight: isCurrent ? 600 : 500,
                              color: isCurrent ? 'var(--primary)' : 'var(--ink)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={doc.filename}
                          >
                            {doc.filename}
                          </div>
                          <div style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>{doc.total_pages} pages</span>
                            <span>•</span>
                            <span style={{ textTransform: 'lowercase' }}>{doc.status}</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        {docSheetsCount > 0 && (
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              padding: '1px 5px',
                              borderRadius: 'var(--radius-xs)',
                              backgroundColor: 'rgba(229, 50, 45, 0.08)',
                              color: 'var(--primary)',
                              border: '1px solid rgba(229, 50, 45, 0.2)',
                            }}
                            title={`${docSheetsCount} sheet(s) in work pack`}
                          >
                            {docSheetsCount} in pack
                          </span>
                        )}
                        {isCurrent && <Check size={14} color="var(--primary)" />}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Dropdown Footer: Open Full Vault Console */}
              <div
                onClick={() => {
                  setVaultDropdownOpen(false);
                  setVaultModal(true);
                }}
                style={{
                  padding: '9px 12px',
                  backgroundColor: 'var(--canvas)',
                  borderTop: '1px solid var(--neutral-1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: 'var(--primary)',
                  cursor: 'pointer',
                  transition: 'background-color 0.12s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(229, 50, 45, 0.04)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--canvas)';
                }}
              >
                <Database size={12} />
                <span>Open vault (V)</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center Search Console */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flex: '1',
          maxWidth: '660px',
          margin: '0 12px',
        }}
      >
        <div className={`header-search-box ${isSearchDisabled ? 'header-search-box-disabled' : ''}`}>
          <Search
            size={14}
            color={!isSearchDisabled ? 'var(--muted)' : 'var(--faint)'}
            style={{ marginRight: '8px', flexShrink: 0 }}
          />
          <input
            ref={inputRef}
            type="text"
            value={inputVal}
            disabled={isSearchDisabled}
            onChange={(e) => setInputVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={searchPlaceholder}
            title={searchPlaceholder}
            aria-label={searchPlaceholder}
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--ink)',
              fontSize: '13px',
              fontWeight: 500,
              width: '100%',
              fontFamily: 'var(--font-sans)',
              cursor: isSearchDisabled ? 'not-allowed' : 'text',
            }}
          />

          {/* Clear Search Action */}
          {!isSearchDisabled && Boolean(inputVal || searchQuery) && (
            <button
              type="button"
              onClick={handleClear}
              onMouseDown={(e) => e.preventDefault()}
              className="header-search-clear-btn"
              title="Clear search query (Esc)"
              aria-label="Clear search query"
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          )}

          {/* Search Scope Segmented Control: Active PDF vs All Vault PDFs */}
          <div
            ref={scopeGroupRef}
            style={{
              position: 'relative',
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-xs)',
              padding: '2px',
              border: '1px solid var(--neutral-1)',
              marginRight: '6px',
              flexShrink: 0,
              gap: '2px',
            }}
            role="group"
            aria-label="Search scope selection"
          >
            <SlidingPill
              containerRef={scopeGroupRef}
              activeKey={searchScope}
              borderRadius="var(--radius-xs)"
              style={{
                backgroundColor: 'var(--canvas)',
                borderColor: searchScope === 'ALL_VAULT' ? 'var(--danger-border)' : 'var(--neutral-1)',
              }}
            />
            <button
              type="button"
              data-sliding-active={searchScope === 'ACTIVE_DOC' ? 'true' : undefined}
              className="btn-press-soft"
              onClick={() => setSearchScope('ACTIVE_DOC')}
              style={{
                position: 'relative',
                zIndex: 1,
                height: '22px',
                padding: '0 7px',
                fontSize: '11px',
                fontWeight: searchScope === 'ACTIVE_DOC' ? 600 : 400,
                color: searchScope === 'ACTIVE_DOC' ? 'var(--ink)' : 'var(--muted)',
                backgroundColor: 'transparent',
                border: '1px solid transparent',
                borderRadius: 'var(--radius-xs)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                whiteSpace: 'nowrap',
              }}
              title="Search only the open PDF"
            >
              <FileText size={11} color={searchScope === 'ACTIVE_DOC' ? 'var(--primary)' : 'var(--muted)'} />
              <span>Active PDF</span>
            </button>

            <button
              type="button"
              data-sliding-active={searchScope === 'ALL_VAULT' ? 'true' : undefined}
              className="btn-press-soft"
              onClick={() => setSearchScope('ALL_VAULT')}
              style={{
                position: 'relative',
                zIndex: 1,
                height: '22px',
                padding: '0 8px',
                fontSize: '11px',
                fontWeight: searchScope === 'ALL_VAULT' ? 600 : 400,
                color: searchScope === 'ALL_VAULT' ? 'var(--primary)' : 'var(--muted)',
                backgroundColor: 'transparent',
                border: '1px solid transparent',
                borderRadius: 'var(--radius-xs)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                whiteSpace: 'nowrap',
              }}
              title={`Search all ${vaultDocuments.length || ''} PDFs in the vault`}
            >
              <Database size={11} color={searchScope === 'ALL_VAULT' ? 'var(--primary)' : 'var(--muted)'} />
              <span>All vault</span>
            </button>
          </div>

          <button
            type="submit"
            disabled={isSearchDisabled || !inputVal.trim()}
            className="header-search-btn"
            title={
              isSearchDisabled
                ? searchScope === 'ALL_VAULT'
                  ? 'No documents in vault to search'
                  : 'Load a master PDF to enable search'
                : !inputVal.trim()
                  ? 'Enter a search term'
                  : `Search ${searchScope === 'ALL_VAULT' ? 'all vault PDFs' : 'active PDF'} (Enter)`
            }
            style={{
              opacity: isSearchDisabled || !inputVal.trim() ? 0.45 : 1,
              cursor: isSearchDisabled || !inputVal.trim() ? 'not-allowed' : 'pointer',
              flexShrink: 0,
            }}
          >
            <span>Search</span>
            <ArrowRight size={12} />
          </button>
        </div>
      </form>

      {/* Right Telemetry: Unified Health Badge & Workstation Actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        {/* Unified Pipeline, Upload & Audit Health Telemetry */}
        <SpringWidth
          contentKey={
            isUploading
              ? 'uploading'
              : isBackgroundIndexing ||
                (document &&
                  (document.status === 'EXTRACTING' ||
                    document.status === 'INVENTORYING' ||
                    document.status === 'VALIDATING'))
                ? 'indexing'
                : document
                  ? document.indexing_bypassed
                    ? 'index-now'
                    : hasWarnings
                      ? 'warnings'
                      : 'indexed'
                  : 'awaiting'
          }
        >
          {isUploading ? (
            <div
              className="header-status-pill"
              style={{
                backgroundColor: '#FEF9E7',
                border: '1px solid #FCD34D',
                color: '#B45309',
              }}
              title="Upload and server processing in progress"
            >
              <Loader2 size={13} className="spin-slow" color="#D97706" />
              <span>{uploadStage || 'Uploading'}: {uploadProgress}%</span>
            </div>
          ) : (isBackgroundIndexing || (document && (document.status === 'EXTRACTING' || document.status === 'INVENTORYING' || document.status === 'VALIDATING'))) ? (
            <button
              type="button"
              onClick={() => setIndexingModal(true)}
              className="header-status-pill"
              style={{
                backgroundColor: '#FEF9E7',
                border: '1px solid #FCD34D',
                color: '#B45309',
              }}
              title="Click to view live extraction diagnostics and indexing progress"
            >
              <Loader2 size={13} className="spin-slow" color="#D97706" />
              <span>Indexing: {uploadProgress}%</span>
            </button>
          ) : document ? (
            document.indexing_bypassed ? (
              <button
                type="button"
                onClick={startIndexingForDocument}
                className="header-status-pill"
                style={{
                  backgroundColor: '#FEF9E7',
                  border: '1px solid #FCD34D',
                  color: '#B45309',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'background-color 150ms var(--ease-standard), border-color 150ms var(--ease-standard)',
                }}
                title="Document was opened in Quick Mode. Click 'Index Now' to run OCR and text extraction for full search."
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = '#FDE68A';
                  e.currentTarget.style.borderColor = '#F59E0B';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = '#FEF9E7';
                  e.currentTarget.style.borderColor = '#FCD34D';
                }}
              >
                <Zap size={13} color="#D97706" style={{ fill: '#FDE68A' }} />
                <span>Index Now</span>
              </button>
            ) : hasWarnings ? (
              <button
                type="button"
                onClick={() => setWarningDrawer(true)}
                className="header-status-pill"
                style={{
                  backgroundColor: '#FEF9E7',
                  border: '1px solid #FCD34D',
                  color: '#B45309',
                }}
                title="Click to view fail-closed coverage diagnostics and unindexed sheets"
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: '#D97706',
                    display: 'inline-block',
                  }}
                />
                <span>Coverage: {coveragePercent}% ({document.unindexed_pages?.length} Warn)</span>
                <ShieldAlert size={14} color="#D97706" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIndexingModal(true)}
                className="header-status-pill"
                style={{
                  backgroundColor: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  color: '#047857',
                }}
                title="100% Deterministic Coverage: Click to view sheet routing matrix"
              >
                <CheckCircle2 size={14} color="#059669" />
                <span>Indexed</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => setVaultModal(true)}
              className="header-status-pill header-status-pill-awaiting"
              title="Workstation standby: Click to open Vault Console to select or upload a master PDF"
            >
              <span className="header-status-dot" />
              <span>Awaiting PDF</span>
            </button>
          )}
        </SpringWidth>

        {/* Hairline Divider before primary actions */}
        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--neutral-1)', margin: '0 2px', flexShrink: 0 }} />

        {/* Vault Console Trigger Button */}
        <SpringWidth>
          <button
            type="button"
            onClick={() => setVaultModal(true)}
            className="header-btn header-btn-vault"
            title="Open vault (V)"
          >
            <Database size={13} color="var(--primary)" />
            <span>Vault</span>
            {vaultDocuments.length > 0 && (
              <span
                key={vaultDocuments.length}
                className="motion-icon-pop"
                style={{
                  fontSize: '11px',
                  fontWeight: 500,
                  fontFamily: 'var(--font-mono)',
                  padding: '2px 6px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--surface-alt)',
                  color: 'var(--muted)',
                  border: '1px solid var(--neutral-1)',
                  lineHeight: 1,
                  display: 'inline-block',
                }}
              >
                {vaultDocuments.length}
              </span>
            )}
          </button>
        </SpringWidth>

        {/* Guide / Tutorial Trigger Button */}
        <button
          type="button"
          onClick={() => setTutorialModal(true, 0)}
          className="header-btn header-btn-about"
          title="Open quick guide (?)"
        >
          <HelpCircle size={13} aria-hidden="true" />
          <span>Guide</span>
        </button>

        {/* About PDFpack Trigger Button */}
        <button
          type="button"
          onClick={() => setAboutModal(true)}
          className="header-btn header-btn-about"
          title="About PDFpack Workstation, Architecture & Creator"
        >
          <Info size={13} />
          <span>About</span>
        </button>

        {/* Lock Workstation / Sign Out Button */}
        <button
          type="button"
          onClick={async () => {
            const confirmed = await confirmDialog({
              title: 'Lock workstation?',
              message:
                'Your files and data will stay right here in your local session, Nothing will be deleted.',
              confirmLabel: 'Lock',
              variant: 'warning',
            });
            if (confirmed) {
              logoutWorkstation();
            }
          }}
          className="header-btn header-btn-lock"
          title="Lock Workstation: Clears active session and requires security passkey"
        >
          <Lock size={13} />
          <span>Lock</span>
        </button>
      </div>
    </header>
  );
};

