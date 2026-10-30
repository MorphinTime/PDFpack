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
} from 'lucide-react';

export const EvidenceMatrix: React.FC = () => {
  const {
    document,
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
        icon: <ScanSearch size={28} color="#E5322D" />,
        iconBg: 'rgba(229, 50, 45, 0.08)',
        iconBorder: 'rgba(229, 50, 45, 0.2)',
        title: 'No Matches in Entire Vault',
        titleColor: '#1E1B4B',
        subtitle: `Scanned all ${pagesScanned} sheet${pagesScanned !== 1 ? 's' : ''} across ${vaultDocuments.length} vault documents — "${query}" was not found.`,
        badge: { label: 'ALL VAULT AUDITED', bg: '#F0FDF4', color: '#059669', border: '1px solid rgba(5, 150, 105, 0.3)' },
      };
    }

    if (reason === 'NO_INDEXED_CONTENT') {
      return {
        icon: <ShieldAlert size={28} color="#D97706" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'No Indexed Content',
        titleColor: '#B45309',
        subtitle: 'This document has no indexed pages. Run indexing to enable search.',
        badge: { label: 'UNINDEXED', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    if (reason === 'PARTIAL_COVERAGE') {
      return {
        icon: <ShieldAlert size={28} color="#D97706" />,
        iconBg: 'rgba(217, 119, 6, 0.08)',
        iconBorder: 'rgba(217, 119, 6, 0.2)',
        title: 'No Matches Found',
        titleColor: '#92400E',
        subtitle: `Searched ${pagesScanned} indexed sheet${pagesScanned !== 1 ? 's' : ''}. ${unindexedCount} sheet${unindexedCount !== 1 ? 's' : ''} could not be evaluated.`,
        badge: { label: 'PARTIAL COVERAGE', bg: '#FEF9E7', color: '#B45309', border: '1px solid #FCD34D' },
      };
    }

    // Default: NO_MATCH (clean full coverage, just no hit)
    return {
      icon: <ScanSearch size={28} color="#6366F1" />,
      iconBg: 'rgba(99, 102, 241, 0.08)',
      iconBorder: 'rgba(99, 102, 241, 0.2)',
      title: 'No Matches Found',
      titleColor: '#1E1B4B',
      subtitle: `Scanned ${pagesScanned} sheet${pagesScanned !== 1 ? 's' : ''} with full 100% coverage — "${query}" was not found.`,
      badge: { label: 'FULL COVERAGE', bg: '#F0FDF4', color: '#059669', border: '1px solid rgba(5, 150, 105, 0.3)' },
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
        width: '340px',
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
      {/* Pane Header */}
      <div
        style={{
          padding: '12px 14px 10px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          backgroundColor: 'var(--surface-alt)',
        }}
      >
        {/* Top Row: Section Title + Scope Pill + Stepper Pill + Clear Button */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            minHeight: '24px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--muted)',
                whiteSpace: 'nowrap',
              }}
            >
              Search Results
            </span>

            {searchScope === 'ALL_VAULT' ? (
              <span
                style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '4px',
                  backgroundColor: 'rgba(229, 50, 45, 0.08)',
                  color: 'var(--primary)',
                  border: '1px solid rgba(229, 50, 45, 0.25)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  letterSpacing: '0.03em',
                }}
                title="Vault mode: Searching across all indexed PDF drawings in vault"
              >
                <Database size={9} />
                <span>Vault</span>
              </span>
            ) : (
              <span
                style={{
                  fontSize: '9.5px',
                  fontWeight: 600,
                  padding: '1px 5px',
                  borderRadius: '4px',
                  backgroundColor: 'var(--canvas)',
                  color: 'var(--muted)',
                  border: '1px solid var(--neutral-1)',
                  letterSpacing: '0.03em',
                }}
                title="Active document mode"
              >
                Active Doc
              </span>
            )}
          </div>

          {/* Unified Compact Stepper Pill + Clear Action */}
          {searchResponse.hits.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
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
                    width: '22px',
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
                  <ChevronUp size={12} />
                </button>
                <span
                  style={{
                    fontSize: '11px',
                    fontFamily: 'var(--font-mono)',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    padding: '0 6px',
                    whiteSpace: 'nowrap',
                    lineHeight: '22px',
                    userSelect: 'none',
                  }}
                  title={`Match ${activeHitIndex >= 0 ? activeHitIndex + 1 : 1} of ${searchResponse.hits.length}`}
                >
                  {activeHitIndex >= 0 ? activeHitIndex + 1 : 1} / {searchResponse.hits.length}
                </span>
                <button
                  type="button"
                  onClick={jumpToNextHit}
                  style={{
                    width: '22px',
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
                  <ChevronDown size={12} />
                </button>
              </div>

              <button
                type="button"
                onClick={clearSearch}
                style={{
                  height: '22px',
                  padding: '0 6px',
                  fontSize: '11px',
                  fontWeight: 500,
                  borderRadius: 'var(--radius-xs)',
                  color: 'var(--muted)',
                  border: '1px solid var(--neutral-1)',
                  background: 'var(--canvas)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  transition: 'all 0.15s ease',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
                  e.currentTarget.style.color = 'var(--ink)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--canvas)';
                  e.currentTarget.style.color = 'var(--muted)';
                }}
                title="Clear search results"
                aria-label="Clear search results"
              >
                <X size={11} strokeWidth={2.2} />
                <span>Clear</span>
              </button>
            </div>
          )}
        </div>

        {/* Bottom Row: Match Count + Badges & Latency */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                fontSize: '13px',
                fontWeight: 700,
                color: 'var(--ink)',
                whiteSpace: 'nowrap',
              }}
            >
              {searchResponse.total_hits} {searchResponse.total_hits === 1 ? 'Match' : 'Matches'}
            </span>
            {searchScope === 'ALL_VAULT' && uniqueDocsCount > 1 && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: 'var(--muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                across {uniqueDocsCount} PDFs
              </span>
            )}
            {searchResponse.search_type_applied && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '1.5px 6px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--neutral-1)',
                  color: 'var(--muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                {searchResponse.search_type_applied}
              </span>
            )}
          </div>

          {searchResponse.execution_time_ms !== undefined && (
            <span
              style={{
                fontSize: '11px',
                color: 'var(--faint)',
                fontFamily: 'var(--font-mono)',
                whiteSpace: 'nowrap',
              }}
            >
              {typeof searchResponse.execution_time_ms === 'number'
                ? `${Math.round(searchResponse.execution_time_ms)}ms`
                : `${searchResponse.execution_time_ms}ms`}
            </span>
          )}
        </div>
      </div>

      {/* Filter Tabs */}
      {searchResponse.hits.length > 0 && (
        <div
          style={{
            display: 'flex',
            padding: '6px 14px',
            gap: '6px',
            borderBottom: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--canvas)',
          }}
        >
          {(['ALL', 'EXACT', 'LOOKALIKE'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              style={{
                flex: 1,
                padding: '4px 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                border: activeTab === tab ? '1px solid var(--neutral-1)' : '1px solid transparent',
                backgroundColor: activeTab === tab ? 'var(--surface-alt)' : 'transparent',
                color: activeTab === tab ? 'var(--ink)' : 'var(--muted)',
                boxShadow: activeTab === tab ? '0 1px 2px rgba(0,0,0,0.04)' : 'none',
                transition: 'all 0.15s ease',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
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
      )}

      {/* Export Markup Batch Actions Bar */}
      {searchResponse.hits.length > 0 && exportMarkupStyle !== 'NONE' && (
        <div
          style={{
            padding: '8px 14px',
            backgroundColor: 'var(--surface-alt)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            boxSizing: 'border-box',
          }}
        >
          {/* Top Line: Mode Badge + Active Count */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  color: 'var(--muted)',
                }}
              >
                Export Markup
              </span>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '1px 5px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: exportMarkupStyle === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB',
                  color: exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : '#D97706',
                  border: `1px solid ${exportMarkupStyle === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`,
                }}
              >
                {exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight'}
              </span>
            </div>

            <span
              style={{
                fontSize: '10px',
                fontWeight: 600,
                fontFamily: 'var(--font-mono)',
                padding: '1px 6px',
                borderRadius: '10px',
                backgroundColor: includedInFilteredCount > 0 ? '#FEF2F2' : 'var(--canvas)',
                color: includedInFilteredCount > 0 ? '#DC2626' : 'var(--muted)',
                border: `1px solid ${includedInFilteredCount > 0 ? '#FCA5A5' : 'var(--neutral-1)'}`,
                whiteSpace: 'nowrap',
              }}
            >
              {includedInFilteredCount}/{filteredHits.length} included
            </span>
          </div>

          {/* Action Buttons: 2-Column Balanced Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '6px',
              marginTop: '2px',
            }}
          >
            <button
              type="button"
              onClick={() => includeAllHitsForExport(filteredIndices)}
              disabled={includedInFilteredCount === filteredHits.length}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
                height: '24px',
                padding: '0 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '11px',
                fontWeight: 600,
                backgroundColor:
                  includedInFilteredCount === filteredHits.length ? 'var(--canvas)' : 'var(--surface)',
                border: '1px solid var(--neutral-1)',
                color:
                  includedInFilteredCount === filteredHits.length ? 'var(--faint)' : 'var(--primary)',
                cursor: includedInFilteredCount === filteredHits.length ? 'default' : 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: includedInFilteredCount === filteredHits.length ? 'none' : '0 1px 2px rgba(0,0,0,0.03)',
              }}
              title="Include all visible matches in PDF export markup"
            >
              <CheckSquare size={12} strokeWidth={2.2} />
              <span>Include All</span>
            </button>

            <button
              type="button"
              onClick={() => excludeAllHitsForExport(filteredIndices)}
              disabled={includedInFilteredCount === 0}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
                height: '24px',
                padding: '0 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '11px',
                fontWeight: 600,
                backgroundColor:
                  includedInFilteredCount === 0 ? 'var(--canvas)' : 'var(--surface)',
                border: '1px solid var(--neutral-1)',
                color: includedInFilteredCount === 0 ? 'var(--faint)' : 'var(--muted)',
                cursor: includedInFilteredCount === 0 ? 'default' : 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: includedInFilteredCount === 0 ? 'none' : '0 1px 2px rgba(0,0,0,0.03)',
              }}
              title="Exclude all visible matches from PDF export markup"
            >
              <Square size={12} strokeWidth={2} />
              <span>Exclude All</span>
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
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  background: searchScope === 'ALL_VAULT' ? 'rgba(229, 50, 45, 0.08)' : 'rgba(99, 102, 241, 0.08)',
                  border: `1px solid ${searchScope === 'ALL_VAULT' ? 'rgba(229, 50, 45, 0.22)' : 'rgba(99, 102, 241, 0.2)'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Search size={22} color={searchScope === 'ALL_VAULT' ? 'var(--primary)' : '#6366F1'} className="spin-slow" />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                  {searchScope === 'ALL_VAULT' ? 'Scanning All Vault PDFs…' : 'Scanning Sheets…'}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}>
                  {searchScope === 'ALL_VAULT' ? `Multi-document spatial search engine` : 'Sub-5ms multi-strategy engine'}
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

            return (
              <div
                key={idx}
                onClick={() => setActiveHit(globalIndex >= 0 ? globalIndex : idx)}
                style={{
                  borderRadius: '6px',
                  padding: '12px 14px',
                  backgroundColor: isTarget ? '#FFFFFF' : 'var(--surface-alt)',
                  border: isTarget
                    ? '2px solid var(--primary)'
                    : '1px solid var(--neutral-1)',
                  boxShadow: isTarget ? '0 3px 10px rgba(229, 50, 45, 0.12)' : '0 1px 2px rgba(0,0,0,0.02)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '9px',
                  transition: 'all 0.15s ease',
                  position: 'relative',
                }}
              >
                {/* Vault Mode: Prominent Document Identity & Sheet Badge */}
                {isVaultMode && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '5px 8px',
                      backgroundColor: isTarget ? 'rgba(229, 50, 45, 0.05)' : 'var(--canvas)',
                      border: `1px solid ${isTarget ? 'rgba(229, 50, 45, 0.22)' : 'var(--neutral-1)'}`,
                      borderRadius: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                      <FileText size={12} color="var(--primary)" style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 700,
                          color: 'var(--ink)',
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
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'var(--ink)',
                        backgroundColor: isTarget ? '#FFFFFF' : 'var(--surface-alt)',
                        padding: '1px 6px',
                        borderRadius: '3px',
                        border: '1px solid var(--neutral-1)',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      Sheet {hit.page_number}
                    </span>
                  </div>
                )}

                {/* Match Tier Badge & Confidence / Sheet Row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-full)',
                      backgroundColor: badge.bg,
                      color: badge.color,
                      border: badge.border,
                      letterSpacing: '0.02em',
                    }}
                  >
                    {badge.label}
                  </span>

                  {!isVaultMode ? (
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--muted)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      Sheet {hit.page_number}
                    </span>
                  ) : (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        color: badge.color,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      {Math.round(hit.confidence * 100)}% Conf
                    </span>
                  )}
                </div>

                {/* Matched Token & Confidence */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <span
                    style={{
                      fontSize: '14.5px',
                      fontWeight: 700,
                      color: 'var(--ink)',
                      letterSpacing: '-0.01em',
                      wordBreak: 'break-word',
                    }}
                  >
                    &ldquo;{hit.matched_text}&rdquo;
                  </span>
                  {!isVaultMode && (
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 700,
                        color: badge.color,
                        fontFamily: 'var(--font-mono)',
                        flexShrink: 0,
                      }}
                    >
                      {Math.round(hit.confidence * 100)}% Conf
                    </span>
                  )}
                </div>

                {/* Snippet Context */}
                <div
                  style={{
                    fontSize: '12px',
                    color: 'var(--body)',
                    backgroundColor: 'var(--canvas)',
                    padding: '8px 10px',
                    borderRadius: '4px',
                    border: '1px solid var(--neutral-1)',
                    lineHeight: '1.45',
                    fontFamily: 'var(--font-mono)',
                    wordBreak: 'break-word',
                  }}
                >
                  {hit.context_snippet}
                </div>

                {/* Optical Lookalike Disambiguation & Verification Gate */}
                {hit.requires_verification && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: '#FEF9E7',
                      border: '1px solid rgba(217, 119, 6, 0.35)',
                    }}
                  >
                    <span style={{ fontSize: '11px', color: '#D97706', fontWeight: 600 }}>
                      ⚠️ Optical Guess (Verify)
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
                        fontSize: '10px',
                        fontWeight: 700,
                        backgroundColor: '#059669',
                        color: '#ffffff',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {hit.verification_status === 'ACCEPTED' ? '✓ Verified' : 'Verify'}
                    </button>
                  </div>
                )}

                {/* Export Markup Inclusion Toggle */}
                {exportMarkupStyle !== 'NONE' && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '4px 8px',
                      backgroundColor: 'var(--surface)',
                      borderRadius: '3px',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <span style={{ fontSize: '10.5px', color: 'var(--muted)', fontWeight: 500 }}>
                      Export {exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (globalIndex >= 0) {
                          toggleHitExclusionForExport(globalIndex);
                        } else {
                          toggleHitExclusionForExport(idx);
                        }
                      }}
                      title={
                        isExcluded
                          ? 'Click to include this tag in exported PDF markups'
                          : 'Click to exclude this tag from exported PDF markups'
                      }
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2px 6px',
                        borderRadius: '3px',
                        fontSize: '10px',
                        fontWeight: 600,
                        border: !isExcluded
                          ? '1px solid #FCA5A5'
                          : '1px solid var(--neutral-1)',
                        backgroundColor: !isExcluded
                          ? '#FEF2F2'
                          : 'transparent',
                        color: !isExcluded
                          ? '#DC2626'
                          : 'var(--muted)',
                        cursor: 'pointer',
                      }}
                    >
                      {!isExcluded ? (
                        <CheckSquare size={11} strokeWidth={2.5} />
                      ) : (
                        <Square size={11} strokeWidth={2} />
                      )}
                      <span>
                        {!isExcluded ? 'Included' : 'Excluded'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Coordinate Metrics & Target Jump Footer */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '11px',
                    color: 'var(--faint)',
                    fontFamily: 'var(--font-mono)',
                    paddingTop: '2px',
                  }}
                >
                  <span>
                    BBox: [{hit.bbox.x.toFixed(1)}, {hit.bbox.y.toFixed(1)}]
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      color: 'var(--primary)',
                      fontWeight: 600,
                      fontSize: '11px',
                    }}
                  >
                    <Target size={12} />
                    <span>
                      {isDifferentDoc
                        ? `Switch & Jump to Sheet ${hit.page_number}`
                        : `Jump to Sheet ${hit.page_number}`}
                    </span>
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
