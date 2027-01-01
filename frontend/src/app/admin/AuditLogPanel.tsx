'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import type { AuditLogItem, PaginationMeta } from '../../lib/apiAuth';
import {
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_PAGE_SIZE_OPTIONS,
  formatAuditEntry,
  type ActorDirectoryEntry,
  type AuditCategory,
  type FormattedAuditEntry,
} from '../../lib/auditFormat';
import styles from './AuditLogPanel.module.css';

export interface AuditLogPanelProps {
  logs: AuditLogItem[];
  pagination: PaginationMeta;
  loading: boolean;
  isSearching?: boolean;
  actionFilter: string;
  searchQuery: string;
  pageSize: number;
  actorMap: ReadonlyMap<string, ActorDirectoryEntry>;
  onActionFilterChange: (value: string) => void;
  onSearchQueryChange: (value: string) => void;
  onPageSizeChange: (size: number) => void;
  onPageChange: (page: number) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
}

function pillClassName(category: AuditCategory): string {
  switch (category) {
    case 'auth':
      return `${styles.pill} ${styles.pillAuth}`;
    case 'admin':
      return `${styles.pill} ${styles.pillAdmin}`;
    case 'document':
      return `${styles.pill} ${styles.pillDocument}`;
    case 'settings':
      return `${styles.pill} ${styles.pillSettings}`;
    case 'warning':
      return `${styles.pill} ${styles.pillWarning}`;
    default:
      return `${styles.pill} ${styles.pillNeutral}`;
  }
}

function formatRangeText(meta: PaginationMeta, visibleCount: number): string {
  if (meta.totalItems === 0 || visibleCount === 0) return '0 events';
  const start = (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.totalItems, start + visibleCount - 1);
  if (meta.totalItems === 1) return 'Showing 1 of 1 event';
  return `Showing ${start}–${end} of ${meta.totalItems} events`;
}

