'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import {
  Search,
  X,
  FileText,
  ArrowRight,
  ChevronDown,
  Check,
  FolderOpen,
  Database,
  Zap,
  SlidersHorizontal,
} from 'lucide-react';
import { SearchScopeToggle } from './SearchScopeToggle';
import { SearchGuidePopover } from './SearchGuidePopover';
import {
  SearchSuggestDropdown,
  getEffectiveSuggestToken,
  applySuggestionToQuery,
} from './SearchSuggestDropdown';
import { subscribeSheetReturned } from './SheetFlightOverlay';
import { SpringWidth } from './SpringWidth';
import { HeaderMenu } from './HeaderMenu';
import { RollingNumber } from './RollingNumber';
import { fetchSearchSuggestions } from '../lib/api';
import { countActiveSearchFilters, extractExplicitNearDistance } from '../lib/searchOptions';
import { classifyQueryClient } from './searchGuide';
import type { SuggestItem } from '../types';

export const Header: React.FC = () => {
  const {
    document,
    searchQuery,
    searchScope,
    setSearchScope,
    setSearchQuery,
    clearSearch,
    runSearch,
    isUploading,
    offloadActiveDocument,
    isBackgroundIndexing,
    setVaultModal,
    setTutorialModal,
    exactOnly,
    includeFuzzy,
    caseSensitive,
    searchType,
    searchSortBy,
    fuzzyMaxDistance,
    proximityDistance,
    proximityMetric,
    sourceFilter,
    tierFilter,
    regionKindFilter,
    minConfidence,
    workpackSheets,
    vaultDocuments,
    loadDocumentById,
    refreshVaultDocuments,
    startIndexingForDocument,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
    searchQuery: s.searchQuery,
    searchScope: s.searchScope,
    setSearchScope: s.setSearchScope,
    setSearchQuery: s.setSearchQuery,
    clearSearch: s.clearSearch,
    runSearch: s.runSearch,
    isUploading: s.isUploading,
    offloadActiveDocument: s.offloadActiveDocument,
    isBackgroundIndexing: s.isBackgroundIndexing,
    setVaultModal: s.setVaultModal,
    setTutorialModal: s.setTutorialModal,
    exactOnly: s.exactOnly,
    includeFuzzy: s.includeFuzzy,
    caseSensitive: s.caseSensitive,
    searchType: s.searchType,
    searchSortBy: s.searchSortBy,
    fuzzyMaxDistance: s.fuzzyMaxDistance,
    proximityDistance: s.proximityDistance,
    proximityMetric: s.proximityMetric,
    sourceFilter: s.sourceFilter,
    tierFilter: s.tierFilter,
    regionKindFilter: s.regionKindFilter,
    minConfidence: s.minConfidence,
    workpackSheets: s.workpackSheets,
    vaultDocuments: s.vaultDocuments,
    loadDocumentById: s.loadDocumentById,
    refreshVaultDocuments: s.refreshVaultDocuments,
    startIndexingForDocument: s.startIndexingForDocument,
    }))
  );

  const [inputVal, setInputVal] = useState(searchQuery);
  const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery);
  if (prevSearchQuery !== searchQuery) {
    setPrevSearchQuery(searchQuery);
    setInputVal(searchQuery);
  }
  const [vaultDropdownOpen, setVaultDropdownOpen] = useState(false);
  const [vaultReturnedPulse, setVaultReturnedPulse] = useState(false);
  const vaultPulseTimerRef = useRef<number | null>(null);

  // Autocomplete suggestion state
  const [suggestions, setSuggestions] = useState<SuggestItem[]>([]);
  const [suggestTotalCandidates, setSuggestTotalCandidates] = useState(0);
  const [suggestEffectiveToken, setSuggestEffectiveToken] = useState('');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestHasFetched, setSuggestHasFetched] = useState(false);
  const [suggestActiveIndex, setSuggestActiveIndex] = useState(-1);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const queryIsProximity =
    Boolean(searchQuery.trim()) && classifyQueryClient(searchQuery).modeId === 'proximity';
  const queryHasExplicitNear = extractExplicitNearDistance(searchQuery) !== null;
  const activeFilterCount = countActiveSearchFilters(
    {
      exactOnly,
      includeFuzzy,
      caseSensitive,
      searchType,
      searchSortBy,
      fuzzyMaxDistance,
      proximityDistance,
      proximityMetric,
      sourceFilter,
      tierFilter,
      regionKindFilter,
      minConfidence,
    },
    queryIsProximity,
    queryHasExplicitNear
  );
  const hasCustomSearchOptions = activeFilterCount > 0;

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const guideTriggerRef = useRef<HTMLButtonElement>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const suggestRequestSeqRef = useRef(0);
  const suppressSuggestValueRef = useRef<string | null>(null);
  const suggestCacheRef = useRef<
    Map<string, { items: SuggestItem[]; total: number; effectiveToken: string }>
  >(new Map());
  const SUGGEST_LISTBOX_ID = 'header-search-suggest-listbox';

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

  // Refresh vault documents list on mount and when active document changes
  useEffect(() => {
    refreshVaultDocuments();
  }, [document?.document_id, isUploading, refreshVaultDocuments]);

  // Close vault selector and search suggestion dropdowns on outside click / Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setVaultDropdownOpen(false);
      }
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSuggestOpen(false);
        setSuggestActiveIndex(-1);
        setGuideOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && vaultDropdownOpen) {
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
  }, [vaultDropdownOpen]);

  const handleClear = () => {
    suggestRequestSeqRef.current += 1;
    suggestAbortRef.current?.abort();
    suppressSuggestValueRef.current = null;
    setInputVal('');
    setSuggestions([]);
    setSuggestTotalCandidates(0);
    setSuggestHasFetched(false);
    setSuggestOpen(false);
    setSuggestActiveIndex(-1);
    clearSearch();
    inputRef.current?.focus();
  };

  const isSearchDisabled =
    searchScope === 'ACTIVE_DOC'
      ? !document || Boolean(document.indexing_bypassed)
      : vaultDocuments.length === 0;

  // Invalidate client suggestion cache when document set or indexing state changes
  useEffect(() => {
    suggestCacheRef.current.clear();
  }, [document?.document_id, vaultDocuments.length, isBackgroundIndexing]);

  // Debounced autocomplete fetch for Active PDF and All vault
  useEffect(() => {
    if (isSearchDisabled || !isSearchFocused) {
      suggestAbortRef.current?.abort();
      const resetTimer = window.setTimeout(() => {
        setSuggestLoading(false);
        if (!isSearchFocused) {
          setSuggestOpen(false);
        }
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }

    const { token } = getEffectiveSuggestToken(inputVal);
    const trimmedInput = inputVal.trim();
    if (suppressSuggestValueRef.current !== null) {
      if (suppressSuggestValueRef.current === trimmedInput) {
        suggestAbortRef.current?.abort();
        const suppressTimer = window.setTimeout(() => {
          setSuggestLoading(false);
          setSuggestOpen(false);
        }, 0);
        return () => window.clearTimeout(suppressTimer);
      }
      suppressSuggestValueRef.current = null;
    }

    if (token.length < 2) {
      suggestRequestSeqRef.current += 1;
      suggestAbortRef.current?.abort();
      const clearTimer = window.setTimeout(() => {
        setSuggestions([]);
        setSuggestTotalCandidates(0);
        setSuggestEffectiveToken('');
        setSuggestHasFetched(false);
        setSuggestLoading(false);
        setSuggestOpen(false);
        setSuggestActiveIndex(-1);
      }, 0);
      return () => window.clearTimeout(clearTimer);
    }

    const docKey = searchScope === 'ACTIVE_DOC' ? document?.document_id ?? '' : 'vault';
    const cacheKey = `${searchScope}:${docKey}:${sourceFilter}:${token.toLowerCase()}`;
    const cached = suggestCacheRef.current.get(cacheKey);
    if (cached) {
      const cacheTimer = window.setTimeout(() => {
        setSuggestions(cached.items);
        setSuggestTotalCandidates(cached.total);
        setSuggestEffectiveToken(cached.effectiveToken);
        setSuggestHasFetched(true);
        setSuggestLoading(false);
        setSuggestActiveIndex(-1);
        setSuggestOpen(true);
      }, 0);
      return () => window.clearTimeout(cacheTimer);
    }

    const seq = ++suggestRequestSeqRef.current;
    suggestAbortRef.current?.abort();
    const controller = new AbortController();
    suggestAbortRef.current = controller;

    const timer = window.setTimeout(async () => {
      setSuggestLoading(true);
      setSuggestOpen(true);
      try {
        const res = await fetchSearchSuggestions(
          searchScope,
          inputVal,
          document?.document_id,
          undefined,
          controller.signal,
          sourceFilter
        );
        if (seq !== suggestRequestSeqRef.current || controller.signal.aborted) return;

        const items = res.suggestions || [];
        const total = res.total_candidates ?? items.length;
        const effTok = res.effective_token || token;

        // Keep cache bounded
        if (suggestCacheRef.current.size > 100) {
          const oldest = suggestCacheRef.current.keys().next().value;
          if (oldest) suggestCacheRef.current.delete(oldest);
        }
        suggestCacheRef.current.set(cacheKey, { items, total, effectiveToken: effTok });

        setSuggestions(items);
        setSuggestTotalCandidates(total);
        setSuggestEffectiveToken(effTok);
        setSuggestHasFetched(true);
        setSuggestActiveIndex(-1);
        setSuggestLoading(false);
        setSuggestOpen(true);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq !== suggestRequestSeqRef.current) return;
        setSuggestions([]);
        setSuggestTotalCandidates(0);
        setSuggestHasFetched(false);
        setSuggestLoading(false);
        setSuggestOpen(false);
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    inputVal,
    searchScope,
    sourceFilter,
    document?.document_id,
    isSearchDisabled,
    isSearchFocused,
    isBackgroundIndexing,
  ]);

  // Global Cmd/Ctrl+K shortcut to focus search bar
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!inputRef.current?.disabled) {
          inputRef.current?.focus();
          inputRef.current?.select();
        }
      }
    };
    window.document.addEventListener('keydown', onShortcut);
    return () => window.document.removeEventListener('keydown', onShortcut);
  }, []);

  const applySuggestion = (item: SuggestItem, executeSearch: boolean) => {
    const nextVal =
      item.term_kind === 'PHRASE'
        ? item.display_term
        : applySuggestionToQuery(inputVal, item.display_term);
    const trimmed = nextVal.trim();
    suggestRequestSeqRef.current += 1;
    suggestAbortRef.current?.abort();
    if (!executeSearch) {
      inputRef.current?.focus();
    }
    suppressSuggestValueRef.current = trimmed;
    setInputVal(executeSearch ? trimmed : nextVal);
    setSuggestActiveIndex(-1);
    setSuggestLoading(false);
    setSuggestOpen(false);
    if (executeSearch) {
      setSearchQuery(trimmed);
      runSearch();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestOpen && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSuggestActiveIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggestActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
        return;
      }
      if (e.key === 'Tab' && suggestActiveIndex >= 0) {
        e.preventDefault();
        const picked = suggestions[suggestActiveIndex];
        if (picked) applySuggestion(picked, false);
        return;
      }
      if (e.key === 'Enter' && suggestActiveIndex >= 0) {
        e.preventDefault();
        const picked = suggestions[suggestActiveIndex];
        if (picked) applySuggestion(picked, true);
        return;
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (guideOpen) {
        setGuideOpen(false);
      } else if (suggestOpen) {
        setSuggestOpen(false);
        setSuggestActiveIndex(-1);
      } else {
        handleClear();
      }
    }
  };

  const searchPlaceholder = useMemo(() => {
    if (searchScope === 'ALL_VAULT') {
      if (vaultDocuments.length === 0) {
        return 'Vault empty';
      }
      const count = vaultDocuments.length;
      return `Search ${count} vault ${count === 1 ? 'PDF' : 'PDFs'}`;
    }

    if (!document) {
      return 'Open a PDF to search';
    }

    if (document.indexing_bypassed) {
      return isBackgroundIndexing ? 'Indexing pages' : 'Not indexed yet';
    }

    return 'Search active PDF';
  }, [searchScope, vaultDocuments.length, document, isBackgroundIndexing]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSearchDisabled) return;
    const trimmed = inputVal.trim();
    suggestRequestSeqRef.current += 1;
    suggestAbortRef.current?.abort();
    suppressSuggestValueRef.current = trimmed;
    setSuggestOpen(false);
    setGuideOpen(false);
    setSuggestLoading(false);
    setSuggestActiveIndex(-1);
    if (trimmed) {
      setSearchQuery(trimmed);
      runSearch();
    } else {
      handleClear();
    }
  };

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
                      onClick={() => setVaultDropdownOpen(!vaultDropdownOpen)}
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
                  Vault (<RollingNumber value={vaultDocuments.length} ariaLive="polite" /> PDF{vaultDocuments.length > 1 ? 's' : ''})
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
                    <RollingNumber value={workpackSheets.length} ariaLive="polite" /> in pack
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
                  Vault documents (<RollingNumber value={vaultDocuments.length} ariaLive="polite" />)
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
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span><RollingNumber value={doc.total_pages} ariaLive="off" /> pages</span>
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
                            title={`${docSheetsCount} ${docSheetsCount === 1 ? 'sheet' : 'sheets'} in WorkPack`}
                          >
                            <RollingNumber value={docSheetsCount} ariaLive="off" /> in pack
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

      {/* Center Search Cluster: Input + Scope Segmented Control + Primary Search CTA */}
      <form
        onSubmit={handleSubmit}
        className="header-search-form"
        role="search"
      >
        {/* 1. Dedicated Search Input Box + Autocomplete Dropdown */}
        <div ref={searchBoxRef} className="header-search-box-wrap">
          <div className={`header-search-box ${isSearchDisabled ? 'header-search-box-disabled' : ''}`}>
            <Search
              size={14}
              strokeWidth={2}
              className="header-search-icon"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggestOpen}
              aria-controls={suggestOpen ? SUGGEST_LISTBOX_ID : undefined}
              aria-activedescendant={
                suggestOpen && suggestActiveIndex >= 0 && suggestActiveIndex < suggestions.length
                  ? `${SUGGEST_LISTBOX_ID}-opt-${suggestActiveIndex}`
                  : undefined
              }
              value={inputVal}
              disabled={isSearchDisabled}
              onFocus={() => {
                suppressSuggestValueRef.current = null;
                setIsSearchFocused(true);
                setGuideOpen(false);
                const { token } = getEffectiveSuggestToken(inputVal);
                if (token.length >= 2 && !isSearchDisabled) {
                  setSuggestOpen(true);
                }
              }}
              onBlur={() => {
                setIsSearchFocused(false);
              }}
              onChange={(e) => {
                suppressSuggestValueRef.current = null;
                setGuideOpen(false);
                setInputVal(e.target.value);
                setSuggestActiveIndex(-1);
              }}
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

            {/* Search Filters Trigger */}
            {!isSearchDisabled && (
              <button
                ref={guideTriggerRef}
                type="button"
                onClick={() => {
                  const next = !guideOpen;
                  setGuideOpen(next);
                  if (next) {
                    setSuggestOpen(false);
                    setSuggestActiveIndex(-1);
                  }
                }}
                onMouseDown={(e) => e.preventDefault()}
                className={`header-search-guide-btn${guideOpen ? ' header-search-guide-btn--open' : ''}${hasCustomSearchOptions ? ' header-search-guide-btn--active' : ''}`}
                aria-expanded={guideOpen}
                aria-haspopup="dialog"
                title={
                  hasCustomSearchOptions
                    ? `Search filters (${activeFilterCount} active)`
                    : 'Search filters'
                }
                aria-label={
                  hasCustomSearchOptions
                    ? `Search filters (${activeFilterCount} active)`
                    : 'Search filters'
                }
              >
                <SlidersHorizontal size={13.5} strokeWidth={2} aria-hidden="true" />
                {hasCustomSearchOptions && (
                  <span className="header-search-guide-dot" aria-hidden="true" />
                )}
              </button>
            )}

            {/* Contextual inline action when Quick Mode skipped indexing */}
            {searchScope === 'ACTIVE_DOC' && document?.indexing_bypassed && !isBackgroundIndexing && (
              <button
                type="button"
                onClick={startIndexingForDocument}
                className="header-search-index-btn"
                title="Index this PDF to enable search"
                aria-label="Index this PDF to enable search"
              >
                <Zap size={11} aria-hidden="true" />
                <span>Index now</span>
              </button>
            )}
          </div>

          {suggestOpen && !guideOpen && !isSearchDisabled && (
            <SearchSuggestDropdown
              listboxId={SUGGEST_LISTBOX_ID}
              scope={searchScope}
              query={inputVal}
              effectiveToken={suggestEffectiveToken}
              suggestions={suggestions}
              totalCandidates={suggestTotalCandidates}
              activeIndex={suggestActiveIndex}
              isLoading={suggestLoading}
              hasFetched={suggestHasFetched}
              sourceFilter={sourceFilter}
              onHighlight={setSuggestActiveIndex}
              onSelect={(item) => applySuggestion(item, true)}
              onOpenGuide={() => {
                setSuggestOpen(false);
                setSuggestActiveIndex(-1);
                setTutorialModal(true, 2);
              }}
            />
          )}

          {guideOpen && !isSearchDisabled && (
            <SearchGuidePopover
              onClose={() => {
                setGuideOpen(false);
                window.setTimeout(() => guideTriggerRef.current?.focus(), 0);
              }}
            />
          )}
        </div>

        {/* 2. Standalone Search Scope Segmented Control: Active PDF vs All vault */}
        <SearchScopeToggle
          value={searchScope}
          onChange={setSearchScope}
          vaultCount={vaultDocuments.length}
        />

        {/* 3. Standalone Primary Search CTA (Core App Action) */}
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
          <ArrowRight size={14} strokeWidth={2.3} aria-hidden="true" />
        </button>
      </form>

      {/* Right Actions: Vault & Workstation Menu */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
        {/* Vault Console Trigger Button */}
        <SpringWidth>
          <button
            type="button"
            onClick={() => setVaultModal(true)}
            className="header-btn header-btn-vault"
            title="Open vault (V)"
          >
            <Database size={14} strokeWidth={1.5} color="var(--muted)" />
            <span>Vault</span>
            {vaultDocuments.length > 0 && (
              <span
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
                <RollingNumber value={vaultDocuments.length} ariaLive="polite" />
              </span>
            )}
          </button>
        </SpringWidth>

        {/* Circular Workstation Menu Trigger & Popover */}
        <HeaderMenu onOpen={() => setVaultDropdownOpen(false)} />
      </div>
    </header>
  );
};

