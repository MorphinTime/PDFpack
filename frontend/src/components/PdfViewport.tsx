'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';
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
  ShieldCheck,
  Cpu,
  Hand,
  MousePointer,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  CheckCircle2,
  Minimize2,
} from 'lucide-react';

import { MatchTier } from '../types';

const ZOOM_PRESETS = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];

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
    uploadError,
    showHighlights,
    toggleHighlights,
  } = useWorkstationStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [isPanMode, setIsPanMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showZoomPresets, setShowZoomPresets] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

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

  // Geometry calculations for rotation (90 / 270 swap visual aspect ratio)
  const isRotated90or270 = rotation % 180 !== 0;
  const visualWidth = isRotated90or270 ? canvasHeight : canvasWidth;
  const visualHeight = isRotated90or270 ? canvasWidth : canvasHeight;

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

  // Fit Width handler
  const handleFitWidth = useCallback(() => {
    if (!containerRef.current) return;
    const availableWidth = containerRef.current.clientWidth - 80;
    const effectiveWidth = isRotated90or270 ? currentPage.height_points : currentPage.width_points;
    if (effectiveWidth > 0 && availableWidth > 0) {
      const targetZoom = Math.round((availableWidth / effectiveWidth) * 100);
      setZoom(Math.max(25, Math.min(500, targetZoom)));
    }
  }, [currentPage.height_points, currentPage.width_points, isRotated90or270, setZoom]);

  // Fit Sheet (Window) handler
  const handleFitPage = useCallback(() => {
    if (!containerRef.current) return;
    const availW = containerRef.current.clientWidth - 80;
    const availH = containerRef.current.clientHeight - 80;
    const effW = isRotated90or270 ? currentPage.height_points : currentPage.width_points;
    const effH = isRotated90or270 ? currentPage.width_points : currentPage.height_points;
    if (effW > 0 && effH > 0 && availW > 0 && availH > 0) {
      const scaleW = availW / effW;
      const scaleH = availH / effH;
      const targetZoom = Math.round(Math.min(scaleW, scaleH) * 100);
      setZoom(Math.max(25, Math.min(500, targetZoom)));
    }
  }, [currentPage.height_points, currentPage.width_points, isRotated90or270, setZoom]);

  // Mouse wheel zoom with Ctrl/Cmd or trackpad pinch
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 0.85;
        setZoom((z) => Math.max(25, Math.min(500, Math.round(z * factor))));
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [setZoom]);

  // Mouse drag panning handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (isPanMode || e.button === 1) {
      e.preventDefault();
      setIsDragging(true);
      if (containerRef.current) {
        dragStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          scrollLeft: containerRef.current.scrollLeft,
          scrollTop: containerRef.current.scrollTop,
        };
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !dragStartRef.current || !containerRef.current) return;
    e.preventDefault();
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    containerRef.current.scrollLeft = dragStartRef.current.scrollLeft - dx;
    containerRef.current.scrollTop = dragStartRef.current.scrollTop - dy;
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  // Close zoom preset dropdown on window click
  useEffect(() => {
    const handleWindowClick = () => setShowZoomPresets(false);
    if (showZoomPresets) {
      window.addEventListener('click', handleWindowClick);
      return () => window.removeEventListener('click', handleWindowClick);
    }
  }, [showZoomPresets]);

  // Drag-and-drop file upload handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer.files;
    if (files.length > 0 && files[0].type === 'application/pdf') {
      uploadFile(files[0]);
    }
  };

  const previewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, 150)
    : '';

  // Empty State: Prompt to upload master PDF
  if (!document) {
    return (
      <main
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          flex: 1,
          height: 'calc(100vh - var(--header-height) - var(--footer-height))',
          backgroundColor: 'var(--canvas)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '40px',
          position: 'relative',
          overflow: 'hidden',
          fontFamily: 'var(--font-sans)',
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
            maxWidth: '560px',
            width: '100%',
            padding: '44px 36px 36px',
            borderRadius: 'var(--radius-none)',
            backgroundColor: 'var(--surface-alt)',
            border: isDragOver
              ? '2px dashed var(--primary)'
              : '1px solid var(--neutral-1)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            boxSizing: 'border-box',
          }}
        >
          {isUploading ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '16px',
                padding: '16px 8px',
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: 'var(--radius-full)',
                  background: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Loader2 size={28} color="var(--primary)" className="spin-slow" />
              </div>

              <div style={{ textAlign: 'center' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px 0' }}>
                  Processing securely in memory...
                </h3>
                <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
                  Your file never touches permanent storage or cloud databases. All parsing occurs strictly within your temporary sandboxed session.
                </p>
              </div>

              {/* In-Upload Security Badge */}
              <div
                className="badge-secondary"
                style={{
                  backgroundColor: '#F0FDF4',
                  borderColor: 'rgba(5, 150, 105, 0.3)',
                  color: '#059669',
                  fontWeight: 600,
                  fontSize: '12px',
                  padding: '6px 16px',
                }}
              >
                <Lock size={12} color="#059669" />
                <span>Zero Data Retention • Strict Privacy Guarantee</span>
              </div>
            </div>
          ) : (
            <>
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '18px',
                  color: 'var(--primary)',
                }}
              >
                <Upload size={28} />
              </div>

              <h2 style={{ fontSize: '22px', fontWeight: 600, color: 'var(--ink)', margin: '0 0 8px 0' }}>
                Load Master PDF Document
              </h2>
              <p style={{ fontSize: '14px', color: 'var(--muted)', maxWidth: '420px', lineHeight: '1.5', margin: '0 0 24px 0' }}>
                Drag and drop your engineering drawing book, P&ID master set, or specification document here, or click to browse.
              </p>

              <button
                type="button"
                className="btn-primary"
                style={{
                  height: '42px',
                  padding: '0 24px',
                  fontSize: '14px',
                }}
              >
                <FileText size={16} />
                <span>Select PDF File</span>
              </button>

              <span style={{ fontSize: '12px', color: 'var(--faint)', marginTop: '12px', display: 'block' }}>
                PDF engineering drawings, P&IDs, or specifications up to 500MB
              </span>

              {/* Enterprise Security & Privacy Trust Badge */}
              <div
                style={{
                  marginTop: '28px',
                  padding: '16px 20px',
                  borderRadius: 'var(--radius-none)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  width: '100%',
                  boxSizing: 'border-box',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <ShieldCheck size={16} color="var(--primary)" />
                    <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                      100% Secure & Client-Session Private
                    </span>
                  </div>

                  <span
                    className="badge-secondary"
                    style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      padding: '2px 8px',
                      backgroundColor: '#F0FDF4',
                      color: '#059669',
                      borderColor: 'rgba(5, 150, 105, 0.3)',
                    }}
                  >
                    Zero Server Storage
                  </span>
                </div>

                <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)', lineHeight: 1.5 }}>
                  Your documents are processed securely in your isolated session and are <strong style={{ color: 'var(--ink)' }}>never stored on external servers or retained in any cloud database</strong>. Safe for proprietary drawings and confidential sets.
                </p>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '8px',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--neutral-1)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: 'var(--surface-alt)',
                      border: '1px solid var(--neutral-1)',
                      fontSize: '11px',
                      color: 'var(--body)',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Lock size={12} color="var(--primary)" />
                    <span>No Disk Storage</span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: 'var(--surface-alt)',
                      border: '1px solid var(--neutral-1)',
                      fontSize: '11px',
                      color: 'var(--body)',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Cpu size={12} color="var(--primary)" />
                    <span>Memory Sandbox</span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: 'var(--surface-alt)',
                      border: '1px solid var(--neutral-1)',
                      fontSize: '11px',
                      color: 'var(--body)',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <ShieldCheck size={12} color="var(--primary)" />
                    <span>Air-Gapped Ready</span>
                  </div>
                </div>
              </div>

              {uploadError && (
                <div
                  style={{
                    marginTop: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 14px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: '#FDF2F2',
                    border: '1px solid rgba(229, 50, 45, 0.3)',
                    color: 'var(--primary)',
                    fontSize: '13px',
                  }}
                >
                  <AlertCircle size={15} />
                  <span>{uploadError}</span>
                </div>
              )}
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
        backgroundColor: '#EBEBEF',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Static Streamlined Viewport Controls Bar (No Horizontal Slider) */}
      <div
        style={{
          height: '42px',
          borderBottom: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 14px',
          zIndex: 15,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          gap: '8px',
          flexShrink: 0,
        }}
      >
        {/* Left: Sheet Selection & Counter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Select Sheet Toggle Button */}
          <button
            type="button"
            onClick={() => togglePageSelection(activePageNumber)}
            title="Select Sheet for Work Pack [Space]"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 8px',
              borderRadius: 'var(--radius-sm)',
              background: isSelected ? '#FDF2F2' : 'var(--canvas)',
              border: isSelected
                ? '1px solid rgba(229, 50, 45, 0.4)'
                : '1px solid var(--neutral-1)',
              color: isSelected ? 'var(--primary)' : 'var(--body)',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
              transition: 'all 0.15s ease',
            }}
          >
            {isSelected ? <CheckSquare size={13} color="var(--primary)" /> : <Square size={13} />}
            <span>{isSelected ? 'Selected' : 'Select'}</span>
          </button>

          {/* Sheet Counter with Micro Stream Status Dot */}
          <span
            style={{
              fontSize: '12px',
              color: 'var(--muted)',
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <span>
              Sheet <strong style={{ color: 'var(--ink)' }}>{activePageNumber}</strong>/{document.total_pages}
            </span>
            <span
              title={
                imageError
                  ? 'Preview render stream error'
                  : imageLoaded
                  ? '150 DPI preview stream active'
                  : 'Rendering 150 DPI stream...'
              }
              style={{
                display: 'inline-block',
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: imageError ? '#DC2626' : imageLoaded ? '#059669' : '#D97706',
              }}
            />
          </span>
        </div>

        {/* Center: Essential Practical Tools (Pointer/Hand, Zoom, Fit, Rotate) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Tool Modes: Pointer vs Hand */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--canvas)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              padding: '1px',
            }}
          >
            <button
              type="button"
              onClick={() => setIsPanMode(false)}
              style={{
                background: !isPanMode ? 'var(--surface-alt)' : 'transparent',
                border: !isPanMode ? '1px solid var(--neutral-1)' : 'none',
                color: !isPanMode ? 'var(--primary)' : 'var(--muted)',
                padding: '3px 6px',
                borderRadius: 'var(--radius-xs)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
              title="Pointer Tool"
            >
              <MousePointer size={13} />
            </button>
            <button
              type="button"
              onClick={() => setIsPanMode(true)}
              style={{
                background: isPanMode ? 'var(--surface-alt)' : 'transparent',
                border: isPanMode ? '1px solid var(--neutral-1)' : 'none',
                color: isPanMode ? 'var(--primary)' : 'var(--muted)',
                padding: '3px 6px',
                borderRadius: 'var(--radius-xs)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
              title="Pan Hand Tool"
            >
              <Hand size={13} />
            </button>
          </div>

          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--neutral-1)', margin: '0 1px' }} />

          {/* Zoom Out Button */}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(25, z <= 100 ? z - 15 : z - 25))}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
            }}
            title="Zoom Out (Ctrl + Scroll Down)"
          >
            <ZoomOut size={13} />
          </button>

          {/* Zoom Preset Dropdown / Indicator */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowZoomPresets((p) => !p);
              }}
              className="btn-ghost"
              style={{
                height: '26px',
                padding: '0 6px',
                borderRadius: 'var(--radius-xs)',
                fontSize: '11px',
                fontWeight: 600,
                minWidth: '50px',
                justifyContent: 'space-between',
                gap: '2px',
              }}
              title="Select Zoom Preset"
            >
              <span>{zoom}%</span>
              <ChevronDown size={10} color="var(--muted)" />
            </button>

            {showZoomPresets && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  marginTop: '4px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-sm)',
                  boxShadow: 'var(--shadow-md)',
                  zIndex: 50,
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '4px',
                  minWidth: '90px',
                }}
              >
                {ZOOM_PRESETS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => {
                      setZoom(lvl);
                      setShowZoomPresets(false);
                    }}
                    style={{
                      background: zoom === lvl ? '#FDF2F2' : 'transparent',
                      color: zoom === lvl ? 'var(--primary)' : 'var(--ink)',
                      border: 'none',
                      borderRadius: 'var(--radius-xs)',
                      padding: '5px 8px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontWeight: zoom === lvl ? 600 : 400,
                      cursor: 'pointer',
                    }}
                  >
                    {lvl}%
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Zoom In Button */}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(500, z < 100 ? z + 15 : z + 25))}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
            }}
            title="Zoom In (Ctrl + Scroll Up)"
          >
            <ZoomIn size={13} />
          </button>

          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--neutral-1)', margin: '0 1px' }} />

          {/* Fit Width Button */}
          <button
            type="button"
            onClick={handleFitWidth}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
              fontSize: '11px',
              fontWeight: 500,
              gap: '3px',
            }}
            title="Fit Width to Viewport"
          >
            <Maximize2 size={11} />
            <span>Fit</span>
          </button>

          {/* Fit Sheet (Window) Button */}
          <button
            type="button"
            onClick={handleFitPage}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
              fontSize: '11px',
              fontWeight: 500,
              gap: '3px',
            }}
            title="Fit Entire Sheet to Window"
          >
            <Minimize2 size={11} />
            <span>Page</span>
          </button>

          {/* 1:1 Reset Button */}
          <button
            type="button"
            onClick={() => setZoom(100)}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
              fontSize: '11px',
              fontWeight: zoom === 100 ? 600 : 500,
              backgroundColor: zoom === 100 ? '#FDF2F2' : 'transparent',
              color: zoom === 100 ? 'var(--primary)' : 'var(--ink)',
            }}
            title="Reset Zoom to 100% (1:1 Native Resolution)"
          >
            1:1
          </button>

          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--neutral-1)', margin: '0 1px' }} />

          {/* Rotation Control */}
          <button
            type="button"
            onClick={rotateClockwise}
            className="btn-ghost"
            style={{
              height: '26px',
              padding: '0 6px',
              borderRadius: 'var(--radius-xs)',
              fontSize: '11px',
              fontWeight: 500,
              gap: '3px',
            }}
            title="Rotate Clockwise (90°)"
          >
            <RotateCw size={11} />
            <span>{rotation}°</span>
          </button>
        </div>

        {/* Right: Highlight Toggle & Page Hits */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Highlight Box Toggle Button */}
          <button
            type="button"
            onClick={toggleHighlights}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '3px 8px',
              borderRadius: 'var(--radius-full)',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              backgroundColor: showHighlights ? '#FDF2F2' : 'var(--canvas)',
              border: showHighlights ? '1px solid rgba(229, 50, 45, 0.4)' : '1px solid var(--neutral-1)',
              color: showHighlights ? 'var(--primary)' : 'var(--muted)',
            }}
            title={showHighlights ? "Highlight Boxes Visible: Click to hide (Hotkey: H)" : "Highlight Boxes Hidden: Click to reveal (Hotkey: H)"}
          >
            {showHighlights ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>{showHighlights ? 'Highlights' : 'Hidden'}</span>
          </button>

          {/* Page Hits Telemetry Badge */}
          {pageHits.length > 0 ? (
            <span
              className="badge-primary"
              style={{
                padding: '2px 8px',
                fontSize: '11px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <Crosshair size={11} />
              <span>{pageHits.length} {pageHits.length === 1 ? 'hit' : 'hits'}</span>
            </span>
          ) : (
            <span
              style={{
                fontSize: '11px',
                color: 'var(--muted)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                padding: '2px 6px',
                borderRadius: 'var(--radius-full)',
              }}
            >
              0 hits
            </span>
          )}
        </div>
      </div>

      {/* Main High-DPI Canvas Viewport & Coordinate Overlay */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        style={{
          flex: 1,
          overflow: 'auto',
          position: 'relative',
          display: 'flex',
          backgroundColor: '#E5E5EB',
          padding: '32px',
          cursor: isPanMode ? (isDragging ? 'grabbing' : 'grab') : 'default',
          userSelect: isDragging ? 'none' : 'auto',
        }}
      >
        <div
          style={{
            margin: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            position: 'relative',
          }}
        >
          {/* Outer Visual Boundary */}
          <div
            style={{
              width: `${visualWidth}px`,
              height: `${visualHeight}px`,
              position: 'relative',
              flexShrink: 0,
              transition: 'width 0.15s ease, height 0.15s ease',
            }}
          >
            {/* Inner Transformed Page Container */}
            <div
              style={{
                width: `${canvasWidth}px`,
                height: `${canvasHeight}px`,
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-none)',
                boxShadow: 'var(--shadow-sm)',
                border: '1px solid var(--neutral-1)',
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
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
                    backgroundColor: 'var(--surface-alt)',
                    color: 'var(--muted)',
                    gap: '12px',
                    zIndex: 2,
                  }}
                >
                  <Loader2 size={32} color="var(--primary)" className="spin-slow" />
                  <span style={{ fontSize: '13px', fontWeight: 500, fontFamily: 'var(--font-sans)' }}>
                    Rendering Page {activePageNumber}...
                  </span>
                </div>
              )}

              {/* Hidden image element to detect real load */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={`Page ${activePageNumber} preview`}
                style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 1, height: 1 }}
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
                <image
                  href={previewUrl}
                  x="0"
                  y="0"
                  width={currentPage.width_points}
                  height={currentPage.height_points}
                  preserveAspectRatio="none"
                  onLoad={() => setImageLoaded(true)}
                />

                {showHighlights && pageHits.map((hit, idx) => {
                  const svgX = hit.bbox.x;
                  const svgY = currentPage.height_points - (hit.bbox.y + hit.bbox.height);
                  const color = getTierColor(hit.match_tier);
                  const isTargetHit = activeHit && activeHit.matched_text === hit.matched_text;

                  return (
                    <g key={idx} transform={`translate(${svgX}, ${svgY})`}>
                      {/* Outer Highlight Rectangle */}
                      <rect
                        x="-3"
                        y="-3"
                        width={hit.bbox.width + 6}
                        height={hit.bbox.height + 6}
                        rx="2"
                        fill="none"
                        stroke={color}
                        strokeWidth={isTargetHit ? '3' : '2'}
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
                        fillOpacity={isTargetHit ? '0.35' : '0.22'}
                        rx="1"
                      />

                      {/* Coordinate Marker Badge */}
                      <g transform={`translate(0, -10)`}>
                        <rect
                          x="0"
                          y="-14"
                          width={Math.max(120, hit.matched_text.length * 8 + 40)}
                          height="18"
                          rx="3"
                          fill="var(--ink)"
                          stroke={color}
                          strokeWidth="1"
                        />
                        <text
                          x="6"
                          y="-2"
                          fill="#ffffff"
                          fontSize="10"
                          fontWeight="700"
                          fontFamily="var(--font-mono)"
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
        </div>
      </div>
    </main>
  );
};
