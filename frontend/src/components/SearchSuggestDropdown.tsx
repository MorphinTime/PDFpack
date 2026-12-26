'use client';

import React, { useEffect, useRef, useState } from 'react';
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

const MATCH_MODE_LABELS: Record<string, string> = {
  WILDCARD: 'Wildcard',
  REGEX: 'Regex',
  OCR_CONFUSION: 'OCR lookalike',
  FUZZY: 'Fuzzy',
};

const RENDER_CHUNK_SIZE = 60;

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

  const scopeLabel = scope === 'ALL_VAULT' ? 'Matches in vault' : 'Matches in this PDF';
  const showEmpty = !isLoading && hasFetched && suggestions.length === 0;
  const displayNeedle = effectiveToken || query.trim();
  const visibleItems = suggestions.slice(0, visibleCount);
  const totalCount = Math.max(totalCandidates, suggestions.length);
  const detectedMode = query.trim() ? classifyQueryClient(query) : null;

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
            <span className="cp-tmpl-menu-count" aria-hidden="true">
              {totalCount}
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
        </span>
        {isLoading ? (
          <span className="header-search-suggest-status">Searching…</span>
        ) : (
          <span className="cp-tmpl-kbd-hint" aria-hidden="true">
            <kbd className="cp-tmpl-kbd">Esc</kbd>
          </span>
        )}
      </div>

      {showEmpty ? (
        <div className="header-search-suggest-empty" role="status">
          <span className="header-search-suggest-empty-title">
            No indexed matches for &ldquo;{displayNeedle}&rdquo;
          </span>
          <span>Press Enter to run a full search</span>
        </div>
      ) : (
        <div
          id={listboxId}
          className="cp-tmpl-list header-search-suggest-list"
          role="listbox"
          aria-label={scopeLabel}
          onScroll={handleListScroll}
        >
          {visibleItems.map((item, idx) => {
            const isActive = idx === activeIndex;
            const badgeLabel = MATCH_MODE_LABELS[item.match_type] || KIND_LABELS[item.term_kind] || 'Word';
            const isOcrOnly =
              item.source_types.length === 1 && item.source_types[0] === 'OCR';
            const hitText = `${item.hit_count} ${item.hit_count === 1 ? 'hit' : 'hits'}`;
            const locationText =
              scope === 'ALL_VAULT'
                ? `${item.doc_count} ${item.doc_count === 1 ? 'PDF' : 'PDFs'}`
                : `${item.page_count} ${item.page_count === 1 ? 'page' : 'pages'}`;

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
                className="header-search-suggest-item"
                onMouseEnter={() => onHighlight(idx)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelect(item)}
              >
                <span className="header-search-suggest-term">
                  {renderHighlightedTerm(
                    item.display_term,
                    item.term_kind === 'PHRASE' ? query.trim() : displayNeedle
                  )}
                </span>
                <span className="header-search-suggest-meta">
                  {isOcrOnly && (
                    <span
                      className="header-search-suggest-kind"
                      title="Indexed from OCR scan"
                    >
                      OCR
                    </span>
                  )}
                  <span className="header-search-suggest-kind">{badgeLabel}</span>
                  <span>
                    {hitText} · {locationText}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!showEmpty && suggestions.length > 0 && (
        <div className="header-search-suggest-foot">
          <div className="header-search-suggest-keys" aria-hidden="true">
            <span>
              <kbd className="cp-tmpl-kbd">↑↓</kbd> Move
            </span>
            <span>
              <kbd className="cp-tmpl-kbd">Tab</kbd> Fill
            </span>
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
            >
              Search tips
            </button>
          )}
        </div>
      )}
    </div>
  );
};
