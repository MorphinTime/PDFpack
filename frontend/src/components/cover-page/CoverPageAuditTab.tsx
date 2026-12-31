'use client';

import React, { useRef } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import {
  COMMON_DOCUMENT_TYPES,
  type CoverPageConfig,
  type CoverPageCustomRowConfig,
  type WorkPackSheetItem,
} from '../../types';
import { RollingNumber } from '../RollingNumber';
import { getNextRovingIndex } from '../ui/helpers';
import {
  AuditCustomTextInput,
  AuditDocTypeInput,
  StudioGlidePill,
  StudioSwitch,
} from './StudioControls';
import { useScrollAffordance } from './useScrollAffordance';
import type { AuditRowItem } from './useCoverPageStudio';

interface CoverPageAuditTabProps {
  tabSwitchSeq: number;
  tabSlideDir: 'initial' | 'from-right' | 'from-left';
  coverPageConfig: CoverPageConfig;
  patchConfig: (patch: Partial<CoverPageConfig>) => void;
  auditRows: AuditRowItem[];
  removingRowIds: Set<string>;
  addCustomAuditRow: () => void;
  patchCustomAuditRow: (rowId: string, patch: Partial<CoverPageCustomRowConfig>) => void;
  removeCustomAuditRow: (rowId: string) => void;
  updateWorkpackSheet: (id: string, patch: Partial<WorkPackSheetItem>) => void;
}

