'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CornerDownLeft, SearchX } from 'lucide-react';
import { BlockHopLoader } from './ui/CreativeLoaders';
import type { SearchScope, SuggestItem } from '../types';
import { classifyQueryClient } from './searchGuide';

export interface SearchSuggestDropdownProps {
  listboxId: string;
  scope: SearchScope;
  query: string;
  effectiveToken: string;
  suggestions: SuggestItem[];
  totalCandidates: number;
  activeIndex: number;
  isLoading: boolean;
  hasFetched: boolean;
  errorMessage?: string | null;
  sourceFilter?: 'ALL' | 'NATIVE' | 'OCR';
  onHighlight: (index: number) => void;
  onSelect: (item: SuggestItem) => void;
  onOpenGuide?: () => void;
}

const KIND_LABELS: Record<string, string> = {
  TAG: 'Tag',
  WORD: 'Word',
  NUMBER: 'Number',
  SPEC: 'Spec',
  SPEC_RANGE: 'Spec',
  PHRASE: 'Phrase',
};

const MATCH_TYPE_META: Record<
  string,
  { label: string; tone: 'exact' | 'pattern' | 'confusion' | 'fuzzy' }
> = {
  EXACT: { label: 'Exact', tone: 'exact' },
  WILDCARD: { label: 'Wildcard', tone: 'pattern' },
  REGEX: { label: 'Regex', tone: 'pattern' },
  OCR_CONFUSION: { label: 'Lookalike', tone: 'confusion' },
  FUZZY: { label: 'Fuzzy', tone: 'fuzzy' },
};

const SIMILAR_MATCH_TYPES = new Set(['OCR_CONFUSION', 'FUZZY']);
const RENDER_CHUNK_SIZE = 60;
const SKELETON_ROWS = [0, 1, 2];

/**
 * Determines the effective token from the current input so autocomplete matches:
 * - Single term, wildcard (PT-*), or regex (/pattern/ or regex:pattern)
 * - Two-part tag prefix (like "PT 001") kept together
 * - Trailing token in multi-word phrases / boolean expressions
 */
