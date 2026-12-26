'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, RotateCcw, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import type { MatchTier, SearchType } from '../types';
import { classifyQueryClient } from './searchGuide';
import {
  countActiveSearchFilters,
  doesModeSupportFuzzy,
  extractExplicitNearDistance,
  MIN_CONFIDENCE_OPTIONS,
  REGION_KIND_OPTIONS,
} from '../lib/searchOptions';
import { SlidingPill } from './SlidingIndicator';

type MatchStrictness = 'STANDARD' | 'EXACT' | 'FUZZY';

const MATCH_OPTIONS: ReadonlyArray<{ value: MatchStrictness; label: string }> = [
  { value: 'STANDARD', label: 'Standard' },
  { value: 'EXACT', label: 'Exact only' },
  { value: 'FUZZY', label: 'Fuzzy' },
];

const MATCH_DESCRIPTIONS: Record<MatchStrictness, string> = {
  STANDARD: 'Includes variants and OCR lookalikes',
  EXACT: 'Skips variants and OCR lookalikes',
  FUZZY: 'Catches typos and swapped letters on scans',
};

const SOURCE_OPTIONS: ReadonlyArray<{ value: 'ALL' | 'NATIVE' | 'OCR'; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'NATIVE', label: 'Native' },
  { value: 'OCR', label: 'OCR' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: 'PAGE' | 'RELEVANCE' | 'CONFIDENCE'; label: string }> = [
  { value: 'PAGE', label: 'Page' },
  { value: 'RELEVANCE', label: 'Relevance' },
  { value: 'CONFIDENCE', label: 'Confidence' },
];

const FUZZY_DISTANCE_OPTIONS: ReadonlyArray<{ value: 1 | 2; label: string }> = [
  { value: 1, label: '1 edit' },
  { value: 2, label: '2 edits' },
];

const PROXIMITY_METRIC_OPTIONS: ReadonlyArray<{
  value: 'CENTER' | 'EDGE';
  label: string;
  title: string;
}> = [
  { value: 'CENTER', label: 'Center', title: 'Measure distance between box centers' },
  { value: 'EDGE', label: 'Edge', title: 'Measure shortest gap between box edges' },
];

const SYNTAX_MODE_DESCRIPTIONS: Record<Exclude<SearchType, 'EXACT' | 'FUZZY'>, string> = {
  AUTO: 'Detects tags, phrases, wildcards, and specs',
  WORD: 'Plain words, numbers, and symbols',
  TAG: 'Matches hyphen, space, and bubble variants',
  PHRASE: 'Words next to each other on the page',
  WILDCARD: 'Use * for any characters and ? for one',
  BOOLEAN: 'Combine terms with AND, OR, NOT',
  PROXIMITY: 'Find words within a set point distance',
  SPEC_RANGE: 'Compare units, ranges, and pipe sizes',
  REGEX: 'Match patterns like /PID-\\d+/',
};

const TIER_FILTER_LABELS: Record<MatchTier, string> = {
  EXACT_NATIVE: 'Native',
  EXACT_OCR: 'OCR',
  NORMALIZED_VARIANT: 'Variant',
  OCR_CONFUSION: 'Lookalike',
  FUZZY_CANDIDATE: 'Fuzzy',
};

interface SegmentedOption<T extends string | number | null> {
  value: T;
  label: string;
  title?: string;
}

interface SegmentedGroupProps<T extends string | number | null> {
  ariaLabel: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  compact?: boolean;
}

