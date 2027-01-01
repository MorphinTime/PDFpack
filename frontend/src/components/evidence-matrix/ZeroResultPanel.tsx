'use client';

import React from 'react';
import {
  ArrowRight,
  Clock,
  Database,
  ScanSearch,
  Search,
  ShieldAlert,
  Target,
  X,
  Zap,
} from 'lucide-react';
import type { DocumentMeta, SearchResponse, SearchScope } from '../../types';
import { RollingNumber } from '../RollingNumber';
import { buildZeroResultTips } from '../searchGuide';
import { setTutorialOpener } from '../../lib/tutorialStorage';
import { setSearchTipsOpener } from '../SearchTipsModal';
import { resolveCheckedSheetsCount } from './matchHelpers';

interface ZeroResultPanelProps {
  searchResponse: SearchResponse;
  query: string;
  searchScope: SearchScope;
  vaultCount: number;
  includeFuzzy: boolean;
  exactOnly: boolean;
  document: DocumentMeta | null;
  isBackgroundIndexing: boolean;
  setSearchQuery: (q: string) => void;
  runSearch: () => void;
  enableFuzzyAndSearch: () => void;
  setSearchScope: (scope: SearchScope) => void;
  setTutorialModal: (open: boolean, step?: number) => void;
  setSearchTipsModal: (open: boolean) => void;
  startIndexingForDocument: () => void;
  clearSearch: () => void;
}

