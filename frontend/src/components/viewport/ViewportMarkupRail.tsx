'use client';

import React, { useRef } from 'react';
import {
  Eye,
  EyeOff,
  Hand,
  Highlighter,
  Layers,
  MousePointer,
  Square,
  Trash2,
} from 'lucide-react';
import type { ManualAnnotation } from '../../types';
import { RollingNumber } from '../RollingNumber';
import { SlidingPill } from '../SlidingIndicator';

const COLOR_PRESETS = [
  { color: '#DC2626', title: 'CAD Callout (Safety Red)' },
  { color: '#F59E0B', title: 'Attention / Review (Amber)' },
  { color: '#2563EB', title: 'Engineering Note (Cobalt Blue)' },
  { color: '#10B981', title: 'Verified / As-Built (Emerald Green)' },
];

interface ViewportMarkupRailProps {
  canvasTool: 'select' | 'pan' | 'box';
  setCanvasTool: (tool: 'select' | 'pan' | 'box') => void;
  activeAnnotationColor: string;
  setActiveAnnotationColor: (color: string) => void;
  activeAnnotationStyle: 'BOX' | 'HIGHLIGHT';
  setActiveAnnotationStyle: (style: 'BOX' | 'HIGHLIGHT') => void;
  pageAnnotationsCount: number;
  activePageNumber: number;
  showManualMarkups: boolean;
  toggleManualMarkups: () => void;
  selectedAnnotation: ManualAnnotation | undefined;
  deleteManualAnnotation: (id: string) => void;
  clearManualAnnotations: (pageNumber: number) => void;
}