export const CoverPageAuditTab: React.FC<CoverPageAuditTabProps> = ({
  tabSwitchSeq,
  tabSlideDir,
  coverPageConfig,
  patchConfig,
  auditRows,
  removingRowIds,
  addCustomAuditRow,
  patchCustomAuditRow,
  removeCustomAuditRow,
  updateWorkpackSheet,
}) => {
  const auditGroupRef = useRef<HTMLDivElement | null>(null);
  const auditSortRef = useRef<HTMLDivElement | null>(null);
  const {
    scrollRef,
    contentRef,
    headRef,
    headOffsetPx,
    scrollState,
    scrollByStep,
  } = useScrollAffordance({
    cueBarHeight: 34,
    contentKey: `${auditRows.length}-${coverPageConfig.audit_table_row_mode || 'by_document'}-${coverPageConfig.show_audit_table ? '1' : '0'}`,
    active: Boolean(coverPageConfig.show_audit_table) && auditRows.length > 0,
  });

  const scrollCueLabel =
    scrollState.canScrollUp && scrollState.canScrollDown
      ? 'More rows above and below'
      : scrollState.canScrollDown
        ? 'More rows below'
        : 'More rows above';

  return (
    <div
      key={`audit-${tabSwitchSeq}`}
      id="cp-panel-audit"
      role="tabpanel"
      aria-labelledby="cp-tab-audit"
      className={`cp-tab-panel cp-tab-panel--audit cp-tab-panel--${tabSlideDir}`}
    >
      <div className="cp-card cp-master-card">
        <span id="cp-audit-toggle-label" className="cp-master-title">
          Include document summary table
        </span>
        <StudioSwitch
          checked={Boolean(coverPageConfig.show_audit_table)}
          labelledBy="cp-audit-toggle-label"
          onToggle={() => patchConfig({ show_audit_table: !coverPageConfig.show_audit_table })}
        />
      </div>

      {!coverPageConfig.show_audit_table && (
        <div className="cp-hidden-note">
          <EyeOff size={14} aria-hidden="true" />
          <span>The summary table is hidden from the exported cover page.</span>
        </div>
      )}

      <div
        className={`cp-accordion${coverPageConfig.show_audit_table ? ' cp-accordion--fill' : ''}`}
        data-open={coverPageConfig.show_audit_table ? 'true' : 'false'}
      >
        <div className="cp-accordion-clip">
          <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_audit_table}>
            <div className="cp-card cp-controls-card">
              <div className="cp-controls-row">
                <div>
                  <span id="cp-group-label" className="cp-field-label">Group rows</span>
                  <div
                    ref={auditGroupRef}
                    className="cp-seg-track"
                    role="radiogroup"
                    aria-labelledby="cp-group-label"
                  >
                    <StudioGlidePill
                      containerRef={auditGroupRef}
                      activeKey={coverPageConfig.audit_table_row_mode || 'by_document'}
                      activeSelector='[aria-checked="true"]'
                      variant="seg"
                    />
                    {(
                      [
                        { id: 'by_document', label: 'By document' },
                        { id: 'by_slice', label: 'By slice' },
                      ] as const
                    ).map((mode, idx, arr) => {
                      const isSel = (coverPageConfig.audit_table_row_mode || 'by_document') === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          role="radio"
                          aria-checked={isSel}
                          tabIndex={isSel ? 0 : -1}
                          className="cp-seg-btn"
                          disabled={!coverPageConfig.show_audit_table}
                          onClick={() => patchConfig({ audit_table_row_mode: mode.id })}
                          onKeyDown={(e) => {
                            const next = getNextRovingIndex(idx, e.key, arr.length, 'horizontal');
                            if (next !== null) {
                              e.preventDefault();
                              patchConfig({ audit_table_row_mode: arr[next].id });
                              auditGroupRef.current
                                ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]
                                ?.focus();
                            }
                          }}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span id="cp-sort-dir-label" className="cp-field-label">Sort order</span>
                  <button
                    type="button"
                    aria-labelledby="cp-sort-dir-label cp-sort-dir-value"
                    className="cp-sort-dir-btn"
                    disabled={!coverPageConfig.show_audit_table}
                    onClick={() =>
                      patchConfig({
                        audit_table_sort_order:
                          coverPageConfig.audit_table_sort_order === 'asc' ? 'desc' : 'asc',
                      })
                    }
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                      <span
                        className={`cp-sort-dir-icon${
                          coverPageConfig.audit_table_sort_order === 'desc' ? ' cp-sort-dir-icon--desc' : ''
                        }`}
                        aria-hidden="true"
                      >
                        <ArrowUp size={16} strokeWidth={2} aria-hidden="true"/>
                      </span>
                      <span id="cp-sort-dir-value">
                        {coverPageConfig.audit_table_sort_order === 'desc' ? 'Descending' : 'Ascending'}
                      </span>
                    </span>
                    <span className="cp-sort-dir-range">
                      {coverPageConfig.audit_table_sort_order === 'desc' ? 'Z–A · N–1' : 'A–Z · 1–N'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="cp-controls-divider" />

              <div className="cp-controls-section">
                <span id="cp-sort-key-label" className="cp-field-label">Sort by</span>
                <div
                  ref={auditSortRef}
                  className="cp-seg-track cp-seg-track--grid-4"
                  role="radiogroup"
                  aria-labelledby="cp-sort-key-label"
                >
                  <StudioGlidePill
                    containerRef={auditSortRef}
                    activeKey={coverPageConfig.audit_table_sort_by || 'idx'}
                    activeSelector='[aria-checked="true"]'
                    variant="seg"
                  />
                  {(
                    [
                      { key: 'idx', label: 'Index' },
                      { key: 'doc_type', label: 'Type' },
                      { key: 'document_name', label: 'Name' },
                      { key: 'slices', label: 'Page' },
                    ] as const
                  ).map((col, idx, arr) => {
                    const isSel = (coverPageConfig.audit_table_sort_by || 'idx') === col.key;
                    return (
                      <button
                        key={col.key}
                        type="button"
                        role="radio"
                        aria-checked={isSel}
                        tabIndex={isSel ? 0 : -1}
                        className="cp-seg-btn"
                        disabled={!coverPageConfig.show_audit_table}
                        onClick={() => patchConfig({ audit_table_sort_by: col.key })}
                        onKeyDown={(e) => {
                          const next = getNextRovingIndex(idx, e.key, arr.length, 'horizontal');
                          if (next !== null) {
                            e.preventDefault();
                            patchConfig({ audit_table_sort_by: arr[next].key });
                            auditSortRef.current
                              ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]
                              ?.focus();
                          }
                        }}
                      >
                        {col.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="cp-card cp-rows-card cp-rows-card--fill">
              <div className="cp-rows-header">
                <div className="cp-rows-heading">
                  <span>Summary rows</span>
                  <span className="cp-rows-badge">
                    <RollingNumber value={auditRows.length} ariaLive="polite" />
                  </span>
                </div>

                {auditRows.length > 0 && (
                  <button
                    type="button"
                    className="btn-primary cp-add-btn"
                    disabled={!coverPageConfig.show_audit_table}
                    onClick={addCustomAuditRow}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>Add row</span>
                  </button>
                )}
              </div>

              {auditRows.length === 0 ? (
                <div className="cp-empty-state">
                  <div className="cp-empty-wireframe" aria-hidden="true">
                    <div className="cp-empty-wireframe-head">
                      <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '28px' }} />
                      <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--accent" style={{ width: '16px' }} />
                    </div>
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="cp-empty-wireframe-row">
                        <span className="cp-empty-wireframe-bar" style={{ width: '100%' }} />
                        <span className="cp-empty-wireframe-bar" style={{ width: i === 1 ? '72%' : '90%' }} />
                        <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '100%' }} />
                      </div>
                    ))}
                  </div>

                  <div className="cp-empty-title">No summary rows yet</div>
                  <div className="cp-empty-desc">
                    Add sheets to your WorkPack or add a custom row for reference documents.
                  </div>
                  <button
                    type="button"
                    className="btn-primary cp-empty-cta"
                    disabled={!coverPageConfig.show_audit_table}
                    onClick={addCustomAuditRow}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>Add custom row</span>
                  </button>
                </div>
              ) : (
                <>
                  <div
                    className="cp-table-scroll-wrap"
                    data-can-scroll={scrollState.canScrollY ? 'true' : 'false'}
                    data-can-scroll-up={scrollState.canScrollUp ? 'true' : 'false'}
                    data-can-scroll-down={scrollState.canScrollDown ? 'true' : 'false'}
                    data-can-scroll-left={scrollState.canScrollLeft ? 'true' : 'false'}
                    data-can-scroll-right={scrollState.canScrollRight ? 'true' : 'false'}
                    style={{ ['--cp-head-offset' as string]: `${headOffsetPx}px` } as React.CSSProperties}
                  >
                    <div
                      ref={scrollRef}
                      className="cp-table-scroll cp-table-scroll--fill overscroll-contain"
                    >
                      <div ref={headRef} className="cp-table-head">
                        <span>#</span>
                        <span>Type</span>
                        <span>Document name</span>
                        <span style={{ textAlign: 'right' }}>Pages / ref</span>
                        <span style={{ textAlign: 'center' }}>Actions</span>
                      </div>

                      <div ref={contentRef}>
                        {auditRows.map((row, rowIdx) => {
                          const isRemoving = removingRowIds.has(row.id);
                          return (
                            <div
                              key={row.id}
                              className={[
                                'cp-table-row-slot',
                                row.isCustom ? 'cp-table-row-slot--custom' : '',
                                isRemoving ? 'cp-table-row-slot--removing' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              style={{ animationDelay: `${Math.min(rowIdx, 6) * 50}ms` }}
                            >
                              <div className={`cp-table-row${!row.visible ? ' cp-table-row--hidden' : ''}`}>
                                <span className="cp-row-idx">#{row.idx}</span>

                                <div>
                                  <AuditDocTypeInput
                                    value={row.docType}
                                    listId={`doctype-list-${row.id}`}
                                    ariaLabel={`Document type for row ${row.idx}`}
                                    onChange={(val) => {
                                      if (row.isCustom) {
                                        patchCustomAuditRow(row.id, { doc_type: val });
                                      } else {
                                        row.sheets.forEach((sh) =>
                                          updateWorkpackSheet(sh.id, { documentType: val, sliceName: val })
                                        );
                                      }
                                    }}
                                  />
                                  <datalist id={`doctype-list-${row.id}`}>
                                    {COMMON_DOCUMENT_TYPES.map((dt) => (
                                      <option key={dt} value={dt} />
                                    ))}
                                  </datalist>
                                </div>

                                {row.isCustom ? (
                                  <AuditCustomTextInput
                                    value={row.filename}
                                    ariaLabel={`Document name for row ${row.idx}`}
                                    placeholder="Document or standard name"
                                    onChange={(val) => patchCustomAuditRow(row.id, { document_name: val })}
                                  />
                                ) : (
                                  <div className="cp-row-filename" title={row.filename}>
                                    {row.filename}
                                  </div>
                                )}

                                {row.isCustom ? (
                                  <AuditCustomTextInput
                                    value={row.slicesDisplay}
                                    ariaLabel={`Pages or reference for row ${row.idx}`}
                                    placeholder="Ref, [1], All"
                                    textAlign="right"
                                    mono
                                    onChange={(val) => patchCustomAuditRow(row.id, { pages: val })}
                                  />
                                ) : (
                                  <div className="cp-row-pages" title={row.slicesDisplay}>
                                    {row.slicesDisplay}
                                  </div>
                                )}

                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                  {row.isCustom ? (
                                    <>
                                      <button
                                        type="button"
                                        aria-label={row.visible ? `Hide row ${row.idx} on cover page` : `Show row ${row.idx} on cover page`}
                                        aria-pressed={row.visible}
                                        className={`cp-row-icon-btn${row.visible ? ' cp-row-icon-btn--active' : ''}`}
                                        onClick={() => patchCustomAuditRow(row.id, { visible: !row.visible })}
                                        title={row.visible ? 'Hide on cover page' : 'Show on cover page'}
                                      >
                                        {row.visible ? (
                                          <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                                        ) : (
                                          <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={`Delete custom row ${row.idx}`}
                                        className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                                        onClick={() => removeCustomAuditRow(row.id)}
                                        title="Delete custom row"
                                      >
                                        <Trash2 size={14} aria-hidden="true" />
                                      </button>
                                    </>
                                  ) : (
                                    <span className="cp-row-badge">Sheet</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <span className="cp-table-fade-x cp-table-fade-x--left" aria-hidden="true" />
                    <span className="cp-table-fade-x cp-table-fade-x--right" aria-hidden="true" />
                  </div>

                  {scrollState.canScrollY && (
                    <div className="cp-table-scroll-cue" data-state={scrollState.canScrollUp && scrollState.canScrollDown ? 'middle' : scrollState.canScrollDown ? 'top' : 'bottom'}>
                      <span className="cp-scroll-cue-hint">{scrollCueLabel}</span>
                      <div className="cp-scroll-cue-controls">
                        <button
                          type="button"
                          className="cp-scroll-nav-btn"
                          disabled={!scrollState.canScrollUp}
                          aria-label="Scroll summary rows up"
                          title="Scroll up"
                          onClick={() => scrollByStep('up')}
                        >
                          <ChevronUp size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="cp-scroll-nav-btn"
                          disabled={!scrollState.canScrollDown}
                          aria-label="Scroll summary rows down"
                          title="Scroll down"
                          onClick={() => scrollByStep('down')}
                        >
                          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
