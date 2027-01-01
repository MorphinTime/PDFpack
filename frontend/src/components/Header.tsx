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
  HelpCircle,
  Upload,
  FolderPlus,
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
import { ButtonProgressFill, MagneticButton } from './ui/InteractiveEffects';
import { fetchSearchSuggestions } from '../lib/api';
import { countActiveSearchFilters, extractExplicitNearDistance } from '../lib/searchOptions';
import { classifyQueryClient } from './searchGuide';
import { setTutorialOpener } from '../lib/tutorialStorage';
import { setSearchTipsOpener } from './SearchTipsModal';
import { filterPdfFiles } from '../store/workstationHelpers';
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
    expandSidePane,
    uploadFile,
    batchUploadFiles,
    isUploading,
    offloadActiveDocument,
    isBackgroundIndexing,
    setVaultModal,
    setTutorialModal,
    setSearchTipsModal,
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
    triggerExport,
    isExporting,
    vaultDocuments,
    isVaultLoading,
    hasLoadedVault,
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
    expandSidePane: s.expandSidePane,
    uploadFile: s.uploadFile,
    batchUploadFiles: s.batchUploadFiles,
    isUploading: s.isUploading,
    offloadActiveDocument: s.offloadActiveDocument,
    isBackgroundIndexing: s.isBackgroundIndexing,
    setVaultModal: s.setVaultModal,
    setTutorialModal: s.setTutorialModal,
    setSearchTipsModal: s.setSearchTipsModal,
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
    triggerExport: s.triggerExport,
    isExporting: s.isExporting,
    vaultDocuments: s.vaultDocuments,
    isVaultLoading: s.isVaultLoading,
    hasLoadedVault: s.hasLoadedVault,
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
  const [suggestError, setSuggestError] = useState<string | null>(null);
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
        setSuggestError(null);
        setSuggestActiveIndex(-1);
        setSuggestLoading(false);
        setSuggestOpen(true);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq !== suggestRequestSeqRef.current) return;
        setSuggestions([]);
        setSuggestTotalCandidates(0);
        setSuggestHasFetched(false);
        setSuggestError('Could not load suggestions. Press Enter to search.');
        setSuggestLoading(false);
        setSuggestOpen(true);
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
      expandSidePane('matches');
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
      expandSidePane('matches');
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
              color: 'var(--on-primary)',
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

        {/* Primary Upload & Batch Upload Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <input
            id="header-upload-pdf-input"
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const files = filterPdfFiles(e.target.files);
              e.target.value = '';
              if (files[0]) await uploadFile(files[0]);
            }}
          />
          <input
            id="header-batch-upload-input"
            type="file"
            accept=".pdf,application/pdf"
            multiple
            style={{ display: 'none' }}
            onChange={async (e) => {
              const files = filterPdfFiles(e.target.files);
              e.target.value = '';
              if (files.length > 0) await batchUploadFiles(files);
            }}
          />
          <MagneticButton
            type="button"
            onClick={() => window.document.getElementById('header-upload-pdf-input')?.click()}
            disabled={isUploading}
            aria-busy={isUploading}
            className="header-btn header-btn-upload"
            title="Upload PDF to Vault"
          >
            <ButtonProgressFill active={isUploading} />
            <Upload size={16} strokeWidth={2} aria-hidden="true" />
            <span>{isUploading ? 'Uploading…' : 'Upload PDF'}</span>
          </MagneticButton>
          <MagneticButton
            type="button"
            strength={4}
            innerFactor={0.5}
            onClick={() => window.document.getElementById('header-batch-upload-input')?.click()}
            className="header-btn header-btn-batch"
            title="Open Batch Upload"
          >
            <FolderPlus size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>Batch Upload</span>
          </MagneticButton>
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
                <Zap size={16} aria-hidden="true" />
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
              errorMessage={suggestError}
              sourceFilter={sourceFilter}
              onHighlight={setSuggestActiveIndex}
              onSelect={(item) => applySuggestion(item, true)}
              onOpenGuide={() => {
                setSuggestOpen(false);
                setSuggestActiveIndex(-1);
                const searchInput =
                  searchBoxRef.current?.querySelector<HTMLElement>('input[type="search"]') ?? null;
                setSearchTipsOpener(searchInput);
                setSearchTipsModal(true);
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
        <MagneticButton
          type="submit"
          disabled={isSearchDisabled || !inputVal.trim()}
          className="header-search-btn"
          title={
            isSearchDisabled
              ? searchScope === 'ALL_VAULT'
                ? !hasLoadedVault || isVaultLoading
                  ? 'Loading vault PDFs...'
                  : 'No PDFs in vault to search'
                : 'Open a PDF to search'
              : !inputVal.trim()
                ? 'Enter a search term'
                : `Search ${searchScope === 'ALL_VAULT' ? 'all PDFs in the vault' : 'the active PDF only'} (Enter)`
          }
        >
          <span>Search</span>
          <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
        </MagneticButton>
      </form>

      {/* Right Actions: Help & Workstation Menu */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, whiteSpace: 'nowrap' }}>
        {/* Visible Help Trigger */}
        <button
          type="button"
          onClick={(e) => {
            setTutorialOpener(e.currentTarget);
            setTutorialModal(true, 0);
          }}
          className="header-btn"
          title="Help & user guide"
          aria-label="Help & user guide"
        >
          <HelpCircle size={16} strokeWidth={1.6} color="var(--muted)" aria-hidden="true"/>
          <span>Help</span>
        </button>

        {/* Circular Workstation Menu Trigger & Popover */}
        <HeaderMenu onOpen={() => setVaultDropdownOpen(false)} />
      </div>
    </header>
  );
};