export const ViewportMarkupRail: React.FC<ViewportMarkupRailProps> = ({
  canvasTool,
  setCanvasTool,
  activeAnnotationColor,
  setActiveAnnotationColor,
  activeAnnotationStyle,
  setActiveAnnotationStyle,
  pageAnnotationsCount,
  activePageNumber,
  showManualMarkups,
  toggleManualMarkups,
  selectedAnnotation,
  deleteManualAnnotation,
  clearManualAnnotations,
}) => {
  const canvasToolGroupRef = useRef<HTMLDivElement>(null);
  const annotStyleGroupRef = useRef<HTMLDivElement>(null);

  return (
    <aside
      style={{
        width: '44px',
        borderLeft: '1px solid var(--neutral-1)',
        backgroundColor: 'var(--surface-alt)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: '6px',
        padding: '8px 0',
        boxSizing: 'border-box',
        zIndex: 15,
        flexShrink: 0,
        userSelect: 'none',
        overflowY: 'auto',
      }}
    >
      {/* Top Section: Mode Selection, Colors, and Style */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', gap: '6px' }}>
        {/* Tool Group 1: Navigation & Markup Mode (Select, Pan, Markup Box) */}
        <div
          ref={canvasToolGroupRef}
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            backgroundColor: 'var(--canvas)',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--neutral-1)',
            padding: '2px',
            gap: '2px',
            boxSizing: 'border-box',
          }}
        >
          <SlidingPill
            containerRef={canvasToolGroupRef}
            activeKey={canvasTool}
            variant="fast"
            borderRadius="var(--radius-xs)"
            style={{
              backgroundColor: canvasTool === 'box' ? 'var(--danger-surface)' : 'var(--surface-alt)',
              borderColor: canvasTool === 'box' ? 'var(--danger-border)' : 'var(--neutral-1)',
            }}
          />
          <button
            type="button"
            data-sliding-active={canvasTool === 'select' ? 'true' : undefined}
            className="btn-instant"
            onClick={() => setCanvasTool('select')}
            style={{
              position: 'relative',
              zIndex: 1,
              width: '26px',
              height: '26px',
              borderRadius: 'var(--radius-xs)',
              background: 'transparent',
              border: '1px solid transparent',
              color: canvasTool === 'select' ? 'var(--primary)' : 'var(--muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
            }}
            title="Pointer / Select text tool"
          >
            <MousePointer size={14} />
          </button>

          <button
            type="button"
            data-sliding-active={canvasTool === 'pan' ? 'true' : undefined}
            className="btn-instant"
            onClick={() => setCanvasTool('pan')}
            style={{
              position: 'relative',
              zIndex: 1,
              width: '26px',
              height: '26px',
              borderRadius: 'var(--radius-xs)',
              background: 'transparent',
              border: '1px solid transparent',
              color: canvasTool === 'pan' ? 'var(--primary)' : 'var(--muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
            }}
            title="Pan hand tool"
          >
            <Hand size={14} />
          </button>

          <button
            type="button"
            data-sliding-active={canvasTool === 'box' ? 'true' : undefined}
            className="btn-instant"
            onClick={() => setCanvasTool('box')}
            style={{
              position: 'relative',
              zIndex: 1,
              width: '26px',
              height: '26px',
              borderRadius: 'var(--radius-xs)',
              background: 'transparent',
              border: '1px solid transparent',
              color: canvasTool === 'box' ? 'var(--primary)' : 'var(--muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
            }}
            title="Draw Manual CAD Markup Box (B) - Click & drag on drawing"
          >
            <Square size={14} />
          </button>
        </div>

        <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

        {/* Tool Group 2: Color Palette Presets */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px' }}>
          {COLOR_PRESETS.map((preset) => {
            const isSelected = activeAnnotationColor === preset.color;
            return (
              <button
                key={preset.color}
                type="button"
                className="btn-press"
                onClick={() => setActiveAnnotationColor(preset.color)}
                style={{
                  width: '18px',
                  height: '18px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: preset.color,
                  border: isSelected ? '2px solid var(--surface)' : '1px solid rgba(0,0,0,0.15)',
                  outline: isSelected ? `2px solid ${preset.color}` : 'none',
                  scale: isSelected ? '1.12' : '1',
                  cursor: 'pointer',
                  padding: 0,
                  flexShrink: 0,
                }}
                title={preset.title}
              />
            );
          })}
        </div>

        <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

        {/* Tool Group 3: Markup Style (Box vs Highlight) */}
        <div
          ref={annotStyleGroupRef}
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            backgroundColor: 'var(--canvas)',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--neutral-1)',
            padding: '2px',
            gap: '2px',
            boxSizing: 'border-box',
          }}
        >
          <SlidingPill
            containerRef={annotStyleGroupRef}
            activeKey={activeAnnotationStyle}
            borderRadius="var(--radius-xs)"
          />
          <button
            type="button"
            data-sliding-active={activeAnnotationStyle === 'BOX' ? 'true' : undefined}
            className="btn-press-soft"
            onClick={() => setActiveAnnotationStyle('BOX')}
            style={{
              position: 'relative',
              zIndex: 1,
              width: '26px',
              height: '26px',
              borderRadius: 'var(--radius-xs)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: '1px solid transparent',
              color: activeAnnotationStyle === 'BOX' ? 'var(--ink)' : 'var(--muted)',
              cursor: 'pointer',
              padding: 0,
            }}
            title="Box Border style"
          >
            <Square size={16} aria-hidden="true"/>
          </button>
          <button
            type="button"
            data-sliding-active={activeAnnotationStyle === 'HIGHLIGHT' ? 'true' : undefined}
            className="btn-press-soft"
            onClick={() => setActiveAnnotationStyle('HIGHLIGHT')}
            style={{
              position: 'relative',
              zIndex: 1,
              width: '26px',
              height: '26px',
              borderRadius: 'var(--radius-xs)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: '1px solid transparent',
              color: activeAnnotationStyle === 'HIGHLIGHT' ? 'var(--status-warning)' : 'var(--muted)',
              cursor: 'pointer',
              padding: 0,
            }}
            title="Translucent Vector Highlight style"
          >
            <Highlighter size={13} />
          </button>
        </div>
      </div>

      <div style={{ width: '22px', height: '1px', backgroundColor: 'var(--neutral-1)', margin: '2px 0' }} />

      {/* Bottom Section: Layer Status, Visibility & Deletion */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: '100%', gap: '6px' }}>
        <div
          style={{
            position: 'relative',
            width: '28px',
            height: '28px',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pageAnnotationsCount > 0 ? '#FEF2F2' : 'var(--canvas)',
            border: pageAnnotationsCount > 0 ? '1px solid rgba(229, 50, 45, 0.35)' : '1px solid var(--neutral-1)',
            color: pageAnnotationsCount > 0 ? 'var(--primary)' : 'var(--muted)',
            cursor: 'default',
          }}
          title={`${pageAnnotationsCount} manual markup(s) on Page ${activePageNumber}`}
        >
          <Layers size={14} />
          {pageAnnotationsCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: '-4px',
                right: '-4px',
                backgroundColor: 'var(--primary)',
                color: 'var(--on-primary)',
                borderRadius: 'var(--radius-full)',
                fontSize: '11px',
                fontWeight: 600,
                fontFamily: 'var(--font-mono)',
                minWidth: '16px',
                height: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 4px',
                lineHeight: 1,
              }}
            >
              <RollingNumber value={pageAnnotationsCount} ariaLive="polite" />
            </span>
          )}
        </div>

        <button
          type="button"
          className="btn-press"
          onClick={toggleManualMarkups}
          style={{
            width: '28px',
            height: '28px',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: showManualMarkups ? 'var(--canvas)' : 'var(--danger-surface)',
            border: showManualMarkups ? '1px solid var(--neutral-1)' : '1px solid var(--danger-border)',
            color: showManualMarkups ? 'var(--body)' : 'var(--primary)',
            cursor: 'pointer',
            padding: 0,
          }}
          title={showManualMarkups ? 'Manual Markups Visible (Click to hide)' : 'Manual Markups Hidden (Click to show)'}
        >
          {showManualMarkups ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>

        {selectedAnnotation ? (
          <button
            type="button"
            className="btn-press btn-danger-icon"
            onClick={() => deleteManualAnnotation(selectedAnnotation.id)}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--danger-surface)',
              border: '1px solid var(--danger-border)',
              color: 'var(--primary)',
              cursor: 'pointer',
              padding: 0,
            }}
            title="Delete Selected Markup (Delete / Backspace)"
          >
            <Trash2 size={14} />
          </button>
        ) : pageAnnotationsCount > 0 ? (
          <button
            type="button"
            className="btn-press btn-danger-icon"
            onClick={() => clearManualAnnotations(activePageNumber)}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              color: 'var(--muted)',
              cursor: 'pointer',
              padding: 0,
            }}
            title={`Clear all ${pageAnnotationsCount} manual markup(s) on Page ${activePageNumber}`}
          >
            <Trash2 size={13} />
          </button>
        ) : null}
      </div>
    </aside>
  );
};
