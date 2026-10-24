'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Download,
  ShieldCheck,
  Trash2,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  ArrowDownAZ,
  ListOrdered,
  Square,
  Highlighter,
} from 'lucide-react';

export const WorkPackManifest: React.FC = () => {
  const {
    document,
    selectedPages,
    removeSelectedPage,
    clearSelection,
    reorderSelectedPages,
    moveSelectedPage,
    sortSelectedPages,
    reverseSelectedPages,
    triggerExport,
    isExporting,
    setActivePage,
    activePageNumber,
    exportMarkupStyle,
    setExportMarkupStyle,
    exportMarkupScope,
    setExportMarkupScope,
    searchResponse,
    excludedHitIndicesForExport,
  } = useWorkstationStore();

  // Drag and drop state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after' | null>(null);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    e.dataTransfer.setData('text/plain', String(index));
    e.dataTransfer.effectAllowed = 'move';
    setDraggedIndex(index);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    if (draggedIndex === null || draggedIndex === index) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const isAbove = e.clientY < midY;

    setDropTargetIndex(index);
    setDropPosition(isAbove ? 'before' : 'after');
  };

  const handleDragLeave = (e: React.DragEvent) => {
    const currentTarget = e.currentTarget as HTMLElement;
    const relatedTarget = e.relatedTarget as HTMLElement;
    if (!currentTarget.contains(relatedTarget)) {
      setDropTargetIndex(null);
      setDropPosition(null);
    }
  };

  const handleDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === targetIndex) {
      setDraggedIndex(null);
      setDropTargetIndex(null);
      setDropPosition(null);
      return;
    }

    let finalTarget = targetIndex;
    if (dropPosition === 'after' && targetIndex < draggedIndex) {
      finalTarget = targetIndex + 1;
    } else if (dropPosition === 'before' && targetIndex > draggedIndex) {
      finalTarget = targetIndex - 1;
    }

    reorderSelectedPages(draggedIndex, finalTarget);
    setDraggedIndex(null);
    setDropTargetIndex(null);
    setDropPosition(null);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDropTargetIndex(null);
    setDropPosition(null);
  };

  const hitsOnSelectedSheets = (searchResponse?.hits || []).filter(
    (h, idx) => selectedPages.includes(h.page_number) && !excludedHitIndicesForExport.includes(idx)
  );
  const verifiedHitsOnSelected = hitsOnSelectedSheets.filter(
    (h) => h.verification_status === 'ACCEPTED' || h.requires_verification === false
  );
  const activeMarkupCount =
    exportMarkupStyle === 'NONE'
      ? 0
      : exportMarkupScope === 'VERIFIED_ONLY'
      ? verifiedHitsOnSelected.length
      : hitsOnSelectedSheets.length;

  return (
    <aside
      style={{
        width: '330px',
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--surface-alt)',
        borderLeft: '1px solid var(--neutral-1)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Manifest Header */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          backgroundColor: 'var(--surface-alt)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                color: 'var(--muted)',
              }}
            >
              WorkPack Compiler
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
              <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)' }}>
                {selectedPages.length} {selectedPages.length === 1 ? 'Sheet' : 'Sheets'} Selected
              </span>
            </div>
          </div>

          {selectedPages.length > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="btn-muted"
              style={{
                height: '28px',
                padding: '0 8px',
                fontSize: '11px',
              }}
              title="Clear all selected sheets"
            >
              <Trash2 size={12} />
              <span>Clear</span>
            </button>
          )}
        </div>

        {/* Quick Ordering Toolbar */}
        {selectedPages.length > 1 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
            }}
          >
            <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
              Reorder:
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => sortSelectedPages('asc')}
                className="btn-ghost"
                style={{
                  height: '24px',
                  padding: '0 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--surface-alt)',
                }}
                title="Sort sheets numerically in ascending order (1 → N)"
              >
                <ArrowDownAZ size={11} />
                <span>1 → N</span>
              </button>

              <button
                type="button"
                onClick={reverseSelectedPages}
                className="btn-ghost"
                style={{
                  height: '24px',
                  padding: '0 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--surface-alt)',
                }}
                title="Reverse the current sheet export sequence"
              >
                <ArrowUpDown size={11} />
                <span>Reverse</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Reorder instruction tip when sheets are selected */}
      {selectedPages.length > 1 && (
        <div
          style={{
            padding: '6px 16px',
            backgroundColor: '#FEF9E7',
            borderBottom: '1px solid rgba(217, 119, 6, 0.2)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <ListOrdered size={12} color="#D97706" />
          <span style={{ fontSize: '11px', color: '#92400E', fontWeight: 500 }}>
            Drag handles or use ▲/▼ to arrange sheet export order.
          </span>
        </div>
      )}

      {/* Selected Sheets List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          backgroundColor: 'var(--canvas)',
        }}
      >
        {selectedPages.length === 0 ? (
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
            <Download size={28} color="var(--faint)" />
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
              No Sheets Selected
            </span>
            <span style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: '1.4' }}>
              Check boxes on page thumbnails or hit [Space] in the viewport to assemble your work pack.
            </span>
          </div>
        ) : (
          selectedPages.map((pageNum, idx) => {
            const isDraggingThis = draggedIndex === idx;
            const isDropTarget = dropTargetIndex === idx;
            const isFirst = idx === 0;
            const isLast = idx === selectedPages.length - 1;
            const isCurrentPage = activePageNumber === pageNum;

            return (
              <div
                key={pageNum}
                draggable
                onDragStart={(e) => handleDragStart(e, idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, idx)}
                onDragEnd={handleDragEnd}
                onClick={() => setActivePage(pageNum)}
                style={{
                  borderRadius: 'var(--radius-none)',
                  padding: '10px 12px',
                  backgroundColor: 'var(--surface-alt)',
                  border: isCurrentPage
                    ? '2px solid var(--primary)'
                    : '1px solid var(--neutral-1)',
                  boxShadow: isCurrentPage ? 'var(--shadow-card)' : 'none',
                  opacity: isDraggingThis ? 0.4 : 1,
                  borderTop:
                    isDropTarget && dropPosition === 'before'
                      ? '2px solid var(--primary)'
                      : undefined,
                  borderBottom:
                    isDropTarget && dropPosition === 'after'
                      ? '2px solid var(--primary)'
                      : undefined,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  cursor: 'pointer',
                  transition: 'background-color 0.15s ease',
                }}
              >
                {/* Left: Drag Handle, Sequence Number, and Sheet Title */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      cursor: 'grab',
                      color: 'var(--faint)',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                    title="Drag to reorder sheet"
                  >
                    <GripVertical size={14} />
                  </div>

                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'var(--muted)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                      borderRadius: 'var(--radius-full)',
                      padding: '2px 7px',
                    }}
                  >
                    #{idx + 1}
                  </span>

                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 600,
                        color: isCurrentPage ? 'var(--primary)' : 'var(--ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Sheet {pageNum}
                    </span>
                  </div>
                </div>

                {/* Reorder and Delete Controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                  <button
                    type="button"
                    onClick={() => moveSelectedPage(idx, 'up')}
                    disabled={isFirst}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isFirst ? 'var(--faint)' : 'var(--muted)',
                      cursor: isFirst ? 'default' : 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--radius-xs)',
                      opacity: isFirst ? 0.3 : 1,
                    }}
                    title={isFirst ? 'Top of sequence' : 'Move sheet up in sequence'}
                  >
                    <ChevronUp size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => moveSelectedPage(idx, 'down')}
                    disabled={isLast}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isLast ? 'var(--faint)' : 'var(--muted)',
                      cursor: isLast ? 'default' : 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--radius-xs)',
                      opacity: isLast ? 0.3 : 1,
                    }}
                    title={isLast ? 'End of sequence' : 'Move sheet down in sequence'}
                  >
                    <ChevronDown size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => removeSelectedPage(pageNum)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--faint)',
                      cursor: 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--radius-xs)',
                      marginLeft: '2px',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                    title="Remove sheet from Work Pack"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Export Action & Integrity Footer */}
      <div
        style={{
          padding: '14px 16px',
          borderTop: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        {/* Visual Export Markup Control Card */}
        <div
          style={{
            backgroundColor: 'var(--surface)',
            border: '1px solid var(--neutral-1)',
            borderRadius: 'var(--radius-none)',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: 'var(--ink)',
              }}
            >
              Export Markup
            </span>
            {searchResponse?.hits?.length > 0 && exportMarkupStyle !== 'NONE' && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: '10px',
                  backgroundColor: exportMarkupStyle === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB',
                  color: exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : '#D97706',
                  border: `1px solid ${exportMarkupStyle === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`,
                }}
              >
                {activeMarkupCount} {activeMarkupCount === 1 ? 'Tag Boxed' : 'Tags Boxed'}
              </span>
            )}
          </div>

          {/* Segmented Style Buttons */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: '4px',
              backgroundColor: 'var(--surface-alt)',
              padding: '3px',
              borderRadius: 'var(--radius-none)',
              border: '1px solid var(--neutral-1)',
            }}
          >
            <button
              type="button"
              onClick={() => setExportMarkupStyle('NONE')}
              style={{
                fontSize: '11px',
                fontWeight: exportMarkupStyle === 'NONE' ? 700 : 500,
                padding: '5px 4px',
                borderRadius: '2px',
                border: exportMarkupStyle === 'NONE' ? '1px solid var(--neutral-2)' : 'none',
                backgroundColor: exportMarkupStyle === 'NONE' ? 'var(--surface)' : 'transparent',
                color: exportMarkupStyle === 'NONE' ? 'var(--ink)' : 'var(--muted)',
                boxShadow: exportMarkupStyle === 'NONE' ? 'var(--shadow-sm)' : 'none',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              Clean (None)
            </button>
            <button
              type="button"
              onClick={() => setExportMarkupStyle('CALLOUT_BOX')}
              title="Draw engineering red rectangular callout boxes framing search tags (Recommended for CAD / P&IDs)"
              style={{
                fontSize: '11px',
                fontWeight: exportMarkupStyle === 'CALLOUT_BOX' ? 700 : 500,
                padding: '5px 4px',
                borderRadius: '2px',
                border: exportMarkupStyle === 'CALLOUT_BOX' ? '1px solid #F87171' : 'none',
                backgroundColor: exportMarkupStyle === 'CALLOUT_BOX' ? '#FEF2F2' : 'transparent',
                color: exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : 'var(--muted)',
                boxShadow: exportMarkupStyle === 'CALLOUT_BOX' ? 'var(--shadow-sm)' : 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                transition: 'all 0.15s ease',
              }}
            >
              <Square size={11} strokeWidth={2.5} />
              <span>CAD Box</span>
            </button>
            <button
              type="button"
              onClick={() => setExportMarkupStyle('HIGHLIGHT')}
              title="Apply translucent gold/yellow highlighter across matched text (Recommended for spec sheets & procedures)"
              style={{
                fontSize: '11px',
                fontWeight: exportMarkupStyle === 'HIGHLIGHT' ? 700 : 500,
                padding: '5px 4px',
                borderRadius: '2px',
                border: exportMarkupStyle === 'HIGHLIGHT' ? '1px solid #FBBF24' : 'none',
                backgroundColor: exportMarkupStyle === 'HIGHLIGHT' ? '#FFFBEB' : 'transparent',
                color: exportMarkupStyle === 'HIGHLIGHT' ? '#D97706' : 'var(--muted)',
                boxShadow: exportMarkupStyle === 'HIGHLIGHT' ? 'var(--shadow-sm)' : 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                transition: 'all 0.15s ease',
              }}
            >
              <Highlighter size={11} strokeWidth={2.5} />
              <span>Highlight</span>
            </button>
          </div>

          {/* Scope Selector if markups are enabled */}
          {exportMarkupStyle !== 'NONE' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: '2px',
                fontSize: '10.5px',
                color: 'var(--muted)',
              }}
            >
              <span>Scope:</span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="markupScope"
                    checked={exportMarkupScope === 'ALL_HITS'}
                    onChange={() => setExportMarkupScope('ALL_HITS')}
                    style={{ accentColor: 'var(--primary)', margin: 0 }}
                  />
                  <span>All Hits</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="markupScope"
                    checked={exportMarkupScope === 'VERIFIED_ONLY'}
                    onChange={() => setExportMarkupScope('VERIFIED_ONLY')}
                    style={{ accentColor: 'var(--primary)', margin: 0 }}
                  />
                  <span>Verified Only</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Integrity Trust Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            fontSize: '11px',
            fontWeight: 500,
            color: 'var(--muted)',
          }}
          title="Direct stream extraction without rasterization. Verified against immutable source SHA-256 hash."
        >
          <ShieldCheck size={14} color="#059669" />
          <span>100% Lossless Vector · SHA-256 Verified</span>
        </div>

        {/* Primary Export CTA Button: Red per DESIGN.md */}
        <button
          type="button"
          onClick={() => triggerExport()}
          disabled={!document || selectedPages.length === 0 || isExporting}
          className="btn-primary"
          style={{
            width: '100%',
            height: '44px',
            fontSize: '14px',
            fontWeight: 600,
          }}
        >
          {isExporting ? (
            <>Slicing Stream Container...</>
          ) : (
            <>
              <Download size={16} />
              <span>Export Work Pack ({selectedPages.length} {selectedPages.length === 1 ? 'Sheet' : 'Sheets'})</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