function SegmentedGroup<T extends string | number | null>({
  ariaLabel,
  options,
  value,
  onChange,
  compact = false,
}: SegmentedGroupProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const activeKey = value === null ? '__null__' : String(value);

  return (
    <div
      ref={trackRef}
      className={`search-seg-track${compact ? ' search-seg-track--compact' : ''}`}
      role="group"
      aria-label={ariaLabel}
    >
      <SlidingPill
        containerRef={trackRef}
        activeKey={activeKey}
        variant="fast"
        borderRadius="var(--radius-xs)"
        className="search-seg-pill"
      />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value === null ? '__null__' : String(opt.value)}
            type="button"
            className="search-seg-btn"
            aria-pressed={active}
            data-sliding-active={active ? 'true' : undefined}
            title={opt.title}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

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

  const modeSelectId = useId();
  const distanceInputId = useId();
  const distanceHintId = useId();
  const moreBodyId = useId();

  const syntaxMode: Exclude<SearchType, 'EXACT' | 'FUZZY'> =
    searchType === 'EXACT' || searchType === 'FUZZY' ? 'AUTO' : searchType;

  const queryIsProximity =
    Boolean(searchQuery.trim()) && classifyQueryClient(searchQuery).modeId === 'proximity';
  const explicitNearDistance = extractExplicitNearDistance(searchQuery);
  const hasExplicitNear = explicitNearDistance !== null;
  const fuzzySupportedByMode = doesModeSupportFuzzy(searchType);
  const showFuzzyDistance = (includeFuzzy || searchType === 'FUZZY') && fuzzySupportedByMode;
  const showFuzzyUnsupportedNote = (includeFuzzy || searchType === 'FUZZY') && !fuzzySupportedByMode;
  const showProximityControls = searchType === 'PROXIMITY' || queryIsProximity;

  const matchStrictness: MatchStrictness =
    searchType === 'EXACT' || exactOnly
      ? 'EXACT'
      : searchType === 'FUZZY' || includeFuzzy
        ? 'FUZZY'
        : 'STANDARD';

  const hasMoreActive =
    syntaxMode !== 'AUTO' || regionKindFilter.length > 0 || minConfidence !== null;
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
    queryIsProximity,
    hasExplicitNear
  );
  const hasCustomOptions = activeCount > 0;
  const moreActiveCount =
    (syntaxMode !== 'AUTO' ? 1 : 0) +
    (regionKindFilter.length > 0 ? 1 : 0) +
    (minConfidence !== null ? 1 : 0);

  const handleMatchStrictnessChange = (next: MatchStrictness) => {
    if (next === matchStrictness) return;

    if (searchType === 'EXACT' || searchType === 'FUZZY') {
      if (next === 'STANDARD') setSearchType('AUTO');
      else if (next === 'EXACT') setSearchType('EXACT');
      else setSearchType('FUZZY');
      return;
    }

    if (next === 'STANDARD') {
      if (exactOnly) toggleExactOnly();
      if (includeFuzzy) toggleIncludeFuzzy();
    } else if (next === 'EXACT') {
      if (!exactOnly) toggleExactOnly();
    } else if (!includeFuzzy) {
      toggleIncludeFuzzy();
    }
  };

  const handleSyntaxModeChange = (next: Exclude<SearchType, 'EXACT' | 'FUZZY'>) => {
    if (searchType === 'EXACT' || searchType === 'FUZZY') {
      const keepExact = exactOnly || searchType === 'EXACT';
      const keepFuzzy = includeFuzzy || searchType === 'FUZZY';
      setSearchType(next);
      if (keepExact) toggleExactOnly();
      else if (keepFuzzy) toggleIncludeFuzzy();
      return;
    }
    setSearchType(next);
  };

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

  const proximityControls = (
    <div className="search-opts-inset" role="group" aria-label="Proximity settings">
      <div className="search-opts-inset-row">
        <label htmlFor={distanceInputId} className="search-opts-inset-label">
          Max distance
        </label>
        <div className="search-opts-input-wrap">
          <input
            id={distanceInputId}
            type="number"
            min={1}
            max={5000}
            step={10}
            inputMode="numeric"
            className="search-opts-input"
            placeholder="100"
            disabled={hasExplicitNear}
            aria-describedby={hasExplicitNear ? distanceHintId : undefined}
            value={hasExplicitNear ? String(explicitNearDistance) : distanceDraft}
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
        </div>
        <span className="search-opts-unit-note">72 pt = 1 in</span>
      </div>
      {hasExplicitNear && (
        <p id={distanceHintId} className="search-opts-hint">
          Using /{explicitNearDistance} from your query. Remove it to set a distance here.
        </p>
      )}
      <div className="search-opts-inset-row">
        <span className="search-opts-inset-label">Measure from</span>
        <div className="search-opts-inset-seg">
          <SegmentedGroup
            ariaLabel="Proximity measure"
            options={PROXIMITY_METRIC_OPTIONS}
            value={proximityMetric}
            onChange={setProximityMetric}
            compact
          />
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="motion-dropdown-tr header-search-filter-menu"
      role="dialog"
      aria-label="Search filters"
    >
      {/* Header */}
      <div className="cp-tmpl-menu-head header-search-filter-head">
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

      {/* Primary controls */}
      <div className="search-opts-body">
        {/* Match strictness (single source of truth — replaces duplicate Exact/Fuzzy pills) */}
        <div className="search-opts-field">
          <span className="search-opts-field-label">Match</span>
          <SegmentedGroup
            ariaLabel="Match strictness"
            options={MATCH_OPTIONS}
            value={matchStrictness}
            onChange={handleMatchStrictnessChange}
          />
          <p className="search-opts-hint">{MATCH_DESCRIPTIONS[matchStrictness]}</p>

          {showFuzzyUnsupportedNote && (
            <p className="search-opts-hint">
              Typo matching only runs for words, tags, and phrases.
            </p>
          )}

          {showFuzzyDistance && (
            <div className="search-opts-inset search-opts-inset--inline" role="group" aria-label="Fuzzy edit distance">
              <span className="search-opts-inset-label">Max typos</span>
              <div className="search-opts-inset-seg">
                <SegmentedGroup
                  ariaLabel="Maximum typo edits"
                  options={FUZZY_DISTANCE_OPTIONS}
                  value={fuzzyMaxDistance}
                  onChange={setFuzzyMaxDistance}
                  compact
                />
              </div>
            </div>
          )}
        </div>

        {/* Case sensitivity toggle switch */}
        <button
          type="button"
          role="switch"
          aria-checked={caseSensitive}
          className="search-opts-switch-row"
          onClick={toggleCaseSensitive}
        >
          <span className="search-opts-switch-text">
            <span className="search-opts-switch-title">Case sensitive</span>
            <span className="search-opts-switch-desc">Match uppercase and lowercase letters</span>
          </span>
          <span className="search-opts-switch-track" aria-hidden="true">
            <span className="search-opts-switch-thumb" />
          </span>
        </button>

        {/* Source & Sort */}
        <div className="search-opts-divider" />

        <div className="search-opts-field">
          <span className="search-opts-field-label">Source</span>
          <SegmentedGroup
            ariaLabel="Source filter"
            options={SOURCE_OPTIONS}
            value={sourceFilter}
            onChange={setSourceFilter}
          />
        </div>

        <div className="search-opts-field">
          <span className="search-opts-field-label">Sort by</span>
          <SegmentedGroup
            ariaLabel="Sort results by"
            options={SORT_OPTIONS}
            value={searchSortBy}
            onChange={setSearchSortBy}
          />
        </div>

        {/* Proximity controls surface directly when NEAR/N is typed in Auto mode */}
        {showProximityControls && syntaxMode === 'AUTO' && (
          <div className="search-opts-field">
            <span className="search-opts-field-label">Proximity detected</span>
            {proximityControls}
          </div>
        )}

        {/* Active tier filter chip (shown only when narrowed from results) */}
        {tierFilter !== 'ALL' && (
          <div className="search-opts-tier-row" role="group" aria-label="Active tier filter">
            <span className="search-opts-field-label">Match tier</span>
            <button
              type="button"
              className="header-search-opt-pill search-facet-chip"
              aria-pressed={true}
              data-active="true"
              onClick={() => setTierFilter('ALL')}
              title="Clear tier filter"
            >
              <span>{TIER_FILTER_LABELS[tierFilter]}</span>
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Collapsible advanced filters */}
      <div className="search-opts-more">
        <button
          type="button"
          className="search-opts-more-toggle"
          aria-expanded={moreOpen}
          aria-controls={moreBodyId}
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
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className={`search-opts-more-chevron${moreOpen ? ' search-opts-more-chevron--open' : ''}`}
            />
          </span>
        </button>

        {moreOpen && (
          <div id={moreBodyId} className="search-opts-more-body">
            {/* Query mode select */}
            <div className="search-opts-field">
              <label htmlFor={modeSelectId} className="search-opts-field-label">
                Query mode
              </label>
              <div className="search-opts-select-wrap">
                <select
                  id={modeSelectId}
                  className="search-opts-select"
                  value={syntaxMode}
                  onChange={(e) =>
                    handleSyntaxModeChange(
                      e.target.value as Exclude<SearchType, 'EXACT' | 'FUZZY'>
                    )
                  }
                >
                  <option value="AUTO">Auto (detect from query)</option>
                  <optgroup label="Basic">
                    <option value="WORD">Word</option>
                    <option value="TAG">Tag</option>
                    <option value="PHRASE">Phrase</option>
                  </optgroup>
                  <optgroup label="Advanced">
                    <option value="WILDCARD">Wildcard</option>
                    <option value="BOOLEAN">Boolean</option>
                    <option value="PROXIMITY">Proximity</option>
                    <option value="SPEC_RANGE">Spec range</option>
                    <option value="REGEX">Regex</option>
                  </optgroup>
                </select>
                <ChevronDown
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="search-opts-select-chevron"
                />
              </div>
              <p className="search-opts-hint">{SYNTAX_MODE_DESCRIPTIONS[syntaxMode]}</p>

              {showProximityControls && syntaxMode !== 'AUTO' && proximityControls}
            </div>

            {/* Region kind multi-select */}
            <div className="search-opts-field" role="group" aria-label="Region type filter">
              <div className="search-opts-field-head">
                <span className="search-opts-field-label">Region type</span>
                <span className="search-opts-field-meta">
                  {regionKindFilter.length === 0
                    ? 'Any'
                    : `${regionKindFilter.length} selected`}
                </span>
              </div>
              <div className="search-opts-check-grid">
                {REGION_KIND_OPTIONS.map(({ value, label }) => {
                  const active = regionKindFilter.includes(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      className="search-opts-check-chip"
                      aria-pressed={active}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => toggleRegionKindFilter(value)}
                    >
                      <span className="search-opts-check-box" aria-hidden="true">
                        {active && <Check size={10} strokeWidth={2.6} />}
                      </span>
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Minimum confidence */}
            <div className="search-opts-field">
              <span className="search-opts-field-label">Min confidence</span>
              <SegmentedGroup
                ariaLabel="Minimum confidence"
                options={MIN_CONFIDENCE_OPTIONS}
                value={minConfidence}
                onChange={setMinConfidence}
                compact
              />
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="header-search-filter-foot">
        <span className="header-search-filter-note">
          {hasCustomOptions
            ? `${activeCount} ${activeCount === 1 ? 'filter' : 'filters'} active`
            : 'Default filters'}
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
