'use client';

import React, { useRef, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPageThumbnailUrl } from '../lib/api';
import {
  AlertTriangle,
  CheckSquare,
  Square,
  FileImage,
  Layers,
  FileText,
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
  } = useWorkstationStore();

  // Ref for the scrollable list container
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Map of page number → card DOM element for targeted scroll
  const pageCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  // Auto-scroll the active page card to the vertical centre of the rail
  // whenever activePageNumber changes (e.g. driven by EvidenceMatrix hit click).
  useEffect(() => {
    const container = scrollContainerRef.current;
    const card = pageCardRefs.current.get(activePageNumber);
    if (!container || !card) return;

    // scrollIntoView with block:'center' handles the centering natively,
    // but we scope it to the rail container so it never jolts the outer page.
    const containerRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();

    const relativeTop = cardRect.top - containerRect.top + container.scrollTop;
    const targetScrollTop =
      relativeTop - container.clientHeight / 2 + card.offsetHeight / 2;

    container.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
  }, [activePageNumber]);

  // Map hits per page (filtered to active document in vault mode)
  const hitsByPage = React.useMemo(() => {
    const map = new Map<number, { count: number; tier: string }>();
    (searchResponse?.hits || []).forEach((h) => {
      if (h.document_id && document && h.document_id !== document.document_id) {
        return;
      }
      const existing = map.get(h.page_number) || { count: 0, tier: h.match_tier };
      map.set(h.page_number, { count: existing.count + 1, tier: h.match_tier });
    });
    return map;
  }, [searchResponse, document]);

  return (
    <aside
      style={{
        width: isThumbnailRailCollapsed ? '36px' : 'var(--left-rail-width)',
        minWidth: isThumbnailRailCollapsed ? '36px' : 'var(--left-rail-width)',
        flexShrink: 0,
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: isThumbnailRailCollapsed ? 'var(--surface-alt)' : 'var(--canvas)',
        borderRight: '1px solid var(--neutral-1)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* Collapsed Vertical Strip */}
      {isThumbnailRailCollapsed && (
        <button
          type="button"
          onClick={toggleThumbnailRail}
          title="Expand Pages rail"
          aria-label="Expand Pages rail"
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
          <PanelLeftOpen size={15} color="var(--muted)" />
          <span
            style={{
              writingMode: 'vertical-rl',
              transform: 'rotate(180deg)',
              fontSize: '11px',
              fontWeight: 500,
              color: 'var(--ink)',
            }}
          >
            Pages
          </span>
          {document && selectedPages.length > 0 && (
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
              title={`${selectedPages.length} selected`}
            >
              {selectedPages.length}
            </span>
          )}
        </button>
      )}

      {/* Expanded Pane Content (kept mounted to preserve scroll & state) */}
      <div
        style={{
          display: isThumbnailRailCollapsed ? 'none' : 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
      {/* Rail Header */}
      <div
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 12px 0 16px',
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
          Pages {document ? `(${document.total_pages})` : ''}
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
              {selectedPages.length} selected
            </span>
          )}
          <button
            type="button"
            onClick={toggleThumbnailRail}
            title="Collapse Pages rail"
            aria-label="Collapse Pages rail"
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
            <PanelLeftClose size={14} />
          </button>
        </div>
      </div>

      {/* Content */}
      {!document ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px 16px',
            textAlign: 'center',
            color: 'var(--muted)',
          }}
        >
          <FileText size={28} style={{ marginBottom: '12px', color: 'var(--faint)' }} />
          <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--ink)' }}>
            No document open
          </span>
          <span style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '4px', lineHeight: '1.4' }}>
            Upload a PDF to browse its pages
          </span>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '12px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          {(document.pages || []).map((pg) => {
            const isActive = pg.page_number === activePageNumber;
            const hitInfo = hitsByPage.get(pg.page_number);
            const isSelected = selectedPages.includes(pg.page_number);
            const hasWarning = pg.status === 'PARTIAL_WARNING';
            const thumbUrl = getPageThumbnailUrl(document.document_id, pg.page_number);

            return (
              <div
                key={pg.page_number}
                ref={(el) => {
                  if (el) {
                    pageCardRefs.current.set(pg.page_number, el);
                  } else {
                    pageCardRefs.current.delete(pg.page_number);
                  }
                }}
                onClick={() => setActivePage(pg.page_number)}
                style={{
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px',
                  backgroundColor: 'var(--surface-alt)',
                  border: isActive
                    ? '1.5px solid var(--primary)'
                    : hasWarning
                    ? '1px solid rgba(217, 119, 6, 0.5)'
                    : '1px solid var(--neutral-1)',
                  boxShadow: isActive ? 'var(--shadow-card)' : 'none',
                  cursor: 'pointer',
                  transition: 'border-color 150ms var(--ease-standard), box-shadow 150ms var(--ease-standard)',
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
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePageSelection(pg.page_number);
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
                      Sheet {pg.page_number}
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
                        backgroundColor: '#FDF2F2',
                        color: 'var(--primary)',
                        border: '1px solid rgba(229, 50, 45, 0.25)',
                      }}
                    >
                      {hitInfo.count} {hitInfo.count === 1 ? 'hit' : 'hits'}
                    </span>
                  )}

                  {/* Warning Icon */}
                  {hasWarning && (
                    <span title={pg.warning_details || 'Page OCR warning'}>
                      <AlertTriangle size={15} color="#D97706" />
                    </span>
                  )}
                </div>

                {/* Real Mini Page Preview Image */}
                <div
                  style={{
                    width: '100%',
                    height: '84px',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={thumbUrl}
                    alt={`Sheet ${pg.page_number}`}
                    loading="lazy"
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                    }}
                  />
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
                        <FileImage size={12} color="#D97706" />
                        Scanned
                      </>
                    ) : (
                      <>Digital</>
                    )}
                  </span>

                  <span style={{ fontSize: '11px', color: 'var(--faint)', fontFamily: 'var(--font-mono)' }}>
                    {Math.round(pg.width_points)}×{Math.round(pg.height_points)} pt
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      </div>
    </aside>
  );
};
