'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chip';
import type { AuditLogFacets, AuditLogItem, PaginationMeta } from '../../lib/apiAuth';
import {
  AUDIT_FILTER_CHIPS,
  AUDIT_PAGE_SIZE_OPTIONS,
  formatAuditEntry,
  groupAuditEntriesByDay,
  type ActorDirectoryEntry,
  type AuditCategory,
  type FormattedAuditEntry,
} from '../../lib/auditFormat';
import styles from './AuditLogPanel.module.css';

export interface AuditLogPanelProps {
  logs: AuditLogItem[];
  pagination: PaginationMeta;
  facets?: AuditLogFacets;
  dayCounts?: Record<string, number>;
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

function statusDotClassName(category: AuditCategory): string {
  switch (category) {
    case 'auth':
      return `${styles.statusBadge} ${styles.statusAuth}`;
    case 'admin':
      return `${styles.statusBadge} ${styles.statusAdmin}`;
    case 'document':
      return `${styles.statusBadge} ${styles.statusDocument}`;
    case 'settings':
      return `${styles.statusBadge} ${styles.statusSettings}`;
    case 'warning':
      return `${styles.statusBadge} ${styles.statusWarning}`;
    default:
      return `${styles.statusBadge} ${styles.statusNeutral}`;
  }
}

function StatusGlyph({ category }: { category: AuditCategory }) {
  switch (category) {
    case 'warning':
      return <AlertCircle size={12} strokeWidth={2} aria-hidden="true" />;
    case 'admin':
      return <ShieldCheck size={12} strokeWidth={2} aria-hidden="true" />;
    case 'document':
      return <FileText size={12} strokeWidth={2} aria-hidden="true" />;
    case 'settings':
      return <Settings size={12} strokeWidth={2} aria-hidden="true" />;
    case 'auth':
    default:
      return <span className={styles.statusDot} aria-hidden="true" />;
  }
}

function formatRangeText(meta: PaginationMeta, visibleCount: number): string {
  if (meta.totalItems === 0 || visibleCount === 0) return '0 events';
  const start = (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.totalItems, start + visibleCount - 1);
  if (meta.totalItems === 1) return 'Showing 1 of 1';
  return `Showing ${start}–${end} of ${meta.totalItems}`;
}

function formatGroupCount(onPageCount: number, backendTotal?: number): string {
  if (typeof backendTotal === 'number' && Number.isFinite(backendTotal) && backendTotal >= onPageCount) {
    return backendTotal === 1 ? '1 event' : `${backendTotal} events`;
  }
  return `${onPageCount} on this page`;
}

function getFacetCount(facets: AuditLogFacets | undefined, chipValue: string): number | null {
  if (!facets) return null;
  switch (chipValue) {
    case '':
      return facets.all;
    case 'auth':
      return facets.auth;
    case 'users':
      return facets.users;
    case 'documents':
      return facets.documents;
    case 'workspaces':
      return facets.workspaces;
    case 'admin':
      return facets.admin;
    default:
      return null;
  }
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
      onClick={(e) => {
        e.stopPropagation();
        onCopy(itemKey, value);
      }}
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

function EventDetailsDrawer({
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
  busy,
  pageSize,
  onPageSizeChange,
  onPageChange,
}: {
  pagination: PaginationMeta;
  busy: boolean;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  onPageChange: (page: number) => void;
}) {
  const isEmpty = pagination.totalItems === 0;
  const pageIndicatorText = isEmpty ? 'Page 0 of 0' : `Page ${pagination.page} of ${pagination.totalPages}`;
  return (
    <nav className={styles.footerControls} aria-label="Audit log pagination">
      <div className={styles.pageSizeWrap}>
        <select
          id="audit-page-size"
          aria-label="Rows per page"
          className={styles.pageSizeSelect}
          value={String(pageSize)}
          disabled={busy || isEmpty}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
        >
          {AUDIT_PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={String(size)}>
              {size} / page
            </option>
          ))}
        </select>
        <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" className={styles.pageSizeChevron} />
      </div>

      <span className={styles.pageDivider} aria-hidden="true" />

      <div className={styles.paginationButtons}>
        <span className={styles.pageIndicator}>{pageIndicatorText}</span>
        <Button
          size="sm"
          variant="secondary"
          className={styles.paginationBtn}
          leadingIcon={<ChevronLeft size={14} />}
          disabled={busy || isEmpty || pagination.page <= 1}
          aria-label="Previous page"
          onClick={() => onPageChange(pagination.page - 1)}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className={styles.paginationBtn}
          trailingIcon={<ChevronRight size={14} />}
          disabled={busy || isEmpty || pagination.page >= pagination.totalPages}
          aria-label="Next page"
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}

function shouldIgnoreRowToggle(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('button, a, input, select, textarea')) return true;
  const selection = window.getSelection?.();
  if (selection && selection.toString().length > 0) return true;
  return false;
}

