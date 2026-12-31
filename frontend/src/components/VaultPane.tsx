'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  X,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { downloadMasterPdfBlob } from '../lib/api';
import { MOTION_DUR, prefersReducedMotion } from '../lib/motion';
import { ConfirmModal } from './ConfirmModal';
import { RollingNumber } from './RollingNumber';
import { SlidingPill } from './SlidingIndicator';
import { DocumentMeta } from '../types';

type VaultTab = 'ALL' | 'INDEXED' | 'IN_PACK';

interface MenuState {
  docId: string;
  left: number;
  top?: number;
  bottom?: number;
  openUp: boolean;
  exiting: boolean;
}

const MENU_WIDTH = 224;
const MENU_EST_HEIGHT = 248;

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
    expandSidePane,
    refreshVaultDocuments,
    loadDocumentById,
    addAllSheetsToWorkPack,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      vaultDocuments: s.vaultDocuments,
      workpackSheets: s.workpackSheets,
      isVaultPaneCollapsed: s.isVaultPaneCollapsed,
      toggleVaultPane: s.toggleVaultPane,
      expandSidePane: s.expandSidePane,
      refreshVaultDocuments: s.refreshVaultDocuments,
      loadDocumentById: s.loadDocumentById,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      deleteVaultDocument: s.deleteVaultDocument,
      bulkDeleteVaultDocuments: s.bulkDeleteVaultDocuments,
    }))
  );

  const [filterText, setFilterText] = useState('');
  const [activeTab, setActiveTab] = useState<VaultTab>('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastSelectedCount, setLastSelectedCount] = useState(0);
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: string[]; label: string } | null>(null);

  const tabsContainerRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const menuExitTimerRef = useRef<number | null>(null);
  const activeMenuDocIdRef = useRef<string | null>(null);
  const restoreFocusDocIdRef = useRef<string | null>(null);

  if (selectedIds.size > 0 && selectedIds.size !== lastSelectedCount) {
    setLastSelectedCount(selectedIds.size);
  }

  useEffect(() => {
    if (!isVaultPaneCollapsed && vaultDocuments.length === 0) {
      refreshVaultDocuments();
    }
  }, [isVaultPaneCollapsed, vaultDocuments.length, refreshVaultDocuments]);

  const clearMenuTimer = useCallback(() => {
    if (menuExitTimerRef.current !== null) {
      window.clearTimeout(menuExitTimerRef.current);
      menuExitTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      clearMenuTimer();
      const docIdToFocus = restoreFocus ? activeMenuDocIdRef.current : null;
      activeMenuDocIdRef.current = null;
      restoreFocusDocIdRef.current = docIdToFocus;
      setMenuState((prev) => {
        if (!prev) return null;
        if (prefersReducedMotion()) {
          return null;
        }
        menuExitTimerRef.current = window.setTimeout(() => {
          setMenuState(null);
          menuExitTimerRef.current = null;
          const id = restoreFocusDocIdRef.current;
          restoreFocusDocIdRef.current = null;
          if (id) {
            requestAnimationFrame(() => triggerRefs.current.get(id)?.focus());
          }
        }, MOTION_DUR.exit);
        return { ...prev, exiting: true };
      });
      if (docIdToFocus) {
        triggerRefs.current.get(docIdToFocus)?.focus();
      }
    },
    [clearMenuTimer]
  );

  const openMenuForDoc = useCallback(
    (docId: string, triggerEl: HTMLButtonElement) => {
      clearMenuTimer();
      restoreFocusDocIdRef.current = null;
      const isSameOpen = menuState && menuState.docId === docId && !menuState.exiting;
      if (isSameOpen) {
        closeMenu(false);
        return;
      }
      activeMenuDocIdRef.current = docId;
      const rect = triggerEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < MENU_EST_HEIGHT && rect.top > MENU_EST_HEIGHT;
      const left = Math.max(8, Math.min(window.innerWidth - MENU_WIDTH - 8, rect.right - MENU_WIDTH));
      setMenuState({
        docId,
        left,
        top: openUp ? undefined : rect.bottom + 6,
        bottom: openUp ? window.innerHeight - rect.top + 6 : undefined,
        openUp,
        exiting: false,
      });
    },
    [clearMenuTimer, closeMenu, menuState]
  );

  useEffect(() => () => clearMenuTimer(), [clearMenuTimer]);

  useEffect(() => {
    if (!menuState || menuState.exiting) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      const trigger = triggerRefs.current.get(menuState.docId);
      if (trigger?.contains(target)) return;
      closeMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };
    const onScrollOrResize = () => closeMenu(false);

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onScrollOrResize);
    const listEl = listContainerRef.current;
    listEl?.addEventListener('scroll', onScrollOrResize, { passive: true });
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onScrollOrResize);
      listEl?.removeEventListener('scroll', onScrollOrResize);
    };
  }, [menuState, closeMenu]);

  // Close any open portaled menu if the Vault pane collapses
  useEffect(() => {
    if (isVaultPaneCollapsed) {
      closeMenu(false);
    }
  }, [isVaultPaneCollapsed, closeMenu]);

  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []
      );
      if (items.length === 0) return;
      const currentIdx = items.indexOf(window.document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[currentIdx >= 0 ? (currentIdx + 1) % items.length : 0]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[currentIdx >= 0 ? (currentIdx - 1 + items.length) % items.length : items.length - 1]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    },
    [closeMenu]
  );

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

  const handleOpenDocument = useCallback(
    (docId: string) => {
      expandSidePane('pages');
      loadDocumentById(docId);
    },
    [expandSidePane, loadDocumentById]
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

  const allFilteredSelected =
    filteredDocs.length > 0 && filteredDocs.every((d) => selectedIds.has(d.document_id));
  const someFilteredSelected =
    !allFilteredSelected && filteredDocs.some((d) => selectedIds.has(d.document_id));
  const isFiltered = filterText.trim().length > 0 || activeTab !== 'ALL';
  const displayedSelectedCount = selectedIds.size > 0 ? selectedIds.size : lastSelectedCount;

  const handleSelectAllFiltered = useCallback(() => {
    setSelectedIds((prev) => {
      if (filteredDocs.length > 0 && filteredDocs.every((d) => prev.has(d.document_id))) {
        return new Set();
      }
      return new Set(filteredDocs.map((d) => d.document_id));
    });
  }, [filteredDocs]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleAddDocToPack = useCallback(
    async (doc: DocumentMeta) => {
      closeMenu(false);
      if ((doc.total_pages || 0) <= 0) return;
      await addAllSheetsToWorkPack(doc.document_id);
    },
    [addAllSheetsToWorkPack, closeMenu]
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

  const activeMenuDoc = menuState
    ? vaultDocuments.find((d) => d.document_id === menuState.docId) ?? null
    : null;
  const activeMenuInPackCount = activeMenuDoc ? packPagesByDoc.get(activeMenuDoc.document_id) ?? 0 : 0;
  const activeMenuIsActive = Boolean(activeMenuDoc && document?.document_id === activeMenuDoc.document_id);

  return (
    <aside
      className={`side-pane side-pane--left${isVaultPaneCollapsed ? ' side-pane--collapsed' : ''}`}
      data-collapsed={isVaultPaneCollapsed ? 'true' : 'false'}
      aria-label="Vault"
      style={{
        width: isVaultPaneCollapsed ? '44px' : 'var(--side-pane-width)',
        minWidth: isVaultPaneCollapsed ? '44px' : 'var(--side-pane-width)',
        backgroundColor: isVaultPaneCollapsed ? 'var(--surface-alt)' : 'var(--surface)',
        borderRight: '1px solid var(--neutral-1)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'var(--font-sans)',
      }}
    >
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
          <PanelLeftOpen size={16} />
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            transform: 'rotate(180deg)',
            fontSize: '12px',
            fontWeight: 500,
            color: 'var(--ink)',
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
        style={{
          width: 'var(--side-pane-width)',
          minWidth: 'var(--side-pane-width)',
          flexShrink: 0,
        }}
      >
        {/* Header */}
        <div className="vault-pane-header">
          <div className="vault-pane-title-group">
            <FolderOpen size={15} color="var(--primary)" style={{ flexShrink: 0 }} aria-hidden="true" />
            <span className="vault-pane-title">Vault</span>
            <span className="vault-pane-count" aria-label={`${vaultDocuments.length} files in Vault`}>
              <RollingNumber value={vaultDocuments.length} ariaLive="off" />
            </span>
          </div>

          <div className="vault-pane-header-actions">
            <button
              type="button"
              onClick={handleRefresh}
              className="vault-header-btn"
              title="Refresh Vault list"
              aria-label="Refresh Vault list"
              disabled={isRefreshing}
            >
              <RefreshCw size={15} className={isRefreshing ? 'spin-slow' : ''} />
            </button>

            <button
              type="button"
              onClick={toggleVaultPane}
              className="pane-collapse-btn pane-collapse-btn--left"
              title="Collapse Vault panel"
              aria-label="Collapse Vault panel"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>
        </div>

        {/* Search Filter + Tabs */}
        <div className="vault-controls">
          <div className="vault-search-box">
            <Search size={13} className="vault-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="vault-search-input"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter files"
              aria-label="Filter Vault files"
            />
            {filterText && (
              <button
                type="button"
                className="vault-search-clear"
                onClick={() => setFilterText('')}
                title="Clear filter"
                aria-label="Clear filter"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div ref={tabsContainerRef} className="vault-tabs-track" role="tablist" aria-label="Filter Vault files by status">
            <SlidingPill
              containerRef={tabsContainerRef}
              activeKey={activeTab}
              variant="fast"
              borderRadius="var(--radius-xs)"
            />
            {(
              [
                { id: 'ALL', label: 'All', title: 'Show all files in Vault' },
                { id: 'INDEXED', label: 'Indexed', title: 'Show files ready for search' },
                { id: 'IN_PACK', label: 'In pack', title: 'Show files with sheets in WorkPack', ariaLabel: 'In WorkPack' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={'ariaLabel' in tab ? tab.ariaLabel : undefined}
                  title={tab.title}
                  data-sliding-active={active ? 'true' : undefined}
                  className="vault-tab-btn"
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Select-all strip aligned with card checkboxes */}
        {filteredDocs.length > 0 && (
          <div className="vault-list-meta-row">
            <button
              type="button"
              className="vault-select-all-btn"
              onClick={handleSelectAllFiltered}
              aria-pressed={allFilteredSelected}
            >
              <span
                className={`vault-meta-checkbox${allFilteredSelected ? ' vault-meta-checkbox--checked' : someFilteredSelected ? ' vault-meta-checkbox--partial' : ''}`}
                aria-hidden="true"
              >
                {allFilteredSelected ? (
                  <Check size={10} strokeWidth={2.75} />
                ) : someFilteredSelected ? (
                  <span className="vault-meta-checkbox-dash" />
                ) : null}
              </span>
              <span>{allFilteredSelected ? 'Deselect all' : 'Select all'}</span>
            </button>
            {isFiltered && (
              <span className="vault-list-meta-count">
                {filteredDocs.length} of {vaultDocuments.length}
              </span>
            )}
          </div>
        )}

        {/* Bulk Action Bar (two-row, smooth height/opacity reveal — zero wrap or squeeze) */}
        <div
          className="vault-bulk-bar-wrap"
          data-open={selectedIds.size > 0 ? 'true' : 'false'}
          aria-hidden={selectedIds.size === 0}
        >
          <div className="vault-bulk-bar-clip">
            <div className="vault-bulk-bar-inner">
              <div className="vault-bulk-bar-top">
                <span className="vault-bulk-count">
                  {displayedSelectedCount} selected
                </span>
                <button
                  type="button"
                  className="vault-bulk-clear-btn"
                  onClick={handleClearSelection}
                  title="Clear selection"
                  aria-label="Clear selection"
                  tabIndex={selectedIds.size > 0 ? 0 : -1}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="vault-bulk-bar-actions">
                <button
                  type="button"
                  className="vault-bulk-btn vault-bulk-btn--primary"
                  onClick={handleBulkAddToPack}
                  tabIndex={selectedIds.size > 0 ? 0 : -1}
                >
                  <FilePlus size={13} aria-hidden="true" />
                  <span>Add to WorkPack</span>
                </button>
                <button
                  type="button"
                  className="vault-bulk-btn vault-bulk-btn--danger"
                  tabIndex={selectedIds.size > 0 ? 0 : -1}
                  onClick={() =>
                    setConfirmDelete({
                      ids: Array.from(selectedIds),
                      label: `${selectedIds.size} selected ${selectedIds.size === 1 ? 'file' : 'files'}`,
                    })
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* File List */}
        <div
          ref={listContainerRef}
          className="vault-list"
        >
          {filteredDocs.length === 0 ? (
            <div
              className="motion-handoff-in"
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
                  ? 'No PDFs in Vault yet. Use Upload PDF in the top bar.'
                  : 'No files match this filter.'}
              </span>
            </div>
          ) : (
            filteredDocs.map((doc, idx) => {
              const isActive = document?.document_id === doc.document_id;
              const isSelected = selectedIds.has(doc.document_id);
              const menuOpen = Boolean(menuState && menuState.docId === doc.document_id && !menuState.exiting);
              const revIdx = Math.max(0, Math.min(8, filteredDocs.length - 1 - idx));

              return (
                <div
                  key={doc.document_id}
                  className="pane-card-slot"
                  style={
                    {
                      '--card-i': Math.min(idx, 6),
                      '--card-rev-i': revIdx,
                    } as React.CSSProperties
                  }
                >
                  <div
                    className={`pane-card-item vault-doc-card${isActive ? ' pane-card-item--active' : ''}`}
                    data-selected={isActive ? 'true' : undefined}
                  >
                    <button
                      type="button"
                      className="vault-doc-checkbox"
                      onClick={() => toggleSelect(doc.document_id)}
                      aria-label={`Select ${doc.filename}`}
                      aria-pressed={isSelected}
                    >
                      {isSelected && <Check size={10} strokeWidth={3} />}
                    </button>

                    <button
                      type="button"
                      className="vault-doc-open-btn"
                      onClick={() => handleOpenDocument(doc.document_id)}
                      title={`Open ${doc.filename}`}
                    >
                      <div
                        className="vault-doc-title"
                        data-active={isActive ? 'true' : undefined}
                      >
                        {doc.filename}
                      </div>
                      <div className="vault-doc-meta">
                        {doc.total_pages} {doc.total_pages === 1 ? 'sheet' : 'sheets'}
                      </div>
                    </button>

                    <button
                      ref={(el) => {
                        if (el) triggerRefs.current.set(doc.document_id, el);
                        else triggerRefs.current.delete(doc.document_id);
                      }}
                      type="button"
                      className="vault-action-trigger"
                      onClick={(e) => openMenuForDoc(doc.document_id, e.currentTarget)}
                      title="More actions"
                      aria-label={`Actions for ${doc.filename}`}
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                    >
                      <MoreVertical size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Portaled Row Action Menu — never clips inside scrollable list, smooth enter & exit */}
      {menuState &&
        activeMenuDoc &&
        typeof window !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${activeMenuDoc.filename}`}
            className={`vault-action-menu${menuState.openUp ? ' vault-action-menu--up' : ''}${menuState.exiting ? ' vault-action-menu--exiting' : ''}`}
            onKeyDown={handleMenuKeyDown}
            style={{
              left: `${menuState.left}px`,
              top: menuState.top !== undefined ? `${menuState.top}px` : undefined,
              bottom: menuState.bottom !== undefined ? `${menuState.bottom}px` : undefined,
            }}
          >
            <div
              style={{
                padding: '6px 8px',
                fontSize: '10.5px',
                color: 'var(--muted)',
                borderBottom: '1px solid var(--neutral-1)',
                marginBottom: '4px',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '4px 6px',
                lineHeight: 1.35,
              }}
            >
              <span>{formatBytes(activeMenuDoc.file_size_bytes)}</span>
              <span>•</span>
              <span>
                {activeMenuDoc.total_pages} {activeMenuDoc.total_pages === 1 ? 'sheet' : 'sheets'}
              </span>
              {activeMenuDoc.status && (
                <>
                  <span>•</span>
                  <span>
                    {activeMenuDoc.status === 'READY_FOR_SEARCH'
                      ? 'Ready'
                      : activeMenuDoc.status === 'PARTIAL_WARNING'
                        ? 'Partial'
                        : activeMenuDoc.status === 'FAILED'
                          ? 'Failed'
                          : 'Indexing'}
                  </span>
                </>
              )}
              {activeMenuIsActive && (
                <>
                  <span>•</span>
                  <span style={{ fontWeight: 600, color: 'var(--primary)' }}>Active</span>
                </>
              )}
              {activeMenuInPackCount > 0 && (
                <>
                  <span>•</span>
                  <span style={{ fontWeight: 600, color: 'var(--success-text)' }}>
                    {activeMenuInPackCount} in WorkPack
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              role="menuitem"
              className="vault-action-item"
              onClick={() => {
                closeMenu(false);
                handleOpenDocument(activeMenuDoc.document_id);
              }}
            >
              <ExternalLink size={13} />
              <span>Open in viewer</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="vault-action-item"
              onClick={() => handleAddDocToPack(activeMenuDoc)}
            >
              <FilePlus size={13} />
              <span>Add all sheets to WorkPack</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="vault-action-item"
              onClick={async () => {
                closeMenu(false);
                await navigator.clipboard.writeText(activeMenuDoc.document_id);
              }}
            >
              <Copy size={13} />
              <span>Copy Document ID</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="vault-action-item"
              onClick={async () => {
                closeMenu(false);
                try {
                  await downloadMasterPdfBlob(activeMenuDoc.document_id, activeMenuDoc.filename);
                } catch {
                  // Error toast handled by download helper / browser
                }
              }}
            >
              <Download size={13} />
              <span>Download original PDF</span>
            </button>

            <div className="vault-action-divider" />

            <button
              type="button"
              role="menuitem"
              className="vault-action-item vault-action-item--danger"
              onClick={() => {
                const target = activeMenuDoc;
                closeMenu(false);
                setConfirmDelete({ ids: [target.document_id], label: target.filename });
              }}
            >
              <Trash2 size={13} />
              <span>Delete from Vault</span>
            </button>
          </div>,
          window.document.body
        )}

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
