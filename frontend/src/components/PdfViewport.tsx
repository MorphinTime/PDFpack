'use client';

import React, { useRef, useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPagePreviewUrl } from '../lib/api';
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize2,
  CheckSquare,
  Square,
  Crosshair,
  Upload,
  FileText,
  Loader2,
  AlertCircle,
  FileCheck2,
  ShieldCheck,
  Cpu,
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
    uploadFile,
    isUploading,
    uploadProgress,
    uploadStage,
    uploadError,
  } = useWorkstationStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);

  // Active page metadata
  const currentPage = (document?.pages || []).find((p) => p.page_number === activePageNumber) || {
    page_number: activePageNumber,
    width_points: 612,
    height_points: 792,
    route: 'NATIVE_DIGITAL',
    status: 'INDEXED',
  };

  // Reset image loaded state when active page or document changes
  useEffect(() => {
    setImageLoaded(false);
    setImageError(false);
  }, [activePageNumber, document?.document_id]);

  // Find hits on this active page
  const pageHits = (searchResponse?.hits || []).filter((h) => h.page_number === activePageNumber);
  const activeHit = (searchResponse?.hits || [])[activeHitIndex];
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

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        uploadFile(file);
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  // Preview URL for real rendered page image from backend
  const previewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, 150)
    : '';

  // If no document is loaded, render the Production Ingestion & Dropzone Area
  if (!document) {
    return (
      <main
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        style={{
          flex: 1,
          height: 'calc(100vh - var(--header-height) - var(--footer-height))',
          backgroundColor: '#05070c',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              uploadFile(file);
              e.target.value = '';
            }
          }}
        />

        <div
          onClick={() => fileInputRef.current?.click()}
          style={{
            maxWidth: '620px',
            width: '100%',
            padding: '48px 36px',
            borderRadius: '16px',
            backgroundColor: isDragOver ? 'rgba(2, 132, 199, 0.08)' : 'rgba(13, 18, 31, 0.75)',
            border: isDragOver
              ? '2px dashed #38bdf8'
              : '2px dashed rgba(255, 255, 255, 0.15)',
            backdropFilter: 'blur(16px)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
          }}
        >
          {isUploading ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', width: '100%' }}>
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: 'rgba(56, 189, 248, 0.1)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Loader2 size={32} color="#38bdf8" className="spin-slow" />
              </div>

              <div>
                <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#f8fafc', marginBottom: '4px' }}>
                  Processing Document Pipeline
                </h3>
                <p style={{ fontSize: '13px', color: '#94a3b8' }}>
                  Stage: <span style={{ color: '#38bdf8', fontWeight: 600 }}>{uploadStage || 'INGESTING'}</span> ({uploadProgress}%)
                </p>
              </div>

              {/* Progress Bar */}
              <div
                style={{
                  width: '100%',
                  height: '6px',
                  backgroundColor: 'rgba(255, 255, 255, 0.08)',
                  borderRadius: '3px',
                  overflow: 'hidden',
                  marginTop: '8px',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${uploadProgress}%`,
                    background: 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>

              <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}>
                Validating cryptographic SHA-256 & inventorying vector layers...
              </span>
            </div>
          ) : (
            <>
              <div
                style={{
                  width: '72px',
                  height: '72px',
                  borderRadius: '18px',
                  background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.2) 0%, rgba(56, 189, 248, 0.05) 100%)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '20px',
                  color: '#38bdf8',
                  boxShadow: '0 8px 24px rgba(2, 132, 199, 0.2)',
                }}
              >
                <Upload size={32} />
              </div>

              <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#f8fafc', marginBottom: '8px' }}>
                Load Master PDF Document
              </h2>
              <p style={{ fontSize: '13px', color: '#94a3b8', maxWidth: '440px', lineHeight: '1.5', marginBottom: '24px' }}>
                Drag and drop your engineering drawing book, P&ID master set, or specification document here, or click to browse.
              </p>

              <button
                type="button"
                style={{
                  background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                  border: 'none',
                  color: '#ffffff',
                  padding: '10px 24px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(2, 132, 199, 0.35)',
                }}
              >
                <FileText size={16} />
                Select PDF File
              </button>

              {uploadError && (
                <div
                  style={{
                    marginTop: '20px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 14px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#f87171',
                    fontSize: '12px',
                  }}
                >
                  <AlertCircle size={15} />
                  <span>{uploadError}</span>
                </div>
              )}

              {/* Security & Pipeline Guarantees */}
              <div
                style={{
                  marginTop: '32px',
                  paddingTop: '20px',
                  borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '16px',
                  width: '100%',
                  textAlign: 'left',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#38bdf8', fontSize: '12px', fontWeight: 600, marginBottom: '2px' }}>
                    <ShieldCheck size={14} />
                    <span>Air-Gapped Vault</span>
                  </div>
                  <p style={{ fontSize: '11px', color: '#64748b' }}>
                    0400 read-only isolation with on-the-fly SHA-256 verification.
                  </p>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#10b981', fontSize: '12px', fontWeight: 600, marginBottom: '2px' }}>
                    <FileCheck2 size={14} />
                    <span>Lossless Preservation</span>
                  </div>
                  <p style={{ fontSize: '11px', color: '#64748b' }}>
                    Zero vector re-compression or stream distortion during export.
                  </p>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#f59e0b', fontSize: '12px', fontWeight: 600, marginBottom: '2px' }}>
                    <Cpu size={14} />
                    <span>A0 Drawing Ready</span>
                  </div>
                  <p style={{ fontSize: '11px', color: '#64748b' }}>
                    Tiled OCR for massive dense drawings up to 500 MB.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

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
            {isSelected ? 'Sheet Selected in Work Pack' : 'Select Sheet for Work Pack [Space]'}
          </button>

          <span style={{ fontSize: '12px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}>
            Sheet {activePageNumber} of {document.total_pages}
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
              {pageHits.length} Tag Target{pageHits.length > 1 ? 's' : ''} on Sheet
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
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.8)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            position: 'relative',
            transform: `rotate(${rotation}deg)`,
            transformOrigin: 'center center',
            transition: 'transform 0.2s ease, width 0.1s ease, height 0.1s ease',
            overflow: 'hidden',
          }}
        >
          {/* Loading Placeholder */}
          {!imageLoaded && !imageError && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#0c101d',
                color: '#94a3b8',
                gap: '12px',
                zIndex: 2,
              }}
            >
              <Loader2 size={28} color="#38bdf8" className="spin-slow" />
              <span style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>
                Rendering Page {activePageNumber} Stream...
              </span>
            </div>
          )}

          {/* Hidden image element to detect real load */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewUrl}
            alt={`Page ${activePageNumber} preview`}
            style={{ display: 'none' }}
            onLoad={() => setImageLoaded(true)}
            onError={() => setImageError(true)}
          />

          {/* Real PDF Page Render & Pulsing Highlight Overlay */}
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${currentPage.width_points} ${currentPage.height_points}`}
            style={{ display: 'block' }}
          >
            {/* The Actual Rendered PDF Page Image from PyMuPDF */}
            <image
              href={previewUrl}
              x="0"
              y="0"
              width={currentPage.width_points}
              height={currentPage.height_points}
              preserveAspectRatio="none"
            />

            {/* Pulsing SVG Coordinate Highlights for Detected Search Hits */}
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
                    x="-4"
                    y="-4"
                    width={hit.bbox.width + 8}
                    height={hit.bbox.height + 8}
                    rx="3"
                    fill="none"
                    stroke={color}
                    strokeWidth={isTargetHit ? '3' : '1.8'}
                    strokeDasharray={hit.match_tier === 'OCR_CONFUSION' ? '4,2' : 'none'}
                    className="pulsing-box"
                    style={{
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
                    fillOpacity={isTargetHit ? '0.28' : '0.18'}
                    rx="2"
                  />

                  {/* Coordinate Marker Badge */}
                  <g transform={`translate(0, -10)`}>
                    <rect
                      x="0"
                      y="-12"
                      width={Math.max(120, hit.matched_text.length * 8 + 40)}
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
