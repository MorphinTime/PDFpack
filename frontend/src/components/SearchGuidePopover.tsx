'use client';

import React, { useEffect, useState } from 'react';
import { ChevronDown, RotateCcw, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import type { MatchTier } from '../types';
import { classifyQueryClient } from './searchGuide';
import {
  countActiveSearchFilters,
  MIN_CONFIDENCE_OPTIONS,
  REGION_KIND_OPTIONS,
  SEARCH_MODE_OPTIONS,
} from '../lib/searchOptions';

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
    searchQuery,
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
    toggleExactOnly,
    toggleIncludeFuzzy,
    toggleCaseSensitive,
    setSearchType,
    setSearchSortBy,
    setFuzzyMaxDistance,
    setProximityDistance,
    setProximityMetric,
    setSourceFilter,
    setTierFilter,
    toggleRegionKindFilter,
    setMinConfidence,
    resetSearchOptions,
  } = useWorkstationStore(
    useShallow((s) => ({
      searchQuery: s.searchQuery,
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
      toggleExactOnly: s.toggleExactOnly,
      toggleIncludeFuzzy: s.toggleIncludeFuzzy,
      toggleCaseSensitive: s.toggleCaseSensitive,
      setSearchType: s.setSearchType,
      setSearchSortBy: s.setSearchSortBy,
      setFuzzyMaxDistance: s.setFuzzyMaxDistance,
      setProximityDistance: s.setProximityDistance,
      setProximityMetric: s.setProximityMetric,
      setSourceFilter: s.setSourceFilter,
      setTierFilter: s.setTierFilter,
      toggleRegionKindFilter: s.toggleRegionKindFilter,
      setMinConfidence: s.setMinConfidence,
      resetSearchOptions: s.resetSearchOptions,
    }))
  );

  const hasMoreActive = regionKindFilter.length > 0 || minConfidence !== null;
  const [moreOpen, setMoreOpen] = useState(hasMoreActive);
  const [prevProximityDistance, setPrevProximityDistance] = useState(proximityDistance);
  const [distanceDraft, setDistanceDraft] = useState(
    proximityDistance !== null ? String(proximityDistance) : ''
  );

  // Keep draft synced when Reset clears proximityDistance (render-time adjustment avoids effect cascade)
  if (prevProximityDistance !== proximityDistance) {
    setPrevProximityDistance(proximityDistance);
    setDistanceDraft(proximityDistance !== null ? String(proximityDistance) : '');
  }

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

  const queryIsProximity =
    Boolean(searchQuery.trim()) && classifyQueryClient(searchQuery).modeId === 'proximity';
  const showFuzzyDistance = includeFuzzy || searchType === 'FUZZY';
  const showProximityControls = searchType === 'PROXIMITY' || queryIsProximity;

  const activeCount = countActiveSearchFilters(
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
    queryIsProximity
  );
  const hasCustomOptions = activeCount > 0;
  const moreActiveCount = regionKindFilter.length + (minConfidence !== null ? 1 : 0);

  const commitDistanceDraft = () => {
    const trimmed = distanceDraft.trim();
    if (!trimmed) {
      if (proximityDistance !== null) setProximityDistance(null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      const clamped = Math.min(5000, Math.round(parsed));
      setDistanceDraft(String(clamped));
      setProximityDistance(clamped);
    } else {
      setDistanceDraft(proximityDistance !== null ? String(proximityDistance) : '');
    }
  };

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

      {/* Mode override (all 11 backend SearchType modes) */}
      <div className="search-opts-section search-opts-section--top" role="group" aria-label="Search mode">
        <span className="search-opts-label">Mode</span>
        <div className="search-opts-row">
          {SEARCH_MODE_OPTIONS.map(({ value, label }) => (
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

      {/* Proximity controls (shown when Proximity mode is selected or detected) */}
      {showProximityControls && (
        <div className="search-opts-section" role="group" aria-label="Proximity settings">
          <span className="search-opts-label">Near</span>
          <div className="search-opts-row search-opts-row--nowrap">
            <label className="search-opts-input-wrap" aria-label="Proximity distance in points">
              <input
                type="number"
                min={1}
                max={5000}
                step={10}
                inputMode="numeric"
                className="search-opts-input"
                placeholder="100"
                value={distanceDraft}
                onChange={(e) => setDistanceDraft(e.target.value)}
                onBlur={commitDistanceDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitDistanceDraft();
                  }
                }}
              />
              <span className="search-opts-unit">pt</span>
            </label>
            {([
              ['CENTER', 'Center'],
              ['EDGE', 'Edge'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="header-search-opt-pill"
                aria-pressed={proximityMetric === value}
                data-active={proximityMetric === value ? 'true' : 'false'}
                onClick={() => setProximityMetric(value)}
                title={
                  value === 'CENTER'
                    ? 'Measure distance between box centers'
                    : 'Measure shortest gap between box edges'
                }
              >
                {label}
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
      <div className="search-opts-section" role="group" aria-label="Source filter">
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
        <div className="search-opts-section" role="group" aria-label="Active tier filter">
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

      {/* Collapsible more filters (Region kind + Min confidence) */}
      <div className="search-opts-more">
        <button
          type="button"
          className="search-opts-more-toggle"
          aria-expanded={moreOpen}
          aria-controls="search-opts-more-body"
          onClick={() => setMoreOpen((prev) => !prev)}
        >
          <span>More filters</span>
          <span className="search-opts-more-right">
            {moreActiveCount > 0 && (
              <span className="cp-tmpl-menu-count header-search-filter-count">
                {moreActiveCount}
              </span>
            )}
            <ChevronDown
              size={13}
              strokeWidth={1.75}
              aria-hidden="true"
              className={`search-opts-more-chevron${moreOpen ? ' search-opts-more-chevron--open' : ''}`}
            />
          </span>
        </button>

        {moreOpen && (
          <div id="search-opts-more-body" className="search-opts-more-body">
            <div className="search-opts-section search-opts-section--top" role="group" aria-label="Region kind filter">
              <span className="search-opts-label">Region</span>
              <div className="search-opts-row">
                {REGION_KIND_OPTIONS.map(({ value, label }) => {
                  const active = regionKindFilter.includes(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      className="header-search-opt-pill"
                      aria-pressed={active}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => toggleRegionKindFilter(value)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="search-opts-section search-opts-section--last"
              role="group"
              aria-label="Minimum confidence"
            >
              <span className="search-opts-label">Min</span>
              <div className="search-opts-row">
                {MIN_CONFIDENCE_OPTIONS.map(({ value, label }) => {
                  const active = minConfidence === value;
                  return (
                    <button
                      key={label}
                      type="button"
                      className="header-search-opt-pill"
                      aria-pressed={active}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => setMinConfidence(value)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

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
