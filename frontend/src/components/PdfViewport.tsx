'use client';

import React, { useRef, useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize2,
  CheckSquare,
  Square,
  Crosshair,
  Layers,
} from 'lucide-react';
import { MatchTier } from '../types';

export const PdfViewport: React.FC = () => {
  const {
    document,
    activePageNumber,
    zoom,
    setZoom,
    rotation,
    rotateClockwise,
    searchResponse,
    activeHitIndex,
    selectedPages,
    togglePageSelection,
  } = useWorkstationStore();

  const containerRef = useRef<HTMLDivElement>(null);

  // Active page metadata
  const currentPage = document.pages.find((p) => p.page_number === activePageNumber) || {
    page_number: activePageNumber,
    width_points: 612,
    height_points: 792,
    route: 'NATIVE_DIGITAL',
  };

  // Find hits on this active page
  const pageHits = searchResponse.hits.filter((h) => h.page_number === activePageNumber);
  const activeHit = searchResponse.hits[activeHitIndex];
  const isSelected = selectedPages.includes(activePageNumber);

  // Canvas scale factor based on zoom
  const scale = zoom / 100;
  const canvasWidth = currentPage.width_points * scale;
  const canvasHeight = currentPage.height_points * scale;

  const getTierColor = (tier: MatchTier): string => {
    switch (tier) {
      case 'EXACT_NATIVE':
        return 'var(--tier-1-native)';
      case 'EXACT_OCR':
        return 'var(--tier-2-ocr)';
      case 'NORMALIZED_VARIANT':
        return 'var(--tier-3-norm)';
      case 'OCR_CONFUSION':
        return 'var(--tier-4-conf)';
      case 'FUZZY_CANDIDATE':
        return 'var(--tier-5-fuzzy)';
      default:
        return 'var(--tier-1-native)';
    }
  };

  return (
    <main
      style={{
        flex: 1,
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: '#05070c',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Floating Viewport Controls Header */}
      <div
        style={{
          height: '42px',
          borderBottom: '1px solid var(--border-hairline)',
          backgroundColor: 'rgba(13, 18, 31, 0.95)',
          backdropFilter: 'blur(10px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 16px',
          zIndex: 10,
        }}
      >
        {/* Left: Active Page Navigation Info */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button
            type="button"
            onClick={() => togglePageSelection(activePageNumber)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 8px',
              borderRadius: '4px',
              background: isSelected ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-surface)',
              border: isSelected
                ? '1px solid rgba(16, 185, 129, 0.4)'
                : '1px solid var(--border-subtle)',
              color: isSelected ? 'var(--tier-1-native)' : 'var(--text-secondary)',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
            {isSelected ? 'Page Selected in Work Pack' : 'Select for Work Pack [Space]'}
          </button>

          <span style={{ fontSize: '12px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}>
            Viewing: Sheet {activePageNumber} of {document.total_pages}
          </span>
        </div>

        {/* Center: Zoom and Coordinate Tools */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(50, z - 25))}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '4px 8px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
            }}
            title="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>

          <span
            className="font-mono"
            style={{
              fontSize: '12px',
              fontWeight: 600,
              minWidth: '45px',
              textAlign: 'center',
              color: 'var(--text-primary)',
            }}
          >
            {zoom}%
          </span>

          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(300, z + 25))}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '4px 8px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
            }}
            title="Zoom In"
          >
            <ZoomIn size={14} />
          </button>

          <button
            type="button"
            onClick={() => setZoom(100)}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '4px 8px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              fontWeight: 500,
            }}
            title="Reset Zoom to 100%"
          >
            <Maximize2 size={12} />
            100%
          </button>

          <div style={{ width: '1px', height: '16px', backgroundColor: 'var(--border-subtle)', margin: '0 4px' }} />

          <button
            type="button"
            onClick={rotateClockwise}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '4px 8px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              fontWeight: 500,
            }}
            title="Rotate Clockwise"
          >
            <RotateCw size={12} />
            {rotation}°
          </button>
        </div>

        {/* Right: Hit Indicator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {pageHits.length > 0 ? (
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: '#38bdf8',
                backgroundColor: 'rgba(56, 189, 248, 0.12)',
                padding: '3px 8px',
                borderRadius: '4px',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Crosshair size={12} />
              {pageHits.length} Tag Target{pageHits.length > 1 ? 's' : ''} on Page
            </span>
          ) : (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>0 Hits on this Sheet</span>
          )}
        </div>
      </div>

      {/* Main High-DPI Canvas Viewport & Coordinate Overlay */}
      <div
        ref={containerRef}
        style={{
          flex: 1,
          overflow: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px',
        }}
      >
        <div
          style={{
            width: `${canvasWidth}px`,
            height: `${canvasHeight}px`,
            backgroundColor: '#0c101d',
            borderRadius: '4px',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.7)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            position: 'relative',
            transform: `rotate(${rotation}deg)`,
            transformOrigin: 'center center',
            transition: 'transform 0.2s ease, width 0.1s ease, height 0.1s ease',
            overflow: 'hidden',
          }}
        >
          {/* Engineering Drawing Schematic Vector Canvas */}
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${currentPage.width_points} ${currentPage.height_points}`}
            style={{ display: 'block' }}
          >
            {/* Grid Pattern */}
            <defs>
              <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255, 255, 255, 0.03)" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />

            {/* Drawing Outer Border */}
            <rect
              x="20"
              y="20"
              width={currentPage.width_points - 40}
              height={currentPage.height_points - 40}
              fill="none"
              stroke="#334155"
              strokeWidth="2"
            />

            {/* Title Block at bottom right */}
            <g transform={`translate(${currentPage.width_points - 280}, ${currentPage.height_points - 100})`}>
              <rect width="250" height="70" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
              <text x="15" y="25" fill="#f8fafc" fontSize="11" fontWeight="700" fontFamily="sans-serif">
                PROJECT: OFFSHORE FACILITY 4B
              </text>
              <text x="15" y="45" fill="#94a3b8" fontSize="9" fontFamily="monospace">
                DWG NO: PID-HPU-04-B-REV3 | SH {activePageNumber}
              </text>
              <text x="15" y="60" fill="#64748b" fontSize="8" fontFamily="sans-serif">
                STREAM PRESERVED (PYMUPDF/QPDF VERIFIED)
              </text>
            </g>

            {/* Simulated Piping Line Run */}
            <g stroke="#475569" strokeWidth="2" fill="none">
              <path d="M 60 180 L 450 180 L 450 480 L 550 480" />
              <path d="M 120 180 L 120 320 L 380 320" />
            </g>

            {/* Instrument Line & Suction Transmitter Callout */}
            <g transform="translate(140, 200)">
              {/* Transmitter Circle */}
              <circle cx="60" cy="50" r="24" fill="#0f172a" stroke="#0284c7" strokeWidth="1.5" />
              <line x1="36" y1="50" x2="84" y2="50" stroke="#0284c7" strokeWidth="1" />
              <text x="60" y="44" fill="#38bdf8" fontSize="9" fontWeight="700" textAnchor="middle" fontFamily="monospace">
                PT
              </text>
              <text x="60" y="62" fill="#38bdf8" fontSize="8" fontWeight="600" textAnchor="middle" fontFamily="monospace">
                001A
              </text>

              {/* Connecting Lead Line */}
              <line x1="60" y1="26" x2="60" y2="-20" stroke="#0284c7" strokeWidth="1" strokeDasharray="3,3" />
            </g>

            {/* Suction Line Annotation */}
            <text x="130" y="172" fill="#94a3b8" fontSize="9" fontFamily="monospace" fontWeight="600">
              LINE: 10"-C30-PT-001A-CS (SUCTION 300#)
            </text>

            <text x="140" y="312" fill="#64748b" fontSize="8" fontFamily="monospace">
              BYPASS LINE: 6"-C30-10-FV-102B-SS
            </text>

            {/* Pulsing SVG Coordinate Highlights for Detected Hits */}
            {pageHits.map((hit, idx) => {
              // Convert canonical PDF bottom-left origin to SVG top-left origin:
              // svg_y = page_height - (bbox.y + bbox.height)
              const svgX = hit.bbox.x;
              const svgY = currentPage.height_points - (hit.bbox.y + hit.bbox.height);
              const color = getTierColor(hit.match_tier);
              const isTargetHit = activeHit && activeHit.matched_text === hit.matched_text;

              return (
                <g key={idx} transform={`translate(${svgX}, ${svgY})`}>
                  {/* Outer Pulsing Highlight Rectangle */}
                  <rect
                    x="-6"
                    y="-4"
                    width={hit.bbox.width + 12}
                    height={hit.bbox.height + 8}
                    rx="4"
                    fill="none"
                    stroke={color}
                    strokeWidth={isTargetHit ? '2.5' : '1.5'}
                    strokeDasharray={hit.match_tier === 'OCR_CONFUSION' ? '4,2' : 'none'}
                    className="pulsing-box"
                    style={{
                      // Pass color to CSS pulse-box animation variable
                      ['--pulse-color' as any]: color,
                    }}
                  />

                  {/* Inner Shaded Highlight */}
                  <rect
                    x="0"
                    y="0"
                    width={hit.bbox.width}
                    height={hit.bbox.height}
                    fill={color}
                    fillOpacity="0.18"
                    rx="2"
                  />

                  {/* Coordinate Marker Badge */}
                  <g transform={`translate(0, -10)`}>
                    <rect
                      x="0"
                      y="-12"
                      width="120"
                      height="16"
                      rx="3"
                      fill="#0f172a"
                      stroke={color}
                      strokeWidth="1"
                    />
                    <text
                      x="6"
                      y="0"
                      fill="#ffffff"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {hit.matched_text} ({Math.round(hit.confidence * 100)}%)
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </main>
  );
};
