'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { getPageThumbnailUrl } from '../lib/api';
import { confirmDialog } from './ConfirmModal';
import { subscribeSheetLanded, launchSheetReturnFlight } from './SheetFlightOverlay';
import { RollingNumber } from './RollingNumber';
import { prefersReducedMotion } from '../lib/motion';
import { sameDocId } from '../store/workstationHelpers';
import { normalizeDocId } from '../store/selectionHelpers';
import { useVirtualWindow } from '../hooks/useVirtualWindow';
import { hexToRgba } from './viewport/textSelectHelpers';
import { Switch } from './ui/Switch';
import {
  Download,
  Trash2,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  ArrowDownAZ,
  ListOrdered,
  FileText,
  Layers,
  Settings2,
  Maximize2,
  ArrowRight,
  PanelRightClose,
  PanelRightOpen,
  X,
} from 'lucide-react';


export const WorkPackManifest: React.FC = () => {
  const {
    document,
    workpackSheets,
    hasLoadedVault,
    isVaultLoading,
    refreshVaultDocuments,
    removeWorkpackSheet,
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
    exportMarkupStyle,
    activeAnnotationColor,
    attachedMarkups,
    removeAttachedMarkup,
    clearAttachedMarkupsForSheet,
    coverPageConfig,
    setCoverPageConfig,
    setCoverPageModal,
    setVaultModal,
    isWorkPackManifestCollapsed,
    toggleWorkPackManifest,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      workpackSheets: s.workpackSheets,
      hasLoadedVault: s.hasLoadedVault,
      isVaultLoading: s.isVaultLoading,
      refreshVaultDocuments: s.refreshVaultDocuments,
      removeWorkpackSheet: s.removeWorkpackSheet,
    clearWorkpack: s.clearWorkpack,
    reorderSelectedPages: s.reorderSelectedPages,
    moveSelectedPage: s.moveSelectedPage,
    sortSelectedPages: s.sortSelectedPages,
    reverseSelectedPages: s.reverseSelectedPages,
    switchDocumentAndPage: s.switchDocumentAndPage,
    triggerExport: s.triggerExport,
    isExporting: s.isExporting,
    activePageNumber: s.activePageNumber,
    searchResponse: s.searchResponse,
    exportMarkupStyle: s.exportMarkupStyle,
    activeAnnotationColor: s.activeAnnotationColor,
    attachedMarkups: s.attachedMarkups,
    removeAttachedMarkup: s.removeAttachedMarkup,
    clearAttachedMarkupsForSheet: s.clearAttachedMarkupsForSheet,
    coverPageConfig: s.coverPageConfig,
    setCoverPageConfig: s.setCoverPageConfig,
    setCoverPageModal: s.setCoverPageModal,
    setVaultModal: s.setVaultModal,
    isWorkPackManifestCollapsed: s.isWorkPackManifestCollapsed,
    toggleWorkPackManifest: s.toggleWorkPackManifest,
    }))
  );

  useEffect(() => {
    if (!hasLoadedVault && !isVaultLoading) {
      refreshVaultDocuments();
    }
  }, [hasLoadedVault, isVaultLoading, refreshVaultDocuments]);

  const isSyncingWorkpack = !hasLoadedVault;

  // Drag and drop state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after' | null>(null);

  // Sheet attachment landing feedback (triggered when a flying sheet arrives)
  const [landedSheetId, setLandedSheetId] = useState<string | null>(null);
  const [countBumpTick, setCountBumpTick] = useState(0);
  const sheetListContainerRef = useRef<HTMLDivElement>(null);
  const sheetCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const landedTimerRef = useRef<number | null>(null);
  const {
    shouldVirtualize: shouldVirtualizeSheets,
    startIdx: sheetStartIdx,
    endIdx: sheetEndIdx,
    topSpacerHeight: sheetTopSpacer,
    bottomSpacerHeight: sheetBottomSpacer,
    onScroll: onSheetListScroll,
    scrollToEstimatedIndex: scrollToSheetIndex,
  } = useVirtualWindow({
    itemCount: workpackSheets.length,
    containerRef: sheetListContainerRef,
    threshold: 40,
    rowStridePx: 120,
    overscanRows: 8,
    resetKey: `${isWorkPackManifestCollapsed}:${workpackSheets.length}`,
  });

  // Auto-scroll the active sheet card to the vertical center of the WorkPack pane
  // whenever the active document or page changes (driven by Page Rail, PDF Viewport, or EvidenceMatrix).
  useEffect(() => {
    const activeDocId = document?.document_id;
    if (!activeDocId) return;
    const activeSheetIdx = workpackSheets.findIndex(
      (s) => sameDocId(s.documentId, activeDocId) && s.pageNumber === activePageNumber
    );
    if (activeSheetIdx < 0) return;
    const activeSheet = workpackSheets[activeSheetIdx];
    const container = sheetListContainerRef.current;
    if (!container) return;
    const card = sheetCardRefs.current.get(activeSheet.id);
    if (!card) {
      if (shouldVirtualizeSheets) {
        scrollToSheetIndex(activeSheetIdx, 'auto');
      }
      return;
    }

    const targetScrollTop =
      card.offsetTop - container.clientHeight / 2 + card.offsetHeight / 2;
    const clampedTop = Math.max(
      0,
      Math.min(container.scrollHeight - container.clientHeight, targetScrollTop)
    );

    if (Math.abs(clampedTop - container.scrollTop) > 4) {
      const prefersReduced = prefersReducedMotion();
      container.scrollTo({ top: clampedTop, behavior: prefersReduced ? 'auto' : 'smooth' });
    }
  }, [document?.document_id, activePageNumber, workpackSheets, shouldVirtualizeSheets, scrollToSheetIndex]);

  useEffect(() => {
    const unsubscribe = subscribeSheetLanded((itemId) => {
      setLandedSheetId(itemId);
      setCountBumpTick((t) => t + 1);
      if (landedTimerRef.current) {
        window.clearTimeout(landedTimerRef.current);
      }
      landedTimerRef.current = window.setTimeout(() => {
        setLandedSheetId((prev) => (prev === itemId ? null : prev));
      }, 950);
    });
    return () => {
      unsubscribe();
      if (landedTimerRef.current) {
        window.clearTimeout(landedTimerRef.current);
      }
    };
  }, []);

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

  // Distinct documents represented in workpack (normalized case-insensitively)
  const uniqueDocIds = Array.from(new Set(workpackSheets.map((s) => normalizeDocId(s.documentId))));
  const uniqueDocNames = Array.from(new Set(workpackSheets.map((s) => s.documentName)));



  return (
    <aside
      className={`side-pane side-pane--right${isWorkPackManifestCollapsed ? ' side-pane--collapsed' : ''}`}
      style={{
        width: isWorkPackManifestCollapsed ? '44px' : 'var(--side-pane-width)',
        minWidth: isWorkPackManifestCollapsed ? '44px' : 'var(--side-pane-width)',
        maxWidth: isWorkPackManifestCollapsed ? '44px' : 'var(--side-pane-width)',
        backgroundColor: 'var(--surface-alt)',
        borderLeft: '1px solid var(--neutral-1)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Collapsed Vertical Strip (kept mounted for smooth crossfade) */}
      <button
        type="button"
        className="side-pane-strip"
        data-workpack-drop="strip"
        onClick={toggleWorkPackManifest}
        tabIndex={isWorkPackManifestCollapsed ? 0 : -1}
        aria-hidden={!isWorkPackManifestCollapsed}
        title="Expand WorkPack"
        aria-label="Expand WorkPack"
      >
        <span className="pane-expand-icon" aria-hidden="true">
          <PanelRightOpen size={16} aria-hidden="true"/>
        </span>
        <span
          style={{
            writingMode: 'vertical-rl',
            fontSize: '12px',
            fontWeight: 500,
            color: 'var(--ink)',
          }}
        >
          WorkPack
        </span>
        {!isSyncingWorkpack && workpackSheets.length > 0 && (
          <span
            data-workpack-drop="strip-badge"
            className={countBumpTick > 0 ? 'workpack-count-bump' : undefined}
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
            title={`${workpackSheets.length} sheets queued`}
          >
            <RollingNumber value={workpackSheets.length} ariaLive="polite" />
          </span>
        )}
      </button>

      {/* Expanded Pane Content (fixed inner width prevents squish during transition) */}
      <div
        className="side-pane-inner"
        aria-hidden={isWorkPackManifestCollapsed}
        style={{
          width: 'var(--side-pane-width)',
          minWidth: 'var(--side-pane-width)',
          maxWidth: 'var(--side-pane-width)',
          flexShrink: 0,
        }}
      >
      {/* Manifest Header */}
      <div
        style={{
          height: 'var(--pane-header-height)',
          minHeight: 'var(--pane-header-height)',
          flexShrink: 0,
          boxSizing: 'border-box',
          padding: '0 10px 0 16px',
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
                WorkPack
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', lineHeight: 1.2 }}>
              {isSyncingWorkpack ? (
                <span
                  className="ui-skeleton vault-pane-count-skeleton"
                  role="status"
                  aria-busy="true"
                  aria-label="Syncing WorkPack count"
                  style={{ width: '56px', height: '16px' }}
                />
              ) : (
                <>
                  <span
                    data-workpack-drop="header-count"
                    className={countBumpTick > 0 ? 'workpack-count-bump' : undefined}
                    style={{ fontSize: '14px', fontWeight: 600, lineHeight: 1.2, color: 'var(--ink)', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <RollingNumber value={workpackSheets.length} ariaLive="polite" />
                    <span>{workpackSheets.length === 1 ? 'sheet' : 'sheets'}</span>
                  </span>
                  {uniqueDocIds.length > 0 && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        lineHeight: 1.2,
                        color: 'var(--muted)',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--neutral-1)',
                        padding: '2px 6px',
                        borderRadius: 'var(--radius-xs)',
                        whiteSpace: 'nowrap',
                      }}
                      title={`Assembled from: ${uniqueDocNames.join(', ')}`}
                    >
                      <RollingNumber value={uniqueDocIds.length} ariaLive="off" />{' '}
                      {uniqueDocIds.length === 1 ? 'file' : 'files'}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            {!isSyncingWorkpack && workpackSheets.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const confirmed = await confirmDialog({
                    title: 'Clear WorkPack?',
                    message: 'This removes all sheets from your compiled WorkPack.',
                    confirmLabel: 'Clear all',
                    variant: 'danger',
                  });
                  if (confirmed) {
                    clearWorkpack();
                  }
                }}
                className="btn-muted"
                style={{
                  height: '28px',
                  padding: '0 8px',
                  fontSize: '11px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap',
                }}
                title="Clear all compiled sheets across all documents"
              >
                <Trash2 size={12} aria-hidden="true"/>
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              className="pane-collapse-btn pane-collapse-btn--right"
              onClick={toggleWorkPackManifest}
              title="Collapse WorkPack Compiler"
              aria-label="Collapse WorkPack Compiler"
            >
              <PanelRightClose size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* WorkPack Sequence & Sort Toolbar */}
      {!isSyncingWorkpack && workpackSheets.length > 0 && (
        <div
          style={{
            padding: '8px 10px',
            backgroundColor: 'var(--canvas)',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '4px',
          }}
        >
          <div
            style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}
            title={workpackSheets.length > 1 ? 'Drag cards below to reorder' : undefined}
          >
            <ListOrdered size={13} color="var(--muted)" style={{ flexShrink: 0 }} />
            <span
              style={{
                fontSize: '11px',
                color: 'var(--muted)',
                fontWeight: 500,
                whiteSpace: 'nowrap',
              }}
            >
              {workpackSheets.length > 1 ? 'Reorder' : '1 sheet selected'}
            </span>
          </div>

          {workpackSheets.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <button
                type="button"
                className="btn-press"
                onClick={() => sortSelectedPages('asc')}
                style={{
                  height: '24px',
                  padding: '0 6px',
                  fontSize: '11px',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-xs)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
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
                <ArrowDownAZ size={12} aria-hidden="true"/>
                <span>Sort 1-9</span>
              </button>

              <button
                type="button"
                className="btn-press"
                onClick={() => reverseSelectedPages()}
                style={{
                  height: '24px',
                  padding: '0 6px',
                  fontSize: '11px',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-xs)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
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
                <ArrowUpDown size={12} aria-hidden="true"/>
                <span>Reverse</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Selected Sheets List */}
      <div
        ref={sheetListContainerRef}
        data-workpack-drop="list"
        onScroll={onSheetListScroll}
        style={{
          position: 'relative',
          flex: 1,
          overflowY: 'auto',
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          backgroundColor: 'var(--canvas)',
        }}
      >
        {isSyncingWorkpack ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Syncing WorkPack"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              padding: '4px 0',
            }}
          >
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="ui-skeleton"
                aria-hidden="true"
                style={{
                  height: '64px',
                  width: '100%',
                  borderRadius: 'var(--radius-sm)',
                }}
              />
            ))}
          </div>
        ) : workpackSheets.length === 0 ? (
          <div
            key="workpack-empty"
            className="ready-search-state ready-search-state--centered"
            style={{ ['--pane-parent-pad-top' as string]: '8px' } as React.CSSProperties}
          >
            <div className="ready-search-icon-wrap" aria-hidden="true">
              <div className="ready-search-icon-badge">
                <Layers size={24} strokeWidth={1.9} />
              </div>
            </div>
            <span className="ready-search-title">
              WorkPack empty
            </span>
            <span className="ready-search-divider" aria-hidden="true" />
            <span className="ready-search-subtitle">
              Check boxes on page thumbnails or press{' '}
              <kbd className="ready-search-kbd">Space</kbd>{' '}
              to add sheets across PDFs into your WorkPack
            </span>
            {!document && (
              <button
                type="button"
                onClick={() => setVaultModal(true)}
                className="btn-muted ready-search-cta"
              >
                <span>Open vault</span>
                <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <>
          {sheetTopSpacer > 0 && (
            <div aria-hidden="true" style={{ height: `${sheetTopSpacer}px`, flexShrink: 0 }} />
          )}
          {workpackSheets.slice(sheetStartIdx, sheetEndIdx).map((sheet, localIdx) => {
            const idx = sheetStartIdx + localIdx;
            const isDraggingThis = draggedIndex === idx;
            const isDropTarget = dropTargetIndex === idx;
            const isFirst = idx === 0;
            const isLast = idx === workpackSheets.length - 1;
            const isCurrentActiveDoc = sameDocId(document?.document_id, sheet.documentId);
            const isCurrentActivePage = isCurrentActiveDoc && activePageNumber === sheet.pageNumber;

            const thumbUrl = getPageThumbnailUrl(sheet.documentId, sheet.pageNumber);
            const visibleCount = Math.min(workpackSheets.length, 10);
            const cardIdx = Math.min(idx, 9);
            const revIdx = Math.max(0, visibleCount - 1 - cardIdx);

            // Durable attached markups for this sheet (persists across file switches & search clears)
            const sheetAttachedMarkups = attachedMarkups.filter(
              (m) =>
                m.documentId.toLowerCase() === sheet.documentId.toLowerCase() &&
                m.pageNumber === sheet.pageNumber
            );
            const cadAttachedCount = sheetAttachedMarkups.filter(
              (m) => m.style === 'CALLOUT_BOX'
            ).length;
            const hlAttachedCount = sheetAttachedMarkups.filter(
              (m) => m.style === 'HIGHLIGHT'
            ).length;
            const totalAttachedCount = sheetAttachedMarkups.length;

            // Live search matches currently on this sheet (optional secondary context)
            const liveSheetHitCount = (searchResponse?.hits || []).filter((h) => {
              const hitDocId = h.document_id || document?.document_id;
              return (
                hitDocId &&
                hitDocId.toLowerCase() === sheet.documentId.toLowerCase() &&
                h.page_number === sheet.pageNumber
              );
            }).length;

            const isCadChip = cadAttachedCount > 0 || (totalAttachedCount === 0 && exportMarkupStyle === 'CALLOUT_BOX');
            const chipLabel =
              cadAttachedCount > 0 && hlAttachedCount > 0
                ? `${totalAttachedCount} marks`
                : cadAttachedCount > 0
                  ? cadAttachedCount > 1
                    ? `CAD Box ${cadAttachedCount}`
                    : 'CAD Box'
                  : hlAttachedCount > 1
                    ? `Highlight ${hlAttachedCount}`
                    : 'Highlight';
            const hasAppliedMarkup = totalAttachedCount > 0;
            const markupSummaryText =
              totalAttachedCount === 0
                ? 'None'
                : cadAttachedCount > 0 && hlAttachedCount > 0
                  ? `${cadAttachedCount} Box, ${hlAttachedCount} HL`
                  : cadAttachedCount > 0
                    ? `${cadAttachedCount} CAD Box`
                    : `${hlAttachedCount} Highlight`;

            return (
              <div
                key={sheet.id}
                ref={(el) => {
                  if (el) {
                    sheetCardRefs.current.set(sheet.id, el);
                  } else {
                    sheetCardRefs.current.delete(sheet.id);
                  }
                }}
                className="pane-card-slot"
                style={
                  {
                    '--card-i': cardIdx,
                    '--card-rev-i': revIdx,
                  } as React.CSSProperties
                }
              >
                <div
                  className={`pane-card-item ui-card${isCurrentActivePage ? ' pane-card-item--active' : ''}${landedSheetId === sheet.id ? ' workpack-sheet-landed' : ''}`}
                  tabIndex={0}
                  data-selected={isCurrentActivePage ? 'true' : undefined}
                  data-dragging={isDraggingThis ? 'true' : undefined}
                  draggable
                  onDragStart={(e) => handleDragStart(e, idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, idx)}
                  onDragEnd={handleDragEnd}
                  onClick={() => switchDocumentAndPage(sheet.documentId, sheet.pageNumber)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      switchDocumentAndPage(sheet.documentId, sheet.pageNumber);
                    }
                  }}
                  title={
                    isCurrentActiveDoc
                      ? `${sheet.documentName} · Sheet ${sheet.pageNumber}`
                      : `Switch to ${sheet.documentName} · Sheet ${sheet.pageNumber}`
                  }
                  style={{
                    position: 'relative',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px 8px 8px 6px',
                    boxShadow: isCurrentActivePage
                      ? undefined
                      : isCurrentActiveDoc
                        ? 'inset 2px 0 0 var(--danger-border)'
                        : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    cursor: 'pointer',
                  }}
                >
                {/* Visual Drop Line Indicator (zero layout shift) */}
                {isDropTarget && dropPosition === 'before' && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '-4px',
                      left: 0,
                      right: 0,
                      height: '2px',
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
                      bottom: '-4px',
                      left: 0,
                      right: 0,
                      height: '2px',
                      backgroundColor: 'var(--primary)',
                      borderRadius: '2px',
                      zIndex: 10,
                      pointerEvents: 'none',
                    }}
                  />
                )}

                {/* Primary Row: Drag Handle + Thumbnail + Clean 2-Line Info + Markup Status Chip */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    minWidth: 0,
                  }}
                >
                  {/* Left Grip Handle */}
                  <div
                    className="workpack-drag-handle"
                    title="Drag to reorder"
                  >
                    <GripVertical size={14} />
                  </div>

                  {/* Compact Sheet Thumbnail */}
                  <div
                    data-workpack-sheet-thumb={sheet.id}
                    style={{
                      width: '34px',
                      height: '42px',
                      borderRadius: '3px',
                      border: '1px solid var(--neutral-1)',
                      backgroundColor: '#FFFFFF',
                      overflow: 'hidden',
                      flexShrink: 0,
                      position: 'relative',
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

                    {/* Fallback view when image is hidden/loading */}
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'var(--canvas)',
                        zIndex: 1,
                      }}
                    >
                      <FileText size={14} color="var(--faint)" />
                    </div>
                  </div>

                  {/* Center: Clean 2-Line Hierarchy */}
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
                    {/* Row 1: Primary Order + Sheet label + Markup status chip */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '4px',
                        minWidth: 0,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: '13px',
                            fontWeight: 600,
                            lineHeight: 1.2,
                            color: isCurrentActivePage ? 'var(--primary)' : 'var(--ink)',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                          }}
                          title={`Order #${idx + 1} in WorkPack`}
                        >
                          <RollingNumber prefix="#" value={idx + 1} ariaLive="off" />
                        </span>

                        <span
                          style={{
                            fontSize: '13px',
                            fontWeight: 600,
                            lineHeight: 1.2,
                            color: 'var(--ink)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            display: sheet.sliceName ? 'block' : 'inline-flex',
                            alignItems: sheet.sliceName ? undefined : 'center',
                            gap: sheet.sliceName ? undefined : '4px',
                          }}
                        >
                          {sheet.sliceName || <><span>Sheet</span><RollingNumber value={sheet.pageNumber} ariaLive="off" /></>}
                        </span>
                      </div>

                      {/* Scannable durable markup chip (survives file switches & search clears) */}
                      {hasAppliedMarkup && (() => {
                        const chipColor =
                          sheetAttachedMarkups[0]?.hit.color || activeAnnotationColor;
                        return (
                          <span
                            className={`hit-status-chip${
                              isCadChip ? ' hit-status-chip--cad' : ' hit-status-chip--highlight'
                            }`}
                            style={{
                              padding: '0 5px',
                              color: chipColor,
                              borderColor: hexToRgba(chipColor, 0.45),
                              backgroundColor: hexToRgba(chipColor, 0.1),
                            }}
                            title={sheetAttachedMarkups.map((m) => m.matchedText).join(', ')}
                          >
                            <span>{chipLabel}</span>
                          </span>
                        );
                      })()}
                    </div>

                    {/* Row 2: Full-width source filename (no filler text) */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        minWidth: 0,
                        fontSize: '11px',
                        lineHeight: 1.25,
                        color: 'var(--muted)',
                      }}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                        }}
                        title={sheet.documentName}
                      >
                        {sheet.documentName}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Expandable Details Drawer (reuses EvidenceMatrix Card Expand 350ms + Accordion Reveal) */}
                <div
                  className="hit-card-expand"
                  data-open={isCurrentActivePage ? 'true' : 'false'}
                  aria-hidden={!isCurrentActivePage}
                >
                  <div className="hit-card-expand-clip">
                    <div className="hit-card-expand-inner">
                      <div className="hit-card-meta-grid">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                            }}
                          >
                            Page
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              fontFamily: 'var(--font-mono)',
                              color: 'var(--ink)',
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {sheet.totalDocumentPages ? (
                              <>
                                <RollingNumber value={sheet.pageNumber} ariaLive="off" /> of{' '}
                                <RollingNumber value={sheet.totalDocumentPages} ariaLive="off" />
                              </>
                            ) : (
                              <>p.<RollingNumber value={sheet.pageNumber} ariaLive="off" /></>
                            )}
                          </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                            }}
                          >
                            Matches
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              color: liveSheetHitCount > 0 ? 'var(--ink)' : 'var(--muted)',
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {liveSheetHitCount > 0 ? (
                              <>
                                <RollingNumber value={liveSheetHitCount} ariaLive="off" /> found
                              </>
                            ) : (
                              '—'
                            )}
                          </span>
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-end',
                            gap: '2px',
                            minWidth: 0,
                            textAlign: 'right',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              color: 'var(--faint)',
                              lineHeight: 1.2,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Markup
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              color: hasAppliedMarkup
                                ? sheetAttachedMarkups[0]?.hit.color || activeAnnotationColor
                                : 'var(--muted)',
                              lineHeight: 1.3,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {markupSummaryText}
                          </span>
                        </div>
                      </div>

                      {/* Durable attached markups on this sheet (view & remove individually) */}
                      {sheetAttachedMarkups.length > 0 && (
                        <div className="wp-markup-section">
                          <div className="wp-markup-section-head">
                            <span className="wp-markup-section-label">
                              Attached markups (
                              <RollingNumber value={sheetAttachedMarkups.length} ariaLive="off" />)
                            </span>
                            {sheetAttachedMarkups.length > 1 && (
                              <button
                                type="button"
                                className="wp-markup-clear-btn"
                                tabIndex={isCurrentActivePage ? 0 : -1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  clearAttachedMarkupsForSheet(
                                    sheet.documentId,
                                    sheet.pageNumber
                                  );
                                }}
                                aria-label={`Clear all attached markups on Sheet ${sheet.pageNumber}`}
                              >
                                Clear all
                              </button>
                            )}
                          </div>

                          <div className="wp-markup-list">
                            {sheetAttachedMarkups.map((m) => {
                              const isCad = m.style === 'CALLOUT_BOX';
                              return (
                                <div key={m.id} className="wp-markup-row">
                                  <div className="wp-markup-row-main">
                                    <span
                                      className="wp-markup-row-text"
                                      title={m.matchedText}
                                    >
                                      {m.matchedText}
                                    </span>
                                    <span
                                      className={`hit-status-chip${
                                        isCad ? ' hit-status-chip--cad' : ' hit-status-chip--highlight'
                                      }`}
                                      style={{
                                        color: m.hit.color || activeAnnotationColor,
                                        borderColor: hexToRgba(
                                          m.hit.color || activeAnnotationColor,
                                          0.45
                                        ),
                                        backgroundColor: hexToRgba(
                                          m.hit.color || activeAnnotationColor,
                                          0.1
                                        ),
                                      }}
                                      title={
                                        m.query &&
                                        m.query.toLowerCase() !== m.matchedText.toLowerCase()
                                          ? `From search: ${m.query}`
                                          : undefined
                                      }
                                    >
                                      <span>{isCad ? 'CAD Box' : 'Highlight'}</span>
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="wp-markup-remove-btn"
                                    tabIndex={isCurrentActivePage ? 0 : -1}
                                    aria-label={`Remove ${isCad ? 'CAD Box' : 'Highlight'} from ${m.matchedText}`}
                                    title="Remove this markup"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeAttachedMarkup(m.id);
                                    }}
                                  >
                                    <X size={12} strokeWidth={2} aria-hidden="true" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="hit-card-actions-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
                          {workpackSheets.length > 1 && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                              <button
                                type="button"
                                className="btn-press btn-reorder-up btn-hit-expand"
                                tabIndex={isCurrentActivePage ? 0 : -1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveSelectedPage(idx, 'up');
                                }}
                                disabled={isFirst}
                                aria-label="Move sheet up"
                                style={{
                                  width: '26px',
                                  height: '26px',
                                  padding: 0,
                                  backgroundColor: 'var(--surface)',
                                  border: '1px solid var(--neutral-1)',
                                  borderRadius: '6px',
                                  color: isFirst ? 'var(--neutral-1)' : 'var(--muted)',
                                  cursor: isFirst ? 'not-allowed' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  opacity: isFirst ? 0.45 : 1,
                                }}
                                title={isFirst ? 'First sheet' : 'Move up'}
                              >
                                <ChevronUp size={13} />
                              </button>

                              <button
                                type="button"
                                className="btn-press btn-reorder-down btn-hit-expand"
                                tabIndex={isCurrentActivePage ? 0 : -1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  moveSelectedPage(idx, 'down');
                                }}
                                disabled={isLast}
                                aria-label="Move sheet down"
                                style={{
                                  width: '26px',
                                  height: '26px',
                                  padding: 0,
                                  backgroundColor: 'var(--surface)',
                                  border: '1px solid var(--neutral-1)',
                                  borderRadius: '6px',
                                  color: isLast ? 'var(--neutral-1)' : 'var(--muted)',
                                  cursor: isLast ? 'not-allowed' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  opacity: isLast ? 0.45 : 1,
                                }}
                                title={isLast ? 'Last sheet' : 'Move down'}
                              >
                                <ChevronDown size={13} />
                              </button>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          className="btn-press btn-danger-icon"
                          tabIndex={isCurrentActivePage ? 0 : -1}
                          onClick={(e) => {
                            e.stopPropagation();
                            const thumbRect =
                              window.document
                                .querySelector<HTMLElement>(`[data-workpack-sheet-thumb="${sheet.id}"]`)
                                ?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
                            removeWorkpackSheet(sheet.id);
                            launchSheetReturnFlight({
                              documentId: sheet.documentId,
                              pageNumber: sheet.pageNumber,
                              sourceRect: thumbRect,
                              thumbnailUrl: thumbUrl,
                            });
                          }}
                          aria-label={`Remove Sheet ${sheet.pageNumber} from WorkPack`}
                          style={{
                            height: '26px',
                            padding: '0 8px',
                            backgroundColor: 'var(--surface)',
                            border: '1px solid var(--neutral-1)',
                            borderRadius: '6px',
                            color: 'var(--muted)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            flexShrink: 0,
                          }}
                          title="Remove from WorkPack"
                        >
                          <Trash2 size={16} aria-hidden="true"/>
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                </div>
              </div>
            );
          })}
          {sheetBottomSpacer > 0 && (
            <div aria-hidden="true" style={{ height: `${sheetBottomSpacer}px`, flexShrink: 0 }} />
          )}
          </>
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
        {/* Dedicated Cover Page Studio Button & Direct Toggle Switch directly above Export WorkPack */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', width: '100%' }}>
            <button
              type="button"
              id="open-cover-page-studio-btn"
              className="btn-press btn-expand-icon"
              onClick={() => setCoverPageModal(true)}
              style={{
                flex: 1,
                minWidth: 0,
                height: '36px',
                padding: '0 8px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color: coverPageConfig.enabled ? 'var(--ink)' : 'var(--muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                overflow: 'hidden',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                e.currentTarget.style.borderColor = 'var(--primary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--canvas)';
                e.currentTarget.style.borderColor = 'var(--neutral-1)';
              }}
              title="Open Cover Page Studio to edit your cover page"
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1, overflow: 'hidden' }}>
                <Settings2 size={16} color={coverPageConfig.enabled ? 'var(--primary)' : 'var(--muted)'} style={{ flexShrink: 0 }} aria-hidden="true"/>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Edit cover page</span>
              </div>
              <Maximize2 size={16} color="var(--muted)" style={{ flexShrink: 0 }} aria-hidden="true"/>
            </button>

            {/* Quick Cover Page Toggle Switch (unified ui-switch primitive) */}
            <div
              style={{
                height: '36px',
                width: '48px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--canvas)',
                border: `1px solid ${coverPageConfig.enabled ? 'var(--success-border)' : 'var(--neutral-1)'}`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Switch
                id="toggle-cover-page-btn"
                size="sm"
                checked={coverPageConfig.enabled}
                ariaLabel={coverPageConfig.enabled ? 'Turn off cover page' : 'Turn on cover page'}
                title={coverPageConfig.enabled ? 'Cover page is ON. Click to turn off.' : 'Cover page is OFF. Click to turn on.'}
                onToggle={() => setCoverPageConfig({ ...coverPageConfig, enabled: !coverPageConfig.enabled })}
              />
            </div>
          </div>
          <p
            aria-live="polite"
            style={{
              margin: 0,
              fontSize: '11.5px',
              lineHeight: 1.35,
              color: coverPageConfig.enabled ? 'var(--success-text)' : 'var(--muted)',
            }}
          >
            {coverPageConfig.enabled
              ? 'Cover page ON: editing is enabled and it will be included in export.'
              : 'Cover page OFF: skipped when you export.'}
          </p>
        </div>

        {/* Primary Export CTA Button: Red per DESIGN.md */}
        <button
          type="button"
          onClick={() => triggerExport()}
          disabled={workpackSheets.length === 0 || isExporting}
          className="btn-primary btn-download"
          style={{
            width: '100%',
            height: '44px',
            fontSize: '13.5px',
            fontWeight: 500,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          {isExporting ? (
            <>Exporting WorkPack…</>
          ) : (
            <>
              <Download size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} aria-hidden="true"/>
              <span style={{ whiteSpace: 'nowrap' }}>
                Export WorkPack
              </span>
            </>
          )}
        </button>
      </div>
      </div>
    </aside>
  );
};
