'use client';

import React, { useRef, useEffect, useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { getPageThumbnailUrl } from '../lib/api';
import { PageThumbnail } from './PageThumbnail';
import {
  buildDocumentVersion,
  buildPrefetchPlan,
  thumbnailCache,
} from '../lib/thumbnailCache';
import {
  launchSheetFlight,
  launchSheetReturnFlight,
  subscribeSheetReturned,
} from './SheetFlightOverlay';
import { RollingNumber } from './RollingNumber';
import { prefersReducedMotion } from '../lib/motion';
import { sameDocId } from '../store/workstationHelpers';
import { useVirtualWindow } from '../hooks/useVirtualWindow';
import {
  AlertTriangle,
  CheckSquare,
  Square,
  FileImage,
  Layers,
  FileText,
  ArrowRight,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';

export const ThumbnailRail: React.FC = () => {
  const {
    document,
    activePageNumber,
    setActivePage,
    searchResponse,
    selectedPages,
    togglePageSelection,
    isThumbnailRailCollapsed,
    toggleThumbnailRail,
    setVaultModal,
    rotation,
    pageOrientations,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
    activePageNumber: s.activePageNumber,
    setActivePage: s.setActivePage,
    searchResponse: s.searchResponse,
    selectedPages: s.selectedPages,
    togglePageSelection: s.togglePageSelection,
    isThumbnailRailCollapsed: s.isThumbnailRailCollapsed,
    toggleThumbnailRail: s.toggleThumbnailRail,
    setVaultModal: s.setVaultModal,
    rotation: s.rotation,
    pageOrientations: s.pageOrientations,
    }))
  );

  // Ref for the scrollable list container
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Map of page number → card DOM element for targeted scroll
  const pageCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [returnedItemId, setReturnedItemId] = useState<string | null>(null);
  const returnedTimerRef = useRef<number | null>(null);

  // Zero-dependency window virtualization for large drawing packages (>40 sheets)
  const ROW_STRIDE_PX = 172;
  const allPages = React.useMemo(() => document?.pages ?? [], [document?.pages]);
  const docVersion = React.useMemo(() => buildDocumentVersion(document), [document]);
  const docId = document?.document_id ?? '';
  const {
    shouldVirtualize,
    startIdx,
    endIdx,
    topSpacerHeight,
    bottomSpacerHeight,
    onScroll: onRailScroll,
  } = useVirtualWindow({
    itemCount: allPages.length,
    containerRef: scrollContainerRef,
    threshold: 40,
    rowStridePx: ROW_STRIDE_PX,
    overscanRows: 6,
    resetKey: `${docId}:${isThumbnailRailCollapsed}`,
  });
  const visiblePages = shouldVirtualize ? allPages.slice(startIdx, endIdx) : allPages;

  // Sync cache version when document metadata changes so stale blobs are invalidated.
  useEffect(() => {
    if (!docId) return;
    thumbnailCache.syncDocumentVersion(docId, docVersion);
  }, [docId, docVersion]);

  // Prefetch Sheets 2-4 (and adjacent / lookahead sheets) after first paint with bounded
  // concurrency and AbortController cancellation on document change or unmount.
  useEffect(() => {
    if (!docId || allPages.length === 0) return;
    const plan = buildPrefetchPlan({
      pageNumbers: allPages.map((p) => p.page_number),
      activePageNumber,
      lookaheadEndIndex: shouldVirtualize ? endIdx : undefined,
      maxPrefetch: 6,
    });
    if (plan.length === 0) return;

    const controller = new AbortController();
    let timerId: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        if (controller.signal.aborted) return;
        thumbnailCache.prefetch({
          docId,
          version: docVersion,
          pageNumbers: plan,
          getUrl: getPageThumbnailUrl,
          signal: controller.signal,
        });
      }, 0);
    });

    return () => {
      controller.abort();
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [docId, docVersion, allPages, activePageNumber, shouldVirtualize, endIdx]);

  useEffect(() => {
    const unsubscribe = subscribeSheetReturned((itemId) => {
      setReturnedItemId(itemId);
      if (returnedTimerRef.current) {
        window.clearTimeout(returnedTimerRef.current);
      }
      returnedTimerRef.current = window.setTimeout(() => {
        setReturnedItemId((prev) => (prev === itemId ? null : prev));
      }, 750);
    });
    return () => {
      unsubscribe();
      if (returnedTimerRef.current) {
        window.clearTimeout(returnedTimerRef.current);
      }
    };
  }, []);

  // Auto-scroll the active page card to the vertical centre of the rail
  // whenever activePageNumber changes or the rail expands.
  useEffect(() => {
    if (isThumbnailRailCollapsed) return;
    const rafId = window.requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const card = pageCardRefs.current.get(activePageNumber);
      const prefersReduced = prefersReducedMotion();
      let targetScrollTop: number;
      if (card) {
        // Use layout offsetTop rather than getBoundingClientRect so active enter/pop
        // scale/translate animations never skew the scroll target.
        targetScrollTop =
          card.offsetTop - container.clientHeight / 2 + card.offsetHeight / 2;
      } else if (shouldVirtualize) {
        const pageIdx = allPages.findIndex((p) => p.page_number === activePageNumber);
        if (pageIdx < 0) return;
        targetScrollTop = pageIdx * ROW_STRIDE_PX - container.clientHeight / 2 + ROW_STRIDE_PX / 2;
      } else {
        return;
      }
      const clampedTop = Math.max(
        0,
        Math.min(container.scrollHeight - container.clientHeight, targetScrollTop)
      );

      if (Math.abs(clampedTop - container.scrollTop) > 4) {
        container.scrollTo({ top: clampedTop, behavior: prefersReduced ? 'auto' : 'smooth' });
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activePageNumber, document?.document_id, isThumbnailRailCollapsed, shouldVirtualize, allPages]);

  // Map hits per page (prefer full facets.by_page counts across all paginated hits)
  const hitsByPage = React.useMemo(() => {
    const map = new Map<number, { count: number; tier: string }>();
    const byPage = searchResponse?.facets?.by_page;
    if (byPage && byPage.length > 0) {
      byPage.forEach((entry) => {
        if (document && !sameDocId(entry.document_id, document.document_id)) {
          return;
        }
        const existing = map.get(entry.page_number);
        map.set(entry.page_number, {
          count: (existing?.count ?? 0) + entry.count,
          tier: existing?.tier ?? 'EXACT_NATIVE',
        });
      });
      return map;
    }
    (searchResponse?.hits || []).forEach((h) => {
      if (h.document_id && document && !sameDocId(h.document_id, document.document_id)) {
        return;
      }
      const existing = map.get(h.page_number) || { count: 0, tier: h.match_tier };
      map.set(h.page_number, { count: existing.count + 1, tier: h.match_tier });
    });
    return map;
  }, [searchResponse, document]);

  return (
    <aside
      className={`side-pane side-pane--left${isThumbnailRailCollapsed ? ' side-pane--collapsed' : ''}`}
      style={{
        width: isThumbnailRailCollapsed ? '44px' : 'var(--side-pane-width)',
        minWidth: isThumbnailRailCollapsed ? '44px' : 'var(--side-pane-width)',
        maxWidth: isThumbnailRailCollapsed ? '44px' : 'var(--side-pane-width)',
        backgroundColor: isThumbnailRailCollapsed ? 'var(--surface-alt)' : 'var(--canvas)',
        borderRight: '1px solid var(--neutral-1)',
      }}
    >
      {/* Collapsed Vertical Strip (kept mounted for smooth crossfade) */}
      <button
        type="button"
        className="side-pane-strip"
        data-pages-drop="strip"
        onClick={toggleThumbnailRail}
        tabIndex={isThumbnailRailCollapsed ? 0 : -1}
        aria-hidden={!isThumbnailRailCollapsed}
        title="Expand Pages rail"
        aria-label="Expand Pages rail"
      >
        <span className="pane-expand-icon" aria-hidden="true">
          <PanelLeftOpen size={16} aria-hidden="true"/>
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            transform: 'rotate(180deg)',
            fontSize: '12px',
            fontWeight: 500,
            color: 'var(--ink)',
          }}
        >
          Pages
        </span>
        {document && selectedPages.length > 0 && (
          <span
            data-pages-drop="strip-badge"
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
            title={`${selectedPages.length} selected`}
          >
            <RollingNumber value={selectedPages.length} ariaLive="polite" />
          </span>
        )}
      </button>

      {/* Expanded Pane Content (fixed inner width prevents squish during transition) */}
      <div
        className="side-pane-inner"
        aria-hidden={isThumbnailRailCollapsed}
        style={{
          width: 'var(--side-pane-width)',
          minWidth: 'var(--side-pane-width)',
          maxWidth: 'var(--side-pane-width)',
          flexShrink: 0,
        }}
      >
      {/* Rail Header */}
      <div
        data-pages-drop="rail-header"
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 10px 0 16px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          backgroundColor: 'var(--surface-alt)',
        }}
      >
        <span
          style={{
            fontSize: '12px',
            fontWeight: 500,
            lineHeight: 1.2,
            color: 'var(--ink)',
            fontFamily: 'var(--font-sans)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0,
          }}
        >
          Pages {document ? <> (<RollingNumber value={document.total_pages} ariaLive="off" />)</> : ''}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {document && (
            <span
              style={{
                fontSize: '11px',
                lineHeight: 1.2,
                fontFamily: 'var(--font-mono)',
                color: 'var(--muted)',
                whiteSpace: 'nowrap',
              }}
            >
              <RollingNumber value={selectedPages.length} ariaLive="polite" /> selected
            </span>
          )}
          <button
            type="button"
            className="pane-collapse-btn pane-collapse-btn--left"
            onClick={toggleThumbnailRail}
            title="Collapse Pages rail"
            aria-label="Collapse Pages rail"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>
      </div>

      {/* Content */}
      {!document ? (
        <div key="rail-empty" className="ready-search-state ready-search-state--centered">
          <div className="ready-search-icon-wrap" aria-hidden="true">
            <div className="ready-search-icon-badge">
              <FileText size={24} strokeWidth={1.9} />
            </div>
          </div>
          <span className="ready-search-title">
            No document open
          </span>
          <span className="ready-search-divider" aria-hidden="true" />
          <span className="ready-search-subtitle">
            Upload a PDF to browse its pages
          </span>
          <button
            type="button"
            onClick={() => setVaultModal(true)}
            className="btn-muted ready-search-cta"
          >
            <span>Open vault</span>
            <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          data-pages-drop="list"
          onScroll={onRailScroll}
          style={{
            position: 'relative',
            flex: 1,
            overflowY: 'auto',
            padding: '12px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          {topSpacerHeight > 0 && (
            <div aria-hidden="true" style={{ height: `${topSpacerHeight}px`, flexShrink: 0 }} />
          )}
          {visiblePages.map((pg, idx, arr) => {
            const isActive = pg.page_number === activePageNumber;
            const hitInfo = hitsByPage.get(pg.page_number);
            const isSelected = selectedPages.includes(pg.page_number);
            const hasWarning = pg.status === 'PARTIAL_WARNING';
            const thumbUrl = getPageThumbnailUrl(document.document_id, pg.page_number);
            const hasPageOverride = Object.prototype.hasOwnProperty.call(
              pageOrientations,
              pg.page_number
            );
            const effectiveRotation = hasPageOverride
              ? pageOrientations[pg.page_number]
              : rotation;
            const isSideways = effectiveRotation === 90 || effectiveRotation === 270;
            const visibleCount = Math.min(arr.length, 10);
            const cardIdx = Math.min(idx, 9);
            const revIdx = Math.max(0, visibleCount - 1 - cardIdx);

            return (
              <div
                key={`${document.document_id}-${pg.page_number}`}
                className="pane-card-slot"
                style={
                  {
                    '--card-i': cardIdx,
                    '--card-rev-i': revIdx,
                  } as React.CSSProperties
                }
              >
                <div
                  className={`pane-card-item ui-card${isActive ? ' pane-card-item--active' : ''}${returnedItemId === `${document.document_id}_p${pg.page_number}` ? ' rail-sheet-returned' : ''}`}
                  tabIndex={0}
                  data-selected={isActive ? 'true' : undefined}
                  ref={(el) => {
                    if (el) {
                      pageCardRefs.current.set(pg.page_number, el);
                    } else {
                      pageCardRefs.current.delete(pg.page_number);
                    }
                  }}
                  onClick={() => setActivePage(pg.page_number)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActivePage(pg.page_number);
                    }
                  }}
                  style={{
                    position: 'relative',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px',
                    borderColor: isActive
                      ? 'var(--primary)'
                      : hasWarning
                      ? 'var(--warning-border)'
                      : undefined,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                {/* Card Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      className={`btn-press btn-hit-expand${isSelected ? ' motion-pop-check' : ''}`}
                      aria-pressed={isSelected}
                      aria-label={
                        isSelected
                          ? `Remove Sheet ${pg.page_number} from WorkPack`
                          : `Add Sheet ${pg.page_number} to WorkPack`
                      }
                      title={
                        isSelected
                          ? 'In WorkPack — click to remove'
                          : 'Add sheet to WorkPack'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        const wasSelected = isSelected;
                        const itemId = `${document.document_id}_p${pg.page_number}`;
                        const wpThumbRect = wasSelected
                          ? window.document
                              .querySelector<HTMLElement>(`[data-workpack-sheet-thumb="${itemId}"]`)
                              ?.getBoundingClientRect() ?? null
                          : null;
                        togglePageSelection(pg.page_number);
                        if (!wasSelected) {
                          launchSheetFlight({
                            documentId: document.document_id,
                            pageNumber: pg.page_number,
                            thumbnailUrl: thumbUrl,
                          });
                        } else {
                          launchSheetReturnFlight({
                            documentId: document.document_id,
                            pageNumber: pg.page_number,
                            sourceRect: wpThumbRect,
                            thumbnailUrl: thumbUrl,
                          });
                        }
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        borderRadius: 'var(--radius-xs)',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        color: isSelected ? 'var(--primary)' : 'var(--faint)',
                      }}
                    >
                      {isSelected ? <CheckSquare size={16} /> : <Square size={16} />}
                    </button>

                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 600,
                        color: isActive ? 'var(--primary)' : 'var(--ink)',
                      }}
                    >
                      Sheet <RollingNumber value={pg.page_number} ariaLive="off" />
                    </span>
                  </div>

                  {/* Hit Badge */}
                  {hitInfo && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        fontFamily: 'var(--font-mono)',
                        padding: '2px 6px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'var(--danger-surface)',
                        color: 'var(--primary)',
                        border: '1px solid rgba(229, 50, 45, 0.25)',
                      }}
                    >
                      <RollingNumber value={hitInfo.count} ariaLive="off" /> {hitInfo.count === 1 ? 'hit' : 'hits'}
                    </span>
                  )}

                  {/* Warning Icon */}
                  {hasWarning && (
                    <span title={pg.warning_details || 'Page OCR warning'}>
                      <AlertTriangle size={15} color="var(--tier-3-norm)" />
                    </span>
                  )}
                </div>

                {/* Real Mini Page Preview Image */}
                <div
                  data-sheet-thumb={`${document.document_id}_p${pg.page_number}`}
                  className="thumb-frame"
                >
                  {isThumbnailRailCollapsed ? (
                    <span
                      className="ui-skeleton thumb-skeleton"
                      aria-hidden="true"
                      data-thumb-skeleton={pg.page_number}
                    />
                  ) : (
                    <PageThumbnail
                      key={`${document.document_id}::${docVersion}::${pg.page_number}`}
                      docId={document.document_id}
                      version={docVersion}
                      pageNumber={pg.page_number}
                      src={thumbUrl}
                      isSideways={isSideways}
                      effectiveRotation={effectiveRotation}
                      priority={
                        pg.page_number === activePageNumber ||
                        pg.page_number <= 4 ||
                        Math.abs(pg.page_number - activePageNumber) <= 3
                          ? 'high'
                          : 'prefetch'
                      }
                    />
                  )}
                  {effectiveRotation !== 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: '4px',
                        right: '4px',
                        padding: '1px 5px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: hasPageOverride ? 'var(--primary)' : 'rgba(22, 22, 22, 0.72)',
                        color: 'var(--on-primary)',
                        fontSize: '9.5px',
                        fontWeight: 600,
                        fontFamily: 'var(--font-mono)',
                        lineHeight: 1.3,
                        pointerEvents: 'none',
                      }}
                      title={
                        hasPageOverride
                          ? `Page override: ${effectiveRotation}°`
                          : `Document rotation: ${effectiveRotation}°`
                      }
                    >
                      {effectiveRotation}°
                    </span>
                  )}
                </div>

                {/* Page Route & Dimensions Tag */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      color: 'var(--muted)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontWeight: 500,
                    }}
                  >
                    {pg.route === 'LARGE_DRAWING' ? (
                      <>
                        <Layers size={12} color="var(--primary)" />
                        A0 Drawing
                      </>
                    ) : pg.route === 'SCANNED_RASTER' ? (
                      <>
                        <FileImage size={12} color="var(--tier-3-norm)" />
                        Scanned
                      </>
                    ) : (
                      <>Digital</>
                    )}
                  </span>

                  <span style={{ fontSize: '11px', color: 'var(--faint)', fontFamily: 'var(--font-mono)' }}>
                    <RollingNumber value={Math.round(pg.width_points)} ariaLive="off" />×<RollingNumber value={Math.round(pg.height_points)} suffix=" pt" ariaLive="off" />
                  </span>
                </div>
                </div>
              </div>
            );
          })}
          {bottomSpacerHeight > 0 && (
            <div aria-hidden="true" style={{ height: `${bottomSpacerHeight}px`, flexShrink: 0 }} />
          )}
        </div>
      )}
      </div>
    </aside>
  );
};
