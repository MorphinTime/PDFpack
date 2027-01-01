'use client';

import React, { useCallback } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { ExportMarkupBar } from './ExportMarkupBar';
import { SemanticRelatedSection } from './SemanticRelatedSection';
import { RollingNumber } from './RollingNumber';
import { BlockHopLoader } from './ui/CreativeLoaders';
import { useVirtualWindow } from '../hooks/useVirtualWindow';
import { setTutorialOpener } from '../lib/tutorialStorage';
import { setSearchTipsOpener } from './SearchTipsModal';
import {
  buildWorkpackSheetKeySet,
  makeSheetSelectionKey,
} from '../store/selectionHelpers';
import {
  Search,
  ArrowRight,
  AlertCircle,
  Zap,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import type { SearchHit } from '../types';
import {
  formatSearchCountSummary,
  groupSearchHitsByTier,
  resolveSearchCounts,
  type MatchCountGroup,
} from './evidence-matrix/matchHelpers';
import { useEvidenceMatrixScroll } from './evidence-matrix/useEvidenceMatrixScroll';
import { ZeroResultPanel } from './evidence-matrix/ZeroResultPanel';
import { MatchHitCard } from './evidence-matrix/MatchHitCard';

export const EvidenceMatrix: React.FC = () => {
  const {
    document,
    searchQuery,
    setSearchQuery,
    runSearch,
    searchScope,
    setSearchScope,
    exactOnly,
    includeFuzzy,
    searchError,
    loadMoreError,
    isLoadingMoreHits,
    loadMoreHits,
    loadAllRemainingHits,
    enableFuzzyAndSearch,
    searchResponse,
    activeHitIndex,
    setActiveHit,
    clearSearch,
    exportMarkupStyle,
    excludedHitIndicesForExport,
    toggleHitExclusionForExport,
    includeAllHitsForExport,
    excludeAllHitsForExport,
    isSearching,
    lastSearchQuery,
    vaultDocuments,
    setTutorialModal,
    setSearchTipsModal,
    isEvidenceMatrixCollapsed,
    toggleEvidenceMatrix,
    workpackSheets,
    toggleWorkpackSheetForDoc,
    startIndexingForDocument,
    isBackgroundIndexing,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      searchQuery: s.searchQuery,
      setSearchQuery: s.setSearchQuery,
      runSearch: s.runSearch,
      searchScope: s.searchScope,
      setSearchScope: s.setSearchScope,
      exactOnly: s.exactOnly,
      includeFuzzy: s.includeFuzzy,
      searchError: s.searchError,
      loadMoreError: s.loadMoreError,
      isLoadingMoreHits: s.isLoadingMoreHits,
      loadMoreHits: s.loadMoreHits,
      loadAllRemainingHits: s.loadAllRemainingHits,
      enableFuzzyAndSearch: s.enableFuzzyAndSearch,
      searchResponse: s.searchResponse,
      activeHitIndex: s.activeHitIndex,
      setActiveHit: s.setActiveHit,
      clearSearch: s.clearSearch,
      exportMarkupStyle: s.exportMarkupStyle,
      excludedHitIndicesForExport: s.excludedHitIndicesForExport,
      toggleHitExclusionForExport: s.toggleHitExclusionForExport,
      includeAllHitsForExport: s.includeAllHitsForExport,
      excludeAllHitsForExport: s.excludeAllHitsForExport,
      isSearching: s.isSearching,
      lastSearchQuery: s.lastSearchQuery,
      vaultDocuments: s.vaultDocuments,
      setTutorialModal: s.setTutorialModal,
      setSearchTipsModal: s.setSearchTipsModal,
      isEvidenceMatrixCollapsed: s.isEvidenceMatrixCollapsed,
      toggleEvidenceMatrix: s.toggleEvidenceMatrix,
      workpackSheets: s.workpackSheets,
      toggleWorkpackSheetForDoc: s.toggleWorkpackSheetForDoc,
      startIndexingForDocument: s.startIndexingForDocument,
      isBackgroundIndexing: s.isBackgroundIndexing,
    }))
  );

  const hitListContainerRef = React.useRef<HTMLDivElement>(null);
  const hitCardRefs = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const infiniteSentinelRef = React.useRef<HTMLDivElement>(null);
  const hasMoreHits = Boolean(searchResponse.pagination?.has_more);

  const searchCounts = resolveSearchCounts(searchResponse);
  const hasFullBreakdown = searchCounts.source === 'facets' || !searchCounts.isPartiallyLoaded;
  const hasSecondaryGroups = hasFullBreakdown && (searchCounts.variant > 0 || searchCounts.lookalike > 0);
  const countSummaryTitle = formatSearchCountSummary(searchCounts);

  const groupedHits = React.useMemo(
    () => groupSearchHitsByTier(searchResponse.hits),
    [searchResponse.hits]
  );

  const { displayEntries, hitIndexToDisplayIndex } = React.useMemo(() => {
    type DisplayEntry =
      | {
          kind: 'divider';
          key: string;
          group: MatchCountGroup;
          label: string;
          count: string;
          color: string;
          marginTop: string;
        }
      | {
          kind: 'hit';
          key: string;
          hit: SearchHit;
          hitIndex: number;
        };

    const entries: DisplayEntry[] = [];
    const indexMap = new Map<number, number>();
    const isFacetPartial = searchCounts.isPartiallyLoaded && searchCounts.source === 'facets';

    const sections: Array<{
      group: MatchCountGroup;
      label: string;
      items: typeof groupedHits.exact;
      count: string;
      color: string;
      marginTop: string;
    }> = [
      {
        group: 'exact',
        label: 'Exact matches',
        items: groupedHits.exact,
        count: isFacetPartial
          ? `${searchCounts.loaded.exact}/${searchCounts.exact}`
          : String(searchCounts.loaded.exact),
        color: 'var(--ink)',
        marginTop: '2px',
      },
      {
        group: 'variant',
        label: 'Variant matches',
        items: groupedHits.variant,
        count: isFacetPartial
          ? `${searchCounts.loaded.variant}/${searchCounts.variant}`
          : String(searchCounts.loaded.variant),
        color: 'var(--muted)',
        marginTop: '6px',
      },
      {
        group: 'lookalike',
        label: 'Lookalike & fuzzy matches',
        items: groupedHits.lookalike,
        count: isFacetPartial
          ? `${searchCounts.loaded.lookalike}/${searchCounts.lookalike}`
          : String(searchCounts.loaded.lookalike),
        color: 'var(--muted)',
        marginTop: '6px',
      },
    ];

    for (const section of sections) {
      if (section.items.length === 0) continue;
      if (groupedHits.showGroupDividers) {
        entries.push({
          kind: 'divider',
          key: `divider-${section.group}`,
          group: section.group,
          label: section.label,
          count: section.count,
          color: section.color,
          marginTop: section.marginTop,
        });
      }
      for (const { hit, hitIndex } of section.items) {
        indexMap.set(hitIndex, entries.length);
        entries.push({
          kind: 'hit',
          key: `${lastSearchQuery || ''}-${hit.document_id || ''}-${hit.page_number}-${hitIndex}`,
          hit,
          hitIndex,
        });
      }
    }

    return { displayEntries: entries, hitIndexToDisplayIndex: indexMap };
  }, [
    groupedHits,
    lastSearchQuery,
    searchCounts.exact,
    searchCounts.isPartiallyLoaded,
    searchCounts.loaded.exact,
    searchCounts.loaded.lookalike,
    searchCounts.loaded.variant,
    searchCounts.lookalike,
    searchCounts.source,
    searchCounts.variant,
  ]);

  const {
    shouldVirtualize: shouldVirtualizeHits,
    startIdx: hitStartIdx,
    endIdx: hitEndIdx,
    topSpacerHeight: hitTopSpacer,
    bottomSpacerHeight: hitBottomSpacer,
    onScroll: onHitListScroll,
    scrollToEstimatedIndex: scrollToDisplayIndex,
  } = useVirtualWindow({
    itemCount: displayEntries.length,
    containerRef: hitListContainerRef,
    threshold: 40,
    rowStridePx: 112,
    overscanRows: 8,
    resetKey: `${searchResponse.search_run_id ?? ''}:${isEvidenceMatrixCollapsed}`,
    scrollResetKey: searchResponse.search_run_id ?? '',
  });

  const scrollToHitIndex = useCallback(
    (hitIndex: number, behavior?: ScrollBehavior) => {
      const displayIdx = hitIndexToDisplayIndex.get(hitIndex);
      scrollToDisplayIndex(displayIdx ?? hitIndex, behavior);
    },
    [hitIndexToDisplayIndex, scrollToDisplayIndex]
  );

  useEvidenceMatrixScroll({
    hitListContainerRef,
    hitCardRefs,
    infiniteSentinelRef,
    isEvidenceMatrixCollapsed,
    hasMoreHits,
    isLoadingMoreHits,
    loadMoreError,
    hitsLength: searchResponse.hits.length,
    searchRunId: searchResponse.search_run_id,
    activeHitIndex,
    shouldVirtualizeHits,
    scrollToHitIndex,
    loadMoreHits,
  });

  const setCardRef = useCallback((idx: number, el: HTMLDivElement | null) => {
    if (el) {
      hitCardRefs.current.set(idx, el);
    } else {
      hitCardRefs.current.delete(idx);
    }
  }, []);

  const allHitIndices = searchResponse.hits.map((_, i) => i);
  const includedHitsCount = allHitIndices.filter(
    (idx) => !excludedHitIndicesForExport.includes(idx)
  ).length;
  const workpackPageSet = buildWorkpackSheetKeySet(workpackSheets);

  return (
    <section
      className={`side-pane side-pane--right${isEvidenceMatrixCollapsed ? ' side-pane--collapsed' : ''}`}
      style={{
        width: isEvidenceMatrixCollapsed ? '44px' : 'var(--side-pane-width)',
        minWidth: isEvidenceMatrixCollapsed ? '44px' : 'var(--side-pane-width)',
        maxWidth: isEvidenceMatrixCollapsed ? '44px' : 'var(--side-pane-width)',
        backgroundColor: 'var(--surface-alt)',
        borderLeft: '1px solid var(--neutral-1)',
        borderRight: '1px solid var(--neutral-1)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <button
        type="button"
        className="side-pane-strip"
        onClick={toggleEvidenceMatrix}
        tabIndex={isEvidenceMatrixCollapsed ? 0 : -1}
        aria-hidden={!isEvidenceMatrixCollapsed}
        title="Expand Matches panel"
        aria-label="Expand Matches panel"
      >
        <span className="pane-expand-icon" aria-hidden="true">
          <PanelRightOpen size={16} aria-hidden="true"/>
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            fontSize: '12px',
            fontWeight: 500,
            color: 'var(--ink)',
          }}
        >
          Matches
        </span>
        {searchResponse.total_hits > 0 && (
          <span
            style={{
              fontSize: '11px',
              fontWeight: 600,
              fontFamily: 'var(--font-mono)',
              color: 'var(--primary)',
              backgroundColor: 'var(--danger-surface)',
              border: '1px solid var(--danger-border)',
              borderRadius: 'var(--radius-xs)',
              padding: '2px 5px',
              lineHeight: 1.1,
            }}
            title={countSummaryTitle}
          >
            <RollingNumber
              key={`rail-hits-${searchResponse?.search_run_id ?? 'none'}`}
              value={searchCounts.total}
              ariaLive="polite"
            />
          </span>
        )}
      </button>

      <div
        className="side-pane-inner"
        aria-hidden={isEvidenceMatrixCollapsed}
        style={{
          width: 'var(--side-pane-width)',
          minWidth: 'var(--side-pane-width)',
          maxWidth: 'var(--side-pane-width)',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            minHeight: 'var(--pane-header-height)',
            flexShrink: 0,
            boxSizing: 'border-box',
            padding: '6px 10px 6px 14px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              minWidth: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                columnGap: '6px',
                rowGap: '3px',
                minWidth: 0,
                flex: 1,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  width: '100%',
                  lineHeight: 1.2,
                }}
              >
                <Search size={13} color="var(--primary)" style={{ flexShrink: 0 }} aria-hidden="true" />
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    lineHeight: 1.2,
                    color: 'var(--muted)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Matches
                </span>
              </div>
              <span
                title={countSummaryTitle}
                style={{
                  fontSize: '13px',
                  fontWeight: 600,
                  lineHeight: 1.2,
                  color: 'var(--ink)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {hasSecondaryGroups ? (
                  <>
                    <RollingNumber
                      key={`hdr-hits-${searchResponse?.search_run_id ?? 'none'}`}
                      value={searchCounts.exact}
                      ariaLive="polite"
                    />{' '}
                    exact
                  </>
                ) : (
                  <>
                    <RollingNumber
                      key={`hdr-hits-${searchResponse?.search_run_id ?? 'none'}`}
                      value={searchCounts.total}
                      ariaLive="polite"
                    />{' '}
                    {searchCounts.total === 1 ? 'match' : 'matches'}
                  </>
                )}
              </span>
              {hasFullBreakdown && searchCounts.total > 0 && (
                <span
                  className="search-loaded-pill"
                  title={`${searchCounts.variant} normalized variant ${searchCounts.variant === 1 ? 'match' : 'matches'}`}
                >
                  +{searchCounts.variant} variant
                </span>
              )}
              {hasSecondaryGroups && searchCounts.lookalike > 0 && (
                <span
                  className="search-loaded-pill"
                  title={`${searchCounts.lookalike} OCR lookalike or fuzzy ${searchCounts.lookalike === 1 ? 'match' : 'matches'}`}
                >
                  +{searchCounts.lookalike} lookalike
                </span>
              )}
              {hasMoreHits && (
                <span
                  className="search-loaded-pill"
                  title={`${searchCounts.loaded.total} of ${searchCounts.total} matches loaded. Scroll to load more.`}
                >
                  Loaded{' '}
                  <RollingNumber
                    key={`hdr-loaded-${searchResponse?.search_run_id ?? 'none'}`}
                    value={searchCounts.loaded.total}
                    ariaLive="off"
                  />
                  /{searchCounts.total}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
              <button
                type="button"
                className="pane-collapse-btn pane-collapse-btn--right"
                onClick={toggleEvidenceMatrix}
                title="Collapse Matches panel"
                aria-label="Collapse Matches panel"
              >
                <PanelRightClose size={16} />
              </button>
            </div>
          </div>
        </div>

        {searchResponse.hits.length > 0 && exportMarkupStyle !== 'NONE' && (
          <ExportMarkupBar
            markupStyle={exportMarkupStyle}
            includedCount={includedHitsCount}
            totalCount={searchResponse.hits.length}
            onSelectAll={async () => {
              if (hasMoreHits) {
                const ok = await loadAllRemainingHits();
                if (!ok) return;
                includeAllHitsForExport();
                return;
              }
              includeAllHitsForExport(allHitIndices);
            }}
            onSelectNone={() => excludeAllHitsForExport(allHitIndices)}
          />
        )}

        <div
          ref={hitListContainerRef}
          onScroll={onHitListScroll}
          style={{
            position: 'relative',
            flex: 1,
            overflowY: 'auto',
            overflowAnchor: 'none',
            padding: '12px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            backgroundColor: 'var(--canvas)',
          }}
        >
          {!document && searchScope !== 'ALL_VAULT' && searchResponse.hits.length === 0 ? (
            <div
              key="no-doc"
              className="ready-search-state"
              style={{ ['--pane-parent-pad-top' as string]: '12px' } as React.CSSProperties}
            >
              <div className="ready-search-icon-wrap" aria-hidden="true">
                <div className="ready-search-icon-badge">
                  <Search size={24} strokeWidth={1.9} />
                </div>
              </div>
              <span className="ready-search-title">No Document Active</span>
              <span className="ready-search-divider" aria-hidden="true" />
              <span className="ready-search-subtitle">
                Upload a PDF or switch to &quot;All vault&quot; to search all PDFs in the vault.
              </span>
              <button
                type="button"
                onClick={() => setSearchScope('ALL_VAULT')}
                className="btn-muted ready-search-cta"
              >
                <span>Switch to All vault</span>
                <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          ) : searchError ? (
            <div className="search-error-banner" role="alert">
              <div className="search-error-head">
                <AlertCircle size={15} aria-hidden="true" />
                <span>Check search syntax</span>
              </div>
              <p className="search-error-message">{searchError}</p>
              <div className="search-error-actions">
                <button
                  type="button"
                  className="header-search-opt-pill"
                  onClick={(e) => {
                    setTutorialOpener(e.currentTarget);
                    setTutorialModal(true, 2);
                  }}
                >
                  Open Help &amp; user guide
                </button>
                <button
                  type="button"
                  className="header-search-opt-pill"
                  onClick={clearSearch}
                >
                  Clear search
                </button>
              </div>
            </div>
          ) : searchResponse.hits.length === 0 ? (
            isSearching ? (
              <div className="evidence-searching" role="status" aria-live="polite" aria-busy="true">
                <div className="evidence-searching-status">
                  <BlockHopLoader size="sm" style={{ color: 'var(--primary)' }} />
                  <span>{searchScope === 'ALL_VAULT' ? 'Searching vault...' : 'Searching pages...'}</span>
                </div>
                {[0, 1, 2].map((skeletonIdx) => (
                  <div key={skeletonIdx} className="evidence-skeleton-card" aria-hidden="true">
                    <div className="evidence-skeleton-row">
                      <div className="ui-skeleton evidence-skeleton-bar evidence-skeleton-bar--title" />
                      <div className="ui-skeleton evidence-skeleton-bar evidence-skeleton-bar--pill" />
                    </div>
                    <div className="ui-skeleton evidence-skeleton-bar evidence-skeleton-bar--meta" />
                  </div>
                ))}
              </div>
            ) : lastSearchQuery || searchQuery.trim() ? (
              <ZeroResultPanel
                searchResponse={searchResponse}
                query={lastSearchQuery || searchQuery}
                searchScope={searchScope}
                vaultCount={vaultDocuments.length}
                includeFuzzy={includeFuzzy}
                exactOnly={exactOnly}
                document={document}
                isBackgroundIndexing={isBackgroundIndexing}
                setSearchQuery={setSearchQuery}
                runSearch={runSearch}
                enableFuzzyAndSearch={enableFuzzyAndSearch}
                setSearchScope={setSearchScope}
                setTutorialModal={setTutorialModal}
                setSearchTipsModal={setSearchTipsModal}
                startIndexingForDocument={startIndexingForDocument}
                clearSearch={clearSearch}
              />
            ) : (
              <div
                key={searchScope}
                className="ready-search-state"
                style={{ ['--pane-parent-pad-top' as string]: '12px' } as React.CSSProperties}
              >
                <div className="ready-search-icon-wrap" aria-hidden="true">
                  <div className="ready-search-icon-badge">
                    <Search size={24} strokeWidth={1.9} />
                  </div>
                </div>
                <span className="ready-search-title">
                  {searchScope === 'ALL_VAULT'
                    ? 'Ready to Search Entire Vault'
                    : document?.indexing_bypassed
                      ? isBackgroundIndexing
                        ? 'Indexing PDF'
                        : 'Not indexed yet'
                      : 'Ready to Search Document'}
                </span>
                <span className="ready-search-divider" aria-hidden="true" />
                <span className="ready-search-subtitle">
                  {searchScope === 'ALL_VAULT'
                    ? `Enter a tag, word, or pattern above to search across all ${vaultDocuments.length} drawings in your vault.`
                    : document?.indexing_bypassed
                      ? isBackgroundIndexing
                        ? 'Search unlocks automatically as pages finish indexing. Follow progress in the footer.'
                        : 'This PDF opened without OCR. Index it to search text and scanned pages.'
                      : 'Enter an equipment tag or query string above to search across all sheets.'}
                </span>
                {searchScope === 'ACTIVE_DOC' && document?.indexing_bypassed && !isBackgroundIndexing ? (
                  <button
                    type="button"
                    onClick={startIndexingForDocument}
                    className="btn-primary btn-press ready-search-cta"
                  >
                    <Zap size={16} aria-hidden="true" />
                    <span>Index now</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      setSearchTipsOpener(e.currentTarget);
                      setSearchTipsModal(true);
                    }}
                    className="btn-muted ready-search-cta"
                  >
                    <span>See search syntax</span>
                    <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            )
          ) : (
            <>
              {hitTopSpacer > 0 && (
                <div aria-hidden="true" style={{ height: `${hitTopSpacer}px`, flexShrink: 0 }} />
              )}
              {displayEntries.slice(hitStartIdx, hitEndIdx).map((entry) => {
                if (entry.kind === 'divider') {
                  return (
                    <div
                      key={entry.key}
                      data-match-section={entry.group}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        margin: `${entry.marginTop} 0 4px`,
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'var(--surface-alt)',
                        border: '1px solid var(--neutral-1)',
                        fontSize: '11px',
                        fontWeight: 600,
                        color: entry.color,
                      }}
                    >
                      <span>{entry.label}</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {entry.count}
                      </span>
                    </div>
                  );
                }

                const { hit, hitIndex: idx } = entry;
                const isExcluded = excludedHitIndicesForExport.includes(idx);
                const targetDocId = hit.document_id || document?.document_id;
                const isInWorkPack = Boolean(
                  targetDocId &&
                    workpackPageSet.has(makeSheetSelectionKey(targetDocId, hit.page_number))
                );
                const visibleCount = Math.min(searchResponse.hits.length, 10);
                const cardIdx = Math.min(idx, 9);
                const revIdx = Math.max(0, visibleCount - 1 - cardIdx);

                return (
                  <MatchHitCard
                    key={entry.key}
                    hit={hit}
                    idx={idx}
                    activeHitIndex={activeHitIndex}
                    searchResponse={searchResponse}
                    searchScope={searchScope}
                    activeDocumentId={document?.document_id}
                    activeDocumentFilename={document?.filename}
                    exportMarkupStyle={exportMarkupStyle}
                    isExcluded={isExcluded}
                    isInWorkPack={isInWorkPack}
                    cardIdx={cardIdx}
                    revIdx={revIdx}
                    setCardRef={setCardRef}
                    setActiveHit={setActiveHit}
                    toggleWorkpackSheetForDoc={toggleWorkpackSheetForDoc}
                    toggleHitExclusionForExport={toggleHitExclusionForExport}
                  />
                );
              })}
              {hitBottomSpacer > 0 && (
                <div aria-hidden="true" style={{ height: `${hitBottomSpacer}px`, flexShrink: 0 }} />
              )}
              {hasMoreHits && (
                <div
                  ref={infiniteSentinelRef}
                  className="search-infinite-footer"
                  role="status"
                  aria-live="polite"
                >
                  {loadMoreError ? (
                    <div className="search-infinite-error">
                      <span className="search-infinite-error-text">
                        <AlertCircle size={13} aria-hidden="true" />
                        <span>{loadMoreError}</span>
                      </span>
                      <button
                        type="button"
                        className="search-infinite-action-btn"
                        onClick={() => void loadMoreHits()}
                      >
                        Retry
                      </button>
                    </div>
                  ) : isLoadingMoreHits ? (
                    <div className="search-infinite-loading">
                      <span className="block-hop-loader" aria-hidden="true">
                        <span className="block-hop-dot" />
                        <span className="block-hop-dot" />
                        <span className="block-hop-dot" />
                      </span>
                      <span className="search-infinite-status">
                        Loading more matches…{' '}
                        <span className="search-infinite-count">
                          {searchResponse.hits.length} / {searchResponse.total_hits}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div className="search-infinite-idle">
                      <span className="search-infinite-status">
                        Showing{' '}
                        <span className="search-infinite-count">
                          {searchResponse.hits.length}
                        </span>{' '}
                        of{' '}
                        <span className="search-infinite-count">
                          {searchResponse.total_hits}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="search-infinite-action-btn"
                        onClick={() => void loadAllRemainingHits()}
                      >
                        Load all
                      </button>
                    </div>
                  )}
                </div>
              )}
              {!hasMoreHits && searchResponse.total_hits > 200 && (
                <div className="search-infinite-end" role="status" aria-live="polite">
                  <span className="search-infinite-end-rule" aria-hidden="true" />
                  <span>All {searchResponse.total_hits.toLocaleString()} matches loaded</span>
                  <span className="search-infinite-end-rule" aria-hidden="true" />
                </div>
              )}
            </>
          )}
          <SemanticRelatedSection />
        </div>
      </div>
    </section>
  );
};
