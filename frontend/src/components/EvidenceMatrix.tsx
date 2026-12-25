'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { MatchTier } from '../types';
import { getPageThumbnailUrl } from '../lib/api';
import { launchSheetFlight, launchSheetReturnFlight } from './SheetFlightOverlay';
import {
  Target,
  Search,
  FileQuestion,
  ArrowRight,
  X,
  Plus,
  Check,
  Square,
  CheckSquare,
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
    searchScope,
    setSearchScope,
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
    isEvidenceMatrixCollapsed,
    toggleEvidenceMatrix,
    workpackSheets,
    toggleWorkpackSheetForDoc,
    startIndexingForDocument,
    isBackgroundIndexing,
  } = useWorkstationStore();

  // Smart zero-result diagnostics helper
  const getZeroResultConfig = () => {
    const reason = searchResponse.zero_result_reason;
    const query = lastSearchQuery || searchQuery;
    const pagesScanned = searchResponse.pages_scanned ?? 0;
    const unindexedCount = searchResponse.unindexed_pages?.length ?? 0;

    if (reason === 'TIMEOUT') {
      return {
        icon: <Clock size={28} color="#D97706" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'Search Timed Out',
        titleColor: '#B45309',
        subtitle: 'The regex pattern exceeded the 1.5s evaluation budget.',
        badge: { label: 'TIMEOUT', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    if (searchScope === 'ALL_VAULT') {
      if (reason === 'NO_INDEXED_CONTENT' || vaultDocuments.length === 0) {
        return {
          icon: <Database size={28} color="#D97706" />,
          iconBg: 'rgba(217, 119, 6, 0.08)',
          iconBorder: 'rgba(217, 119, 6, 0.2)',
          title: 'No Indexed Vault Content',
          titleColor: '#B45309',
          subtitle: 'Your vault contains no indexed documents. Upload drawings and run indexing to search across the vault.',
          badge: { label: 'EMPTY VAULT', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
        };
      }

      if (reason === 'PARTIAL_COVERAGE') {
        return {
          icon: <ShieldAlert size={28} color="#D97706" />,
          iconBg: 'rgba(217, 119, 6, 0.08)',
          iconBorder: 'rgba(217, 119, 6, 0.2)',
          title: 'No Matches Found in Vault',
          titleColor: '#92400E',
          subtitle: `Scanned ${pagesScanned} sheet${pagesScanned !== 1 ? 's' : ''} across vault documents. Some sheets could not be evaluated.`,
          badge: { label: 'PARTIAL VAULT COVERAGE', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
        };
      }

      return {
        icon: <ScanSearch size={24} color="var(--primary)" />,
        iconBg: '#FDF2F2',
        iconBorder: 'rgba(229, 50, 45, 0.2)',
        title: 'No matches in vault',
        titleColor: 'var(--ink)',
        subtitle: `Checked ${pagesScanned} page${pagesScanned !== 1 ? 's' : ''} across ${vaultDocuments.length} PDFs. "${query}" was not found.`,
        badge: { label: 'All vault checked', bg: '#F0FDF4', color: '#059669', border: '1px solid rgba(5, 150, 105, 0.25)' },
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
      PHRASE: 'Phrase',
      REGEX: 'Regex',
      FUZZY: 'Fuzzy',
      BOOLEAN: 'Boolean',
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
            {searchResponse.total_hits}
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
            {searchResponse.total_hits} {searchResponse.total_hits === 1 ? 'match' : 'matches'}
          </span>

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

      {/* Export Markup Batch Actions Bar (Compact Single-Line Toolbar) */}
      {searchResponse.hits.length > 0 && exportMarkupStyle !== 'NONE' && (
        <div
          style={{
            padding: '6px 14px',
            backgroundColor: 'var(--surface-alt)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            boxSizing: 'border-box',
          }}
        >
          {/* Left: Mode Badge & Counter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--muted)',
                whiteSpace: 'nowrap',
              }}
            >
              Export
            </span>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                padding: '1.5px 6px',
                borderRadius: '3px',
                backgroundColor: exportMarkupStyle === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB',
                color: exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : '#D97706',
                border: `1px solid ${exportMarkupStyle === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`,
                whiteSpace: 'nowrap',
              }}
            >
              {exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight'}
            </span>
            <span
              style={{
                fontSize: '10.5px',
                fontFamily: 'var(--font-mono)',
                color: includedHitsCount > 0 ? 'var(--ink)' : 'var(--faint)',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              ({includedHitsCount}/{searchResponse.hits.length})
            </span>
          </div>

          {/* Right: Quick Batch Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            <button
              type="button"
              className="btn-press"
              onClick={() => includeAllHitsForExport(allHitIndices)}
              disabled={includedHitsCount === searchResponse.hits.length}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                height: '22px',
                padding: '0 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '10.5px',
                fontWeight: 600,
                backgroundColor:
                  includedHitsCount === searchResponse.hits.length ? 'transparent' : 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color:
                  includedHitsCount === searchResponse.hits.length ? 'var(--faint)' : 'var(--primary)',
                cursor: includedHitsCount === searchResponse.hits.length ? 'default' : 'pointer',
              }}
              title="Include all visible matches in PDF export markup"
            >
              <CheckSquare size={11} strokeWidth={2.4} />
              <span>All</span>
            </button>

            <button
              type="button"
              className="btn-press"
              onClick={() => excludeAllHitsForExport(allHitIndices)}
              disabled={includedHitsCount === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                height: '22px',
                padding: '0 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '10.5px',
                fontWeight: 600,
                backgroundColor:
                  includedHitsCount === 0 ? 'transparent' : 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color: includedHitsCount === 0 ? 'var(--faint)' : 'var(--muted)',
                cursor: includedHitsCount === 0 ? 'default' : 'pointer',
              }}
              title="Exclude all visible matches from PDF export markup"
            >
              <Square size={11} strokeWidth={2} />
              <span>None</span>
            </button>
          </div>
        </div>
      )}

      {/* Hit Cards List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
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
                      <span style={{ fontSize: '13px', fontWeight: 700, color: cfg.titleColor, textAlign: 'center' }}>
                        {cfg.title}
                      </span>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '10px',
                          letterSpacing: '0.04em',
                          textTransform: 'uppercase',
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
                          {Math.round(searchResponse.execution_time_ms)}ms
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
                            {searchResponse.documents_scanned ?? vaultDocuments.length} docs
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
                            {searchResponse.pages_scanned} pg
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
                            {(searchResponse.regions_scanned ?? 0).toLocaleString()} rgn
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Action CTA */}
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
                      <X size={12} strokeWidth={2.2} />
                      Clear Search &amp; Start Over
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
          searchResponse.hits.map((hit, idx) => {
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
            const isNotableTier = hit.match_tier !== 'EXACT_NATIVE' || confidencePct < 100;
            const isExcludedForExport = isExcluded && exportMarkupStyle !== 'NONE';
            const exportLabel = exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight';
            const visibleCount = Math.min(searchResponse.hits.length, 10);
            const cardIdx = Math.min(idx, 9);
            const revIdx = Math.max(0, visibleCount - 1 - cardIdx);

            return (
              <div
                key={`${lastSearchQuery || ''}-${hit.document_id || ''}-${hit.page_number}-${idx}`}
                className="pane-card-slot"
                style={{
                  ['--card-i' as any]: cardIdx,
                  ['--card-rev-i' as any]: revIdx,
                } as React.CSSProperties}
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
                      : isExcludedForExport
                        ? '1px dashed var(--neutral-1)'
                        : '1px solid var(--neutral-1)',
                    boxShadow: isTarget
                      ? 'inset 3px 0 0 var(--primary), 0 1px 4px rgba(15, 23, 42, 0.06)'
                      : 'none',
                    opacity: isExcludedForExport && !isTarget ? 0.72 : 1,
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
                        color: isExcludedForExport ? 'var(--muted)' : 'var(--ink)',
                        textDecoration: isExcludedForExport ? 'line-through' : 'none',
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
                      {exportMarkupStyle !== 'NONE' && (
                        <span
                          className={`hit-status-chip${
                            isExcluded
                              ? ' hit-status-chip--off'
                              : exportMarkupStyle === 'CALLOUT_BOX'
                                ? ' hit-status-chip--cad'
                                : ' hit-status-chip--highlight'
                          }`}
                        >
                          <span>{isExcluded ? 'No markup' : exportLabel}</span>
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
                        {confidencePct}%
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
                    Sheet {hit.page_number}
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
                              {confidencePct}%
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
                            const btnRect = e.currentTarget.getBoundingClientRect();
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
                              launchSheetFlight({
                                documentId: targetDocId,
                                pageNumber: hit.page_number,
                                sourceRect: btnRect,
                                thumbnailUrl: thumbUrl,
                              });
                            } else if (outcome === 'removed') {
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
                              if (globalIndex >= 0) {
                                toggleHitExclusionForExport(globalIndex);
                              } else {
                                toggleHitExclusionForExport(idx);
                              }
                            }}
                            aria-label={
                              isExcluded
                                ? `Include this match in ${exportLabel} export`
                                : `Exclude this match from ${exportLabel} export`
                            }
                            aria-pressed={!isExcluded}
                            title={
                              isExcluded
                                ? `Excluded from ${exportLabel} export — click to include`
                                : `Included in ${exportLabel} export — click to exclude`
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

                {/* Real Surrounding Context (only when actual sentence/table text exists) */}
                {hasRealContext && (
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--muted)',
                      lineHeight: '1.35',
                      fontFamily: 'var(--font-sans)',
                      marginTop: '2px',
                      paddingTop: '4px',
                      borderTop: '1px solid var(--neutral-1)',
                      wordBreak: 'break-word',
                    }}
                  >
                    {hit.context_snippet}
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
                            hit.requires_verification = false;
                            hit.verification_status = 'ACCEPTED';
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
                        backgroundColor: '#059669',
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
          })
        )}
      </div>
      </div>
    </section>
  );
};
