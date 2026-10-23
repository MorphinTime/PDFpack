'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Download,
  Lock,
  ShieldCheck,
  Trash2,
  FileCheck,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  ArrowDownAZ,
  RotateCcw,
  ListOrdered,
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
    // Only clear if leaving the card entirely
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

    // Determine target index after factoring in 'before' or 'after'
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

  return (
    <aside
      style={{
        width: '320px',
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--bg-panel)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* Manifest Header */}
      <div
        style={{
          padding: '12px 14px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-tertiary)',
              }}
            >
              Work Pack Manifest
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                {selectedPages.length} {selectedPages.length === 1 ? 'Sheet' : 'Sheets'} Selected
              </span>
            </div>
          </div>

          {selectedPages.length > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                fontSize: '11px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 6px',
                borderRadius: '4px',
              }}
              title="Clear all selected sheets"
            >
              <Trash2 size={12} />
              Clear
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
              padding: '6px 8px',
              borderRadius: '6px',
              backgroundColor: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
              Reorder:
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                onClick={() => sortSelectedPages('asc')}
                style={{
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: '4px',
                  color: 'var(--text-secondary)',
                  fontSize: '10px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 6px',
                  transition: 'all 0.15s ease',
                }}
                title="Sort sheets numerically in ascending order (1 → N)"
              >
                <ArrowDownAZ size={11} />
                1 → N
              </button>

              <button
                type="button"
                onClick={reverseSelectedPages}
                style={{
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: '4px',
                  color: 'var(--text-secondary)',
                  fontSize: '10px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 6px',
                  transition: 'all 0.15s ease',
                }}
                title="Reverse the current sheet export sequence"
              >
                <ArrowUpDown size={11} />
                Reverse
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Reorder instruction tip when sheets are selected */}
      {selectedPages.length > 1 && (
        <div
          style={{
            padding: '6px 14px',
            backgroundColor: 'rgba(56, 189, 248, 0.05)',
            borderBottom: '1px solid rgba(56, 189, 248, 0.12)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <ListOrdered size={12} color="#38bdf8" />
          <span style={{ fontSize: '10px', color: '#94a3b8' }}>
            Drag handles or use ▲/▼ to arrange sheet export order.
          </span>
        </div>
      )}

      {/* Selected Page Sequence List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {!document ? (
          <div
            style={{
              padding: '30px 10px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '12px',
              lineHeight: '1.5',
            }}
          >
            No active document. Upload a master PDF to select sheets for work pack export.
          </div>
        ) : selectedPages.length === 0 ? (
          <div
            style={{
              padding: '30px 10px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '12px',
              lineHeight: '1.5',
            }}
          >
            No pages selected. Use the checkbox on any sheet or press [Space] to add to the work pack manifest.
          </div>
        ) : (
          selectedPages.map((pageNum, idx) => {
            const pageData = document?.pages?.find((p) => p.page_number === pageNum);
            const isFirst = idx === 0;
            const isLast = idx === selectedPages.length - 1;
            const isBeingDragged = draggedIndex === idx;
            const isDropTarget = dropTargetIndex === idx;
            const isActiveInViewport = pageNum === activePageNumber;

            return (
              <div
                key={pageNum}
                draggable
                onDragStart={(e) => handleDragStart(e, idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, idx)}
                onDragEnd={handleDragEnd}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '7px 10px',
                  backgroundColor: isActiveInViewport
                    ? 'var(--bg-surface-active)'
                    : 'var(--bg-surface)',
                  borderRadius: '6px',
                  border: isDropTarget
                    ? dropPosition === 'before'
                      ? '1px solid #38bdf8'
                      : '1px solid #38bdf8'
                    : isActiveInViewport
                    ? '1px solid var(--border-focus)'
                    : '1px solid var(--border-hairline)',
                  boxShadow: isDropTarget
                    ? dropPosition === 'before'
                      ? '0 -2px 0 0 #38bdf8'
                      : '0 2px 0 0 #38bdf8'
                    : 'none',
                  opacity: isBeingDragged ? 0.35 : 1,
                  transition: 'opacity 0.15s ease, border-color 0.15s ease',
                  position: 'relative',
                }}
              >
                {/* Drag Handle & Sequence Order */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div
                    style={{
                      cursor: 'grab',
                      color: 'var(--text-muted)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '2px',
                    }}
                    title="Drag to reorder"
                  >
                    <GripVertical size={14} />
                  </div>

                  {/* Sequence Position Badge */}
                  <span
                    className="font-mono"
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#38bdf8',
                      backgroundColor: 'rgba(56, 189, 248, 0.12)',
                      border: '1px solid rgba(56, 189, 248, 0.25)',
                      borderRadius: '4px',
                      padding: '1px 5px',
                      minWidth: '22px',
                      textAlign: 'center',
                    }}
                    title={`Export position #${idx + 1}`}
                  >
                    #{idx + 1}
                  </span>

                  {/* Sheet Details */}
                  <div
                    style={{ cursor: 'pointer' }}
                    onClick={() => setActivePage(pageNum)}
                    title={`Click to view Sheet ${pageNum}`}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span className="font-mono" style={{ fontSize: '13px', fontWeight: 700, color: '#f8fafc' }}>
                        Sheet {pageNum}
                      </span>
                      {isActiveInViewport && (
                        <span
                          style={{
                            fontSize: '9px',
                            fontWeight: 700,
                            padding: '1px 4px',
                            borderRadius: '3px',
                            backgroundColor: 'rgba(56, 189, 248, 0.2)',
                            color: '#38bdf8',
                            textTransform: 'uppercase',
                          }}
                        >
                          Viewing
                        </span>
                      )}
                    </div>
                    <span
                      style={{
                        display: 'block',
                        fontSize: '10px',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {pageData?.route === 'LARGE_DRAWING' ? 'A0 Engineering Drawing' : 'Technical Spec Sheet'}
                      {pageData ? ` • ${Math.round(pageData.width_points)}×${Math.round(pageData.height_points)} pt` : ''}
                    </span>
                  </div>
                </div>

                {/* Reorder and Delete Controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                  {/* Move Up Button */}
                  <button
                    type="button"
                    onClick={() => moveSelectedPage(idx, 'up')}
                    disabled={isFirst}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isFirst ? 'rgba(148, 163, 184, 0.25)' : 'var(--text-muted)',
                      cursor: isFirst ? 'default' : 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '4px',
                      transition: 'color 0.15s ease',
                    }}
                    title={isFirst ? 'Top of sequence' : 'Move sheet up in sequence'}
                  >
                    <ChevronUp size={14} />
                  </button>

                  {/* Move Down Button */}
                  <button
                    type="button"
                    onClick={() => moveSelectedPage(idx, 'down')}
                    disabled={isLast}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: isLast ? 'rgba(148, 163, 184, 0.25)' : 'var(--text-muted)',
                      cursor: isLast ? 'default' : 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '4px',
                      transition: 'color 0.15s ease',
                    }}
                    title={isLast ? 'End of sequence' : 'Move sheet down in sequence'}
                  >
                    <ChevronDown size={14} />
                  </button>

                  {/* Delete Button */}
                  <button
                    type="button"
                    onClick={() => removeSelectedPage(pageNum)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      padding: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '4px',
                      marginLeft: '2px',
                    }}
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

      {/* Integrity Guarantees Drawer */}
      <div
        style={{
          padding: '12px 14px',
          borderTop: '1px solid var(--border-hairline)',
          backgroundColor: 'var(--bg-header)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-tertiary)' }}>
            Integrity & Security Gate
          </span>
          <span className="font-mono" style={{ fontSize: '10px', color: 'var(--tier-1-native)' }}>
            Sequence Locked
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <Lock size={12} />
            <span>Source SHA-256 Locked (0400 Read-Only)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <ShieldCheck size={12} />
            <span>Lossless Stream Preservation in Sequence</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--tier-1-native)' }}>
            <FileCheck size={12} />
            <span>Two-Phase XREF Table Verification</span>
          </div>
        </div>

        {/* Primary Action Button */}
        <button
          type="button"
          onClick={() => triggerExport()}
          disabled={!document || selectedPages.length === 0 || isExporting}
          style={{
            marginTop: '8px',
            width: '100%',
            padding: '10px 14px',
            borderRadius: '6px',
            background:
              !document || selectedPages.length === 0
                ? 'var(--bg-surface)'
                : 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            color: !document || selectedPages.length === 0 ? 'var(--text-muted)' : '#ffffff',
            border: 'none',
            fontSize: '13px',
            fontWeight: 700,
            cursor: !document || selectedPages.length === 0 ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            boxShadow:
              document && selectedPages.length > 0 ? '0 4px 14px rgba(16, 185, 129, 0.3)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          {isExporting ? (
            <>Slicing Stream Container...</>
          ) : (
            <>
              <Download size={15} />
              Export Work Pack ({selectedPages.length} {selectedPages.length === 1 ? 'Sheet' : 'Sheets'})
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
