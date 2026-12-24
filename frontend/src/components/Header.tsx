'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Search,
  X,
  ShieldAlert,
  CheckCircle2,
  FileText,
  ArrowRight,
  Loader2,
  Trash2,
  ChevronDown,
  Check,
  FolderOpen,
  Database,
  Zap,
  MoreHorizontal,
} from 'lucide-react';
import { SlidingPill } from './SlidingIndicator';
import { confirmDialog } from './ConfirmModal';
import { subscribeSheetReturned } from './SheetFlightOverlay';
import { SpringWidth } from './SpringWidth';
import { HeaderMenu } from './HeaderMenu';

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
    setVaultModal,
    workpackSheets,
    vaultDocuments,
    loadDocumentById,
    refreshVaultDocuments,
    startIndexingForDocument,
  } = useWorkstationStore();

  const [inputVal, setInputVal] = useState(searchQuery);
  const [vaultDropdownOpen, setVaultDropdownOpen] = useState(false);
  const [docActionsOpen, setDocActionsOpen] = useState(false);
  const [vaultReturnedPulse, setVaultReturnedPulse] = useState(false);
  const vaultPulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeSheetReturned((_itemId, target) => {
      if (target !== 'vault') return;
      setVaultReturnedPulse(true);
      if (vaultPulseTimerRef.current) {
        window.clearTimeout(vaultPulseTimerRef.current);
      }
      vaultPulseTimerRef.current = window.setTimeout(() => {
        setVaultReturnedPulse(false);
      }, 650);
    });
    return () => {
      unsubscribe();
      if (vaultPulseTimerRef.current) {
        window.clearTimeout(vaultPulseTimerRef.current);
      }
    };
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const docActionsRef = useRef<HTMLDivElement>(null);
  const docActionsTriggerRef = useRef<HTMLButtonElement>(null);
  const docActionsMenuRef = useRef<HTMLDivElement>(null);
  const scopeGroupRef = useRef<HTMLDivElement>(null);

  // Sync input value when searchQuery changes externally
  useEffect(() => {
    setInputVal(searchQuery);
  }, [searchQuery]);

  // Refresh vault documents list on mount and when active document changes
  useEffect(() => {
    refreshVaultDocuments();
  }, [document?.document_id, isUploading, refreshVaultDocuments]);

  // Close document popovers when clicking outside or pressing Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setVaultDropdownOpen(false);
      }
      if (docActionsRef.current && !docActionsRef.current.contains(e.target as Node)) {
        setDocActionsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (docActionsOpen) {
        e.preventDefault();
        setDocActionsOpen(false);
        docActionsTriggerRef.current?.focus();
      } else if (vaultDropdownOpen) {
        e.preventDefault();
        setVaultDropdownOpen(false);
      }
    };
    window.document.addEventListener('mousedown', handleClickOutside);
    window.document.addEventListener('keydown', handleEscape);
    return () => {
      window.document.removeEventListener('mousedown', handleClickOutside);
      window.document.removeEventListener('keydown', handleEscape);
    };
  }, [docActionsOpen, vaultDropdownOpen]);

  // Move focus to the first item when document actions menu opens
  useEffect(() => {
    if (!docActionsOpen) return;
    const firstItem = docActionsMenuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)'
    );
    firstItem?.focus();
  }, [docActionsOpen]);

  const handleDocActionsMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      docActionsMenuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      ) || []
    );
    if (items.length === 0) return;

    const currentIndex = items.indexOf(window.document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = currentIndex >= 0 ? (currentIndex + 1) % items.length : 0;
      items[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev =
        currentIndex >= 0
          ? (currentIndex - 1 + items.length) % items.length
          : items.length - 1;
      items[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setDocActionsOpen(false);
    }
  };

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
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flexShrink: 0 }}>
        {/* Brand Group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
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
        </div>

        {/* Vertical Divider */}
        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

        {/* Master Document Identity Capsule & Vault Selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          <div style={{ position: 'relative', minWidth: 0 }} ref={dropdownRef}>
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
                <div
                  data-vault-drop="header-btn"
                  className={`header-doc-capsule${vaultReturnedPulse ? ' vault-btn-returned' : ''}`}
                >
                  {vaultDocuments.length > 1 ? (
                    <button
                      type="button"
                      className={`header-doc-switcher${vaultDropdownOpen ? ' header-doc-switcher--open' : ''}`}
                      onClick={() => {
                        setDocActionsOpen(false);
                        setVaultDropdownOpen(!vaultDropdownOpen);
                      }}
                      title={`${document.filename} — click to switch PDF (${vaultDocuments.length} in vault)`}
                      aria-expanded={vaultDropdownOpen}
                      aria-haspopup="menu"
                    >
                      <span className="header-doc-icon-tile" aria-hidden="true">
                        <FileText size={13} color="var(--primary)" />
                      </span>
                      <span className="header-doc-name">{document.filename}</span>
                      <ChevronDown
                        size={12}
                        className="header-doc-chevron"
                        aria-hidden="true"
                        style={{
                          transform: vaultDropdownOpen ? 'rotate(180deg)' : 'none',
                          transition: 'transform var(--dur-normal) var(--ease-spring-soft)',
                        }}
                      />
                    </button>
                  ) : (
                    <div className="header-doc-identity" title={document.filename}>
                      <span className="header-doc-icon-tile" aria-hidden="true">
                        <FileText size={13} color="var(--primary)" />
                      </span>
                      <span className="header-doc-name">{document.filename}</span>
                    </div>
                  )}

                  <div className="header-doc-divider" aria-hidden="true" />

                  {/* Overflow menu: isolates destructive Delete from everyday controls */}
                  <div className="header-doc-menu-wrapper" ref={docActionsRef}>
                    <button
                      ref={docActionsTriggerRef}
                      type="button"
                      className={`btn-press header-doc-menu-trigger${docActionsOpen ? ' header-doc-menu-trigger--open' : ''}`}
                      onClick={() => {
                        setVaultDropdownOpen(false);
                        setDocActionsOpen(!docActionsOpen);
                      }}
                      title="Document actions"
                      aria-label="Document actions"
                      aria-haspopup="menu"
                      aria-expanded={docActionsOpen}
                      aria-controls="header-doc-actions-menu"
                    >
                      <MoreHorizontal size={14} aria-hidden="true" />
                    </button>

                    {docActionsOpen && (
                      <div
                        id="header-doc-actions-menu"
                        ref={docActionsMenuRef}
                        role="menu"
                        aria-label="Document actions"
                        className="header-doc-menu-popover motion-dropdown-tl"
                        onKeyDown={handleDocActionsMenuKeyDown}
                      >
                        <div className="header-menu-list">
                          <button
                            type="button"
                            role="menuitem"
                            className="header-menu-item header-menu-item--danger"
                            onClick={async () => {
                              setDocActionsOpen(false);
                              const sheetsInPack = workpackSheets.filter(
                                (s) => s.documentId === document.document_id
                              ).length;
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
                          >
                            <span className="header-menu-item-main">
                              <Trash2 size={14} aria-hidden="true" />
                              <span>Delete from vault</span>
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : vaultDocuments.length > 0 ? (
              /* No active document loaded, but vault documents exist */
              <div
                data-vault-drop="header-btn"
                className={`header-doc-capsule${vaultReturnedPulse ? ' vault-btn-returned' : ''}`}
                onClick={() => setVaultDropdownOpen(!vaultDropdownOpen)}
                style={{
                  cursor: 'pointer',
                  backgroundColor: '#FAF9FB',
                  border: '1px solid var(--neutral-1)',
                }}
                title="Click to select a document from the vault"
              >
                <span className="header-doc-icon-tile" aria-hidden="true">
                  <FolderOpen size={13} color="var(--primary)" />
                </span>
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
                data-vault-drop="header-btn"
                className={`header-doc-placeholder${vaultReturnedPulse ? ' vault-btn-returned' : ''}`}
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

        {/* Standalone Close PDF button (outside document capsule) */}
        {document && (
          <button
            type="button"
            className="header-btn header-btn-close"
            onClick={() => {
              setVaultDropdownOpen(false);
              setDocActionsOpen(false);
              offloadActiveDocument(false);
            }}
            title="Close this PDF and keep it in your vault"
            aria-label={`Close ${document.filename}`}
          >
            <X size={13} strokeWidth={2.2} aria-hidden="true" />
            <span>Close PDF</span>
          </button>
        )}
      </div>
      </div>

      {/* Center Search Console */}
      <form
        onSubmit={handleSubmit}
        className="header-search-form"
        role="search"
      >
        <div className={`header-search-box ${isSearchDisabled ? 'header-search-box-disabled' : ''}`}>
          <Search
            size={15}
            strokeWidth={2}
            className="header-search-icon"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            value={inputVal}
            disabled={isSearchDisabled}
            onChange={(e) => setInputVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={searchPlaceholder}
            title={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="header-search-input"
            autoComplete="off"
            spellCheck={false}
          />

          {/* Clear Search Action */}
          {!isSearchDisabled && Boolean(inputVal || searchQuery) && (
            <button
              type="button"
              onClick={handleClear}
              onMouseDown={(e) => e.preventDefault()}
              className="header-search-clear-btn"
              title="Clear search (Esc)"
              aria-label="Clear search"
            >
              <X size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}

          <div className="header-search-divider" aria-hidden="true" />

          {/* Search Scope Segmented Control: Active PDF vs All vault */}
          <div
            ref={scopeGroupRef}
            className="header-search-scope"
            role="group"
            aria-label="Search scope"
          >
            <SlidingPill
              containerRef={scopeGroupRef}
              activeKey={searchScope}
              borderRadius="6px"
              className="header-search-scope-pill"
            />
            <button
              type="button"
              data-sliding-active={searchScope === 'ACTIVE_DOC' ? 'true' : undefined}
              aria-pressed={searchScope === 'ACTIVE_DOC'}
              className={`btn-press-soft header-search-scope-btn ${searchScope === 'ACTIVE_DOC' ? 'header-search-scope-btn--active' : ''}`}
              onClick={() => setSearchScope('ACTIVE_DOC')}
              title="Search only the open PDF"
            >
              <FileText
                size={12}
                color={searchScope === 'ACTIVE_DOC' ? 'var(--primary)' : 'currentColor'}
                aria-hidden="true"
              />
              <span>Active PDF</span>
            </button>

            <button
              type="button"
              data-sliding-active={searchScope === 'ALL_VAULT' ? 'true' : undefined}
              aria-pressed={searchScope === 'ALL_VAULT'}
              className={`btn-press-soft header-search-scope-btn ${searchScope === 'ALL_VAULT' ? 'header-search-scope-btn--vault-active' : ''}`}
              onClick={() => setSearchScope('ALL_VAULT')}
              title={`Search all ${vaultDocuments.length || ''} PDFs in the vault`}
            >
              <Database
                size={12}
                color={searchScope === 'ALL_VAULT' ? 'var(--primary)' : 'currentColor'}
                aria-hidden="true"
              />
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
                  ? 'No PDFs in vault to search'
                  : 'Open a PDF to search'
                : !inputVal.trim()
                  ? 'Enter a search term'
                  : `Search ${searchScope === 'ALL_VAULT' ? 'all vault PDFs' : 'active PDF'} (Enter)`
            }
          >
            <span>Search</span>
            <ArrowRight size={13} strokeWidth={2.2} aria-hidden="true" />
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

        {/* Circular Workstation Menu Trigger & Popover */}
        <HeaderMenu
          onOpen={() => {
            setVaultDropdownOpen(false);
            setDocActionsOpen(false);
          }}
        />
      </div>
    </header>
  );
};

