'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Copy } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { SEARCH_MODES, SEARCH_MODE_GROUPS } from './searchGuide';

interface SearchGuidePopoverProps {
  onClose: () => void;
  onOpenFullGuide: () => void;
}

export const SearchGuidePopover: React.FC<SearchGuidePopoverProps> = ({
  onClose,
  onOpenFullGuide,
}) => {
  const {
    exactOnly,
    includeFuzzy,
    caseSensitive,
    searchType,
    searchSortBy,
    fuzzyMaxDistance,
    sourceFilter,
    toggleExactOnly,
    toggleIncludeFuzzy,
    toggleCaseSensitive,
    setSearchType,
    setSearchSortBy,
    setFuzzyMaxDistance,
    setSourceFilter,
    resetSearchOptions,
  } = useWorkstationStore(
    useShallow((s) => ({
      exactOnly: s.exactOnly,
      includeFuzzy: s.includeFuzzy,
      caseSensitive: s.caseSensitive,
      searchType: s.searchType,
      searchSortBy: s.searchSortBy,
      fuzzyMaxDistance: s.fuzzyMaxDistance,
      sourceFilter: s.sourceFilter,
      toggleExactOnly: s.toggleExactOnly,
      toggleIncludeFuzzy: s.toggleIncludeFuzzy,
      toggleCaseSensitive: s.toggleCaseSensitive,
      setSearchType: s.setSearchType,
      setSearchSortBy: s.setSearchSortBy,
      setFuzzyMaxDistance: s.setFuzzyMaxDistance,
      setSourceFilter: s.setSourceFilter,
      resetSearchOptions: s.resetSearchOptions,
    }))
  );

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAnnouncement, setCopiedAnnouncement] = useState<string>('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.document.removeEventListener('keydown', onKeyDown, true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [onClose]);

  const handleCopy = (id: string, example: string) => {
    navigator.clipboard?.writeText(example);
    setCopiedId(id);
    setCopiedAnnouncement(`Copied ${example}`);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      setCopiedAnnouncement('');
      copyTimerRef.current = null;
    }, 1500);
  };

  const groupedModes = React.useMemo(() => {
    const grouped = SEARCH_MODE_GROUPS.map((group) => ({
      ...group,
      rawItems: SEARCH_MODES.filter((m) => m.group === group.id),
    }));
    return grouped.map((group, groupIdx) => {
      const offset = grouped
        .slice(0, groupIdx)
        .reduce((sum, prev) => sum + prev.rawItems.length, 0);
      return {
        id: group.id,
        label: group.label,
        items: group.rawItems.map((mode, itemIdx) => ({
          mode,
          delayMs: Math.min((offset + itemIdx) * 20, 120),
        })),
      };
    });
  }, []);

  return (
    <div
      className="motion-dropdown-tr header-search-guide-menu"
      role="dialog"
      aria-label="Search guide and options"
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {copiedAnnouncement}
      </span>
      {/* Header */}
      <div className="cp-tmpl-menu-head">
        <span className="cp-tmpl-menu-title-group">
          <span className="cp-tmpl-menu-title">Search guide</span>
          <span className="cp-tmpl-menu-count" aria-hidden="true">
            {SEARCH_MODES.length} modes
          </span>
        </span>
        <span className="cp-tmpl-kbd-hint" aria-hidden="true">
          <kbd className="cp-tmpl-kbd">Esc</kbd>
        </span>
      </div>

      {/* Live search option toggles */}
      <div className="header-search-guide-options" role="group" aria-label="Search options">
        <button
          type="button"
          className="header-search-opt-pill"
          aria-pressed={exactOnly}
          data-active={exactOnly ? 'true' : 'false'}
          onClick={toggleExactOnly}
          title="Match exact text and OCR only, skipping variants and lookalikes"
        >
          Exact only
        </button>
        <button
          type="button"
          className="header-search-opt-pill"
          aria-pressed={includeFuzzy}
          data-active={includeFuzzy ? 'true' : 'false'}
          onClick={toggleIncludeFuzzy}
          title="Include typos and swapped letters on noisy scans"
        >
          Fuzzy matches
        </button>
        <button
          type="button"
          className="header-search-opt-pill"
          aria-pressed={caseSensitive}
          data-active={caseSensitive ? 'true' : 'false'}
          onClick={toggleCaseSensitive}
          title="Match exact uppercase and lowercase letters"
        >
          Case sensitive
        </button>
      </div>

      {/* Mode, sort, source & fuzzy distance controls */}
      <div className="search-opts-section" role="group" aria-label="Search mode override">
        <span className="search-opts-label">Mode</span>
        <div className="search-opts-row">
          {([
            ['AUTO', 'Auto'],
            ['EXACT', 'Exact'],
            ['FUZZY', 'Fuzzy'],
            ['SPEC_RANGE', 'Spec'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="header-search-opt-pill"
              aria-pressed={searchType === value}
              data-active={searchType === value ? 'true' : 'false'}
              onClick={() => setSearchType(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {(includeFuzzy || searchType === 'FUZZY') && (
        <div className="search-opts-section" role="group" aria-label="Fuzzy edit distance">
          <span className="search-opts-label">Typos</span>
          <div className="search-opts-row">
            {([1, 2] as const).map((dist) => (
              <button
                key={dist}
                type="button"
                className="header-search-opt-pill"
                aria-pressed={fuzzyMaxDistance === dist}
                data-active={fuzzyMaxDistance === dist ? 'true' : 'false'}
                onClick={() => setFuzzyMaxDistance(dist)}
              >
                {dist === 1 ? '1 edit' : '2 edits'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="search-opts-section" role="group" aria-label="Source and sorting">
        <span className="search-opts-label">Sort</span>
        <div className="search-opts-row">
          {([
            ['PAGE', 'Page'],
            ['RELEVANCE', 'Relevance'],
            ['CONFIDENCE', 'Confidence'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="header-search-opt-pill"
              aria-pressed={searchSortBy === value}
              data-active={searchSortBy === value ? 'true' : 'false'}
              onClick={() => setSearchSortBy(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="search-opts-section search-opts-section--last" role="group" aria-label="Source filter">
        <span className="search-opts-label">Source</span>
        <div className="search-opts-row">
          {([
            ['ALL', 'All'],
            ['NATIVE', 'Native'],
            ['OCR', 'OCR'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="header-search-opt-pill"
              aria-pressed={sourceFilter === value}
              data-active={sourceFilter === value ? 'true' : 'false'}
              onClick={() => setSourceFilter(value)}
            >
              {label}
            </button>
          ))}
          {(exactOnly || includeFuzzy || caseSensitive || searchType !== 'AUTO' || searchSortBy !== 'PAGE' || sourceFilter !== 'ALL') && (
            <button
              type="button"
              className="header-search-guide-link search-opts-reset"
              onClick={resetSearchOptions}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Scrollable mode list grouped into Basic / Advanced */}
      <div className="cp-tmpl-list header-search-guide-list">
        {groupedModes.map((group) => (
            <div key={group.id} className="header-search-guide-group">
              <div className="cp-tmpl-group-label" role="presentation">
                {group.label}
              </div>
              {group.items.map(({ mode, delayMs }) => {
                const isCopied = copiedId === mode.id;
                return (
                  <div
                    key={mode.id}
                    className="header-search-guide-row"
                    style={{ animationDelay: `${delayMs}ms` }}
                  >
                    <div className="header-search-guide-row-main">
                      <div className="header-search-guide-row-top">
                        <span className="header-search-guide-row-title">{mode.title}</span>
                        <code className="header-search-suggest-kind header-search-guide-example">
                          {mode.example}
                        </code>
                      </div>
                      <span className="header-search-guide-row-desc">{mode.whenToUse}</span>
                    </div>
                    <button
                      type="button"
                      className="header-search-guide-copy"
                      onClick={() => handleCopy(mode.id, mode.example)}
                      aria-label={isCopied ? `Copied ${mode.example}` : `Copy ${mode.title} example ${mode.example}`}
                      title={`Copy ${mode.example}`}
                      data-copied={isCopied ? 'true' : 'false'}
                    >
                      {isCopied ? (
                        <Check size={12} className="motion-pop-check" aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
        ))}
      </div>

      {/* Footer */}
      <div className="header-search-guide-foot">
        <span className="header-search-guide-note">
          OCR lookalikes (O/0, I/1, S/5, B/8) check automatically.
        </span>
        <button
          type="button"
          className="header-search-guide-link"
          onClick={() => {
            onClose();
            onOpenFullGuide();
          }}
        >
          <BookOpen size={12} aria-hidden="true" />
          <span>Full guide</span>
        </button>
      </div>
    </div>
  );
};
