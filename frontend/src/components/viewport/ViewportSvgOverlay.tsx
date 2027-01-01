'use client';

import React from 'react';
import { sameDocId } from '../../store/workstationHelpers';
import type {
  AttachedMarkupRecord,
  ManualAnnotation,
  PageWord,
  SearchHit,
} from '../../types';
import {
  getTierColor,
  type DrawingBox,
  type ExportMarkupStyle,
  type ResizingState,
} from './hitHelpers';
import { wordToSvgRect } from './textSelectHelpers';

const RESIZE_HANDLES: Array<{
  handle: 'nw' | 'ne' | 'se' | 'sw';
  cursor: string;
  getPos: (x: number, y: number, w: number, h: number) => { cx: number; cy: number };
}> = [
  { handle: 'nw', cursor: 'nwse-resize', getPos: (x, y) => ({ cx: x - 5, cy: y - 5 }) },
  { handle: 'ne', cursor: 'nesw-resize', getPos: (x, y, w) => ({ cx: x + w - 5, cy: y - 5 }) },
  { handle: 'se', cursor: 'nwse-resize', getPos: (x, y, w, h) => ({ cx: x + w - 5, cy: y + h - 5 }) },
  { handle: 'sw', cursor: 'nesw-resize', getPos: (x, y, _w, h) => ({ cx: x - 5, cy: y + h - 5 }) },
];

interface ViewportSvgOverlayProps {
  svgRef: React.RefObject<SVGSVGElement | null>;
  previewUrl: string;
  thumbnailUrl?: string;
  imageLoaded?: boolean;
  pageWidthPoints: number;
  pageHeightPoints: number;
  activePageNumber: number;
  documentId: string;
  onImageLoad?: () => void;
  showHighlights: boolean;
  pageHits: SearchHit[];
  allSearchHits: SearchHit[];
  activeHitIndex: number;
  hoveredGlobalHitIdx: number | null;
  setActiveHit: (idx: number) => void;
  setHoveredGlobalHitIdx: (idx: number | null) => void;
  excludedHitIndicesForExport: number[];
  toggleHitExclusionForExport: (idx: number) => void;
  exportMarkupStyle: ExportMarkupStyle;
  attachedMarkups: AttachedMarkupRecord[];
  showManualMarkups: boolean;
  pageManualAnnotations: ManualAnnotation[];
  selectedAnnotationId: string | null;
  setSelectedAnnotationId: (id: string | null) => void;
  canvasTool: 'select' | 'pan' | 'box';
  getSvgCoordinates: (clientX: number, clientY: number) => { x: number; y: number } | null;
  setResizingState: (state: ResizingState | null) => void;
  deleteManualAnnotation: (id: string) => void;
  drawingBox: DrawingBox | null;
  activeAnnotationColor: string;
  activeAnnotationStyle: 'BOX' | 'HIGHLIGHT';
  selectedWords?: PageWord[];
}

