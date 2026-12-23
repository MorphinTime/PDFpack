'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPageThumbnailUrl } from '../lib/api';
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
  FileText,
  Layers,
  FolderOpen,
  Settings2,
  Maximize2,
  ExternalLink,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';


export const WorkPackManifest: React.FC = () => {
  const {
    document,
    workpackSheets,
    removeWorkpackSheet,
    updateWorkpackSheet,
    clearWorkpack,
    reorderSelectedPages,
    moveSelectedPage,
    sortSelectedPages,
    reverseSelectedPages,
    switchDocumentAndPage,
    triggerExport,
    isExporting,
    activePageNumber,
    searchResponse,
    excludedHitIndicesForExport,
    coverPageConfig,
    setCoverPageConfig,
    resetCoverPageConfig,
    setCoverPageModal,
    isWorkPackManifestCollapsed,
    toggleWorkPackManifest,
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

  // Distinct documents represented in workpack
  const uniqueDocIds = Array.from(new Set(workpackSheets.map((s) => s.documentId)));
  const uniqueDocNames = Array.from(new Set(workpackSheets.map((s) => s.documentName)));



  return (
    <aside
      style={{
        width: isWorkPackManifestCollapsed ? '36px' : '350px',
        minWidth: isWorkPackManifestCollapsed ? '36px' : '350px',
        flexShrink: 0,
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
      {/* Collapsed Vertical Strip */}
      {isWorkPackManifestCollapsed && (
        <button
          type="button"
          onClick={toggleWorkPackManifest}
          title="Expand WorkPack Compiler"
          aria-label="Expand WorkPack Compiler"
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
            Work pack
          </span>
          {workpackSheets.length > 0 && (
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
              title={`${workpackSheets.length} sheets queued`}
            >
              {workpackSheets.length}
            </span>
          )}
        </button>
      )}

      {/* Expanded Pane Content (kept mounted to preserve drag/drop & state) */}
      <div
        style={{
          display: isWorkPackManifestCollapsed ? 'none' : 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
      {/* Manifest Header */}
      <div
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 12px 0 16px',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          backgroundColor: 'var(--surface-alt)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', minWidth: 0 }}>
          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', lineHeight: 1.2 }}>
              <Layers size={13} color="var(--primary)" style={{ flexShrink: 0 }} />
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 500,
                  lineHeight: 1.2,
                  color: 'var(--muted)',
                  whiteSpace: 'nowrap',
                }}
              >
                Work pack
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', lineHeight: 1.2 }}>
              <span style={{ fontSize: '13.5px', fontWeight: 600, lineHeight: 1.2, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
                {workpackSheets.length} {workpackSheets.length === 1 ? 'Sheet' : 'Sheets'}
              </span>
              {uniqueDocIds.length > 0 && (
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    lineHeight: 1.2,
                    color: 'var(--muted)',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    whiteSpace: 'nowrap',
                  }}
                  title={`Assembled from: ${uniqueDocNames.join(', ')}`}
                >
                  {uniqueDocIds.length} {uniqueDocIds.length === 1 ? 'File' : 'Files'}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            {workpackSheets.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Clear all sheets from your compiled WorkPack?')) {
                    clearWorkpack();
                  }
                }}
                className="btn-muted"
                style={{
                  height: '26px',
                  padding: '0 8px',
                  fontSize: '11px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap',
                }}
                title="Clear all compiled sheets across all documents"
              >
                <Trash2 size={12} />
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleWorkPackManifest}
              title="Collapse WorkPack Compiler"
              aria-label="Collapse WorkPack Compiler"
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
      </div>

      {/* WorkPack Sequence & Sort Toolbar */}
      {workpackSheets.length > 0 && (
        <div
          style={{
            padding: '7px 12px',
            backgroundColor: 'var(--canvas)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <ListOrdered size={13} color="var(--muted)" />
            <span style={{ fontSize: '11px', color: 'var(--muted)', fontWeight: 500 }}>
              {workpackSheets.length > 1 ? 'Drag handle to sequence' : '1 Sheet selected'}
            </span>
          </div>

          {workpackSheets.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                onClick={() => sortSelectedPages('asc')}
                style={{
                  height: '24px',
                  padding: '0 7px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-xs)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'var(--primary)';
                  e.currentTarget.style.color = 'var(--primary)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  e.currentTarget.style.color = 'var(--ink)';
                }}
                title="Sort sheets naturally by document name and sheet number (1 → 9)"
              >
                <ArrowDownAZ size={12} />
                <span>Sort 1-9</span>
              </button>

              <button
                type="button"
                onClick={() => reverseSelectedPages()}
                style={{
                  height: '24px',
                  padding: '0 7px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-xs)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'var(--primary)';
                  e.currentTarget.style.color = 'var(--primary)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  e.currentTarget.style.color = 'var(--ink)';
                }}
                title="Reverse sequence order of compiled sheets (9 → 1)"
              >
                <ArrowUpDown size={12} />
                <span>Reverse</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Selected Sheets List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '10px',
          display: 'flex',
          flexDirection: 'column',
          gap: '9px',
          backgroundColor: 'var(--canvas)',
        }}
      >
        {workpackSheets.length === 0 ? (
          <div
            style={{
              margin: '20px 4px',
              padding: '36px 16px',
              textAlign: 'center',
              backgroundColor: 'var(--surface-alt)',
              border: '1.5px dashed var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
            }}
          >
            <div
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '50%',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Layers size={22} color="var(--primary)" />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--ink)' }}>
                WorkPack Binder Empty
              </span>
              <span style={{ fontSize: '11.5px', color: 'var(--muted)', lineHeight: '1.5', maxWidth: '240px' }}>
                Check boxes on page thumbnails or press{' '}
                <kbd
                  style={{
                    padding: '2px 6px',
                    fontSize: '10.5px',
                    fontWeight: 600,
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: '3px',
                    color: 'var(--ink)',
                  }}
                >
                  Space
                </kbd>{' '}
                to compile sheets across documents into your work pack.
              </span>
            </div>
          </div>
        ) : (
          workpackSheets.map((sheet, idx) => {
            const isDraggingThis = draggedIndex === idx;
            const isDropTarget = dropTargetIndex === idx;
            const isFirst = idx === 0;
            const isLast = idx === workpackSheets.length - 1;
            const isCurrentActiveDoc = document?.document_id === sheet.documentId;
            const isCurrentActivePage = isCurrentActiveDoc && activePageNumber === sheet.pageNumber;

            const thumbUrl = getPageThumbnailUrl(sheet.documentId, sheet.pageNumber);

            return (
              <div
                key={sheet.id}
                draggable
                onDragStart={(e) => handleDragStart(e, idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, idx)}
                onDragEnd={handleDragEnd}
                onClick={() => switchDocumentAndPage(sheet.documentId, sheet.pageNumber)}
                title={
                  isCurrentActiveDoc
                    ? `Jump to Sheet ${sheet.pageNumber} in viewport`
                    : `Switch viewport to "${sheet.documentName}" Sheet ${sheet.pageNumber}`
                }
                style={{
                  position: 'relative',
                  minHeight: '82px',
                  borderRadius: 'var(--radius-xs)',
                  padding: '9px 10px',
                  backgroundColor: isCurrentActivePage ? '#FFFFFF' : 'var(--surface-alt)',
                  border: isCurrentActivePage
                    ? '1px solid var(--primary)'
                    : isCurrentActiveDoc
                      ? '1px solid rgba(229, 50, 45, 0.35)'
                      : '1px solid var(--neutral-1)',
                  borderLeft: isCurrentActivePage
                    ? '3.5px solid var(--primary)'
                    : isCurrentActiveDoc
                      ? '3.5px solid rgba(229, 50, 45, 0.45)'
                      : '1px solid var(--neutral-1)',
                  boxShadow: isCurrentActivePage
                    ? '0 2px 10px rgba(229, 50, 45, 0.12)'
                    : '0 1px 3px rgba(0, 0, 0, 0.04)',
                  opacity: isDraggingThis ? 0.3 : 1,
                  transform: isDraggingThis ? 'scale(0.98)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  cursor: 'pointer',
                  transition: 'background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease',
                }}
              >
                {/* Visual Drop Line Indicator (zero layout shift) */}
                {isDropTarget && dropPosition === 'before' && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '-5px',
                      left: 0,
                      right: 0,
                      height: '3px',
                      backgroundColor: 'var(--primary)',
                      borderRadius: '2px',
                      zIndex: 10,
                      pointerEvents: 'none',
                    }}
                  />
                )}
                {isDropTarget && dropPosition === 'after' && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: '-5px',
                      left: 0,
                      right: 0,
                      height: '3px',
                      backgroundColor: 'var(--primary)',
                      borderRadius: '2px',
                      zIndex: 10,
                      pointerEvents: 'none',
                    }}
                  />
                )}

                {/* Left Grip Handle */}
                <div
                  style={{
                    cursor: 'grab',
                    color: 'var(--faint)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '14px',
                    flexShrink: 0,
                    opacity: 0.55,
                    transition: 'opacity 0.15s ease, color 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.opacity = '1';
                    e.currentTarget.style.color = 'var(--primary)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.opacity = '0.55';
                    e.currentTarget.style.color = 'var(--faint)';
                  }}
                  title="Drag handle to reorder sheet sequence in work pack"
                >
                  <GripVertical size={16} />
                </div>

                {/* High-Definition Mini Sheet Thumbnail with Fallback and Page Overlay */}
                <div
                  style={{
                    width: '52px',
                    height: '62px',
                    borderRadius: '3px',
                    border: '1px solid var(--neutral-1)',
                    backgroundColor: '#FFFFFF',
                    overflow: 'hidden',
                    flexShrink: 0,
                    position: 'relative',
                    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={thumbUrl}
                    alt={`Sheet ${sheet.pageNumber}`}
                    loading="lazy"
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                      display: 'block',
                    }}
                    onError={(e) => {
                      (e.currentTarget as HTMLElement).style.display = 'none';
                    }}
                  />

                  {/* Fallback view when image is hidden/loading (stacked behind img) */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '2px',
                      backgroundColor: 'var(--canvas)',
                      zIndex: 1,
                    }}
                  >
                    <FileText size={16} color="var(--faint)" />
                    <span style={{ fontSize: '9px', fontWeight: 600, color: 'var(--faint)' }}>
                      p.{sheet.pageNumber}
                    </span>
                  </div>

                  {/* Corner Sheet Index Badge */}
                  <div
                    style={{
                      position: 'absolute',
                      bottom: '2px',
                      right: '2px',
                      backgroundColor: 'rgba(22, 22, 22, 0.84)',
                      color: '#FFFFFF',
                      fontSize: '10px',
                      fontWeight: 500,
                      fontFamily: 'var(--font-mono)',
                      padding: '1px 4px',
                      borderRadius: '2px',
                      lineHeight: 1.1,
                      zIndex: 3,
                    }}
                  >
                    {sheet.pageNumber}
                  </div>
                </div>

                {/* Center: Multilevel Information Hierarchy */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    minWidth: 0,
                    flex: 1,
                    gap: '3px',
                  }}
                >
                  {/* Top Row: Sequence Badge, File Origin Tag, Active View Marker */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'nowrap' }}>
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        fontFamily: 'var(--font-mono)',
                        color: isCurrentActivePage ? 'var(--primary)' : 'var(--ink)',
                        backgroundColor: isCurrentActivePage ? '#FEE2E2' : 'var(--canvas)',
                        border: `1px solid ${isCurrentActivePage ? '#FCA5A5' : 'var(--neutral-1)'}`,
                        borderRadius: '3px',
                        padding: '1px 4.5px',
                        flexShrink: 0,
                        lineHeight: 1.2,
                      }}
                      title={`Position #${idx + 1} in compiled work pack`}
                    >
                      #{idx + 1}
                    </span>

                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        color: isCurrentActiveDoc ? 'var(--primary)' : 'var(--muted)',
                        backgroundColor: isCurrentActiveDoc ? '#FEF2F2' : 'var(--canvas)',
                        border: `1px solid ${isCurrentActiveDoc ? '#FCA5A5' : 'var(--neutral-1)'}`,
                        padding: '1px 6px',
                        borderRadius: '3px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: '125px',
                        lineHeight: 1.2,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                      }}
                      title={sheet.documentName}
                    >
                      <FileText size={9} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sheet.documentName}
                      </span>
                    </span>

                    {isCurrentActivePage ? (
                      <span
                        style={{
                          fontSize: '9px',
                          fontWeight: 700,
                          color: '#059669',
                          backgroundColor: '#ECFDF5',
                          border: '1px solid #A7F3D0',
                          padding: '1px 4px',
                          borderRadius: '3px',
                          flexShrink: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          lineHeight: 1.2,
                        }}
                        title="Currently active page in main viewport"
                      >
                        <span
                          style={{
                            width: '4px',
                            height: '4px',
                            borderRadius: '50%',
                            backgroundColor: '#059669',
                          }}
                        />
                        Active
                      </span>
                    ) : isCurrentActiveDoc ? (
                      <span
                        style={{
                          fontSize: '9px',
                          fontWeight: 600,
                          color: 'var(--faint)',
                          flexShrink: 0,
                        }}
                        title="Belongs to currently open document"
                      >
                        Current
                      </span>
                    ) : null}
                  </div>

                  {/* Middle Row: Primary Sheet Title & Page Details */}
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '5px', marginTop: '1px' }}>
                    <span
                      style={{
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: isCurrentActivePage ? 'var(--primary)' : 'var(--ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        letterSpacing: '-0.01em',
                      }}
                    >
                      {sheet.sliceName || `Sheet ${sheet.pageNumber}`}
                    </span>

                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 500,
                        color: 'var(--faint)',
                        flexShrink: 0,
                      }}
                    >
                      {sheet.totalDocumentPages ? `(p.${sheet.pageNumber} of ${sheet.totalDocumentPages})` : `(p.${sheet.pageNumber})`}
                    </span>
                  </div>

                  {/* Bottom Row: Metadata Tag (Document Type) */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '1px' }}>
                    {sheet.documentType ? (
                      <span
                        style={{
                          fontSize: '9.5px',
                          fontWeight: 600,
                          color: 'var(--muted)',
                          backgroundColor: 'var(--canvas)',
                          border: '1px solid var(--neutral-1)',
                          padding: '0 5px',
                          borderRadius: '3px',
                          lineHeight: '15px',
                        }}
                      >
                        {sheet.documentType}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '9.5px',
                          color: 'var(--faint)',
                        }}
                      >
                        Click to view in canvas
                      </span>
                    )}
                  </div>
                </div>

                {/* Right Action Column: Perfectly Aligned Vertically */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '3px',
                    flexShrink: 0,
                    paddingLeft: '2px',
                  }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveSelectedPage(idx, 'up');
                    }}
                    disabled={isFirst}
                    style={{
                      width: '24px',
                      height: '22px',
                      backgroundColor: 'transparent',
                      border: '1px solid transparent',
                      borderRadius: 'var(--radius-xs)',
                      color: isFirst ? 'var(--neutral-1)' : 'var(--muted)',
                      cursor: isFirst ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.12s ease',
                      opacity: isFirst ? 0.35 : 1,
                    }}
                    onMouseEnter={(e) => {
                      if (!isFirst) {
                        e.currentTarget.style.backgroundColor = 'var(--canvas)';
                        e.currentTarget.style.borderColor = 'var(--neutral-1)';
                        e.currentTarget.style.color = 'var(--ink)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.borderColor = 'transparent';
                      e.currentTarget.style.color = isFirst ? 'var(--neutral-1)' : 'var(--muted)';
                    }}
                    title={isFirst ? 'First sheet in sequence' : 'Move sheet up in sequence'}
                  >
                    <ChevronUp size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveSelectedPage(idx, 'down');
                    }}
                    disabled={isLast}
                    style={{
                      width: '24px',
                      height: '22px',
                      backgroundColor: 'transparent',
                      border: '1px solid transparent',
                      borderRadius: 'var(--radius-xs)',
                      color: isLast ? 'var(--neutral-1)' : 'var(--muted)',
                      cursor: isLast ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.12s ease',
                      opacity: isLast ? 0.35 : 1,
                    }}
                    onMouseEnter={(e) => {
                      if (!isLast) {
                        e.currentTarget.style.backgroundColor = 'var(--canvas)';
                        e.currentTarget.style.borderColor = 'var(--neutral-1)';
                        e.currentTarget.style.color = 'var(--ink)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.borderColor = 'transparent';
                      e.currentTarget.style.color = isLast ? 'var(--neutral-1)' : 'var(--muted)';
                    }}
                    title={isLast ? 'Last sheet in sequence' : 'Move sheet down in sequence'}
                  >
                    <ChevronDown size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeWorkpackSheet(sheet.id);
                    }}
                    style={{
                      width: '24px',
                      height: '22px',
                      backgroundColor: 'transparent',
                      border: '1px solid transparent',
                      borderRadius: 'var(--radius-xs)',
                      color: 'var(--faint)',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'rgba(229, 50, 45, 0.08)';
                      e.currentTarget.style.borderColor = 'rgba(229, 50, 45, 0.2)';
                      e.currentTarget.style.color = 'var(--primary)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.borderColor = 'transparent';
                      e.currentTarget.style.color = 'var(--faint)';
                    }}
                    title="Remove sheet from compiled WorkPack"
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
          padding: '12px 16px 14px',
          borderTop: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {/* Dedicated Cover Page Studio Button & Direct Toggle Switch directly above Export Work Pack */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', width: '100%' }}>
          <button
            type="button"
            id="open-cover-page-studio-btn"
            onClick={() => setCoverPageModal(true)}
            style={{
              flex: 1,
              height: '36px',
              padding: '0 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              color: coverPageConfig.enabled ? 'var(--ink)' : 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
              e.currentTarget.style.borderColor = 'var(--primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--canvas)';
              e.currentTarget.style.borderColor = 'var(--neutral-1)';
            }}
            title="Open Cover Page & Audit Trail Studio with live side-by-side interactive preview"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
              <Settings2 size={14} color={coverPageConfig.enabled ? 'var(--primary)' : 'var(--muted)'} />
              <span>Customize Cover Page</span>
            </div>
            <Maximize2 size={12} color="var(--muted)" />
          </button>

          {/* Quick Cover Page Toggle Switch (without label) */}
          <button
            type="button"
            role="switch"
            id="toggle-cover-page-btn"
            aria-checked={coverPageConfig.enabled}
            aria-label={coverPageConfig.enabled ? 'Disable Cover Page' : 'Enable Cover Page'}
            title={coverPageConfig.enabled ? 'Cover Page: ON (Click to turn off)' : 'Cover Page: OFF (Click to turn on)'}
            onClick={() => setCoverPageConfig({ ...coverPageConfig, enabled: !coverPageConfig.enabled })}
            style={{
              height: '36px',
              width: '44px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--canvas)',
              border: `1px solid ${coverPageConfig.enabled ? 'rgba(5, 150, 105, 0.35)' : 'var(--neutral-1)'}`,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
              e.currentTarget.style.borderColor = coverPageConfig.enabled ? '#059669' : 'var(--primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--canvas)';
              e.currentTarget.style.borderColor = coverPageConfig.enabled ? 'rgba(5, 150, 105, 0.35)' : 'var(--neutral-1)';
            }}
          >
            <div
              style={{
                width: '28px',
                height: '16px',
                borderRadius: '9999px',
                backgroundColor: coverPageConfig.enabled ? '#059669' : '#D1D5DB',
                position: 'relative',
                transition: 'background-color 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                boxShadow: coverPageConfig.enabled ? 'inset 0 1px 2px rgba(0, 0, 0, 0.12)' : 'inset 0 1px 2px rgba(0, 0, 0, 0.08)',
              }}
            >
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '50%',
                  backgroundColor: '#FFFFFF',
                  position: 'absolute',
                  top: '2px',
                  left: '2px',
                  transform: coverPageConfig.enabled ? 'translateX(12px)' : 'translateX(0px)',
                  transition: 'transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                  boxShadow: '0 1px 2.5px rgba(0, 0, 0, 0.25)',
                }}
              />
            </div>
          </button>
        </div>

        {/* Primary Export CTA Button: Red per DESIGN.md */}
        <button
          type="button"
          onClick={() => triggerExport()}
          disabled={workpackSheets.length === 0 || isExporting}
          className="btn-primary"
          style={{
            width: '100%',
            height: '44px',
            fontSize: '13.5px',
            fontWeight: 600,
          }}
        >
          {isExporting ? (
            <>Slicing Stream Container...</>
          ) : (
            <>
              <Download size={16} />
              <span>
                Export Work Pack ({workpackSheets.length} {workpackSheets.length === 1 ? 'Sheet' : 'Sheets'}
                {uniqueDocIds.length > 1 ? ` · ${uniqueDocIds.length} Files` : ''})
              </span>
            </>
          )}
        </button>
      </div>
      </div>
    </aside>
  );
};