export function getEffectiveSuggestToken(rawQuery: string): {
  token: string;
  isTrailing: boolean;
} {
  const s = rawQuery.trim();
  if (!s) return { token: '', isTrailing: false };
  if (s.toLowerCase().startsWith('regex:') && s.length > 6) {
    return { token: s, isTrailing: false };
  }
  if (s.startsWith('/') && s.length >= 3) {
    return { token: s.endsWith('/') ? s : `${s}/`, isTrailing: false };
  }
  if (rawQuery.endsWith(' ')) return { token: '', isTrailing: false };

  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const tok = parts[0].replace(/^["'(]+/, '');
    if (['AND', 'OR', 'NOT'].includes(tok.toUpperCase())) {
      return { token: '', isTrailing: false };
    }
    return { token: tok, isTrailing: false };
  }

  // Two-token tag prefix like "PT 001" -> keep whole tag together
  if (
    parts.length === 2 &&
    /^[A-Za-z]{1,4}$/.test(parts[0]) &&
    /^[0-9][A-Za-z0-9*?]*$/.test(parts[1])
  ) {
    return { token: s, isTrailing: false };
  }

  const last = parts[parts.length - 1].replace(/^["'(]+/, '');
  if (['AND', 'OR', 'NOT'].includes(last.toUpperCase()) || /^NEAR\/\d+$/i.test(last)) {
    return { token: '', isTrailing: false };
  }

  return { token: last, isTrailing: true };
}

/**
 * Splices a selected suggestion back into the user's search query.
 * Preserves leading phrase words / boolean operators and opening quotes/parens.
 */
export function applySuggestionToQuery(rawQuery: string, selectedTerm: string): string {
  const { token, isTrailing } = getEffectiveSuggestToken(rawQuery);
  if (!isTrailing || !token) {
    const leadWrap = rawQuery.match(/^\s*(["'(]+)/)?.[1] ?? '';
    return `${leadWrap}${selectedTerm}`;
  }

  const trimmedRight = rawQuery.replace(/\s+$/, '');
  const idx = trimmedRight.toLowerCase().lastIndexOf(token.toLowerCase());
  if (idx < 0) return selectedTerm;
  return `${trimmedRight.slice(0, idx)}${selectedTerm}`;
}

/** Highlights the matched prefix or substring inside the display term. */
function renderHighlightedTerm(displayTerm: string, needle: string): React.ReactNode {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle) return displayTerm;

  const lowerDisplay = displayTerm.toLowerCase();
  const lowerNeedle = cleanNeedle.toLowerCase();
  const directIdx = lowerDisplay.indexOf(lowerNeedle);
  if (directIdx >= 0) {
    return (
      <>
        {displayTerm.slice(0, directIdx)}
        <mark className="header-search-suggest-mark">
          {displayTerm.slice(directIdx, directIdx + cleanNeedle.length)}
        </mark>
        {displayTerm.slice(directIdx + cleanNeedle.length)}
      </>
    );
  }

  // Fallback for separator-agnostic matches (e.g. "PT001" matching "PT-001A")
  const compactNeedle = lowerNeedle.replace(/[\s\-_/.]+/g, '');
  if (!compactNeedle) return displayTerm;

  let needlePos = 0;
  let startIdx = -1;
  let endIdx = -1;
  for (let i = 0; i < lowerDisplay.length && needlePos < compactNeedle.length; i++) {
    const ch = lowerDisplay[i];
    if (/[\s\-_/.]/.test(ch)) {
      continue;
    }
    if (ch === compactNeedle[needlePos]) {
      if (startIdx === -1) startIdx = i;
      needlePos++;
      if (needlePos === compactNeedle.length) {
        endIdx = i + 1;
      }
    } else if (startIdx !== -1) {
      startIdx = -1;
      needlePos = 0;
    }
  }

  if (startIdx >= 0 && endIdx > startIdx) {
    return (
      <>
        {displayTerm.slice(0, startIdx)}
        <mark className="header-search-suggest-mark">
          {displayTerm.slice(startIdx, endIdx)}
        </mark>
        {displayTerm.slice(endIdx)}
      </>
    );
  }

  return displayTerm;
}

function getSourceDescriptor(sourceTypes: string[]): {
  label: string;
  title: string;
  tone: 'native' | 'ocr' | 'mixed';
} {
  const hasNative = sourceTypes.includes('NATIVE');
  const hasOcr = sourceTypes.includes('OCR');
  if (hasNative && hasOcr) {
    return { label: 'Mixed', title: 'Found in both native text and OCR', tone: 'mixed' };
  }
  if (hasOcr) {
    return { label: 'OCR', title: 'Indexed from OCR scan', tone: 'ocr' };
  }
  return { label: 'Native', title: 'Indexed from native PDF text', tone: 'native' };
}

export const SearchSuggestDropdown: React.FC<SearchSuggestDropdownProps> = ({
  listboxId,
  scope,
  query,
  effectiveToken,
  suggestions,
  totalCandidates,
  activeIndex,
  isLoading,
  hasFetched,
  errorMessage,
  sourceFilter = 'ALL',
  onHighlight,
  onSelect,
  onOpenGuide,
}) => {
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [prevSuggestions, setPrevSuggestions] = useState(suggestions);
  const [visibleCount, setVisibleCount] = useState(RENDER_CHUNK_SIZE);

  // Reset rendered chunk when the result set changes (render-time adjustment avoids effect cascade)
  if (prevSuggestions !== suggestions) {
    setPrevSuggestions(suggestions);
    setVisibleCount(
      activeIndex >= RENDER_CHUNK_SIZE
        ? Math.min(suggestions.length, activeIndex + RENDER_CHUNK_SIZE)
        : RENDER_CHUNK_SIZE
    );
  } else if (activeIndex >= visibleCount && suggestions.length > visibleCount) {
    // Expand rendered slice if keyboard navigation moves past the current chunk
    setVisibleCount(Math.min(suggestions.length, activeIndex + RENDER_CHUNK_SIZE));
  }

  useEffect(() => {
    if (activeIndex >= 0 && itemRefs.current[activeIndex]) {
      itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, visibleCount]);

  const handleListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (visibleCount >= suggestions.length) return;
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
      setVisibleCount((prev) => Math.min(suggestions.length, prev + RENDER_CHUNK_SIZE));
    }
  };

  const scopeLabel = scope === 'ALL_VAULT' ? 'Suggestions in vault' : 'Suggestions in this PDF';
  const showSkeleton = isLoading && suggestions.length === 0;
  const showEmpty = !isLoading && hasFetched && suggestions.length === 0;
  const displayNeedle = effectiveToken || query.trim();
  const visibleItems = suggestions.slice(0, visibleCount);
  const totalCount = Math.max(totalCandidates, suggestions.length);
  const detectedMode = query.trim() ? classifyQueryClient(query) : null;
  const showOverflow = totalCount > suggestions.length && suggestions.length > 0;

  const maxHitCount = useMemo(
    () => suggestions.reduce((max, item) => Math.max(max, item.hit_count), 0),
    [suggestions]
  );

  // Group direct matches vs OCR lookalikes / fuzzy typos while keeping flat keyboard indices
  const { directRows, similarRows } = useMemo(() => {
    const direct: Array<{ item: SuggestItem; index: number }> = [];
    const similar: Array<{ item: SuggestItem; index: number }> = [];
    visibleItems.forEach((item, index) => {
      if (SIMILAR_MATCH_TYPES.has(item.match_type)) {
        similar.push({ item, index });
      } else {
        direct.push({ item, index });
      }
    });
    return { directRows: direct, similarRows: similar };
  }, [visibleItems]);

  const showGroupLabels = directRows.length > 0 && similarRows.length > 0;

  const renderRow = (item: SuggestItem, idx: number) => {
    const isActive = idx === activeIndex;
    const matchMeta = MATCH_TYPE_META[item.match_type];
    const kindLabel = KIND_LABELS[item.term_kind];
    const showKindBadge =
      !matchMeta &&
      kindLabel &&
      (kindLabel !== 'Word' || !detectedMode || detectedMode.label !== 'Word');
    const source = getSourceDescriptor(item.source_types);
    const hitText = `${item.hit_count.toLocaleString()} indexed`;
    const locationText =
      scope === 'ALL_VAULT'
        ? `${item.doc_count} ${item.doc_count === 1 ? 'PDF' : 'PDFs'}`
        : `${item.page_count} ${item.page_count === 1 ? 'pg' : 'pgs'}`;
    const hitRatio =
      maxHitCount > 0 && suggestions.length > 1
        ? Math.max(8, Math.round((item.hit_count / maxHitCount) * 100))
        : 0;

    return (
      <button
        key={`${item.term}-${idx}`}
        ref={(el) => {
          itemRefs.current[idx] = el;
        }}
        id={`${listboxId}-opt-${idx}`}
        type="button"
        role="option"
        aria-selected={isActive}
        data-highlighted={isActive ? 'true' : 'false'}
        data-match-tone={matchMeta?.tone ?? 'direct'}
        className="header-search-suggest-item"
        onMouseEnter={() => onHighlight(idx)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onSelect(item)}
      >
        <span className="header-search-suggest-left">
          <span className="header-search-suggest-term">
            {renderHighlightedTerm(
              item.display_term,
              item.term_kind === 'PHRASE' ? query.trim() : displayNeedle
            )}
          </span>
          {matchMeta && (
            <span
              className={`header-search-suggest-badge header-search-suggest-badge--${matchMeta.tone}`}
            >
              {matchMeta.label}
            </span>
          )}
          {showKindBadge && (
            <span className="header-search-suggest-kind">{kindLabel}</span>
          )}
        </span>

        <span className="header-search-suggest-meta">
          <span
            className={`header-search-suggest-source header-search-suggest-source--${source.tone}`}
            title={source.title}
          >
            <span className="header-search-suggest-source-dot" aria-hidden="true" />
            <span>{source.label}</span>
          </span>

          <span className="header-search-suggest-stats">
            {hitRatio > 0 && (
              <span className="header-search-suggest-bar" aria-hidden="true">
                <span
                  className="header-search-suggest-bar-fill"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, hitRatio / 100))})` }}
                />
              </span>
            )}
            <span
              className="header-search-suggest-count"
              title="Raw index count before merging overlapping text, OCR, and bubbles. Press Enter for final match count."
            >
              {hitText} · {locationText}
            </span>
          </span>

          <span className="header-search-suggest-enter-slot" aria-hidden="true">
            {isActive && <CornerDownLeft size={16} strokeWidth={2} aria-hidden="true"/>}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div
      className="motion-dropdown-tl header-search-suggest-menu"
      role="region"
      aria-label={scopeLabel}
    >
      <div className="cp-tmpl-menu-head">
        <span className="cp-tmpl-menu-title-group">
          <span className="cp-tmpl-menu-title">{scopeLabel}</span>
          {totalCount > 0 && (
            <span
              className="cp-tmpl-menu-count"
              title={showOverflow ? `Showing top ${suggestions.length} of ${totalCount}` : undefined}
            >
              {showOverflow ? `${suggestions.length}/${totalCount}` : totalCount}
            </span>
          )}
          {detectedMode && (
            <span
              className="header-search-suggest-mode-pill"
              title={`Detected search mode: ${detectedMode.label}`}
            >
              {detectedMode.label}
            </span>
          )}
          {sourceFilter !== 'ALL' && (
            <span
              className="header-search-suggest-filter-pill"
              title={`Results filtered to ${sourceFilter === 'OCR' ? 'OCR scans' : 'native PDF text'}`}
            >
              {sourceFilter === 'OCR' ? 'OCR only' : 'Native only'}
            </span>
          )}
        </span>
        {isLoading ? (
          <span className="header-search-suggest-status" role="status">
            <BlockHopLoader size="xs" style={{ color: 'var(--primary)' }} />
            <span>Searching…</span>
          </span>
        ) : (
          <span className="cp-tmpl-kbd-hint" aria-hidden="true">
            <kbd className="cp-tmpl-kbd">Esc</kbd>
          </span>
        )}
      </div>

      {errorMessage ? (
        <div role="alert" className="ui-search-error">
          <span>{errorMessage}</span>
        </div>
      ) : showSkeleton ? (
        <div className="header-search-suggest-skeletons" aria-hidden="true">
          {SKELETON_ROWS.map((row) => (
            <div key={row} className="header-search-suggest-skeleton-row">
              <span
                className="header-search-suggest-skeleton-bar"
                style={{ width: row === 0 ? '42%' : row === 1 ? '34%' : '50%' }}
              />
              <span
                className="header-search-suggest-skeleton-bar header-search-suggest-skeleton-bar--meta"
                style={{ width: row === 0 ? '26%' : '20%' }}
              />
            </div>
          ))}
        </div>
      ) : showEmpty ? (
        <div className="header-search-suggest-empty" role="status">
          <SearchX size={16} className="header-search-suggest-empty-icon" aria-hidden="true" />
          <span className="header-search-suggest-empty-title">
            No indexed matches for &ldquo;{displayNeedle}&rdquo;
          </span>
          <span className="header-search-suggest-empty-desc">
            Press Enter to run a full search anyway, or check Search tips.
          </span>
        </div>
      ) : (
        <div
          id={listboxId}
          className={`cp-tmpl-list header-search-suggest-list${isLoading ? ' header-search-suggest-list--refreshing' : ''}`}
          role="listbox"
          aria-label={scopeLabel}
          aria-busy={isLoading}
          onScroll={handleListScroll}
        >
          {showGroupLabels ? (
            <>
              <div className="header-search-suggest-group" role="presentation">
                <div className="cp-tmpl-group-label header-search-suggest-group-label">
                  Direct matches
                </div>
                {directRows.map(({ item, index }) => renderRow(item, index))}
              </div>
              <div className="header-search-suggest-group" role="presentation">
                <div className="cp-tmpl-group-label header-search-suggest-group-label">
                  OCR lookalikes &amp; typos
                </div>
                {similarRows.map(({ item, index }) => renderRow(item, index))}
              </div>
            </>
          ) : (
            visibleItems.map((item, idx) => renderRow(item, idx))
          )}
        </div>
      )}

      {(showEmpty || suggestions.length > 0) && (
        <div className="header-search-suggest-foot">
          <div className="header-search-suggest-keys" aria-hidden="true">
            {suggestions.length > 0 && (
              <>
                <span>
                  <kbd className="cp-tmpl-kbd">↑↓</kbd> Move
                </span>
                <span>
                  <kbd className="cp-tmpl-kbd">Tab</kbd> Fill
                </span>
              </>
            )}
            <span>
              <kbd className="cp-tmpl-kbd">Enter</kbd> Search
            </span>
          </div>
          {onOpenGuide && (
            <button
              type="button"
              className="header-search-suggest-tips-link"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onOpenGuide}
              title="Open Help & user guide"
            >
              <BookOpen size={16} aria-hidden="true" />
              <span>Search tips</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
