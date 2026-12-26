'use client';

import React, { useEffect } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import type { MatchTier } from '../types';

const TIER_FILTER_LABELS: Record<MatchTier, string> = {
  EXACT_NATIVE: 'Native',
  EXACT_OCR: 'OCR',
  NORMALIZED_VARIANT: 'Variant',
  OCR_CONFUSION: 'Lookalike',
  FUZZY_CANDIDATE: 'Fuzzy',
};

interface SearchGuidePopoverProps {
  onClose: () => void;
}

export const SearchGuidePopover: React.FC<SearchGuidePopoverProps> = ({
  onClose,
}) => {
  const {
    exactOnly,
    includeFuzzy,
    caseSensitive,
    searchType,
    searchSortBy,
    fuzzyMaxDistance,
    sourceFilter,
    tierFilter,
    toggleExactOnly,
    toggleIncludeFuzzy,
    toggleCaseSensitive,
    setSearchType,
    setSearchSortBy,
    setFuzzyMaxDistance,
    setSourceFilter,
    setTierFilter,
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
      tierFilter: s.tierFilter,
      toggleExactOnly: s.toggleExactOnly,
      toggleIncludeFuzzy: s.toggleIncludeFuzzy,
      toggleCaseSensitive: s.toggleCaseSensitive,
      setSearchType: s.setSearchType,
      setSearchSortBy: s.setSearchSortBy,
      setFuzzyMaxDistance: s.setFuzzyMaxDistance,
      setSourceFilter: s.setSourceFilter,
      setTierFilter: s.setTierFilter,
      resetSearchOptions: s.resetSearchOptions,
    }))
  );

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
    };
  }, [onClose]);

  const showFuzzyDistance = includeFuzzy || searchType === 'FUZZY';
  const activeCount =
    (exactOnly ? 1 : 0) +
    (includeFuzzy ? 1 : 0) +
    (caseSensitive ? 1 : 0) +
    (searchType !== 'AUTO' ? 1 : 0) +
    (searchSortBy !== 'PAGE' ? 1 : 0) +
    (showFuzzyDistance && fuzzyMaxDistance === 2 ? 1 : 0) +
    (sourceFilter !== 'ALL' ? 1 : 0) +
    (tierFilter !== 'ALL' ? 1 : 0);

  const hasCustomOptions = activeCount > 0;

  return (
    <div
      className="motion-dropdown-tr header-search-filter-menu"
      role="dialog"
      aria-label="Search filters"
    >
      {/* Header */}
      <div className="cp-tmpl-menu-head">
        <span className="cp-tmpl-menu-title-group">
          <span className="cp-tmpl-menu-title">Search filters</span>
          {hasCustomOptions && (
            <span className="cp-tmpl-menu-count header-search-filter-count" aria-live="polite">
              {activeCount} active
            </span>
          )}
        </span>
        <span className="cp-tmpl-kbd-hint" aria-hidden="true">
          <kbd className="cp-tmpl-kbd">Esc</kbd>
        </span>
      </div>

      {/* Match toggles */}
      <div className="search-opts-section" role="group" aria-label="Match rules">
        <span className="search-opts-label">Match</span>
        <div className="search-opts-row">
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
            Fuzzy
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
      </div>

      {/* Mode override */}
      <div className="search-opts-section" role="group" aria-label="Search mode">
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

      {/* Fuzzy edit distance (shown only when fuzzy is active) */}
      {showFuzzyDistance && (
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

      {/* Sort order */}
      <div className="search-opts-section" role="group" aria-label="Sort results by">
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

      {/* Source filter */}
      <div
        className={`search-opts-section${tierFilter === 'ALL' ? ' search-opts-section--last' : ''}`}
        role="group"
        aria-label="Source filter"
      >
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
        </div>
      </div>

      {/* Active tier filter chip (shown only when narrowed from results) */}
      {tierFilter !== 'ALL' && (
        <div className="search-opts-section search-opts-section--last" role="group" aria-label="Active tier filter">
          <span className="search-opts-label">Tier</span>
          <div className="search-opts-row">
            <button
              type="button"
              className="header-search-opt-pill search-facet-chip"
              aria-pressed={true}
              data-active="true"
              onClick={() => setTierFilter('ALL')}
              title="Clear tier filter"
            >
              <span>{TIER_FILTER_LABELS[tierFilter]}</span>
              <X size={10} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="header-search-filter-foot">
        <span className="header-search-filter-note">
          {hasCustomOptions
            ? `${activeCount} custom ${activeCount === 1 ? 'filter' : 'filters'} applied`
            : 'Default filters active'}
        </span>
        <button
          type="button"
          className="header-search-filter-reset"
          onClick={resetSearchOptions}
          disabled={!hasCustomOptions}
        >
          <RotateCcw size={11} aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
};