function CopyButton({
  value,
  label,
  copiedKey,
  itemKey,
  onCopy,
}: {
  value: string;
  label: string;
  copiedKey: string | null;
  itemKey: string;
  onCopy: (key: string, value: string) => void;
}) {
  const isCopied = copiedKey === itemKey;
  return (
    <button
      type="button"
      className={`${styles.copyBtn} ${isCopied ? styles.copyBtnDone : ''}`}
      aria-label={isCopied ? `${label} copied` : `Copy ${label}`}
      onClick={() => onCopy(itemKey, value)}
    >
      {isCopied ? (
        <Check size={12} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
      )}
      <span>{isCopied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

function TechnicalDetailsDrawer({
  entry,
  isOpen,
  copiedKey,
  onCopy,
}: {
  entry: FormattedAuditEntry;
  isOpen: boolean;
  copiedKey: string | null;
  onCopy: (key: string, value: string) => void;
}) {
  return (
    <div
      className={`${styles.detailCollapse} ${isOpen ? styles.detailCollapseOpen : ''}`}
      aria-hidden={!isOpen}
      inert={!isOpen || undefined}
    >
      <div className={styles.detailCollapseClip}>
        <div className={styles.detailDrawer}>
          <div className={styles.detailHeader}>
            <span className={styles.detailSectionLabel}>Event details</span>
            <span className={styles.detailTimestamp}>{entry.time.exactLabel}</span>
          </div>

          <dl className={styles.detailGrid}>
            {entry.detailFields.map((field) => {
              const itemKey = `${entry.id}:${field.key}`;
              return (
                <div key={field.key} className={styles.detailItem}>
                  <div className={styles.detailKeyRow}>
                    <dt className={styles.detailKey}>{field.label}</dt>
                    {field.copyable && (
                      <CopyButton
                        value={field.value}
                        label={field.label}
                        copiedKey={copiedKey}
                        itemKey={itemKey}
                        onCopy={onCopy}
                      />
                    )}
                  </div>
                  <dd
                    className={`${styles.detailValue} ${field.mono ? styles.detailValueMono : ''}`}
                    title={field.value}
                  >
                    {field.value}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      </div>
    </div>
  );
}

function PaginationControls({
  pagination,
  loading,
  onPageChange,
}: {
  pagination: PaginationMeta;
  loading: boolean;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className={styles.paginationControls}>
      <span className={styles.pageIndicator}>
        Page {pagination.page} of {pagination.totalPages}
      </span>
      <Button
        size="sm"
        variant="secondary"
        leadingIcon={<ChevronLeft size={14} />}
        disabled={loading || pagination.page <= 1}
        aria-label="Previous page"
        onClick={() => onPageChange(pagination.page - 1)}
      >
        Previous
      </Button>
      <Button
        size="sm"
        variant="secondary"
        trailingIcon={<ChevronRight size={14} />}
        disabled={loading || pagination.page >= pagination.totalPages}
        aria-label="Next page"
        onClick={() => onPageChange(pagination.page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

export function AuditLogPanel({
  logs,
  pagination,
  loading,
  isSearching,
  actionFilter,
  searchQuery,
  pageSize,
  actorMap,
  onActionFilterChange,
  onSearchQueryChange,
  onPageSizeChange,
  onPageChange,
  onClearFilters,
  onRefresh,
}: AuditLogPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const hasFilters = Boolean(actionFilter.trim() || searchQuery.trim());
  const isBusy = Boolean(loading || isSearching);
  const showInitialSkeleton = loading && logs.length === 0;
  const isStale = isBusy && logs.length > 0;

  const formattedRows = useMemo(() => {
    const now = new Date();
    return logs.map((raw) => ({
      raw,
      formatted: formatAuditEntry(raw, actorMap, now),
    }));
  }, [logs, actorMap]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // Fallback copy for older clipboard contexts
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    }
  };

  const toggleRow = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const rangeText = formatRangeText(pagination, logs.length);

  return (
    <section
      id="admin-panel-audit"
      role="tabpanel"
      aria-labelledby="admin-tab-audit"
      className={styles.panel}
    >
      <div className={styles.filterBar}>
        <div className={styles.filterGrid}>
          <Select
            id="audit-action-filter"
            label="Event type"
            value={actionFilter}
            onChange={(e) => onActionFilterChange(e.target.value)}
            wrapClassName={styles.field}
          >
            {AUDIT_ACTION_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          <div className={styles.field}>
            <label htmlFor="audit-search-input" className={styles.label}>
              Search activity
            </label>
            <div className={styles.searchInputWrap}>
              <span className={styles.searchIconSlot} aria-hidden="true">
                {isBusy ? (
                  <Loader2 size={15} strokeWidth={2} className={styles.searchSpinner} />
                ) : (
                  <Search size={15} strokeWidth={1.75} />
                )}
              </span>
              <input
                id="audit-search-input"
                type="search"
                className={`${styles.control} ${styles.searchControl}`}
                placeholder="Name, email, event, or workspace"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                aria-busy={isBusy}
              />
            </div>
          </div>

          <Select
            id="audit-page-size"
            label="Per page"
            value={String(pageSize)}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            wrapClassName={styles.field}
          >
            {AUDIT_PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={String(size)}>
                {size} rows
              </option>
            ))}
          </Select>

          <div className={styles.clearSlot}>
            <Button
              size="sm"
              variant="ghost"
              className={!hasFilters ? styles.clearBtnHidden : undefined}
              tabIndex={hasFilters ? 0 : -1}
              aria-hidden={!hasFilters}
              onClick={onClearFilters}
            >
              Clear filters
            </Button>
          </div>
        </div>

        <div className={styles.summaryBar}>
          <div className={styles.summaryLeft}>
            <span className={styles.resultCount} aria-live="polite">
              {showInitialSkeleton
                ? 'Loading events…'
                : isBusy
                ? hasFilters
                  ? 'Searching events…'
                  : 'Updating events…'
                : hasFilters && logs.length === 0
                ? 'No matching events'
                : rangeText}
            </span>
            {isStale && (
              <span className={styles.updatingHint}>
                <Loader2 size={12} strokeWidth={2} className={styles.searchSpinner} aria-hidden="true" />
                <span>Refreshing</span>
              </span>
            )}
          </div>
          <Button
            size="sm"
            variant="muted"
            leadingIcon={<RefreshCw size={14} />}
            disabled={isBusy}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      </div>

      <div className={styles.progressTrack} aria-hidden="true">
        <div className={`${styles.progressBar} ${isStale ? styles.progressBarActive : ''}`} />
      </div>

      {showInitialSkeleton ? (
        <div className={styles.skeletonWrap} aria-live="polite" aria-label="Loading audit log">
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
        </div>
      ) : formattedRows.length === 0 && !isBusy ? (
        <div className={styles.emptyState} role="status">
          <div className={styles.emptyIconWrap}>
            <ClipboardList size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h2 className={styles.emptyTitle}>
            {hasFilters ? 'No matching events' : 'No activity yet'}
          </h2>
          <p className={styles.emptyDesc}>
            {hasFilters
              ? 'Try a different event type or clear your search to see all activity.'
              : 'Sign-ins, account changes, and workspace updates will show up here.'}
          </p>
          {hasFilters && (
            <Button size="sm" variant="secondary" onClick={onClearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      ) : formattedRows.length === 0 ? (
        <div className={styles.emptyState} role="status" aria-live="polite">
          <div className={styles.emptyIconWrap}>
            <Loader2 size={20} strokeWidth={1.75} className={styles.searchSpinner} aria-hidden="true" />
          </div>
          <h2 className={styles.emptyTitle}>Searching events…</h2>
          <p className={styles.emptyDesc}>Checking activity matching your filter.</p>
        </div>
      ) : (
        <>
          <div
            className={`${styles.tableScroll} ${isStale ? styles.resultsStale : ''}`}
            aria-busy={isStale}
          >
            <table className={styles.table}>
              <colgroup>
                <col className={styles.colTime} />
                <col className={styles.colSummary} />
                <col className={styles.colActor} />
                <col className={styles.colArea} />
                <col className={styles.colDetails} />
              </colgroup>
              <thead className={styles.thead}>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">What happened</th>
                  <th scope="col">Who</th>
                  <th scope="col">Area</th>
                  <th scope="col" className={styles.thRight}>Action</th>
                </tr>
              </thead>
              <tbody>
                {formattedRows.map(({ formatted }) => {
                  const isOpen = expandedId === formatted.id;
                  const detailId = `audit-detail-${formatted.id}`;
                  return (
                    <React.Fragment key={formatted.id}>
                      <tr className={`${styles.row} ${isOpen ? styles.rowExpanded : ''}`}>
                        <td className={styles.timeCell}>
                          <time
                            dateTime={formatted.time.iso || undefined}
                            title={formatted.time.exactLabel}
                            className={styles.timeText}
                          >
                            {formatted.time.shortLabel}
                          </time>
                        </td>
                        <td className={styles.summaryCell}>
                          <div className={styles.summaryLine}>{formatted.summary}</div>
                          {formatted.note && <div className={styles.summaryNote}>{formatted.note}</div>}
                        </td>
                        <td className={styles.actorCell}>
                          <div className={styles.actorStack}>
                            <span className={styles.actorName} title={formatted.actorDisplay}>
                              {formatted.actorDisplay}
                            </span>
                            <span className={styles.actorRole}>Role: {formatted.actorRoleLabel}</span>
                          </div>
                        </td>
                        <td>
                          <span className={pillClassName(formatted.category)}>
                            {formatted.areaLabel}
                          </span>
                        </td>
                        <td className={styles.detailsActionCell}>
                          <button
                            type="button"
                            className={`${styles.expandBtn} ${isOpen ? styles.expandBtnOpen : ''}`}
                            aria-expanded={isOpen}
                            aria-controls={detailId}
                            onClick={() => toggleRow(formatted.id)}
                          >
                            <span>{isOpen ? 'Hide' : 'Details'}</span>
                            <ChevronDown
                              size={14}
                              strokeWidth={1.75}
                              aria-hidden="true"
                              className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
                            />
                          </button>
                        </td>
                      </tr>
                      <tr
                        id={detailId}
                        className={`${styles.detailRow} ${isOpen ? styles.detailRowOpen : styles.detailRowClosed}`}
                      >
                        <td colSpan={5}>
                          <TechnicalDetailsDrawer
                            entry={formatted}
                            isOpen={isOpen}
                            copiedKey={copiedKey}
                            onCopy={handleCopy}
                          />
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div
            className={`${styles.cardList} ${isStale ? styles.resultsStale : ''}`}
            aria-label="Audit events"
            aria-busy={isStale}
          >
            {formattedRows.map(({ formatted }) => {
              const isOpen = expandedId === formatted.id;
              const detailId = `audit-card-detail-${formatted.id}`;
              return (
                <article key={formatted.id} className={styles.mobileCard}>
                  <div className={styles.mobileCardTop}>
                    <span className={pillClassName(formatted.category)}>
                      {formatted.areaLabel}
                    </span>
                    <time
                      dateTime={formatted.time.iso || undefined}
                      title={formatted.time.exactLabel}
                      className={styles.timeCell}
                    >
                      {formatted.time.shortLabel}
                    </time>
                  </div>

                  <div>
                    <div className={styles.summaryLine}>{formatted.summary}</div>
                    {formatted.note && <div className={styles.summaryNote}>{formatted.note}</div>}
                  </div>

                  <div className={styles.mobileMetaRow}>
                    <span className={styles.mobileActor}>{formatted.actorDisplay}</span>
                    <span className={styles.actorRole}>Role: {formatted.actorRoleLabel}</span>
                  </div>

                  <button
                    type="button"
                    className={`${styles.expandBtn} ${styles.mobileExpandBtn} ${isOpen ? styles.expandBtnOpen : ''}`}
                    aria-expanded={isOpen}
                    aria-controls={detailId}
                    onClick={() => toggleRow(formatted.id)}
                  >
                    <span>{isOpen ? 'Hide details' : 'Details'}</span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
                    />
                  </button>

                  <div id={detailId}>
                    <TechnicalDetailsDrawer
                      entry={formatted}
                      isOpen={isOpen}
                      copiedKey={copiedKey}
                      onCopy={handleCopy}
                    />
                  </div>
                </article>
              );
            })}
          </div>

          <div className={styles.footerBar}>
            <span className={styles.resultCount}>{rangeText}</span>
            <PaginationControls
              pagination={pagination}
              loading={loading}
              onPageChange={onPageChange}
            />
          </div>
        </>
      )}
    </section>
  );
}
