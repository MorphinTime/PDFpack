'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Highlighter,
  Maximize2,
  Minimize2,
  RotateCw,
  SlidersHorizontal,
  Square,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ExportMarkupStyle } from './hitHelpers';
import { RollingNumber } from '../RollingNumber';
import { Tooltip } from '../ui/Tooltip';
import { PREVIEW_RESOLUTIONS } from './constants';
import { ZoomReadout } from './ZoomReadout';
import type { ActionFlashKey, ZoomReadoutHandle } from './zoomHelpers';

interface ViewportTopToolbarProps {
  zoom: number;
  zoomReadoutRef: React.RefObject<ZoomReadoutHandle | null>;
  actionFlashes: Partial<Record<ActionFlashKey, 'a' | 'b'>>;
  triggerActionFlash: (key: ActionFlashKey) => void;
  clearActionFlash: (key: ActionFlashKey) => (e: React.AnimationEvent<HTMLButtonElement>) => void;
  triggerAnimatedZoom: (nextZoom: number | ((prev: number) => number)) => void;
  handleFitPage: () => void;
  effectiveRotation: number;
  hasPageRotationOverride: boolean;
  activePageNumber: number;
  onRotateClockwise: () => void;
  previewDpi: number;
  setPreviewDpi: (dpi: number) => void;
  showHighlights: boolean;
  toggleHighlights: () => void;
  pageHitsCount: number;
  exportMarkupStyle: ExportMarkupStyle;
  setExportMarkupStyle: (style: ExportMarkupStyle) => void;
  allSidePanesCollapsed: boolean;
  toggleAllSidePanes: () => void;
}