export const ZeroResultPanel: React.FC<ZeroResultPanelProps> = ({
  searchResponse,
  query,
  searchScope,
  vaultCount,
  includeFuzzy,
  exactOnly,
  document,
  isBackgroundIndexing,
  setSearchQuery,
  runSearch,
  enableFuzzyAndSearch,
  setSearchScope,
  setTutorialModal,
  setSearchTipsModal,
  startIndexingForDocument,
  clearSearch,
}) => {
  const reason = searchResponse.zero_result_reason;
  const pagesScanned = searchResponse.pages_scanned ?? 0;
  const unindexedCount = searchResponse.unindexed_pages?.length ?? 0;
  const checkedSheets =
    searchScope === 'ACTIVE_DOC'
      ? resolveCheckedSheetsCount(searchResponse, document)
      : pagesScanned;

  const cfg = (() => {
    if (reason === 'TIMEOUT') {
      return {
        icon: <Clock size={24} strokeWidth={1.5} color="var(--status-warning)" />,
        iconBg: 'var(--warning-surface)',
        iconBorder: 'var(--warning-border)',
        title: 'Search timed out',
        titleColor: 'var(--tier-3-text)',
        subtitle: 'The regex pattern exceeded the 1.5s budget',
        badge: { label: 'Timeout', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
      };
    }

    if (searchScope === 'ALL_VAULT') {
      if (reason === 'NO_INDEXED_CONTENT' || vaultCount === 0) {
        return {
          icon: <Database size={24} strokeWidth={1.5} color="var(--status-warning)" />,
          iconBg: 'var(--warning-surface)',
          iconBorder: 'var(--warning-border)',
          title: 'No indexed vault content',
          titleColor: 'var(--tier-3-text)',
          subtitle: 'Upload PDFs and index them to search across the vault',
          badge: { label: 'Empty vault', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
        };
      }

      if (reason === 'PARTIAL_COVERAGE') {
        return {
          icon: <ShieldAlert size={24} strokeWidth={1.5} color="var(--status-warning)" />,
          iconBg: 'var(--warning-surface)',
          iconBorder: 'var(--warning-border)',
          title: 'No matches in vault',
          titleColor: 'var(--warning-text)',
          subtitle: `Scanned ${pagesScanned} ${pagesScanned === 1 ? 'sheet' : 'sheets'}. Some sheets could not be read.`,
          badge: { label: 'Partial coverage', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
        };
      }

      return {
        icon: <ScanSearch size={24} strokeWidth={1.5} color="var(--primary)" />,
        iconBg: 'var(--danger-surface)',
        iconBorder: 'var(--danger-border)',
        title: 'No matches in vault',
        titleColor: 'var(--ink)',
        subtitle: `Checked ${pagesScanned} ${pagesScanned === 1 ? 'page' : 'pages'} across ${vaultCount} PDFs. "${query}" was not found.`,
        badge: { label: 'All vault checked', bg: 'var(--success-surface)', color: 'var(--success-text)', border: '1px solid var(--success-border)' },
      };
    }

    if (reason === 'NO_INDEXED_CONTENT') {
      return {
        icon: <ShieldAlert size={24} color="var(--tier-3-norm)" />,
        iconBg: 'var(--warning-surface)',
        iconBorder: 'var(--warning-border)',
        title: 'No indexed text',
        titleColor: 'var(--tier-3-text)',
        subtitle: 'Index this PDF first to search its pages',
        badge: { label: 'Not indexed', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
      };
    }

    if (reason === 'PARTIAL_COVERAGE') {
      return {
        icon: <ShieldAlert size={24} color="var(--tier-3-norm)" />,
        iconBg: 'var(--warning-surface)',
        iconBorder: 'var(--warning-border)',
        title: 'No matches found',
        titleColor: 'var(--warning-text)',
        subtitle: `Checked ${checkedSheets} indexed page${checkedSheets !== 1 ? 's' : ''}. ${unindexedCount} could not be read.`,
        badge: { label: 'Partial coverage', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
      };
    }

    const hasCoverage = checkedSheets > 0;
    return {
      icon: <ScanSearch size={24} color="var(--muted)" />,
      iconBg: 'var(--canvas)',
      iconBorder: 'var(--neutral-1)',
      title: 'No matches found',
      titleColor: 'var(--ink)',
      subtitle: hasCoverage
        ? `Checked ${checkedSheets} ${checkedSheets === 1 ? 'sheet' : 'sheets'}. "${query}" was not found.`
        : `0 sheets checked. "${query}" was not found.`,
      badge: hasCoverage
        ? { label: 'Full coverage', bg: 'var(--tier-1-surface)', color: 'var(--tier-1-text)', border: '1px solid var(--tier-1-border)' }
        : { label: 'No sheets scanned', bg: 'var(--warning-surface)', color: 'var(--tier-3-text)', border: '1px solid var(--warning-border-strong)' },
    };
  })();

  const tips = buildZeroResultTips({
    query,
    reason,
    scope: searchScope,
    vaultCount,
    includeFuzzy,
    exactOnly,
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0', flex: 1 }}>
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
            title={query}
          >
            {query}
          </span>
        </div>

        <p
          style={{
            fontSize: '12px',
            color: 'var(--muted)',
            lineHeight: '1.5',
            textAlign: 'center',
            margin: 0,
          }}
        >
          {cfg.subtitle}
        </p>

        {searchResponse.execution_time_ms !== undefined && searchResponse.execution_time_ms > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '11px',
              color: 'var(--faint)',
              fontFamily: 'var(--font-mono)',
              flexWrap: 'wrap',
              justifyContent: 'center',
            }}
          >
            <span className="evidence-telemetry-chip">
              <Clock size={9} />
              <RollingNumber value={Math.round(searchResponse.execution_time_ms)} suffix="ms" ariaLive="off" />
            </span>
            {searchScope === 'ALL_VAULT' && (
              <span className="evidence-telemetry-chip">
                <Database size={9} />
                <RollingNumber value={searchResponse.documents_scanned ?? vaultCount} suffix=" docs" ariaLive="off" />
              </span>
            )}
            {checkedSheets > 0 && (
              <span className="evidence-telemetry-chip">
                <Target size={9} />
                <RollingNumber value={checkedSheets} suffix=" pg" ariaLive="off" />
              </span>
            )}
            {(searchResponse.regions_scanned ?? 0) > 0 && (
              <span className="evidence-telemetry-chip">
                <ScanSearch size={9} />
                <RollingNumber value={(searchResponse.regions_scanned ?? 0).toLocaleString()} suffix=" rgn" ariaLive="off" />
              </span>
            )}
          </div>
        )}
      </div>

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
        {tips.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '2px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)' }}>
              Try another way
            </span>
            {tips.map((tip) => (
              <button
                key={tip.id}
                type="button"
                className="search-recovery-tip"
                onClick={(e) => {
                  if (tip.action.kind === 'query') {
                    setSearchQuery(tip.action.value);
                    runSearch();
                  } else if (tip.action.kind === 'fuzzy') {
                    enableFuzzyAndSearch();
                  } else if (tip.action.kind === 'vault') {
                    setSearchScope('ALL_VAULT');
                  } else if (tip.action.kind === 'guide') {
                    setSearchTipsOpener(e.currentTarget);
                    setSearchTipsModal(true);
                  }
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="search-recovery-tip-title">{tip.label}</div>
                  <div className="search-recovery-tip-desc">{tip.detail}</div>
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
        )}
        {searchScope === 'ACTIVE_DOC' &&
          document?.indexing_bypassed &&
          !isBackgroundIndexing && (
            <button
              type="button"
              className="btn-primary btn-press"
              onClick={startIndexingForDocument}
              style={{ width: '100%', height: '34px', fontSize: '12px' }}
            >
              <Zap size={16} aria-hidden="true" />
              <span>Index now</span>
            </button>
          )}
        <button type="button" className="evidence-clear-btn" onClick={clearSearch}>
          <X size={16} strokeWidth={2} aria-hidden="true"/>
          Clear search
        </button>
        <button
          type="button"
          className="search-recovery-guide-link"
          onClick={(e) => {
            setTutorialOpener(e.currentTarget);
            setTutorialModal(true, 2);
          }}
        >
          Open Help &amp; user guide
        </button>
      </div>
    </div>
  );
};