export function AuditLogPanel({
  logs,
  pagination,
  facets,
  dayCounts,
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
  const [expandedState, setExpandedState] = useState<{ key: string; id: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [lastFacets, setLastFacets] = useState<AuditLogFacets | undefined>(facets);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const cardListRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  if (facets !== undefined && facets !== lastFacets) {
    setLastFacets(facets);
  }

  const displayedFacets = facets ?? lastFacets;

  const viewKey = `${pagination.page}|${actionFilter}|${searchQuery}|${pageSize}`;
  const expandedId = expandedState?.key === viewKey ? expandedState.id : null;

  const hasFilters = Boolean(actionFilter.trim() || searchQuery.trim());
  const isBusy = Boolean(loading || isSearching);
  const showInitialSkeleton = loading && logs.length === 0;
  const isStale = isBusy && logs.length > 0;
  const showEmptyClearOnly = hasFilters && logs.length === 0 && !isBusy;

  // Reset scroll position on page, filter, search, or per-page changes.
  useEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
    if (cardListRef.current) cardListRef.current.scrollTop = 0;
  }, [viewKey]);

  const visibleChips = useMemo(() => {
    return AUDIT_FILTER_CHIPS.filter((chip) => {
      if (chip.value !== 'admin') return true;
      // Show Admin chip only when distinct Admin events exist (or it is currently selected).
      return actionFilter === 'admin' || (displayedFacets !== undefined && displayedFacets.admin > 0);
    });
  }, [actionFilter, displayedFacets]);

  const dayGroups = useMemo(() => {
    const now = new Date();
    const formatted = logs.map((raw) => formatAuditEntry(raw, actorMap, now));
    return groupAuditEntriesByDay(formatted);
  }, [logs, actorMap]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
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
    setExpandedState((prev) => {
      const currentlyOpen = prev?.key === viewKey && prev.id === id;
      const opening = !currentlyOpen;
      if (opening && typeof window !== 'undefined') {
        const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const scrollIntoView = () => {
          const isMobile = window.matchMedia?.('(max-width: 767px)').matches;
          const targetId = isMobile ? `audit-card-detail-${id}` : `audit-detail-${id}`;
          const el = document.getElementById(targetId);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({
              behavior: prefersReduced ? 'auto' : 'smooth',
              block: 'nearest',
            });
          }
        };
        window.setTimeout(scrollIntoView, prefersReduced ? 20 : 180);
      }
      return opening ? { key: viewKey, id } : null;
    });
  };

  const rangeText = formatRangeText(pagination, logs.length);

  return (
    <section
      id="admin-panel-audit"
      role="tabpanel"
      aria-labelledby="admin-tab-audit"
      className={styles.panel}
    >
      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <span className={styles.searchIconSlot} aria-hidden="true">
            <Search size={15} strokeWidth={1.75} />
          </span>
          <input
            ref={searchInputRef}
            id="audit-search-input"
            type="search"
            className={`${styles.searchInput} ${searchQuery ? styles.searchInputHasClear : ''}`}
            placeholder="Search name, email or activity"
            aria-label="Search name, email or activity"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                onSearchQueryChange('');
              }
            }}
            aria-busy={isBusy}
          />
          {searchQuery && (
            <button
              type="button"
              className={styles.searchClearBtn}
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                onSearchQueryChange('');
                searchInputRef.current?.focus();
              }}
            >
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className={styles.chipsScroll} role="group" aria-label="Filter by activity type">
          {visibleChips.map((chip) => {
            const isSelected = actionFilter === chip.value;
            const count = getFacetCount(displayedFacets, chip.value);
            return (
              <Chip
                key={chip.value || 'all'}
                size="lg"
                selected={isSelected}
                className={styles.filterChip}
                onClick={() => onActionFilterChange(chip.value)}
              >
                <span>{chip.label}</span>
                {count !== null ? (
                  <span className={styles.chipCount}>{count}</span>
                ) : isBusy ? (
                  <span className={`ui-skeleton ${styles.chipCountSkeleton}`} aria-hidden="true" />
                ) : null}
              </Chip>
            );
          })}
        </div>

        <div className={styles.toolbarRight}>
          {hasFilters && !showEmptyClearOnly && (
            <button
              type="button"
              className={styles.clearInlineBtn}
              onClick={onClearFilters}
            >
              <X size={13} strokeWidth={2} aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            className={styles.refreshIconBtn}
            aria-label="Refresh activity"
            title="Refresh activity"
            disabled={isBusy}
            onClick={onRefresh}
          >
            <RefreshCw
              size={15}
              strokeWidth={1.75}
              aria-hidden="true"
              className={isBusy ? styles.spinner : undefined}
            />
          </button>
        </div>
      </div>

      <div className={styles.progressTrack} aria-hidden="true">
        <div className={`${styles.progressBar} ${isBusy ? styles.progressBarActive : ''}`} />
      </div>

      {showInitialSkeleton ? (
        <div className={styles.skeletonWrap} aria-live="polite" aria-label="Loading audit log">
          <div className={`ui-skeleton ${styles.skeletonGroup}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonGroup}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
          <div className={`ui-skeleton ${styles.skeletonRow}`} />
        </div>
      ) : logs.length === 0 && !isBusy ? (
        <div className={styles.emptyState} role="status">
          <div className={styles.emptyIconWrap}>
            <ClipboardList size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <h2 className={styles.emptyTitle}>
            {hasFilters ? 'No matching events' : 'No activity yet'}
          </h2>
          <p className={styles.emptyDesc}>
            {hasFilters
              ? 'Try another filter or clear your search to see all activity.'
              : 'Sign-ins, account changes, and workspace updates will show up here.'}
          </p>
          {hasFilters && (
            <Button size="sm" variant="secondary" onClick={onClearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      ) : logs.length === 0 ? (
        <div className={styles.emptyState} role="status" aria-live="polite">
          <div className={styles.emptyIconWrap}>
            <Loader2 size={20} strokeWidth={1.75} className={styles.spinner} aria-hidden="true" />
          </div>
          <h2 className={styles.emptyTitle}>Searching events…</h2>
          <p className={styles.emptyDesc}>Checking activity matching your filter.</p>
        </div>
      ) : (
        <>
          <div
            ref={tableScrollRef}
            className={`${styles.tableScroll} ${isStale ? styles.resultsStale : ''}`}
            aria-busy={isStale}
          >
            <table className={styles.table}>
              <colgroup>
                <col className={styles.colTime} />
                <col className={styles.colActivity} />
                <col className={styles.colUser} />
                <col className={styles.colArea} />
                <col className={styles.colChevron} />
              </colgroup>
              <thead className={styles.thead}>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Activity</th>
                  <th scope="col">User</th>
                  <th scope="col">Area</th>
                  <th scope="col" className={styles.thRight}>
                    Details
                  </th>
                </tr>
              </thead>
              <tbody>
                {dayGroups.map((group) => (
                  <React.Fragment key={group.key}>
                    <tr className={styles.groupRow}>
                      <th colSpan={5} scope="colgroup" className={styles.groupCell}>
                        <div className={styles.groupInner}>
                          <span>{group.label}</span>
                          <span className={styles.groupCount}>
                            {formatGroupCount(group.items.length, dayCounts?.[group.key])}
                          </span>
                        </div>
                      </th>
                    </tr>
                    {group.items.map((formatted) => {
                      const isOpen = expandedId === formatted.id;
                      const detailId = `audit-detail-${formatted.id}`;
                      return (
                        <React.Fragment key={formatted.id}>
                          <tr
                            className={`${styles.row} ${isOpen ? styles.rowExpanded : ''}`}
                            onClick={(e) => {
                              if (shouldIgnoreRowToggle(e.target)) return;
                              toggleRow(formatted.id);
                            }}
                          >
                            <td className={styles.timeCell}>
                              <time
                                dateTime={formatted.time.iso || undefined}
                                title={formatted.time.exactLabel}
                                className={styles.timeText}
                              >
                                {formatted.time.timeLabel}
                              </time>
                            </td>
                            <td className={styles.activityCell}>
                              <div className={styles.activityContent}>
                                <span className={statusDotClassName(formatted.category)}>
                                  <StatusGlyph category={formatted.category} />
                                </span>
                                <div className={styles.activityText}>
                                  <div className={styles.summaryLine}>{formatted.summary}</div>
                                  {formatted.note && (
                                    <div className={styles.summaryNote}>{formatted.note}</div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className={styles.userCell}>
                              <div className={styles.actorRow}>
                                <span className={styles.avatar} aria-hidden="true">
                                  {formatted.actorInitials}
                                </span>
                                <div className={styles.actorStack}>
                                  <span className={styles.actorName} title={formatted.actorDisplay}>
                                    {formatted.actorDisplay}
                                  </span>
                                  <span
                                    className={styles.actorSub}
                                    title={formatted.actorEmail || formatted.actorRoleLabel}
                                  >
                                    {formatted.actorEmail || formatted.actorRoleLabel}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className={pillClassName(formatted.category)}>
                                {formatted.areaLabel}
                              </span>
                            </td>
                            <td className={styles.chevronCell}>
                              <button
                                type="button"
                                className={`${styles.chevronBtn} ${isOpen ? styles.chevronBtnOpen : ''}`}
                                aria-expanded={isOpen}
                                aria-controls={detailId}
                                aria-label={isOpen ? 'Hide event details' : 'Show event details'}
                                onClick={() => toggleRow(formatted.id)}
                              >
                                <ChevronDown
                                  size={16}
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
                              <EventDetailsDrawer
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
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <div
            ref={cardListRef}
            className={`${styles.cardList} ${isStale ? styles.resultsStale : ''}`}
            aria-label="Audit events"
            aria-busy={isStale}
          >
            {dayGroups.map((group) => (
              <section key={group.key} className={styles.mobileGroup}>
                <div className={styles.mobileGroupHeader}>
                  <span>{group.label}</span>
                  <span className={styles.groupCount}>
                    {formatGroupCount(group.items.length, dayCounts?.[group.key])}
                  </span>
                </div>
                {group.items.map((formatted) => {
                  const isOpen = expandedId === formatted.id;
                  const detailId = `audit-card-detail-${formatted.id}`;
                  return (
                    <article
                      key={formatted.id}
                      className={`${styles.mobileCard} ${isOpen ? styles.mobileCardOpen : ''}`}
                    >
                      <button
                        type="button"
                        className={styles.mobileCardTrigger}
                        aria-expanded={isOpen}
                        aria-controls={detailId}
                        onClick={() => toggleRow(formatted.id)}
                      >
                        <div className={styles.mobileCardTop}>
                          <span className={pillClassName(formatted.category)}>
                            {formatted.areaLabel}
                          </span>
                          <div className={styles.mobileTopRight}>
                            <time
                              dateTime={formatted.time.iso || undefined}
                              title={formatted.time.exactLabel}
                              className={styles.timeText}
                            >
                              {formatted.time.timeLabel}
                            </time>
                            <ChevronDown
                              size={16}
                              strokeWidth={1.75}
                              aria-hidden="true"
                              className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
                            />
                          </div>
                        </div>

                        <div className={styles.activityContent}>
                          <span className={statusDotClassName(formatted.category)}>
                            <StatusGlyph category={formatted.category} />
                          </span>
                          <div className={styles.activityText}>
                            <div className={styles.summaryLine}>{formatted.summary}</div>
                            {formatted.note && (
                              <div className={styles.summaryNote}>{formatted.note}</div>
                            )}
                          </div>
                        </div>

                        <div className={styles.actorRow}>
                          <span className={styles.avatar} aria-hidden="true">
                            {formatted.actorInitials}
                          </span>
                          <div className={styles.actorStack}>
                            <span className={styles.actorName}>{formatted.actorDisplay}</span>
                            <span className={styles.actorSub}>
                              {formatted.actorEmail || formatted.actorRoleLabel}
                            </span>
                          </div>
                        </div>
                      </button>

                      <div id={detailId} className={styles.mobileDrawerWrap}>
                        <EventDetailsDrawer
                          entry={formatted}
                          isOpen={isOpen}
                          copiedKey={copiedKey}
                          onCopy={handleCopy}
                        />
                      </div>
                    </article>
                  );
                })}
              </section>
            ))}
          </div>
        </>
      )}

      <div className={styles.footerBar}>
        <span className={styles.resultCount} aria-live="polite">
          {showInitialSkeleton
            ? 'Loading…'
            : isBusy
            ? hasFilters
              ? 'Searching…'
              : 'Updating…'
            : rangeText}
        </span>
        <PaginationControls
          pagination={pagination}
          busy={isBusy}
          pageSize={pageSize}
          onPageSizeChange={onPageSizeChange}
          onPageChange={onPageChange}
        />
      </div>
    </section>
  );
}