export const ViewportTopToolbar: React.FC<ViewportTopToolbarProps> = ({
  zoom,
  zoomReadoutRef,
  actionFlashes,
  triggerActionFlash,
  clearActionFlash,
  triggerAnimatedZoom,
  handleFitPage,
  effectiveRotation,
  hasPageRotationOverride,
  activePageNumber,
  onRotateClockwise,
  previewDpi,
  setPreviewDpi,
  showHighlights,
  toggleHighlights,
  pageHitsCount,
  exportMarkupStyle,
  setExportMarkupStyle,
  allSidePanesCollapsed,
  toggleAllSidePanes,
}) => {
  const [resolutionDropdownOpen, setResolutionDropdownOpen] = useState(false);
  const [dropdownCoords, setDropdownCoords] = useState<{ top: number; left: number } | null>(null);
  const resolutionButtonRef = useRef<HTMLButtonElement>(null);
  const resolutionMenuRef = useRef<HTMLDivElement>(null);

  const updateDropdownPosition = useCallback(() => {
    if (!resolutionButtonRef.current) return;
    const rect = resolutionButtonRef.current.getBoundingClientRect();
    const popoverWidth = 280;
    const gap = 5;

    let left = Math.round(rect.left);
    if (left + popoverWidth > window.innerWidth - 12) {
      left = Math.max(12, Math.round(window.innerWidth - popoverWidth - 12));
    }

    let top = Math.round(rect.bottom + gap);
    const estimatedHeight = 310;
    if (top + estimatedHeight > window.innerHeight - 12) {
      top = Math.max(12, Math.round(rect.top - estimatedHeight - gap));
    }

    setDropdownCoords({ top, left });
  }, []);

  useEffect(() => {
    if (!resolutionDropdownOpen) return;
    updateDropdownPosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (resolutionButtonRef.current?.contains(target)) return;
      if (resolutionMenuRef.current?.contains(target)) return;
      setResolutionDropdownOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setResolutionDropdownOpen(false);
      }
    };

    const handleScrollOrResize = () => {
      updateDropdownPosition();
    };

    window.document.addEventListener('mousedown', handleClickOutside);
    window.document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);

    return () => {
      window.document.removeEventListener('mousedown', handleClickOutside);
      window.document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [resolutionDropdownOpen, updateDropdownPosition]);

  return (
    <div
      style={{
        width: '100%',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--neutral-2) transparent',
        height: 'var(--pane-header-height)',
        minHeight: 'var(--pane-header-height)',
        borderBottom: '1px solid var(--neutral-1)',
        backgroundColor: 'var(--surface-alt)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px',
        padding: '0 6px',
        boxSizing: 'border-box',
        position: 'relative',
        zIndex: 25,
        whiteSpace: 'nowrap',
        overflow: 'visible',
        overflowX: 'auto',
        flexShrink: 0,
      }}
    >
      {/* Left: Viewport & Navigation Tools Grouped by Use Case */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
        {/* Tool Group 1: Consolidated Zoom Stepper Control */}
        <div className="viewport-zoom-group">
          <Tooltip content="Zoom out" placement="bottom">
            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--start btn-zoom-out${
                actionFlashes.zoomOut ? ` viewport-zoom-btn--flash-${actionFlashes.zoomOut}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomOut');
                triggerAnimatedZoom((z) => Math.max(25, z <= 100 ? z - 15 : z - 25));
              }}
              onAnimationEnd={clearActionFlash('zoomOut')}
              aria-label="Zoom out"
            >
              <ZoomOut size={13} />
            </button>
          </Tooltip>

          <Tooltip content="Reset zoom to 100%" placement="bottom">
            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--reset btn-zoom-reset${
                actionFlashes.zoomReset ? ` viewport-zoom-btn--flash-${actionFlashes.zoomReset}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomReset');
                triggerAnimatedZoom(100);
              }}
              onAnimationEnd={clearActionFlash('zoomReset')}
              aria-label="Reset zoom to 100%"
              style={{ width: 'auto', minWidth: '52px', padding: '0 8px', whiteSpace: 'nowrap', overflow: 'visible' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <ZoomReadout ref={zoomReadoutRef} zoom={zoom} />
              </span>
            </button>
          </Tooltip>

          <Tooltip content="Zoom in" placement="bottom">
            <button
              type="button"
              className={`btn-press viewport-zoom-btn viewport-zoom-btn--end btn-zoom-in${
                actionFlashes.zoomIn ? ` viewport-zoom-btn--flash-${actionFlashes.zoomIn}` : ''
              }`}
              onClick={() => {
                triggerActionFlash('zoomIn');
                triggerAnimatedZoom((z) => Math.min(500, z < 100 ? z + 15 : z + 25));
              }}
              onAnimationEnd={clearActionFlash('zoomIn')}
              aria-label="Zoom in"
            >
              <ZoomIn size={13} />
            </button>
          </Tooltip>
        </div>

        {/* Group Divider */}
        <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

        {/* Tool Group 3: View Presets & Canvas Orientation */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {/* Fit Window */}
          <button
            type="button"
            className={`btn-press btn-fit-window${
              actionFlashes.fitWindow ? ` viewport-btn--flash-${actionFlashes.fitWindow}` : ''
            }`}
            onClick={() => {
              triggerActionFlash('fitWindow');
              handleFitPage();
            }}
            onAnimationEnd={clearActionFlash('fitWindow')}
            title="Fit Entire Sheet to Window"
          >
            <Maximize2 size={13} aria-hidden="true"/>
            <span>Fit Window</span>
          </button>

          {/* Rotation Control */}
          <button
            type="button"
            className="btn-press btn-rotate-cw"
            onClick={onRotateClockwise}
            style={{
              height: '28px',
              padding: '0 6px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: effectiveRotation !== 0 ? 600 : 500,
              gap: '4px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: effectiveRotation !== 0 ? 'var(--danger-surface)' : 'var(--canvas)',
              border: effectiveRotation !== 0 ? '1px solid var(--danger-border)' : '1px solid var(--neutral-1)',
              color: effectiveRotation !== 0 ? 'var(--primary)' : 'var(--ink)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (effectiveRotation === 0) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (effectiveRotation === 0) e.currentTarget.style.backgroundColor = 'var(--canvas)';
            }}
            title={
              hasPageRotationOverride
                ? `Rotate Sheet ${activePageNumber} 90° clockwise (${effectiveRotation}° page override)`
                : `Rotate document 90° clockwise (${effectiveRotation}°)`
            }
            aria-label={
              hasPageRotationOverride
                ? `Rotate Sheet ${activePageNumber} clockwise. Current rotation ${effectiveRotation} degrees.`
                : `Rotate document clockwise. Current rotation ${effectiveRotation} degrees.`
            }
          >
            <RotateCw key={effectiveRotation} size={13} className="motion-rotate-90" aria-hidden="true"/>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <RollingNumber value={effectiveRotation} suffix="°" ariaLive="off" />
            </span>
          </button>
        </div>

        {/* Group Divider */}
        <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

        {/* Tool Group 4: Preview Resolution Dropdown */}
        <div style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
          <button
            ref={resolutionButtonRef}
            type="button"
            className="btn-press btn-dpi-trigger ui-popover-trigger"
            onClick={() => setResolutionDropdownOpen((v) => !v)}
            style={{
              height: '28px',
              padding: '0 6px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: 500,
              gap: '4px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: resolutionDropdownOpen ? 'var(--danger-surface)' : 'var(--canvas)',
              border: resolutionDropdownOpen
                ? '1px solid var(--primary)'
                : '1px solid var(--neutral-1)',
              color: resolutionDropdownOpen ? 'var(--primary)' : 'var(--ink)',
              cursor: 'pointer',
              flexShrink: 0,
            }}
            title={`Preview Resolution: ${previewDpi} DPI (Click to adjust viewport raster quality)`}
            aria-expanded={resolutionDropdownOpen}
            aria-haspopup="listbox"
          >
            <SlidersHorizontal size={13} color={resolutionDropdownOpen ? 'var(--primary)' : 'var(--muted)'} aria-hidden="true"/>
            <span style={{ fontFamily: 'var(--font-mono)', display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
              <RollingNumber value={previewDpi} ariaLive="off" />
              <span>&nbsp;DPI</span>
            </span>
            <ChevronDown
              size={12}
              color="var(--muted)"
              style={{
                transform: resolutionDropdownOpen ? 'rotate(180deg)' : 'none',
                transition: 'transform var(--dur-normal) var(--ease-spring)',
              }} aria-hidden="true"/>
          </button>

          {resolutionDropdownOpen &&
            dropdownCoords &&
            typeof window !== 'undefined' &&
            createPortal(
              <div
                ref={resolutionMenuRef}
                role="listbox"
                aria-label="Select Preview Resolution"
                className="motion-dropdown-tr"
                style={{
                  position: 'fixed',
                  top: `${dropdownCoords.top}px`,
                  left: `${dropdownCoords.left}px`,
                  width: '280px',
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-sm)',
                  boxShadow: 'var(--shadow-popover)',
                  zIndex: 99999,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '8px 12px',
                    backgroundColor: 'var(--surface-alt)',
                    borderBottom: '1px solid var(--neutral-1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--muted)' }}>
                    Preview resolution
                  </span>
                </div>

                <div style={{ padding: '4px' }}>
                  {PREVIEW_RESOLUTIONS.map((opt) => {
                    const isSelected = previewDpi === opt.dpi;
                    return (
                      <button
                        key={opt.dpi}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className="ui-menu-item"
                        onClick={() => {
                          setPreviewDpi(opt.dpi);
                          setResolutionDropdownOpen(false);
                        }}
                        style={{ padding: '7px 10px' }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: '12px',
                              fontWeight: isSelected ? 700 : 600,
                              color: isSelected ? 'var(--primary)' : 'var(--ink)',
                            }}
                          >
                            {opt.label}
                          </span>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 500,
                              color: isSelected ? 'var(--primary)' : 'var(--muted)',
                            }}
                          >
                            • {opt.tier}
                          </span>
                        </div>

                        {isSelected && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--primary)',
                              marginLeft: '8px',
                              flexShrink: 0,
                            }}
                          >
                            <Check size={16} strokeWidth={2} aria-hidden="true"/>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    padding: '7px 12px',
                    backgroundColor: 'var(--surface-subtle)',
                    borderTop: '1px solid var(--neutral-1)',
                    fontSize: '11px',
                    color: 'var(--muted)',
                  }}
                >
                  <span>Preference auto-saved</span>
                </div>
              </div>,
              window.document.body
            )}
        </div>
      </div>

      {/* Right: Search Highlights & Export Markup */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
        <button
          type="button"
          className="btn-press btn-eye-toggle"
          onClick={toggleHighlights}
          style={{
            height: '28px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '0 7px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            backgroundColor: showHighlights ? 'var(--danger-surface)' : 'var(--canvas)',
            border: showHighlights ? '1px solid var(--danger-border)' : '1px solid var(--neutral-1)',
            color: showHighlights ? 'var(--primary)' : 'var(--muted)',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
          }}
          onMouseLeave={(e) => {
            if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--canvas)';
          }}
          title={showHighlights ? 'Highlight Boxes Visible: Click to hide (Hotkey: H)' : 'Highlight Boxes Hidden: Click to reveal (Hotkey: H)'}
        >
          {showHighlights ? (
            <Eye key="eye-on" size={13} className="motion-eye-blink" aria-hidden="true"/>
          ) : (
            <EyeOff key="eye-off" size={13} className="motion-eye-blink" aria-hidden="true"/>
          )}
          <span>Highlights</span>
          {pageHitsCount > 0 && (
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '11px',
                fontWeight: 600,
                opacity: 0.9,
              }}
            >
              <RollingNumber value={pageHitsCount} ariaLive="off" />
            </span>
          )}
        </button>

        <button
          type="button"
          className="btn-press btn-export-cycle"
          onClick={() => {
            if (exportMarkupStyle === 'CALLOUT_BOX') setExportMarkupStyle('HIGHLIGHT');
            else if (exportMarkupStyle === 'HIGHLIGHT') setExportMarkupStyle('NONE');
            else setExportMarkupStyle('CALLOUT_BOX');
          }}
          style={{
            height: '28px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '0 7px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '11px',
            fontWeight: 600,
            cursor: 'pointer',
            backgroundColor:
              exportMarkupStyle === 'CALLOUT_BOX'
                ? 'var(--danger-surface)'
                : exportMarkupStyle === 'HIGHLIGHT'
                  ? '#FFFBEB'
                  : 'var(--canvas)',
            border:
              exportMarkupStyle === 'CALLOUT_BOX'
                ? '1px solid var(--danger-border)'
                : exportMarkupStyle === 'HIGHLIGHT'
                  ? '1px solid #FCD34D'
                  : '1px solid var(--neutral-1)',
            color:
              exportMarkupStyle === 'CALLOUT_BOX'
                ? 'var(--primary)'
                : exportMarkupStyle === 'HIGHLIGHT'
                  ? '#B45309'
                  : 'var(--muted)',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            if (exportMarkupStyle === 'NONE') e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
          }}
          onMouseLeave={(e) => {
            if (exportMarkupStyle === 'NONE') e.currentTarget.style.backgroundColor = 'var(--canvas)';
          }}
          title="Click to cycle export markup format: CAD Box → Highlight → Clean (None)"
        >
          <span
            key={exportMarkupStyle}
            className="motion-chip-swap"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}
          >
            {exportMarkupStyle === 'CALLOUT_BOX' ? (
              <Square size={12} strokeWidth={2.2} aria-hidden="true"/>
            ) : exportMarkupStyle === 'HIGHLIGHT' ? (
              <Highlighter size={12} strokeWidth={2.2} aria-hidden="true"/>
            ) : (
              <Square size={12} strokeWidth={1.5} color="var(--muted)" aria-hidden="true"/>
            )}
            <span>
              Markup:{' '}
              {exportMarkupStyle === 'CALLOUT_BOX'
                ? 'CAD Box'
                : exportMarkupStyle === 'HIGHLIGHT'
                  ? 'Highlight'
                  : 'Clean'}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={`btn-press btn-focus-toggle ${allSidePanesCollapsed ? 'btn-focus-toggle--collapse' : 'btn-focus-toggle--expand'}`}
          onClick={toggleAllSidePanes}
          style={{
            height: '28px',
            width: '28px',
            padding: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'var(--radius-sm)',
            cursor: 'pointer',
            backgroundColor: allSidePanesCollapsed ? 'rgba(229, 50, 45, 0.08)' : 'var(--canvas)',
            border: allSidePanesCollapsed
              ? '1px solid var(--danger-border)'
              : '1px solid var(--neutral-1)',
            color: allSidePanesCollapsed ? 'var(--primary)' : 'var(--muted)',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            if (!allSidePanesCollapsed) {
              e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
              e.currentTarget.style.color = 'var(--ink)';
            }
          }}
          onMouseLeave={(e) => {
            if (!allSidePanesCollapsed) {
              e.currentTarget.style.backgroundColor = 'var(--canvas)';
              e.currentTarget.style.color = 'var(--muted)';
            }
          }}
          title={allSidePanesCollapsed ? 'Restore side panes' : 'Focus Mode: collapse all side panes'}
          aria-label={allSidePanesCollapsed ? 'Restore side panes' : 'Collapse all side panes'}
        >
          {allSidePanesCollapsed ? (
            <Minimize2 key="focus-min" size={13} className="motion-icon-pop" />
          ) : (
            <Maximize2 key="focus-max" size={13} className="motion-icon-pop" />
          )}
        </button>
      </div>
    </div>
  );
};
