'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { MatchTier } from '../types';
import {
  Target,
  Search,
  FileQuestion,
  ArrowRight,
  ChevronUp,
  ChevronDown,
  X,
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
    activePageNumber,
    searchQuery,
    searchScope,
    searchResponse,
    activeHitIndex,
    setActiveHit,
    jumpToNextHit,
    jumpToPrevHit,
    clearSearch,
    exportMarkupStyle,
    excludedHitIndicesForExport,
    toggleHitExclusionForExport,
    includeAllHitsForExport,
    excludeAllHitsForExport,
    isSearching,
    lastSearchQuery,
    vaultDocuments,
    isEvidenceMatrixCollapsed,
    toggleEvidenceMatrix,
  } = useWorkstationStore();

  const [activeTab, setActiveTab] = useState<'ALL' | 'EXACT' | 'LOOKALIKE'>('ALL');

  // Smart zero-result diagnostics helper
  const getZeroResultConfig = () => {
    const reason = searchResponse.zero_result_reason;
    const query = lastSearchQuery || searchQuery;
    const pagesScanned = searchResponse.pages_scanned ?? 0;
    const unindexedCount = searchResponse.unindexed_pages?.length ?? 0;
    const execMs = searchResponse.execution_time_ms ?? 0;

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

  const filteredHits = searchResponse.hits.filter((h) => {
    if (activeTab === 'EXACT') {
      return h.match_tier === 'EXACT_NATIVE' || h.match_tier === 'EXACT_OCR';
    }
    if (activeTab === 'LOOKALIKE') {
      return h.match_tier === 'OCR_CONFUSION' || h.match_tier === 'FUZZY_CANDIDATE';
    }
    return true;
  });

  const getTierBadge = (tier: MatchTier) => {
    switch (tier) {
      case 'EXACT_NATIVE':
        return {
          label: 'EXACT NATIVE',
          bg: '#F0FDF4',
          color: '#059669',
          border: '1px solid rgba(5, 150, 105, 0.3)',
        };
      case 'EXACT_OCR':
        return {
          label: 'EXACT OCR',
          bg: '#F0F9FF',
          color: '#0284C7',
          border: '1px solid rgba(2, 132, 199, 0.3)',
        };
      case 'NORMALIZED_VARIANT':
        return {
          label: 'VARIANT',
          bg: '#FEF9E7',
          color: '#D97706',
          border: '1px solid rgba(217, 119, 6, 0.3)',
        };
      case 'OCR_CONFUSION':
        return {
          label: 'LOOKALIKE CANDIDATE',
          bg: '#F5F3FF',
          color: '#7C3AED',
          border: '1px solid rgba(124, 58, 237, 0.3)',
        };
      case 'FUZZY_CANDIDATE':
        return {
          label: 'FUZZY STEM',
          bg: '#FFF7ED',
          color: '#EA580C',
          border: '1px solid rgba(234, 88, 12, 0.3)',
        };
    }
  };

  const exactCount = searchResponse.hits.filter(
    (h) => h.match_tier === 'EXACT_NATIVE' || h.match_tier === 'EXACT_OCR'
  ).length;
  const lookalikeCount = searchResponse.hits.filter(
    (h) => h.match_tier === 'OCR_CONFUSION' || h.match_tier === 'FUZZY_CANDIDATE'
  ).length;

  const filteredIndices = filteredHits
    .map((h) => searchResponse.hits.indexOf(h))
    .filter((i) => i >= 0);
  const includedInFilteredCount = filteredIndices.filter(
    (idx) => !excludedHitIndicesForExport.includes(idx)
  ).length;

  const uniqueDocsCount = new Set(
    searchResponse.hits.map((h) => h.document_id || h.filename).filter(Boolean)
  ).size;

  return (
    <section
      style={{
        width: isEvidenceMatrixCollapsed ? '36px' : '340px',
        minWidth: isEvidenceMatrixCollapsed ? '36px' : '340px',
        flexShrink: 0,
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--surface-alt)',
        borderLeft: '1px solid var(--neutral-1)',
        borderRight: '1px solid var(--neutral-1)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Collapsed Vertical Strip */}
      {isEvidenceMatrixCollapsed && (
        <button
          type="button"
          onClick={toggleEvidenceMatrix}
          title="Expand Matches panel"
          aria-label="Expand Matches panel"
          style={{
            flex: 1,
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 0',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--muted)',
          }}
        >
          <PanelRightOpen size={15} color="var(--muted)" />
          <span
            style={{
              writingMode: 'vertical-rl',
              fontSize: '11px',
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
                fontWeight: 500,
                fontFamily: 'var(--font-mono)',
                color: 'var(--primary)',
                backgroundColor: 'rgba(229, 50, 45, 0.08)',
                border: '1px solid rgba(229, 50, 45, 0.2)',
                borderRadius: 'var(--radius-xs)',
                padding: '2px 4px',
                lineHeight: 1.1,
              }}
              title={`${searchResponse.total_hits} matches`}
            >
              {searchResponse.total_hits}
            </span>
          )}
        </button>
      )}

      {/* Expanded Pane Content (kept mounted to preserve scroll, tabs & state) */}
      <div
        style={{
          display: isEvidenceMatrixCollapsed ? 'none' : 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
      {/* Pane Header Cockpit */}
      <div
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 12px 0 14px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: '3px',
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

          {/* Right: Stepper Pill, Clear Button & Collapse */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
            {searchResponse.hits.length > 0 && (
              <>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-xs)',
                    height: '22px',
                    overflow: 'hidden',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                  }}
                >
                  <button
                    type="button"
                    onClick={jumpToPrevHit}
                    style={{
                      width: '20px',
                      height: '22px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'transparent',
                      border: 'none',
                      borderRight: '1px solid var(--neutral-1)',
                      cursor: 'pointer',
                      color: 'var(--muted)',
                      padding: 0,
                      transition: 'background-color 0.15s ease, color 0.15s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                      e.currentTarget.style.color = 'var(--ink)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.color = 'var(--muted)';
                    }}
                    title="Previous match (K)"
                    aria-label="Previous match"
                  >
                    <ChevronUp size={11} />
                  </button>
                  <span
                    style={{
                      fontSize: '11px',
                      fontFamily: 'var(--font-mono)',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      padding: '0 5px',
                      whiteSpace: 'nowrap',
                      lineHeight: '22px',
                      userSelect: 'none',
                    }}
                    title={`Match ${activeHitIndex >= 0 ? activeHitIndex + 1 : 1} of ${searchResponse.hits.length}`}
                  >
                    {activeHitIndex >= 0 ? activeHitIndex + 1 : 1}/{searchResponse.hits.length}
                  </span>
                  <button
                    type="button"
                    onClick={jumpToNextHit}
                    style={{
                      width: '20px',
                      height: '22px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'transparent',
                      border: 'none',
                      borderLeft: '1px solid var(--neutral-1)',
                      cursor: 'pointer',
                      color: 'var(--muted)',
                      padding: 0,
                      transition: 'background-color 0.15s ease, color 0.15s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                      e.currentTarget.style.color = 'var(--ink)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.color = 'var(--muted)';
                    }}
                    title="Next match (J)"
                    aria-label="Next match"
                  >
                    <ChevronDown size={11} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={clearSearch}
                  style={{
                    height: '22px',
                    padding: '0 6px',
                    fontSize: '10.5px',
                    fontWeight: 500,
                    borderRadius: 'var(--radius-xs)',
                    color: 'var(--muted)',
                    border: '1px solid var(--neutral-1)',
                    background: 'var(--canvas)',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    whiteSpace: 'nowrap',
                    transition: 'all 0.15s ease',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
                    e.currentTarget.style.color = 'var(--primary)';
                    e.currentTarget.style.borderColor = 'rgba(229, 50, 45, 0.3)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'var(--canvas)';
                    e.currentTarget.style.color = 'var(--muted)';
                    e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  }}
                  title="Clear search results"
                  aria-label="Clear search results"
                >
                  <X size={10} strokeWidth={2.2} />
                  <span>Clear</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={toggleEvidenceMatrix}
              title="Collapse Matches panel"
              aria-label="Collapse Matches panel"
              style={{
                width: '26px',
                height: '26px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: '1px solid transparent',
                borderRadius: 'var(--radius-xs)',
                color: 'var(--muted)',
                cursor: 'pointer',
                padding: 0,
                flexShrink: 0,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
                e.currentTarget.style.borderColor = 'var(--neutral-1)';
                e.currentTarget.style.color = 'var(--ink)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.borderColor = 'transparent';
                e.currentTarget.style.color = 'var(--muted)';
              }}
            >
              <PanelRightClose size={14} />
            </button>
          </div>
        </div>

        {/* Row 2: Scope Badges & Search Latency */}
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
              gap: '5px',
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            {searchScope === 'ALL_VAULT' ? (
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 500,
                  lineHeight: 1.2,
                  padding: '2px 6px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'rgba(229, 50, 45, 0.08)',
                  color: 'var(--primary)',
                  border: '1px solid rgba(229, 50, 45, 0.2)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
                title={`Vault search across ${uniqueDocsCount} PDFs`}
              >
                <Database size={10} />
                <span>{uniqueDocsCount > 1 ? `${uniqueDocsCount} PDFs` : 'Vault'}</span>
              </span>
            ) : (
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 500,
                  lineHeight: 1.2,
                  padding: '2px 6px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  color: 'var(--muted)',
                  border: '1px solid var(--neutral-1)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
                title="Active PDF search"
              >
                Active PDF
              </span>
            )}

            {searchResponse.search_type_applied && !['WORD', 'AUTO'].includes(searchResponse.search_type_applied) && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 500,
                  lineHeight: 1.2,
                  padding: '2px 5px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--neutral-1)',
                  color: 'var(--muted)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {searchResponse.search_type_applied}
              </span>
            )}
          </div>

          {searchResponse.execution_time_ms !== undefined && searchResponse.hits.length > 0 && (
            <span
              style={{
                fontSize: '10.5px',
                lineHeight: 1.2,
                fontFamily: 'var(--font-mono)',
                color: 'var(--faint)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
              title={`Search time: ${
                typeof searchResponse.execution_time_ms === 'number'
                  ? `${Math.round(searchResponse.execution_time_ms)}ms`
                  : `${searchResponse.execution_time_ms}ms`
              }`}
            >
              {typeof searchResponse.execution_time_ms === 'number'
                ? `${Math.round(searchResponse.execution_time_ms)}ms`
                : `${searchResponse.execution_time_ms}ms`}
            </span>
          )}
        </div>
      </div>

      {/* Filter Tabs (Sleek Segmented Control) */}
      {searchResponse.hits.length > 0 && (
        <div
          style={{
            padding: '6px 14px',
            borderBottom: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--canvas)',
          }}
        >
          <div
            style={{
              display: 'flex',
              padding: '2px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-xs)',
              border: '1px solid var(--neutral-1)',
              gap: '2px',
            }}
          >
            {(['ALL', 'EXACT', 'LOOKALIKE'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                style={{
                  flex: 1,
                  padding: '3px 6px',
                  borderRadius: '3px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: 'none',
                  backgroundColor: activeTab === tab ? '#FFFFFF' : 'transparent',
                  color: activeTab === tab ? 'var(--ink)' : 'var(--muted)',
                  boxShadow: activeTab === tab ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  textAlign: 'center',
                }}
              >
                {tab === 'ALL'
                  ? `All (${searchResponse.hits.length})`
                  : tab === 'EXACT'
                    ? `Exact (${exactCount})`
                    : `Lookalike (${lookalikeCount})`}
              </button>
            ))}
          </div>
        </div>
      )}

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
                color: includedInFilteredCount > 0 ? 'var(--ink)' : 'var(--faint)',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              ({includedInFilteredCount}/{filteredHits.length})
            </span>
          </div>

          {/* Right: Quick Batch Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => includeAllHitsForExport(filteredIndices)}
              disabled={includedInFilteredCount === filteredHits.length}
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
                  includedInFilteredCount === filteredHits.length ? 'transparent' : 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color:
                  includedInFilteredCount === filteredHits.length ? 'var(--faint)' : 'var(--primary)',
                cursor: includedInFilteredCount === filteredHits.length ? 'default' : 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="Include all visible matches in PDF export markup"
            >
              <CheckSquare size={11} strokeWidth={2.4} />
              <span>All</span>
            </button>

            <button
              type="button"
              onClick={() => excludeAllHitsForExport(filteredIndices)}
              disabled={includedInFilteredCount === 0}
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
                  includedInFilteredCount === 0 ? 'transparent' : 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color: includedInFilteredCount === 0 ? 'var(--faint)' : 'var(--muted)',
                cursor: includedInFilteredCount === 0 ? 'default' : 'pointer',
                transition: 'all 0.15s ease',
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
            style={{
              padding: '36px 16px',
              textAlign: 'center',
              color: 'var(--muted)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <Search size={28} color="var(--faint)" />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
              No Document Active
            </span>
            <span style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: '1.4' }}>
              Upload an engineering drawing book or switch search mode to &quot;All Vault PDFs&quot; to search across all drawings.
            </span>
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

                  {/* Clear Search CTA */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderTop: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--canvas)',
                    }}
                  >
                    <button
                      type="button"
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
                        transition: 'all 0.15s ease',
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
              style={{
                padding: '36px 16px',
                textAlign: 'center',
                color: 'var(--muted)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <Search size={28} color="var(--faint)" />
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                {searchScope === 'ALL_VAULT' ? 'Ready to Search Entire Vault' : 'Ready to Search Document'}
              </span>
              <span style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: '1.4' }}>
                {searchScope === 'ALL_VAULT'
                  ? `Enter a tag, word, or pattern above to search across all ${vaultDocuments.length} drawings in your vault.`
                  : 'Enter an equipment tag or query string above to search across all sheets.'}
              </span>
            </div>
          )
        ) : filteredHits.length === 0 ? (
          <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: '13px' }}>
            No hits in the selected tab category.
          </div>
        ) : (
          filteredHits.map((hit, idx) => {
            const globalIndex = searchResponse.hits.indexOf(hit);
            const isTarget = activeHitIndex === (globalIndex >= 0 ? globalIndex : idx);
            const badge = getTierBadge(hit.match_tier);
            const isExcluded = globalIndex >= 0 && excludedHitIndicesForExport.includes(globalIndex);
            const isVaultMode = searchScope === 'ALL_VAULT' || Boolean(hit.filename);
            const docName = hit.filename || document?.filename || 'Document';
            const isDifferentDoc = Boolean(hit.document_id && document && hit.document_id !== document.document_id);
            const isCurrentSheet = Boolean(
              document &&
              (!hit.document_id || hit.document_id === document.document_id) &&
              hit.page_number === activePageNumber
            );

            // Filter out synthetic fallback snippets that repeat the matched token and sheet
            const isSyntheticSnippet =
              !hit.context_snippet ||
              /^(MATCH|PHRASE|BUBBLE TAG|FUZZY)\s*\[.*\]\s*(FOUND|RECORDED)\s*ON\s*PAGE/i.test(hit.context_snippet.trim()) ||
              hit.context_snippet.trim().toLowerCase() === hit.matched_text.trim().toLowerCase();
            const hasRealContext = !isSyntheticSnippet && hit.context_snippet.trim().length > 0;

            return (
              <div
                key={idx}
                onClick={() => setActiveHit(globalIndex >= 0 ? globalIndex : idx)}
                style={{
                  borderRadius: '6px',
                  padding: '10px 12px',
                  backgroundColor: isTarget ? '#FFFFFF' : 'var(--surface-alt)',
                  border: isTarget
                    ? '1.5px solid var(--primary)'
                    : isExcluded && exportMarkupStyle !== 'NONE'
                      ? '1px dashed var(--neutral-2)'
                      : '1px solid var(--neutral-1)',
                  opacity: isExcluded && exportMarkupStyle !== 'NONE' && !isTarget ? 0.85 : 1,
                  boxShadow: isTarget
                    ? '0 2px 8px rgba(229, 50, 45, 0.12)'
                    : '0 1px 2px rgba(0,0,0,0.02)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  transition: 'all 0.15s ease',
                  position: 'relative',
                }}
              >
                {/* Header Row: Document Identity (Vault Mode) & Sheet Pill */}
                {isVaultMode ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '6px',
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0, flex: 1 }}>
                      <FileText
                        size={12}
                        color={isTarget ? 'var(--primary)' : 'var(--muted)'}
                        style={{ flexShrink: 0 }}
                      />
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          color: isTarget ? 'var(--ink)' : 'var(--muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          lineHeight: 1.2,
                        }}
                        title={docName}
                      >
                        {docName}
                      </span>
                    </div>

                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: 'var(--ink)',
                        backgroundColor: isTarget ? '#FFFFFF' : 'var(--canvas)',
                        padding: '1.5px 6px',
                        borderRadius: '3px',
                        border: '1px solid var(--neutral-1)',
                        fontFamily: 'var(--font-mono)',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      Sheet {hit.page_number}
                    </span>
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '6px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: 'var(--muted)',
                        backgroundColor: 'var(--canvas)',
                        padding: '1.5px 6px',
                        borderRadius: '3px',
                        border: '1px solid var(--neutral-1)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      Sheet {hit.page_number}
                    </span>
                  </div>
                )}

                {/* Hero Match Row: Matched Token (Left) + Tier & Confidence Badges (Right) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <span
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      color: 'var(--ink)',
                      letterSpacing: '-0.01em',
                      wordBreak: 'break-word',
                      lineHeight: 1.25,
                    }}
                  >
                    {hit.matched_text}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: '9px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '3px',
                        backgroundColor: badge.bg,
                        color: badge.color,
                        border: badge.border,
                        letterSpacing: '0.03em',
                        textTransform: 'uppercase',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {badge.label}
                    </span>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        color: badge.color,
                        fontFamily: 'var(--font-mono)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {Math.round(hit.confidence * 100)}%
                    </span>
                  </div>
                </div>

                {/* Real Surrounding Context (Rendered strictly when actual sentence/table context exists) */}
                {hasRealContext && (
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--muted)',
                      backgroundColor: 'var(--canvas)',
                      padding: '5px 8px',
                      borderRadius: '4px',
                      border: '1px solid var(--neutral-1)',
                      lineHeight: '1.4',
                      fontFamily: 'var(--font-sans)',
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
                      padding: '5px 8px',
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

                {/* Export Markup Inclusion Interactive Strip (Generous hit-target & tactile toggle) */}
                {exportMarkupStyle !== 'NONE' && (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      if (globalIndex >= 0) {
                        toggleHitExclusionForExport(globalIndex);
                      } else {
                        toggleHitExclusionForExport(idx);
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      height: '32px',
                      padding: '0 10px',
                      borderRadius: '5px',
                      cursor: 'pointer',
                      userSelect: 'none',
                      transition: 'all 0.15s ease',
                      backgroundColor: !isExcluded
                        ? (exportMarkupStyle === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB')
                        : 'var(--canvas)',
                      border: !isExcluded
                        ? `1px solid ${exportMarkupStyle === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`
                        : '1px solid var(--neutral-1)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.filter = 'brightness(0.97)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.filter = 'none';
                    }}
                    title={
                      isExcluded
                        ? 'Click to include this match in exported PDF markups'
                        : 'Click to exclude this match from exported PDF markups'
                    }
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                      {!isExcluded ? (
                        <CheckSquare
                          size={14}
                          strokeWidth={2.4}
                          color={exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : '#D97706'}
                        />
                      ) : (
                        <Square size={14} strokeWidth={2} color="var(--muted)" />
                      )}
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 600,
                          color: !isExcluded
                            ? (exportMarkupStyle === 'CALLOUT_BOX' ? '#B91C1C' : '#B45309')
                            : 'var(--muted)',
                        }}
                      >
                        Export {exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight'}
                      </span>
                    </div>

                    {/* Interactive state pill */}
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2.5px 8px',
                        borderRadius: '12px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        letterSpacing: '0.02em',
                        backgroundColor: !isExcluded
                          ? (exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : '#D97706')
                          : 'var(--surface-alt)',
                        color: !isExcluded ? '#FFFFFF' : 'var(--muted)',
                        border: !isExcluded ? 'none' : '1px solid var(--neutral-1)',
                        boxShadow: !isExcluded ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {!isExcluded ? 'Included' : 'Excluded'}
                    </span>
                  </div>
                )}

                {/* Footer: Coordinate Metrics (Left) & Single-Line Jump Action (Right) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    fontSize: '10.5px',
                    color: 'var(--faint)',
                    paddingTop: '4px',
                    borderTop: '1px solid var(--neutral-1)',
                    marginTop: '1px',
                  }}
                >
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    pt: {Math.round(hit.bbox.x)}, {Math.round(hit.bbox.y)}
                  </span>

                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontWeight: 600,
                      fontSize: '11px',
                      fontFamily: 'var(--font-sans)',
                      whiteSpace: 'nowrap',
                      color: isCurrentSheet && isTarget ? 'var(--primary)' : 'var(--primary)',
                    }}
                  >
                    {isCurrentSheet && isTarget ? (
                      <>
                        <Target size={11} color="var(--primary)" />
                        <span>Active in Viewport</span>
                      </>
                    ) : isDifferentDoc ? (
                      <>
                        <span>Switch PDF</span>
                        <ArrowRight size={11} />
                      </>
                    ) : (
                      <>
                        <span>Jump to Sheet</span>
                        <ArrowRight size={11} />
                      </>
                    )}
                  </div>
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