const ViewportSvgOverlayInner: React.FC<ViewportSvgOverlayProps> = ({
  svgRef,
  previewUrl,
  thumbnailUrl,
  imageLoaded = true,
  pageWidthPoints,
  pageHeightPoints,
  activePageNumber,
  documentId,
  onImageLoad,
  showHighlights,
  pageHits,
  allSearchHits,
  activeHitIndex,
  hoveredGlobalHitIdx,
  setActiveHit,
  setHoveredGlobalHitIdx,
  excludedHitIndicesForExport,
  toggleHitExclusionForExport,
  exportMarkupStyle,
  attachedMarkups,
  showManualMarkups,
  pageManualAnnotations,
  selectedAnnotationId,
  setSelectedAnnotationId,
  canvasTool,
  getSvgCoordinates,
  setResizingState,
  deleteManualAnnotation,
  drawingBox,
  activeAnnotationColor,
  activeAnnotationStyle,
  selectedWords = [],
}) => {
  return (
    <svg
      ref={svgRef}
      width="100%"
      height="100%"
      viewBox={`0 0 ${pageWidthPoints} ${pageHeightPoints}`}
      style={{ display: 'block' }}
    >
      {thumbnailUrl && !imageLoaded && (
        <image
          href={thumbnailUrl}
          x="0"
          y="0"
          width={pageWidthPoints}
          height={pageHeightPoints}
          preserveAspectRatio="none"
          style={{ pointerEvents: 'none' }}
        />
      )}
      {previewUrl && (
        <image
          href={previewUrl}
          x="0"
          y="0"
          width={pageWidthPoints}
          height={pageHeightPoints}
          preserveAspectRatio="none"
          style={{ opacity: imageLoaded ? 1 : 0 }}
          onLoad={onImageLoad}
        />
      )}

      {/* Pass 0.5: Active Text Selection Highlight (Pointer/Select Tool) */}
      {selectedWords.length > 0 && (
        <g pointerEvents="none" data-testid="text-selection-layer">
          {selectedWords.map((word) => {
            const r = wordToSvgRect(word, pageHeightPoints);
            return (
              <rect
                key={`sel-word-${word.id}`}
                x={r.x - 0.5}
                y={r.y - 0.5}
                width={r.width + 1}
                height={r.height + 1}
                rx="1"
                fill="var(--primary)"
                fillOpacity="0.28"
                stroke="var(--primary)"
                strokeOpacity="0.45"
                strokeWidth="0.5"
                style={{ mixBlendMode: 'multiply' }}
              />
            );
          })}
        </g>
      )}

      {/* Pass 1: Render crisp, high-readability highlight & CAD bounding boxes */}
      {showHighlights &&
        pageHits.map((hit, idx) => {
          const svgX = hit.bbox.x;
          const svgY = pageHeightPoints - (hit.bbox.y + hit.bbox.height);
          const color = getTierColor(hit.match_tier);
          const globalIdx = allSearchHits.indexOf(hit);
          const isTargetHit = globalIdx >= 0 && activeHitIndex === globalIdx;
          const isHovered = globalIdx >= 0 && hoveredGlobalHitIdx === globalIdx;
          const isExcluded = globalIdx >= 0 && excludedHitIndicesForExport.includes(globalIdx);
          const isMarkupActive = exportMarkupStyle !== 'NONE' && !isExcluded;

          return (
            <g
              key={`box-${idx}`}
              id={isTargetHit ? 'active-search-hit' : undefined}
              data-hit-idx={globalIdx >= 0 ? globalIdx : undefined}
              transform={`translate(${svgX}, ${svgY})`}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                if (globalIdx >= 0) setActiveHit(globalIdx);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (globalIdx >= 0) toggleHitExclusionForExport(globalIdx);
              }}
              onMouseEnter={() => {
                if (globalIdx >= 0) setHoveredGlobalHitIdx(globalIdx);
              }}
              onMouseLeave={() => {
                setHoveredGlobalHitIdx(null);
              }}
            >
              {isTargetHit && (
                <rect
                  key={`halo-${globalIdx}-${activePageNumber}`}
                  className="hit-focus-halo"
                  x="-1.5"
                  y="-1.5"
                  width={hit.bbox.width + 3}
                  height={hit.bbox.height + 3}
                  rx="2"
                  fill="none"
                  stroke={isMarkupActive ? activeAnnotationColor : color}
                  strokeOpacity="0.22"
                  strokeWidth="5"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}

              {exportMarkupStyle === 'CALLOUT_BOX' ? (
                <rect
                  x="-1.5"
                  y="-1.5"
                  width={hit.bbox.width + 3}
                  height={hit.bbox.height + 3}
                  rx="1.5"
                  fill="none"
                  stroke={isMarkupActive ? activeAnnotationColor : color}
                  strokeOpacity={isMarkupActive ? 1 : isTargetHit ? 0.85 : isHovered ? 0.65 : 0.45}
                  strokeWidth={
                    isMarkupActive
                      ? isTargetHit
                        ? 2
                        : isHovered
                          ? 1.75
                          : 1.5
                      : isTargetHit
                        ? 1.5
                        : 1
                  }
                  vectorEffect="non-scaling-stroke"
                  className={isTargetHit ? 'pulsing-box hit-focus-box' : undefined}
                  style={
                    {
                      '--pulse-color': isMarkupActive ? activeAnnotationColor : color,
                    } as React.CSSProperties
                  }
                />
              ) : (
                <rect
                  x="-1.5"
                  y="-1.5"
                  width={hit.bbox.width + 3}
                  height={hit.bbox.height + 3}
                  rx="1.5"
                  fill="none"
                  stroke={isMarkupActive ? activeAnnotationColor : color}
                  strokeOpacity={isMarkupActive ? 1 : isTargetHit ? 0.8 : isHovered ? 0.6 : 0.4}
                  strokeWidth={isTargetHit ? 1.75 : isHovered ? 1.5 : 1.1}
                  strokeDasharray={hit.match_tier === 'OCR_CONFUSION' ? '4,2' : 'none'}
                  vectorEffect="non-scaling-stroke"
                  className={isTargetHit ? 'pulsing-box hit-focus-box' : undefined}
                  style={
                    {
                      '--pulse-color': isMarkupActive ? activeAnnotationColor : color,
                    } as React.CSSProperties
                  }
                />
              )}

              <rect
                x="0"
                y="0"
                width={hit.bbox.width}
                height={hit.bbox.height}
                fill={isMarkupActive ? activeAnnotationColor : color}
                fillOpacity={
                  isExcluded
                    ? isTargetHit
                      ? '0.20'
                      : isHovered
                        ? '0.16'
                        : '0.10'
                    : exportMarkupStyle === 'HIGHLIGHT'
                      ? isTargetHit
                        ? '0.38'
                        : isHovered
                          ? '0.30'
                          : '0.22'
                      : isTargetHit
                        ? '0.32'
                        : isHovered
                          ? '0.24'
                          : '0.16'
                }
                rx="1"
                style={{ mixBlendMode: 'multiply' }}
              />
            </g>
          );
        })}

      {/* Pass 2.5: Durable Attached Markups (persist across search clears & file switches) */}
      {showHighlights &&
        attachedMarkups
          .filter((m) => {
            if (!sameDocId(m.documentId, documentId)) return false;
            if (m.pageNumber !== activePageNumber) return false;
            const alreadyDrawn = pageHits.some(
              (h) =>
                Math.abs(h.bbox.x - m.bbox.x) < 0.2 &&
                Math.abs(h.bbox.y - m.bbox.y) < 0.2 &&
                Math.abs(h.bbox.width - m.bbox.width) < 0.2 &&
                Math.abs(h.bbox.height - m.bbox.height) < 0.2
            );
            return !alreadyDrawn;
          })
          .map((m) => {
            const svgX = m.bbox.x;
            const svgY = pageHeightPoints - (m.bbox.y + m.bbox.height);
            const isCad = m.style === 'CALLOUT_BOX';
            const attachedColor = m.hit.color || activeAnnotationColor;
            return (
              <g
                key={`attached-${m.id}`}
                transform={`translate(${svgX}, ${svgY})`}
                style={{ pointerEvents: 'none' }}
              >
                <rect
                  x="-1.5"
                  y="-1.5"
                  width={m.bbox.width + 3}
                  height={m.bbox.height + 3}
                  rx="1.5"
                  fill="none"
                  stroke={attachedColor}
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <rect
                  x="0"
                  y="0"
                  width={m.bbox.width}
                  height={m.bbox.height}
                  fill={attachedColor}
                  fillOpacity={isCad ? '0.16' : '0.24'}
                  rx="1"
                  style={{ mixBlendMode: 'multiply' }}
                />
              </g>
            );
          })}

      {/* Pass 3: Manual User Vector Annotations (Independent of Search Hits) */}
      {showManualMarkups &&
        pageManualAnnotations.map((annot) => {
          const svgX = annot.bbox.x;
          const svgY = pageHeightPoints - (annot.bbox.y + annot.bbox.height);
          const svgW = annot.bbox.width;
          const svgH = annot.bbox.height;
          const isSelectedAnnot = selectedAnnotationId === annot.id;
          const isHighlight = annot.style === 'HIGHLIGHT';
          const color = annot.color || '#DC2626';

          return (
            <g
              key={annot.id}
              style={{ cursor: canvasTool === 'select' ? 'move' : 'pointer' }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedAnnotationId(annot.id);
              }}
              onMouseDown={(e) => {
                if (canvasTool === 'select' && e.button === 0) {
                  e.stopPropagation();
                  e.preventDefault();
                  setSelectedAnnotationId(annot.id);
                  const pt = getSvgCoordinates(e.clientX, e.clientY);
                  if (pt) {
                    setResizingState({
                      annotationId: annot.id,
                      handle: 'move',
                      startMouseX: pt.x,
                      startMouseY: pt.y,
                      initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                    });
                  }
                }
              }}
            >
              <rect
                x={svgX}
                y={svgY}
                width={svgW}
                height={svgH}
                rx="2"
                fill={color}
                fillOpacity={isHighlight ? 0.35 : 0.08}
                stroke={color}
                strokeWidth={isSelectedAnnot ? 2.5 : isHighlight ? 1 : 2}
                style={{ mixBlendMode: isHighlight ? 'multiply' : 'normal' }}
              />

              {isSelectedAnnot && canvasTool === 'select' && (
                <g>
                  <rect
                    x={svgX - 2}
                    y={svgY - 2}
                    width={svgW + 4}
                    height={svgH + 4}
                    rx="3"
                    fill="none"
                    stroke="var(--ink)"
                    strokeWidth="1"
                    strokeDasharray="3,3"
                    pointerEvents="none"
                  />

                  {RESIZE_HANDLES.map(({ handle, cursor, getPos }) => {
                    const { cx, cy } = getPos(svgX, svgY, svgW, svgH);
                    return (
                      <rect
                        key={handle}
                        x={cx}
                        y={cy}
                        width={10}
                        height={10}
                        rx="2"
                        fill="#FFFFFF"
                        stroke={color}
                        strokeWidth="2"
                        style={{ cursor }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          const pt = getSvgCoordinates(e.clientX, e.clientY);
                          if (pt) {
                            setResizingState({
                              annotationId: annot.id,
                              handle,
                              startMouseX: pt.x,
                              startMouseY: pt.y,
                              initialSvgBbox: { x: svgX, y: svgY, width: svgW, height: svgH },
                            });
                          }
                        }}
                      />
                    );
                  })}

                  <g transform={`translate(${svgX}, ${svgY + svgH + 24})`}>
                    <rect
                      x="0"
                      y="-16"
                      width="112"
                      height="18"
                      rx="4"
                      fill="var(--ink)"
                      stroke={color}
                      strokeWidth="1"
                      filter="drop-shadow(0 2px 4px rgba(0,0,0,0.25))"
                    />
                    <text
                      x="8"
                      y="-4"
                      fill="#FFFFFF"
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="var(--font-mono)"
                    >
                      {isHighlight ? 'HIGHLIGHT' : 'MARKUP BOX'}
                    </text>
                    <text
                      x="94"
                      y="-4"
                      fill="#F87171"
                      fontSize="11"
                      fontWeight="600"
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteManualAnnotation(annot.id);
                      }}
                    >
                      ×
                    </text>
                  </g>
                </g>
              )}
            </g>
          );
        })}

      {/* Live Drawing Rubberband Box Preview */}
      {drawingBox &&
        (() => {
          const minX = Math.min(drawingBox.startX, drawingBox.currentX);
          const minY = Math.min(drawingBox.startY, drawingBox.currentY);
          const w = Math.abs(drawingBox.currentX - drawingBox.startX);
          const h = Math.abs(drawingBox.currentY - drawingBox.startY);
          return (
            <rect
              x={minX}
              y={minY}
              width={w}
              height={h}
              rx="2"
              fill={activeAnnotationColor}
              fillOpacity={activeAnnotationStyle === 'HIGHLIGHT' ? 0.35 : 0.12}
              stroke={activeAnnotationColor}
              strokeWidth="2"
              strokeDasharray="4,3"
              pointerEvents="none"
            />
          );
        })()}
    </svg>
  );
};

export const ViewportSvgOverlay = React.memo(ViewportSvgOverlayInner);
