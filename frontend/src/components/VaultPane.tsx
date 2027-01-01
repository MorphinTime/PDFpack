'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import {
  Check,
  ChevronRight,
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
import {
  countMatchedDocs,
  getDocHitCount,
  resolveVaultSearchHitCounts,
  sumDocHitCounts,
} from '../lib/vaultSearchHits';
import { downloadMasterPdfBlob } from '../lib/api';
import { MOTION_DUR, prefersReducedMotion } from '../lib/motion';
import { ConfirmModal } from './ConfirmModal';
import { RollingNumber } from './RollingNumber';
import { SlidingPill } from './SlidingIndicator';
import { Checkbox } from './ui/Checkbox';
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
    isVaultLoading,
    hasLoadedVault,
    workpackSheets,
    isVaultPaneCollapsed,
    toggleVaultPane,
    expandSidePane,
    refreshVaultDocuments,
    loadDocumentById,
    addAllSheetsToWorkPack,
    removeAllSheetsFromWorkPack,
    addMultipleDocsToWorkPack,
    removeMultipleDocsFromWorkPack,
    clearWorkpack,
    deleteVaultDocument,
    bulkDeleteVaultDocuments,
    highlightedVaultDocId,
    searchScope,
    lastSearchQuery,
    isSearching,
    searchResponse,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      vaultDocuments: s.vaultDocuments,
      isVaultLoading: s.isVaultLoading,
      hasLoadedVault: s.hasLoadedVault,
      workpackSheets: s.workpackSheets,
      isVaultPaneCollapsed: s.isVaultPaneCollapsed,
      toggleVaultPane: s.toggleVaultPane,
      expandSidePane: s.expandSidePane,
      refreshVaultDocuments: s.refreshVaultDocuments,
      loadDocumentById: s.loadDocumentById,
      addAllSheetsToWorkPack: s.addAllSheetsToWorkPack,
      removeAllSheetsFromWorkPack: s.removeAllSheetsFromWorkPack,
      addMultipleDocsToWorkPack: s.addMultipleDocsToWorkPack,
      removeMultipleDocsFromWorkPack: s.removeMultipleDocsFromWorkPack,
      clearWorkpack: s.clearWorkpack,
      deleteVaultDocument: s.deleteVaultDocument,
      bulkDeleteVaultDocuments: s.bulkDeleteVaultDocuments,
      highlightedVaultDocId: s.highlightedVaultDocId,
      searchScope: s.searchScope,
      lastSearchQuery: s.lastSearchQuery,
      isSearching: s.isSearching,
      searchResponse: s.searchResponse,
    }))
  );

  const [filterText, setFilterText] = useState('');
  const [activeTab, setActiveTab] = useState<VaultTab>('ALL');
  const [lastBulkSummary, setLastBulkSummary] = useState<{ label: string; ariaLabel: string; hasPartial: boolean }>({
    label: '',
    ariaLabel: '',
    hasPartial: false,
  });
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{
    ids: string[];
    title?: string;
    message?: string;
    label: string;
    detail?: string;
  } | null>(null);
  const [collapsedDupGroups, setCollapsedDupGroups] = useState<Record<string, boolean>>({});
  const toggleDupGroup = useCallback((sha: string) => {
    setCollapsedDupGroups((prev) => ({ ...prev, [sha]: !prev[sha] }));
  }, []);

  const tabsContainerRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const menuExitTimerRef = useRef<number | null>(null);
  const activeMenuDocIdRef = useRef<string | null>(null);
  const restoreFocusDocIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isVaultPaneCollapsed && !hasLoadedVault && !isVaultLoading) {
      refreshVaultDocuments();
    }
  }, [isVaultPaneCollapsed, hasLoadedVault, isVaultLoading, refreshVaultDocuments]);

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
    const pagesByDoc = new Map<string, Set<number>>();
    for (const s of workpackSheets) {
      const key = normalizeDocId(s.documentId);
      if (!key) continue;
      let set = pagesByDoc.get(key);
      if (!set) {
        set = new Set<number>();
        pagesByDoc.set(key, set);
      }
      set.add(s.pageNumber);
    }
    const counts = new Map<string, number>();
    for (const [key, set] of pagesByDoc) {
      counts.set(key, set.size);
    }
    return counts;
  }, [workpackSheets]);

  const filteredDocs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return vaultDocuments.filter((doc) => {
      if (activeTab === 'INDEXED' && doc.status !== 'READY_FOR_SEARCH') return false;
      if (activeTab === 'IN_PACK' && !packPagesByDoc.has(normalizeDocId(doc.document_id))) {
        return false;
      }
      if (q && !doc.filename.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [vaultDocuments, filterText, activeTab, packPagesByDoc]);

  const filteredSelection = useMemo(
    () => deriveGroupSelectionState(workpackSheets, filteredDocs),
    [workpackSheets, filteredDocs]
  );

  const vaultGrouping = useMemo(
    () => groupVaultDocumentsBySha(filteredDocs),
    [filteredDocs]
  );

  const fullCountsBySha = useMemo(
    () => groupVaultDocumentsBySha(vaultDocuments).countsBySha,
    [vaultDocuments]
  );

  const vaultHitSummary = useMemo(
    () =>
      resolveVaultSearchHitCounts({
        searchScope,
        lastSearchQuery,
        isSearching,
        searchResponse,
      }),
    [searchScope, lastSearchQuery, isSearching, searchResponse]
  );

  const matchedDocsInList = useMemo(
    () =>
      vaultHitSummary.isActive
        ? countMatchedDocs(filteredDocs, vaultHitSummary.countsByDocId)
        : 0,
    [vaultHitSummary, filteredDocs]
  );

  const highlightedSha = useMemo(() => {
    if (!highlightedVaultDocId) return null;
    const normId = normalizeDocId(highlightedVaultDocId);
    const targetDoc = vaultDocuments.find((d) => normalizeDocId(d.document_id) === normId);
    return targetDoc?.sha256 ? normalizeSha256(targetDoc.sha256) : null;
  }, [highlightedVaultDocId, vaultDocuments]);

  // Scroll highlighted document into view when triggered by "Open existing"
  useEffect(() => {
    if (isVaultPaneCollapsed || !highlightedVaultDocId) return;
    const raf = requestAnimationFrame(() => {
      const el = listContainerRef.current?.querySelector<HTMLElement>(
        `[data-vault-doc-id="${CSS.escape(highlightedVaultDocId)}"]`
      );
      el?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [isVaultPaneCollapsed, highlightedVaultDocId, vaultDocuments]);

  const globalSelection = useMemo(
    () => deriveAllVaultSelectionState(workpackSheets, vaultDocuments, document),
    [workpackSheets, vaultDocuments, document]
  );

  const selectedDocCount = globalSelection.selectedDocIds.length;
  const hasPartialSelection = globalSelection.partiallySelectedDocIds.length > 0;
  const liveBulkLabel = hasPartialSelection
    ? `${selectedDocCount} · ${globalSelection.selectedSheetCount}/${globalSelection.totalSheetCount}`
    : `${selectedDocCount} ${selectedDocCount === 1 ? 'file' : 'files'} · ${globalSelection.selectedSheetCount}p`;
  const liveBulkAriaLabel = hasPartialSelection
    ? `${selectedDocCount} ${selectedDocCount === 1 ? 'file' : 'files'} selected (${globalSelection.selectedSheetCount} of ${globalSelection.totalSheetCount} sheets in WorkPack)`
    : `${selectedDocCount} ${selectedDocCount === 1 ? 'file' : 'files'} selected (${globalSelection.selectedSheetCount} ${globalSelection.selectedSheetCount === 1 ? 'sheet' : 'sheets'} in WorkPack)`;

  if (
    selectedDocCount > 0 &&
    (lastBulkSummary.label !== liveBulkLabel ||
      lastBulkSummary.ariaLabel !== liveBulkAriaLabel ||
      lastBulkSummary.hasPartial !== hasPartialSelection)
  ) {
    setLastBulkSummary({
      label: liveBulkLabel,
      ariaLabel: liveBulkAriaLabel,
      hasPartial: hasPartialSelection,
    });
  }

  const displayedBulkLabel = selectedDocCount > 0 ? liveBulkLabel : lastBulkSummary.label;
  const displayedBulkAriaLabel = selectedDocCount > 0 ? liveBulkAriaLabel : lastBulkSummary.ariaLabel;
  const displayedHasPartial = selectedDocCount > 0 ? hasPartialSelection : lastBulkSummary.hasPartial;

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

  const handleToggleDocSelection = useCallback(
    async (doc: DocumentMeta) => {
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

  const handleToggleSelectAllVisible = useCallback(async () => {
    if (filteredDocs.length === 0) return;
    const visibleIds = filteredDocs.map((d) => d.document_id);
    if (filteredSelection.state === 'checked') {
      removeMultipleDocsFromWorkPack(visibleIds);
    } else {
      const selectableIds = filteredDocs
        .filter((d) => d.total_pages > 0)
        .map((d) => d.document_id);
      if (selectableIds.length > 0) {
        await addMultipleDocsToWorkPack(selectableIds);
      }
    }
  }, [
    filteredDocs,
    filteredSelection.state,
    addMultipleDocsToWorkPack,
    removeMultipleDocsFromWorkPack,
  ]);

  const handleClearSelection = useCallback(() => {
    clearWorkpack();
  }, [clearWorkpack]);

  const handleAddDocToPack = useCallback(
    async (doc: DocumentMeta) => {
      closeMenu(false);
      if ((doc.total_pages || 0) <= 0) return;
      await addAllSheetsToWorkPack(doc.document_id);
    },
    [addAllSheetsToWorkPack, closeMenu]
  );

  const handleRemoveDocFromPack = useCallback(
    (doc: DocumentMeta) => {
      closeMenu(false);
      removeAllSheetsFromWorkPack(doc.document_id);
    },
    [removeAllSheetsFromWorkPack, closeMenu]
  );

  const handleBulkAddRemainingToPack = useCallback(async () => {
    if (globalSelection.partiallySelectedDocIds.length === 0) return;
    await addMultipleDocsToWorkPack(globalSelection.partiallySelectedDocIds);
  }, [globalSelection.partiallySelectedDocIds, addMultipleDocsToWorkPack]);

  const handleConfirmDelete = useCallback(async () => {
    if (!confirmDelete) return;
    const { ids } = confirmDelete;
    setConfirmDelete(null);
    if (ids.length === 1) {
      await deleteVaultDocument(ids[0]);
    } else if (ids.length > 1) {
      await bulkDeleteVaultDocuments(ids);
    }
  }, [confirmDelete, deleteVaultDocument, bulkDeleteVaultDocuments]);

  const activeMenuDoc = menuState
    ? vaultDocuments.find((d) => normalizeDocId(d.document_id) === normalizeDocId(menuState.docId)) ??
      null
    : null;
  const activeMenuSelection = activeMenuDoc
    ? deriveDocumentSelectionState(
        workpackSheets,
        activeMenuDoc.document_id,
        activeMenuDoc.total_pages
      )
    : null;
  const activeMenuInPackCount = activeMenuSelection?.selectedCount ?? 0;
  const activeMenuIsActive = Boolean(
    activeMenuDoc && normalizeDocId(document?.document_id) === normalizeDocId(activeMenuDoc.document_id)
  );

  const showVaultSkeleton = !hasLoadedVault || (isVaultLoading && vaultDocuments.length === 0);

  return (
    <aside
      className={`side-pane side-pane--left${isVaultPaneCollapsed ? ' side-pane--collapsed' : ''}`}
      data-collapsed={isVaultPaneCollapsed ? 'true' : 'false'}
      aria-label="Vault"
      style={{
        width: isVaultPaneCollapsed ? '44px' : 'var(--side-pane-width)',
        minWidth: isVaultPaneCollapsed ? '44px' : 'var(--side-pane-width)',
        maxWidth: isVaultPaneCollapsed ? '44px' : 'var(--side-pane-width)',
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
          <PanelLeftOpen size={16} aria-hidden="true"/>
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
        {!showVaultSkeleton && vaultDocuments.length > 0 && (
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
          maxWidth: 'var(--side-pane-width)',
          flexShrink: 0,
        }}
      >
        {/* Header */}
        <div className="vault-pane-header">
          <div className="vault-pane-title-group">
            <FolderOpen size={15} color="var(--primary)" style={{ flexShrink: 0 }} aria-hidden="true" />
            <span className="vault-pane-title">Vault</span>
            {showVaultSkeleton ? (
              <span
                className="ui-skeleton vault-pane-count-skeleton"
                role="status"
                aria-busy="true"
                aria-label="Loading Vault count"
              />
            ) : (
              <span className="vault-pane-count" aria-label={`${vaultDocuments.length} files in Vault`}>
                <RollingNumber value={vaultDocuments.length} ariaLive="off" />
              </span>
            )}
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
              <RefreshCw size={16} className={isRefreshing ? 'spin-slow' : ''} />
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
            <Search size={14} className="vault-search-icon" aria-hidden="true" />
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
                <X size={14} />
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

        {/* Select-All Meta Row (derived from WorkPack selection) */}
        {!showVaultSkeleton && filteredDocs.length > 0 && (
          <div className="vault-list-meta-row">
            <Checkbox
              compact
              checked={filteredSelection.state === 'checked'}
              indeterminate={filteredSelection.state === 'indeterminate'}
              onChange={handleToggleSelectAllVisible}
              label="Select all"
            />
            <span
              className={`vault-list-meta-count${vaultHitSummary.isActive && matchedDocsInList > 0 ? ' vault-list-meta-matched' : ''}`}
              title={
                vaultHitSummary.isActive
                  ? `${matchedDocsInList} of ${filteredDocs.length} ${filteredDocs.length === 1 ? 'file' : 'files'} have matches`
                  : undefined
              }
              aria-label={
                vaultHitSummary.isActive
                  ? `${matchedDocsInList} of ${filteredDocs.length} files matched`
                  : undefined
              }
            >
              {vaultHitSummary.isActive ? (
                <>
                  {matchedDocsInList}/{filteredDocs.length} matched
                </>
              ) : filteredSelection.selectedSheetCount > 0 ? (
                <>
                  {filteredSelection.selectedSheetCount}/{filteredSelection.totalSheetCount}p
                </>
              ) : (
                <>
                  {filteredDocs.length} {filteredDocs.length === 1 ? 'file' : 'files'}
                </>
              )}
            </span>
          </div>
        )}

        {/* Bulk Action Bar (derived from single source of truth; single row nowrap) */}
        <div
          className="vault-bulk-bar-wrap"
          data-open={selectedDocCount > 0 ? 'true' : 'false'}
          aria-hidden={selectedDocCount === 0}
        >
          <div className="vault-bulk-bar-clip">
            <div className="vault-bulk-bar-inner">
              <span
                className="vault-bulk-count"
                title={displayedBulkAriaLabel}
                aria-label={displayedBulkAriaLabel}
              >
                {displayedBulkLabel}
              </span>
              <div className="vault-bulk-bar-actions">
                {displayedHasPartial && (
                  <button
                    type="button"
                    className="vault-bulk-btn vault-bulk-btn--primary"
                    onClick={handleBulkAddRemainingToPack}
                    title="Add remaining sheets from selected files to WorkPack"
                    aria-label="Add remaining sheets to WorkPack"
                    tabIndex={selectedDocCount > 0 ? 0 : -1}
                  >
                    <FilePlus size={14} aria-hidden="true" />
                    <span>All</span>
                  </button>
                )}
                <button
                  type="button"
                  className="vault-bulk-btn vault-bulk-btn--danger"
                  title="Delete selected files"
                  aria-label="Delete selected files"
                  tabIndex={selectedDocCount > 0 ? 0 : -1}
                  onClick={() => {
                    const copy = buildBulkDeleteConfirmCopy(
                      globalSelection.selectedDocIds,
                      vaultDocuments,
                      globalSelection.selectedSheetCount
                    );
                    setConfirmDelete({
                      ids: globalSelection.selectedDocIds,
                      title: copy.title,
                      message: copy.message,
                      label: `${selectedDocCount} selected ${selectedDocCount === 1 ? 'file' : 'files'}`,
                      detail: copy.detail,
                    });
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="vault-bulk-clear-btn"
                  onClick={handleClearSelection}
                  title="Clear selection"
                  aria-label="Clear selection"
                  tabIndex={selectedDocCount > 0 ? 0 : -1}
                >
                  <X size={14} aria-hidden="true" />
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
          {showVaultSkeleton ? (
            <div
              className="vault-skeleton-list"
              role="status"
              aria-busy="true"
              aria-label="Loading Vault files"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="vault-skeleton-card" aria-hidden="true">
                  <div className="ui-skeleton vault-skeleton-checkbox" />
                  <div className="vault-skeleton-body">
                    <div
                      className="ui-skeleton vault-skeleton-title"
                      style={{ width: idx % 2 === 0 ? '78%' : '62%' }}
                    />
                    <div className="ui-skeleton vault-skeleton-meta" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredDocs.length === 0 ? (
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
            vaultGrouping.entries.map((entry, entryIdx) => {
              const renderDocCard = (
                doc: DocumentMeta,
                idx: number,
                options?: { inCluster?: boolean; copyIndex?: number; clusterCount?: number }
              ) => {
                const isActive =
                  normalizeDocId(document?.document_id) === normalizeDocId(doc.document_id);
                const isHighlighted =
                  Boolean(highlightedVaultDocId) &&
                  normalizeDocId(highlightedVaultDocId) === normalizeDocId(doc.document_id);
                const docSelection = deriveDocumentSelectionState(
                  workpackSheets,
                  doc.document_id,
                  doc.total_pages
                );
                const isDocChecked = docSelection.state === 'checked';
                const isDocMixed = docSelection.state === 'indeterminate';
                const menuOpen = Boolean(
                  menuState &&
                    normalizeDocId(menuState.docId) === normalizeDocId(doc.document_id) &&
                    !menuState.exiting
                );
                const revIdx = Math.max(0, Math.min(8, filteredDocs.length - 1 - idx));
                const sheetMetaLabel =
                  docSelection.selectedCount > 0
                    ? docSelection.totalPages > 0
                      ? `${docSelection.selectedCount}/${docSelection.totalPages} in pack`
                      : `${docSelection.selectedCount} in pack`
                    : `${doc.total_pages} ${doc.total_pages === 1 ? 'sheet' : 'sheets'}`;
                const dateShort = formatVaultDate(doc.created_at);
                const shaNorm = normalizeSha256(doc.sha256);
                const totalDupCount = Math.max(
                  doc.duplicate_count ?? 1,
                  shaNorm ? (fullCountsBySha.get(shaNorm) ?? 1) : 1
                );
                const showSplitDupBadge = !options?.inCluster && (doc.is_duplicate || totalDupCount > 1);
                const docHitCount = vaultHitSummary.isActive
                  ? getDocHitCount(vaultHitSummary.countsByDocId, doc.document_id)
                  : 0;

                return (
                  <div
                    key={doc.document_id}
                    data-vault-doc-id={doc.document_id}
                    className={`pane-card-slot${options?.inCluster ? ' vault-dup-cluster-slot' : ''}`}
                    style={
                      {
                        '--card-i': Math.min(idx, 6),
                        '--card-rev-i': revIdx,
                      } as React.CSSProperties
                    }
                  >
                    <div
                      className={`pane-card-item vault-doc-card${isActive ? ' pane-card-item--active' : ''}${options?.inCluster ? ' vault-doc-card--dup' : ''}${isHighlighted ? ' vault-doc-card--highlighted' : ''}`}
                      data-selected={isActive ? 'true' : undefined}
                      data-pack-state={docSelection.state !== 'unchecked' ? docSelection.state : undefined}
                      data-duplicate={options?.inCluster ? 'true' : undefined}
                    >
                      <Checkbox
                        checked={isDocChecked}
                        indeterminate={isDocMixed}
                        disabled={doc.total_pages <= 0 && docSelection.selectedCount === 0}
                        onChange={() => void handleToggleDocSelection(doc)}
                        ariaLabel={`Select ${doc.filename}`}
                      />

                      <button
                        type="button"
                        className="vault-doc-open-btn"
                        onClick={() => handleOpenDocument(doc.document_id)}
                        title={`Open ${doc.filename}`}
                      >
                        <div className="vault-doc-title-row">
                          <span
                            className="vault-doc-title"
                            data-active={isActive ? 'true' : undefined}
                          >
                            {doc.filename}
                          </span>
                          {options?.inCluster && options.copyIndex !== undefined && options.clusterCount !== undefined && (
                            <span
                              className="vault-dup-badge"
                              title={`Identical file (${options.copyIndex + 1} of ${options.clusterCount})`}
                            >
                              {options.copyIndex + 1}/{options.clusterCount}
                            </span>
                          )}
                          {showSplitDupBadge && (
                            <span
                              className="vault-dup-badge"
                              title={`${totalDupCount} identical copies exist in your vault (some hidden by current filter)`}
                            >
                              ×{totalDupCount}
                            </span>
                          )}
                          {docHitCount > 0 && (
                            <span
                              className="vault-hit-badge"
                              title={`${docHitCount} ${docHitCount === 1 ? 'match' : 'matches'} in this file`}
                              aria-label={`${docHitCount} ${docHitCount === 1 ? 'match' : 'matches'}`}
                            >
                              {docHitCount}
                            </span>
                          )}
                        </div>
                        <div
                          className={`vault-doc-meta${docSelection.selectedCount > 0 ? ' vault-doc-meta-selected' : ''}`}
                        >
                          {sheetMetaLabel}
                          {doc.file_size_bytes ? ` · ${formatBytes(doc.file_size_bytes)}` : ''}
                          {options?.inCluster && dateShort ? ` · ${dateShort}` : ''}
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
              };

              if (entry.kind === 'single') {
                return renderDocCard(entry.doc, entryIdx);
              }

              const isCollapsed =
                highlightedSha === entry.sha256
                  ? false
                  : Boolean(collapsedDupGroups[entry.sha256]);
              const clusterSha = shortSha256(entry.sha256);
              const clusterHitTotal = vaultHitSummary.isActive
                ? sumDocHitCounts(entry.docs, vaultHitSummary.countsByDocId)
                : 0;
              return (
                <div
                  key={`pane-dup-${entry.sha256}`}
                  className="vault-dup-cluster"
                  data-collapsed={isCollapsed ? 'true' : 'false'}
                >
                  <button
                    type="button"
                    className="vault-dup-cluster-header"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleDupGroup(entry.sha256)}
                  >
                    <ChevronRight
                      size={14}
                      className={`vault-dup-cluster-chevron${isCollapsed ? '' : ' vault-dup-cluster-chevron--open'}`}
                      aria-hidden="true"
                    />
                    <span className="vault-dup-badge vault-dup-badge--strong">
                      {entry.count} copies
                    </span>
                    <span className="vault-dup-cluster-meta">
                      {clusterSha ?? 'Identical content'}
                    </span>
                    {isCollapsed && clusterHitTotal > 0 && (
                      <span
                        className="vault-hit-badge"
                        title={`${clusterHitTotal} total ${clusterHitTotal === 1 ? 'match' : 'matches'} across ${entry.count} copies`}
                        aria-label={`${clusterHitTotal} total ${clusterHitTotal === 1 ? 'match' : 'matches'}`}
                      >
                        {clusterHitTotal}
                      </span>
                    )}
                  </button>
                  <div className="vault-dup-cluster-body" data-collapsed={isCollapsed ? 'true' : 'false'}>
                    <div className="vault-dup-cluster-body-inner">
                      {entry.docs.map((doc, copyIndex) =>
                        renderDocCard(doc, entryIdx + copyIndex, {
                          inCluster: true,
                          copyIndex,
                          clusterCount: entry.count,
                        })
                      )}
                    </div>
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
              <ExternalLink size={16} aria-hidden="true"/>
              <span>Open in viewer</span>
            </button>

            {activeMenuSelection?.state === 'checked' ? (
              <button
                type="button"
                role="menuitem"
                className="vault-action-item"
                onClick={() => handleRemoveDocFromPack(activeMenuDoc)}
              >
                <Check size={16} aria-hidden="true"/>
                <span>Remove all sheets from WorkPack</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                className="vault-action-item"
                onClick={() => handleAddDocToPack(activeMenuDoc)}
              >
                <FilePlus size={16} aria-hidden="true"/>
                <span>
                  {activeMenuSelection?.state === 'indeterminate'
                    ? 'Add remaining sheets to WorkPack'
                    : 'Add all sheets to WorkPack'}
                </span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              className="vault-action-item"
              onClick={async () => {
                closeMenu(false);
                await navigator.clipboard.writeText(activeMenuDoc.document_id);
              }}
            >
              <Copy size={16} aria-hidden="true"/>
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
              <Download size={16} aria-hidden="true"/>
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
                const sheetsInPack = deriveDocumentSelectionState(
                  workpackSheets,
                  target.document_id,
                  target.total_pages
                ).selectedCount;
                const copy = buildDeleteConfirmCopy(target, vaultDocuments, sheetsInPack);
                setConfirmDelete({
                  ids: [target.document_id],
                  title: copy.title,
                  message: copy.message,
                  label: target.filename,
                  detail: copy.detail,
                });
              }}
            >
              <Trash2 size={16} aria-hidden="true"/>
              <span>Delete from Vault</span>
            </button>
          </div>,
          window.document.body
        )}

      {confirmDelete && (
        <ConfirmModal
          isOpen={true}
          title={confirmDelete.title ?? 'Delete from Vault'}
          message={
            confirmDelete.message ??
            `Permanently delete ${confirmDelete.label}? This cannot be undone.`
          }
          detail={confirmDelete.detail}
          confirmLabel="Delete"
          variant="danger"
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </aside>
  );
};
