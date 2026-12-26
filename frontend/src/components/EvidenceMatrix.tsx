'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { MatchTier } from '../types';
import { getPageThumbnailUrl } from '../lib/api';
import { launchSheetFlight, launchSheetReturnFlight } from './SheetFlightOverlay';
import { launchCadStampFlight, triggerMarkupButtonPulse } from './CadStampOverlay';
import { ExportMarkupBar } from './ExportMarkupBar';
import { RollingNumber } from './RollingNumber';
import { buildZeroResultTips, SEARCH_MODES } from './searchGuide';
import { useVirtualWindow } from '../hooks/useVirtualWindow';
import {
  Target,
  Search,
  ArrowRight,
  X,
  Plus,
  Check,
  AlertCircle,
  Clock,
  ScanSearch,
  ShieldAlert,
  Zap,
  FileText,
  Database,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';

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
    searchSortBy,
    sourceFilter,
    tierFilter,
    searchError,
    loadMoreError,
    isLoadingMoreHits,
    setSearchSortBy,
    setSourceFilter,
    setTierFilter,
    loadMoreHits,
    loadAllRemainingHits,
    enableFuzzyAndSearch,
    searchResponse,
    activeHitIndex,
    setActiveHit,
    markHitVerified,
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
    searchSortBy: s.searchSortBy,
    sourceFilter: s.sourceFilter,
    tierFilter: s.tierFilter,
    searchError: s.searchError,
    loadMoreError: s.loadMoreError,
    isLoadingMoreHits: s.isLoadingMoreHits,
    setSearchSortBy: s.setSearchSortBy,
    setSourceFilter: s.setSourceFilter,
    setTierFilter: s.setTierFilter,
    loadMoreHits: s.loadMoreHits,
    loadAllRemainingHits: s.loadAllRemainingHits,
    enableFuzzyAndSearch: s.enableFuzzyAndSearch,
    searchResponse: s.searchResponse,
    activeHitIndex: s.activeHitIndex,
    setActiveHit: s.setActiveHit,
    markHitVerified: s.markHitVerified,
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
  const {
    shouldVirtualize: shouldVirtualizeHits,
    startIdx: hitStartIdx,
    endIdx: hitEndIdx,
    topSpacerHeight: hitTopSpacer,
    bottomSpacerHeight: hitBottomSpacer,
    onScroll: onHitListScroll,
    scrollToEstimatedIndex: scrollToHitIndex,
  } = useVirtualWindow({
    itemCount: searchResponse.hits.length,
    containerRef: hitListContainerRef,
    threshold: 40,
    rowStridePx: 112,
    overscanRows: 8,
    resetKey: `${searchResponse.search_run_id ?? ''}:${isEvidenceMatrixCollapsed}`,
    scrollResetKey: searchResponse.search_run_id ?? '',
  });

  // Infinite scroll: prefetch the next batch smoothly as the user nears the bottom.
  // Pauses while loading, collapsed, or after an error so failed calls never spin.
  React.useEffect(() => {
    if (isEvidenceMatrixCollapsed || !hasMoreHits || isLoadingMoreHits || loadMoreError) {
      return;
    }
    const root = hitListContainerRef.current;
    const sentinel = infiniteSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreHits();
        }
      },
      {
        root,
        rootMargin: '0px 0px 320px 0px',
        threshold: 0,
      }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    isEvidenceMatrixCollapsed,
    hasMoreHits,
    isLoadingMoreHits,
    loadMoreError,
    searchResponse.hits.length,
    loadMoreHits,
  ]);

  // Auto-scroll the active match card to the vertical center of the pane
  // whenever activeHitIndex changes (click, Page Rail, PDF Viewport, WorkPack, or keyboard nav).
  // Predicts the exact post-transition geometry of collapsing/expanding drawers so a single
  // smooth scroll lands squarely on center without double-jumps or overshoot.
  React.useEffect(() => {
    if (isEvidenceMatrixCollapsed || activeHitIndex < 0) return;

    const container = hitListContainerRef.current;
    if (!container) return;
    const card = hitCardRefs.current.get(activeHitIndex);
    if (!card) {
      if (shouldVirtualizeHits && activeHitIndex < searchResponse.hits.length) {
        scrollToHitIndex(activeHitIndex, 'auto');
      }
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const getCardOffsetTop = (el: HTMLElement): number => {
      if (el.offsetParent === container) return el.offsetTop;
      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      return elRect.top - containerRect.top + container.scrollTop;
    };

    const getInnerFullHeight = (el: HTMLElement): number => {
      const inner = el.querySelector<HTMLElement>('.hit-card-expand-inner');
      if (!inner) return 0;
      const style = window.getComputedStyle(inner);
      return (
        inner.offsetHeight +
        (parseFloat(style.marginTop) || 0) +
        (parseFloat(style.marginBottom) || 0)
      );
    };

    const computeFinalGeometry = () => {
      const liveContainer = hitListContainerRef.current;
      const liveCard = hitCardRefs.current.get(activeHitIndex);
      if (!liveContainer || !liveCard || !liveContainer.contains(liveCard)) return null;

      let openHeightAbove = 0;
      let openHeightBelow = 0;
      hitCardRefs.current.forEach((otherCard, idx) => {
        if (idx === activeHitIndex || !liveContainer.contains(otherCard)) return;
        const drawer = otherCard.querySelector<HTMLElement>('.hit-card-expand');
        const currentH = drawer ? drawer.offsetHeight : 0;
        if (currentH <= 0) return;
        if (idx < activeHitIndex) {
          openHeightAbove += currentH;
        } else {
          openHeightBelow += currentH;
        }
      });

      const targetDrawer = liveCard.querySelector<HTMLElement>('.hit-card-expand');
      const targetDrawerCurrentH = targetDrawer ? targetDrawer.offsetHeight : 0;
      const targetDrawerFinalH = getInnerFullHeight(liveCard);
      const targetExpandDelta = targetDrawerFinalH - targetDrawerCurrentH;

      const finalCardTop = getCardOffsetTop(liveCard) - openHeightAbove;
      const finalCardHeight = liveCard.offsetHeight + targetExpandDelta;
      const finalScrollHeight =
        liveContainer.scrollHeight - openHeightAbove - openHeightBelow + targetExpandDelta;
      const currentMaxScrollTop = Math.max(
        0,
        liveContainer.scrollHeight - liveContainer.clientHeight
      );
      const finalMaxScrollTop = Math.max(0, finalScrollHeight - liveContainer.clientHeight);

      const rawTargetTop =
        finalCardHeight >= liveContainer.clientHeight - 24
          ? finalCardTop - 12
          : finalCardTop - liveContainer.clientHeight / 2 + finalCardHeight / 2;

      return {
        container: liveContainer,
        targetDrawer,
        currentMaxScrollTop,
        clampedTop: Math.max(0, Math.min(finalMaxScrollTop, rawTargetTop)),
      };
    };

    let cancelledByUser = false;
    let clampedRetryArmed = false;
    const targetDrawer = card.querySelector<HTMLElement>('.hit-card-expand');

    const onUserScrollIntent = () => {
      cancelledByUser = true;
      clampedRetryArmed = false;
    };

    const onDrawerTransitionEnd = (e: TransitionEvent) => {
      if (
        !clampedRetryArmed ||
        cancelledByUser ||
        e.target !== targetDrawer ||
        e.propertyName !== 'grid-template-rows'
      ) {
        return;
      }
      clampedRetryArmed = false;
      const geom = computeFinalGeometry();
      if (!geom) return;
      if (Math.abs(geom.clampedTop - geom.container.scrollTop) > 4) {
        geom.container.scrollTo({
          top: geom.clampedTop,
          behavior: prefersReduced ? 'auto' : 'smooth',
        });
      }
    };

    container.addEventListener('wheel', onUserScrollIntent, { passive: true });
    container.addEventListener('touchstart', onUserScrollIntent, { passive: true });
    container.addEventListener('pointerdown', onUserScrollIntent, { passive: true });
    targetDrawer?.addEventListener('transitionend', onDrawerTransitionEnd);

    const rafId = window.requestAnimationFrame(() => {
      if (cancelledByUser) return;
      const geom = computeFinalGeometry();
      if (!geom) return;

      // Only arm a post-expand follow-up if the final scroll target exceeds the
      // container's current maxScrollTop (e.g., expanding the last card in the list).
      clampedRetryArmed = geom.clampedTop > geom.currentMaxScrollTop + 2;

      if (Math.abs(geom.clampedTop - geom.container.scrollTop) > 4) {
        geom.container.scrollTo({
          top: geom.clampedTop,
          behavior: prefersReduced ? 'auto' : 'smooth',
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      container.removeEventListener('wheel', onUserScrollIntent);
      container.removeEventListener('touchstart', onUserScrollIntent);
      container.removeEventListener('pointerdown', onUserScrollIntent);
      targetDrawer?.removeEventListener('transitionend', onDrawerTransitionEnd);
    };
  }, [activeHitIndex, searchResponse.search_run_id, searchResponse.hits.length, isEvidenceMatrixCollapsed, shouldVirtualizeHits, scrollToHitIndex]);

  // Smart zero-result diagnostics helper
  const getZeroResultConfig = () => {
    const reason = searchResponse.zero_result_reason;
    const query = lastSearchQuery || searchQuery;
    const pagesScanned = searchResponse.pages_scanned ?? 0;
    const unindexedCount = searchResponse.unindexed_pages?.length ?? 0;

    if (reason === 'TIMEOUT') {
      return {
        icon: <Clock size={24} strokeWidth={1.5} color="var(--status-warning)" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'Search timed out',
        titleColor: '#B45309',
        subtitle: 'The regex pattern exceeded the 1.5s budget',
        badge: { label: 'Timeout', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    if (searchScope === 'ALL_VAULT') {
      if (reason === 'NO_INDEXED_CONTENT' || vaultDocuments.length === 0) {
        return {
          icon: <Database size={24} strokeWidth={1.5} color="var(--status-warning)" />,
          iconBg: 'rgba(217, 119, 6, 0.08)',
          iconBorder: 'rgba(217, 119, 6, 0.2)',
          title: 'No indexed vault content',
          titleColor: '#B45309',
          subtitle: 'Upload PDFs and index them to search across the vault',
          badge: { label: 'Empty vault', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
        };
      }

      if (reason === 'PARTIAL_COVERAGE') {
        return {
          icon: <ShieldAlert size={24} strokeWidth={1.5} color="var(--status-warning)" />,
          iconBg: 'rgba(217, 119, 6, 0.08)',
          iconBorder: 'rgba(217, 119, 6, 0.2)',
          title: 'No matches in vault',
          titleColor: '#92400E',
          subtitle: `Scanned ${pagesScanned} ${pagesScanned === 1 ? 'sheet' : 'sheets'}. Some sheets could not be read.`,
          badge: { label: 'Partial coverage', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
        };
      }

      return {
        icon: <ScanSearch size={24} strokeWidth={1.5} color="var(--primary)" />,
        iconBg: 'var(--danger-surface)',
        iconBorder: 'var(--danger-border)',
        title: 'No matches in vault',
        titleColor: 'var(--ink)',
        subtitle: `Checked ${pagesScanned} ${pagesScanned === 1 ? 'page' : 'pages'} across ${vaultDocuments.length} PDFs. "${query}" was not found.`,
        badge: { label: 'All vault checked', bg: 'var(--success-surface)', color: 'var(--success-text)', border: '1px solid var(--success-border)' },
      };
    }

    if (reason === 'NO_INDEXED_CONTENT') {
      return {
        icon: <ShieldAlert size={24} color="#D97706" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'No indexed text',
        titleColor: '#B45309',
        subtitle: 'Index this PDF first to search its pages',
        badge: { label: 'Not indexed', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    if (reason === 'PARTIAL_COVERAGE') {
      return {
        icon: <ShieldAlert size={24} color="#D97706" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'No matches found',
        titleColor: '#92400E',
        subtitle: `Checked ${pagesScanned} indexed page${pagesScanned !== 1 ? 's' : ''}. ${unindexedCount} could not be read.`,
        badge: { label: 'Partial coverage', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    // Default: NO_MATCH (clean full coverage, just no hit)
    return {
      icon: <ScanSearch size={24} color="var(--muted)" />,
      iconBg: 'var(--canvas)',
      iconBorder: 'var(--neutral-1)',
      title: 'No matches found',
      titleColor: 'var(--ink)',
      subtitle: `Checked ${pagesScanned} page${pagesScanned !== 1 ? 's' : ''}. "${query}" was not found.`,
      badge: { label: 'Full coverage', bg: '#F0FDF4', color: '#059669', border: '1px solid rgba(5, 150, 105, 0.25)' },
    };
  };

  const getTierBadge = (tier: MatchTier) => {
    switch (tier) {
      case 'EXACT_NATIVE':
        return {
          label: 'Native',
          bg: 'var(--success-surface)',
          color: 'var(--success-text)',
          dotColor: '#059669',
          border: '1px solid var(--success-border)',
        };
      case 'EXACT_OCR':
        return {
          label: 'OCR',
          bg: '#F0F9FF',
          color: '#0369A1',
          dotColor: '#0284C7',
          border: '1px solid rgba(2, 132, 199, 0.3)',
        };
      case 'NORMALIZED_VARIANT':
        return {
          label: 'Variant',
          bg: '#FEF9E7',
          color: '#B45309',
          dotColor: '#D97706',
          border: '1px solid rgba(217, 119, 6, 0.3)',
        };
      case 'OCR_CONFUSION':
        return {
          label: 'Lookalike',
          bg: '#F5F3FF',
          color: '#6D28D9',
          dotColor: '#7C3AED',
          border: '1px solid rgba(124, 58, 237, 0.3)',
        };
      case 'FUZZY_CANDIDATE':
        return {
          label: 'Fuzzy',
          bg: '#FFF7ED',
          color: '#C2410C',
          dotColor: '#EA580C',
          border: '1px solid rgba(234, 88, 12, 0.3)',
        };
    }
  };

  const allHitIndices = searchResponse.hits.map((_, i) => i);
  const includedHitsCount = allHitIndices.filter(
    (idx) => !excludedHitIndicesForExport.includes(idx)
  ).length;
  const workpackPageSet = new Set(
    workpackSheets.map((s) => `${s.documentId}::${s.pageNumber}`)
  );
  const formatSearchType = (value?: string) => {
    if (!value) return 'Auto';
    const map: Record<string, string> = {
      AUTO: 'Auto',
      WORD: 'Word',
      TAG: 'Tag',
      EXACT: 'Exact',
      NUMBER: 'Number',
      'SPEC / SYMBOL': 'Spec / symbol',
      SPEC_RANGE: 'Spec range',
      PHRASE: 'Phrase',
      REGEX: 'Regex',
      FUZZY: 'Fuzzy',
      BOOLEAN: 'Boolean',
      PROXIMITY: 'Proximity',
      WILDCARD: 'Wildcard',
    };
    const key = value.toUpperCase();
    return map[key] ?? value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ');
  };

  return (
    <section
      className={`side-pane side-pane--right${isEvidenceMatrixCollapsed ? ' side-pane--collapsed' : ''}`}
      style={{
        width: isEvidenceMatrixCollapsed ? '44px' : '340px',
        minWidth: isEvidenceMatrixCollapsed ? '44px' : '340px',
        backgroundColor: 'var(--surface-alt)',
        borderLeft: '1px solid var(--neutral-1)',
        borderRight: '1px solid var(--neutral-1)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Collapsed Vertical Strip (kept mounted for smooth crossfade) */}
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
          <PanelRightOpen size={15} />
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            fontSize: '11.5px',
            fontWeight: 600,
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
            title={`${searchResponse.total_hits} matches`}
          >
            <RollingNumber value={searchResponse.total_hits} ariaLive="polite" />
          </span>
        )}
      </button>

      {/* Expanded Pane Content (fixed inner width prevents squish during transition) */}
      <div
        className="side-pane-inner"
        aria-hidden={isEvidenceMatrixCollapsed}
        style={{
          width: '340px',
        }}
      >
      {/* Pane Header Cockpit */}
      <div
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 10px 0 14px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          backgroundColor: 'var(--surface-alt)',
        }}
      >
        {/* Row 1: Match Count & Navigation / Clear / Collapse Actions */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            minWidth: 0,
          }}
        >
          {/* Left: Primary Match Count */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
            <span
              style={{
                fontSize: '13px',
                fontWeight: 600,
                lineHeight: 1.2,
                color: 'var(--ink)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              <RollingNumber value={searchResponse.total_hits} ariaLive="polite" />{' '}
              {searchResponse.total_hits === 1 ? 'match' : 'matches'}
            </span>
            {hasMoreHits && (
              <span
                className="search-loaded-pill"
                title={`${searchResponse.hits.length} of ${searchResponse.total_hits} matches loaded. Scroll to load more.`}
              >
                <RollingNumber value={searchResponse.hits.length} ariaLive="off" /> loaded
              </span>
            )}
          </div>

          {/* Right: Collapse Action */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
            <button
              type="button"
              className="pane-collapse-btn pane-collapse-btn--right"
              onClick={toggleEvidenceMatrix}
              title="Collapse Matches panel"
              aria-label="Collapse Matches panel"
            >
              <PanelRightClose size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Facet & sort strip when results or active filters exist */}
      {(searchResponse.hits.length > 0 || sourceFilter !== 'ALL' || tierFilter !== 'ALL') && !searchError && (
        <div className="search-facet-bar" role="region" aria-label="Filter and sort results">
          <div className="search-facet-chips">
            {searchResponse.facets?.by_source_type &&
              Object.entries(searchResponse.facets.by_source_type).map(([src, count]) => {
                const isActive = sourceFilter === src;
                const label = src === 'OCR' ? 'OCR' : 'Native';
                return (
                  <button
                    key={src}
                    type="button"
                    className="header-search-opt-pill search-facet-chip"
                    aria-pressed={isActive}
                    data-active={isActive ? 'true' : 'false'}
                    onClick={() => setSourceFilter(isActive ? 'ALL' : (src as 'NATIVE' | 'OCR'))}
                  >
                    <span>{label}</span>
                    <span className="search-facet-count">{count}</span>
                  </button>
                );
              })}
            {tierFilter !== 'ALL' && (
              <button
                type="button"
                className="header-search-opt-pill search-facet-chip"
                aria-pressed={true}
                data-active="true"
                onClick={() => setTierFilter('ALL')}
              >
                <span>{getTierBadge(tierFilter).label}</span>
                <X size={10} aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="button"
            className="search-sort-cycle-btn"
            onClick={() => {
              const order = ['PAGE', 'RELEVANCE', 'CONFIDENCE'] as const;
              const next = order[(order.indexOf(searchSortBy) + 1) % order.length];
              setSearchSortBy(next);
            }}
            title="Cycle result sort order"
            aria-label={`Sort order: ${searchSortBy}. Click to change.`}
          >
            Sort: {searchSortBy === 'PAGE' ? 'Page' : searchSortBy === 'RELEVANCE' ? 'Relevance' : 'Confidence'}
          </button>
        </div>
      )}

      {/* Export Markup Batch Actions Bar */}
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

      {/* Hit Cards List */}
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
            <span className="ready-search-title">
              No Document Active
            </span>
            <span className="ready-search-divider" aria-hidden="true" />
            <span className="ready-search-subtitle">
              Upload an engineering drawing book or switch search mode to &quot;All Vault PDFs&quot; to search across all drawings.
            </span>
            <button
              type="button"
              onClick={() => setSearchScope('ALL_VAULT')}
              className="btn-muted ready-search-cta"
            >
              <span>Search entire vault</span>
              <ArrowRight size={13} strokeWidth={2.2} aria-hidden="true" />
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
                onClick={() => setTutorialModal(true, 2)}
              >
                Open search guide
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
            // Searching in-progress pulse state
            <div
              style={{
                padding: '36px 16px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '12px',
              }}
            >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Search size={20} color="var(--primary)" className="spin-slow" />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center' }}>
                  <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                    {searchScope === 'ALL_VAULT' ? 'Searching vault' : 'Searching pages'}
                  </span>
                  <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                    {searchScope === 'ALL_VAULT' ? 'Checking all vault PDFs' : 'Checking indexed text'}
                  </span>
                </div>
            </div>
          ) : lastSearchQuery || searchQuery.trim() ? (
            // Smart zero-result diagnostic panel
            (() => {
              const cfg = getZeroResultConfig();
              return (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0',
                    flex: 1,
                  }}
                >
                  {/* Zero Result Hero Block */}
                  <div
                    style={{
                      padding: '24px 16px 20px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '12px',
                      backgroundColor: 'var(--canvas)',
                    }}
                  >
                    {/* Icon */}
                    <div
                      style={{
                        width: '52px',
                        height: '52px',
                        borderRadius: '50%',
                        background: cfg.iconBg,
                        border: `1px solid ${cfg.iconBorder}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {cfg.icon}
                    </div>

                    {/* Title + Coverage Badge */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: cfg.titleColor, textAlign: 'center' }}>
                        {cfg.title}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 500,
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-xs)',
                          backgroundColor: cfg.badge.bg,
                          color: cfg.badge.color,
                          border: cfg.badge.border,
                        }}
                      >
                        {cfg.badge.label}
                      </span>
                    </div>

                    {/* Query pill */}
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'var(--surface-alt)',
                        border: '1px solid var(--neutral-1)',
                        maxWidth: '100%',
                      }}
                    >
                      <Search size={11} color="var(--muted)" style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          fontSize: '12px',
                          fontWeight: 600,
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--ink)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '200px',
                        }}
                        title={lastSearchQuery || searchQuery}
                      >
                        {lastSearchQuery || searchQuery}
                      </span>
                    </div>

                    {/* Subtitle / scope description */}
                    <p
                      style={{
                        fontSize: '11.5px',
                        color: 'var(--muted)',
                        lineHeight: '1.5',
                        textAlign: 'center',
                        margin: 0,
                      }}
                    >
                      {cfg.subtitle}
                    </p>

                    {/* Telemetry row */}
                    {searchResponse.execution_time_ms !== undefined && searchResponse.execution_time_ms > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: '10px',
                          color: 'var(--faint)',
                          fontFamily: 'var(--font-mono)',
                          flexWrap: 'wrap',
                          justifyContent: 'center',
                        }}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            backgroundColor: 'var(--surface-alt)',
                            border: '1px solid var(--neutral-1)',
                          }}
                        >
                          <Clock size={9} />
                          <RollingNumber value={Math.round(searchResponse.execution_time_ms)} suffix="ms" ariaLive="off" />
                        </span>
                        {searchScope === 'ALL_VAULT' && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              backgroundColor: 'var(--surface-alt)',
                              border: '1px solid var(--neutral-1)',
                            }}
                          >
                            <Database size={9} />
                            <RollingNumber value={searchResponse.documents_scanned ?? vaultDocuments.length} suffix=" docs" ariaLive="off" />
                          </span>
                        )}
                        {(searchResponse.pages_scanned ?? 0) > 0 && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              backgroundColor: 'var(--surface-alt)',
                              border: '1px solid var(--neutral-1)',
                            }}
                          >
                            <Target size={9} />
                            <RollingNumber value={searchResponse.pages_scanned ?? 0} suffix=" pg" ariaLive="off" />
                          </span>
                        )}
                        {(searchResponse.regions_scanned ?? 0) > 0 && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              backgroundColor: 'var(--surface-alt)',
                              border: '1px solid var(--neutral-1)',
                            }}
                          >
                            <ScanSearch size={9} />
                            <RollingNumber value={(searchResponse.regions_scanned ?? 0).toLocaleString()} suffix=" rgn" ariaLive="off" />
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Action CTA + Query-Aware Recovery Tips */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderTop: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--canvas)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    {(() => {
                      const tips = buildZeroResultTips({
                        query: lastSearchQuery || searchQuery,
                        reason: searchResponse.zero_result_reason,
                        scope: searchScope,
                        vaultCount: vaultDocuments.length,
                        includeFuzzy,
                        exactOnly,
                      });
                      if (tips.length === 0) return null;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '2px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)' }}>
                            Try another way
                          </span>
                          {tips.map((tip) => (
                            <button
                              key={tip.id}
                              type="button"
                              className="search-recovery-tip"
                              onClick={() => {
                                if (tip.action.kind === 'query') {
                                  setSearchQuery(tip.action.value);
                                  runSearch();
                                } else if (tip.action.kind === 'fuzzy') {
                                  enableFuzzyAndSearch();
                                } else if (tip.action.kind === 'vault') {
                                  setSearchScope('ALL_VAULT');
                                } else if (tip.action.kind === 'guide') {
                                  setTutorialModal(true, 2);
                                }
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div className="search-recovery-tip-title">
                                  {tip.label}
                                </div>
                                <div className="search-recovery-tip-desc">
                                  {tip.detail}
                                </div>
                              </div>
                              <ArrowRight
                                size={13}
                                color="var(--primary)"
                                className="search-recovery-tip-arrow"
                                aria-hidden="true"
                              />
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                    {searchScope === 'ACTIVE_DOC' &&
                      document?.indexing_bypassed &&
                      !isBackgroundIndexing && (
                        <button
                          type="button"
                          className="btn-primary btn-press"
                          onClick={startIndexingForDocument}
                          style={{
                            width: '100%',
                            height: '34px',
                            fontSize: '12px',
                          }}
                        >
                          <Zap size={13} aria-hidden="true" />
                          <span>Index now</span>
                        </button>
                      )}
                    <button
                      type="button"
                      className="btn-press-soft"
                      onClick={clearSearch}
                      style={{
                        width: '100%',
                        height: '32px',
                        borderRadius: 'var(--radius-xs)',
                        border: '1px solid var(--neutral-1)',
                        backgroundColor: 'var(--surface-alt)',
                        color: 'var(--muted)',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = 'var(--canvas)';
                        e.currentTarget.style.color = 'var(--ink)';
                        e.currentTarget.style.borderColor = '#B8B8C6';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                        e.currentTarget.style.color = 'var(--muted)';
                        e.currentTarget.style.borderColor = 'var(--neutral-1)';
                      }}
                    >
                      <X size={12} strokeWidth={2} />
                      Clear search
                    </button>
                    <button
                      type="button"
                      className="search-recovery-guide-link"
                      onClick={() => setTutorialModal(true, 2)}
                    >
                      See all {SEARCH_MODES.length} search modes
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            // Ready to search state (no query entered yet)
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
                  <Zap size={13} aria-hidden="true" />
                  <span>Index now</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTutorialModal(true, 2)}
                  className="btn-muted ready-search-cta"
                >
                  <span>See search syntax</span>
                  <ArrowRight size={13} strokeWidth={2.2} aria-hidden="true" />
                </button>
              )}
            </div>
          )
        ) : (
          <>
          {hitTopSpacer > 0 && (
            <div aria-hidden="true" style={{ height: `${hitTopSpacer}px`, flexShrink: 0 }} />
          )}
          {searchResponse.hits.slice(hitStartIdx, hitEndIdx).map((hit, localIdx) => {
            const idx = hitStartIdx + localIdx;
            const globalIndex = idx;
            const isTarget = activeHitIndex === idx;
            const badge = getTierBadge(hit.match_tier);
            const isExcluded = globalIndex >= 0 && excludedHitIndicesForExport.includes(globalIndex);
            const isVaultMode = searchScope === 'ALL_VAULT' || Boolean(hit.filename);
            const docName = hit.filename || document?.filename || 'Document';

            // Filter out synthetic fallback snippets that repeat the matched token and sheet
            const isSyntheticSnippet =
              !hit.context_snippet ||
              /^(MATCH|PHRASE|BUBBLE TAG|FUZZY)\s*\[.*\]\s*(FOUND|RECORDED)\s*ON\s*PAGE/i.test(hit.context_snippet.trim()) ||
              hit.context_snippet.trim().toLowerCase() === hit.matched_text.trim().toLowerCase();
            const hasRealContext = !isSyntheticSnippet && hit.context_snippet.trim().length > 0;

            const targetDocId = hit.document_id || document?.document_id;
            const isInWorkPack = Boolean(
              targetDocId && workpackPageSet.has(`${targetDocId}::${hit.page_number}`)
            );
            const confidencePct = Math.round(hit.confidence * 100);
            const isNotableTier = hit.match_tier !== 'EXACT_NATIVE';
            const isMarkedForExport = !isExcluded && exportMarkupStyle !== 'NONE';
            const exportLabel = exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight';
            const visibleCount = Math.min(searchResponse.hits.length, 10);
            const cardIdx = Math.min(idx, 9);
            const revIdx = Math.max(0, visibleCount - 1 - cardIdx);

            return (
              <div
                key={`${lastSearchQuery || ''}-${hit.document_id || ''}-${hit.page_number}-${idx}`}
                ref={(el) => {
                  if (el) {
                    hitCardRefs.current.set(idx, el);
                  } else {
                    hitCardRefs.current.delete(idx);
                  }
                }}
                className="pane-card-slot"
                style={
                  {
                    '--card-i': cardIdx,
                    '--card-rev-i': revIdx,
                  } as React.CSSProperties
                }
              >
                <div
                  className={`pane-card-item${isTarget ? ' pane-card-item--active' : ''}`}
                  onClick={() => setActiveHit(globalIndex >= 0 ? globalIndex : idx)}
                  style={{
                    borderRadius: '6px',
                    padding: '9px 10px 9px 12px',
                    backgroundColor: isTarget ? '#FFFFFF' : '#FAFAFC',
                    border: isTarget
                      ? '1px solid rgba(229, 50, 45, 0.35)'
                      : '1px solid var(--neutral-1)',
                    boxShadow: isTarget
                      ? 'inset 3px 0 0 var(--primary), 0 1px 4px rgba(15, 23, 42, 0.06)'
                      : 'none',
                    opacity: 1,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    position: 'relative',
                  }}
                onMouseEnter={(e) => {
                  if (!isTarget) {
                    e.currentTarget.style.backgroundColor = '#FFFFFF';
                    e.currentTarget.style.borderColor = '#C4C4D0';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isTarget) {
                    e.currentTarget.style.backgroundColor = '#FAFAFC';
                    e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  }
                }}
              >
                {/* Row 1: Matched text (+ non-native dot) and read-only status chips when collapsed */}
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
                      gap: '6px',
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <span
                      style={{
                        fontSize: '13.5px',
                        fontWeight: 600,
                        color: 'var(--ink)',
                        textDecoration: 'none',
                        letterSpacing: '-0.01em',
                        lineHeight: 1.25,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        minWidth: 0,
                      }}
                    >
                      {hit.matched_text}
                    </span>
                    {isNotableTier && (
                      <span
                        title={`${badge.label} ${confidencePct}%`}
                        aria-label={`${badge.label} match, ${confidencePct}% confidence`}
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          backgroundColor: badge.dotColor,
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </div>

                  {/* Read-only status tags on unselected cards; interactive toggles live inside the expanded drawer */}
                  {!isTarget ? (
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        flexShrink: 0,
                      }}
                    >
                      <span
                        className={`hit-status-chip${isInWorkPack ? ' hit-status-chip--pack' : ' hit-status-chip--neutral'}`}
                      >
                        {isInWorkPack && <Check size={10} strokeWidth={2.8} aria-hidden="true" />}
                        <span>{isInWorkPack ? 'In pack' : 'Not in pack'}</span>
                      </span>
                      {isMarkedForExport && (
                        <span
                          className={`hit-status-chip${
                            exportMarkupStyle === 'CALLOUT_BOX'
                              ? ' hit-status-chip--cad'
                              : ' hit-status-chip--highlight'
                          }`}
                        >
                          <span>{exportLabel}</span>
                        </span>
                      )}
                    </div>
                  ) : isNotableTier ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '10.5px',
                        fontWeight: 500,
                        color: badge.color,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      <span>{badge.label}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                        <RollingNumber value={confidencePct} suffix="%" ariaLive="off" />
                      </span>
                    </span>
                  ) : null}
                </div>

                {/* Row 2: Dedicated full-width filename + sheet number in both collapsed and selected states */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '11px',
                    lineHeight: 1.3,
                    color: 'var(--muted)',
                    minWidth: 0,
                  }}
                >
                  {isVaultMode && (
                    <>
                      <FileText
                        size={11}
                        color={isTarget ? 'var(--ink)' : 'var(--faint)'}
                        style={{ flexShrink: 0 }}
                        aria-hidden="true"
                      />
                      <span
                        title={docName}
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                          flex: '0 1 auto',
                        }}
                      >
                        {docName}
                      </span>
                      <span style={{ color: 'var(--faint)', flexShrink: 0 }} aria-hidden="true">
                        ·
                      </span>
                    </>
                  )}
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '10.5px',
                      fontWeight: 500,
                      color: isTarget ? 'var(--ink)' : 'var(--muted)',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    Sheet <RollingNumber value={hit.page_number} ariaLive="off" />
                  </span>
                </div>

                {/* Expandable Card Details: metadata diagnostics + labeled interactive toggles */}
                <div
                  className="hit-card-expand"
                  data-open={isTarget ? 'true' : 'false'}
                  aria-hidden={!isTarget}
                >
                  <div className="hit-card-expand-clip">
                    <div className="hit-card-expand-inner">
                      <div className="hit-card-meta-grid">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                            }}
                          >
                            Match
                          </span>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '12px',
                              fontWeight: 600,
                              color: badge.color,
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <span
                              style={{
                                width: '6px',
                                height: '6px',
                                borderRadius: '50%',
                                backgroundColor: badge.dotColor,
                                flexShrink: 0,
                              }}
                              aria-hidden="true"
                            />
                            <span>{badge.label}</span>
                            <span style={{ fontFamily: 'var(--font-mono)' }}>
                              <RollingNumber value={confidencePct} suffix="%" ariaLive="off" />
                            </span>
                          </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                            }}
                          >
                            Type
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              color: 'var(--ink)',
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {hit.is_phrase ? 'Phrase' : 'Single term'}
                          </span>
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-end',
                            gap: '2px',
                            minWidth: 0,
                            textAlign: 'right',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Search mode
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              fontFamily: 'var(--font-mono)',
                              color: 'var(--ink)',
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {formatSearchType(searchResponse.search_type_applied)}
                          </span>
                        </div>
                      </div>

                      <div className="hit-card-actions-row">
                        <button
                          type="button"
                          className="workpack-toggle-btn"
                          tabIndex={isTarget ? 0 : -1}
                          aria-pressed={isInWorkPack}
                          aria-label={
                            isInWorkPack
                              ? `Sheet ${hit.page_number} is in WorkPack. Remove from WorkPack`
                              : `Add Sheet ${hit.page_number} to WorkPack`
                          }
                          title={
                            isInWorkPack
                              ? 'In WorkPack — click to remove this sheet'
                              : 'Add this sheet to WorkPack'
                          }
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!targetDocId) return;
                            const btnEl = e.currentTarget;
                            const btnRect = btnEl.getBoundingClientRect();
                            const thumbUrl = getPageThumbnailUrl(targetDocId, hit.page_number);
                            const wpThumbRect = isInWorkPack
                              ? window.document
                                  .querySelector<HTMLElement>(
                                    `[data-workpack-sheet-thumb="${targetDocId}_p${hit.page_number}"], [data-workpack-sheet-thumb="${targetDocId}_pg${hit.page_number}"]`
                                  )
                                  ?.getBoundingClientRect() ?? null
                              : null;
                            const outcome = await toggleWorkpackSheetForDoc(
                              targetDocId,
                              hit.page_number,
                              { filename: docName }
                            );
                            if (outcome === 'added') {
                              triggerMarkupButtonPulse(btnEl, 'apply', 'WORKPACK');
                              launchSheetFlight({
                                documentId: targetDocId,
                                pageNumber: hit.page_number,
                                sourceRect: btnRect,
                                thumbnailUrl: thumbUrl,
                              });
                            } else if (outcome === 'removed') {
                              triggerMarkupButtonPulse(btnEl, 'remove', 'WORKPACK');
                              launchSheetReturnFlight({
                                documentId: targetDocId,
                                pageNumber: hit.page_number,
                                sourceRect: wpThumbRect || btnRect,
                                thumbnailUrl: thumbUrl,
                              });
                            }
                          }}
                        >
                          {isInWorkPack ? (
                            <Check size={12} strokeWidth={2.6} aria-hidden="true" />
                          ) : (
                            <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
                          )}
                          <span>{isInWorkPack ? 'In WorkPack' : 'Add to WorkPack'}</span>
                        </button>

                        {exportMarkupStyle !== 'NONE' && (
                          <button
                            type="button"
                            className={`hit-card-markup-btn${exportMarkupStyle !== 'CALLOUT_BOX' ? ' hit-card-markup-btn--highlight' : ''}`}
                            tabIndex={isTarget ? 0 : -1}
                            onClick={(e) => {
                              e.stopPropagation();
                              const targetIdx = globalIndex >= 0 ? globalIndex : idx;
                              const btnEl = e.currentTarget;
                              const btnRect = btnEl.getBoundingClientRect();
                              const stampStyle: 'CALLOUT_BOX' | 'HIGHLIGHT' =
                                exportMarkupStyle === 'CALLOUT_BOX' ? 'CALLOUT_BOX' : 'HIGHLIGHT';
                              const action: 'apply' | 'remove' = isExcluded ? 'apply' : 'remove';

                              toggleHitExclusionForExport(targetIdx);
                              triggerMarkupButtonPulse(btnEl, action, stampStyle);
                              launchCadStampFlight({
                                style: stampStyle,
                                action,
                                hitIndex: targetIdx,
                                sourceRect: btnRect,
                              });
                            }}
                            aria-label={
                              isExcluded
                                ? `Apply ${exportLabel} to this match`
                                : `Remove ${exportLabel} from this match`
                            }
                            aria-pressed={!isExcluded}
                            title={
                              isExcluded
                                ? `Click to apply ${exportLabel} for export`
                                : `${exportLabel} applied — click to remove`
                            }
                          >
                            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                              <rect
                                className="export-check-box"
                                x="1.75"
                                y="1.75"
                                width="16.5"
                                height="16.5"
                                rx="4.25"
                                strokeWidth="1.9"
                              />
                              <path
                                className="export-check-tick"
                                d="M5.75 10.25L8.75 13.25L14.25 7"
                                strokeWidth="2.3"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <span>{exportLabel}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Spec equivalence & fuzzy edit distance badges */}
                {(hit.matched_spec?.equivalence || (typeof hit.edit_distance === 'number' && hit.edit_distance > 0)) && (
                  <div className="hit-card-extra-badges">
                    {hit.matched_spec?.equivalence && (
                      <span className="hit-card-mini-badge" title="Equivalent nominal pipe size">
                        {hit.matched_spec.equivalence}
                      </span>
                    )}
                    {typeof hit.edit_distance === 'number' && hit.edit_distance > 0 && (
                      <span className="hit-card-mini-badge" title="Character edits from your query">
                        {hit.edit_distance} {hit.edit_distance === 1 ? 'edit' : 'edits'}
                      </span>
                    )}
                  </div>
                )}

                {/* Real Surrounding Context (with highlighted match offsets) */}
                {hasRealContext && (
                  <div className="hit-card-context">
                    {(() => {
                      const offs = hit.highlight_offsets;
                      if (!offs || offs.length === 0) return hit.context_snippet;
                      const [h0, h1] = offs[0];
                      if (h0 < 0 || h1 <= h0 || h1 > hit.context_snippet.length) {
                        return hit.context_snippet;
                      }
                      return (
                        <>
                          {hit.context_snippet.slice(0, h0)}
                          <mark className="hit-card-context-mark">
                            {hit.context_snippet.slice(h0, h1)}
                          </mark>
                          {hit.context_snippet.slice(h1)}
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* Optical Lookalike Disambiguation & Verification Gate */}
                {hit.requires_verification && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '4px 8px',
                      marginTop: '2px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: '#FEF9E7',
                      border: '1px solid rgba(217, 119, 6, 0.35)',
                    }}
                  >
                    <span style={{ fontSize: '11px', color: '#B45309', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <AlertCircle size={12} color="#D97706" />
                      <span>Verify OCR match</span>
                    </span>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        const targetDocId = hit.document_id || document?.document_id;
                        if (targetDocId) {
                          try {
                            const { verifySearchHit } = await import('../lib/api');
                            await verifySearchHit(
                              targetDocId,
                              hit.page_number,
                              hit.matched_text,
                              'ACCEPTED',
                              'Lead Engineer'
                            );
                            markHitVerified(idx);
                            setActiveHit(idx);
                          } catch (err) {
                            console.error('Failed to verify hit:', err);
                          }
                        }
                      }}
                      style={{
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-xs)',
                        fontSize: '11px',
                        fontWeight: 500,
                        backgroundColor: 'var(--success-text)',
                        color: '#ffffff',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {hit.verification_status === 'ACCEPTED' ? 'Verified' : 'Verify'}
                    </button>
                  </div>
                )}
                </div>
              </div>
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
      </div>
      </div>
    </section>
  );
};
