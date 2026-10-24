'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPagePreviewUrl } from '../lib/api';
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize2,
  Minimize2,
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
  Hand,
  MousePointer,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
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

  // Fit Page handler (Fit to Window)
  const handleFitPage = useCallback(() => {
    if (!containerRef.current) return;
    const availableWidth = containerRef.current.clientWidth - 80;
    const availableHeight = containerRef.current.clientHeight - 80;
    const effectiveWidth = isRotated90or270 ? currentPage.height_points : currentPage.width_points;
    const effectiveHeight = isRotated90or270 ? currentPage.width_points : currentPage.height_points;
    if (effectiveWidth > 0 && effectiveHeight > 0) {
      const zoomW = (availableWidth / effectiveWidth) * 100;
      const zoomH = (availableHeight / effectiveHeight) * 100;
      const targetZoom = Math.round(Math.min(zoomW, zoomH));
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
    // Left-click with Pan mode active or middle click anytime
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
    if (isDragging && dragStartRef.current && containerRef.current) {
      e.preventDefault();
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      containerRef.current.scrollLeft = dragStartRef.current.scrollLeft - dx;
      containerRef.current.scrollTop = dragStartRef.current.scrollTop - dy;
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  // Close zoom presets dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = () => setShowZoomPresets(false);
    if (showZoomPresets) {
      window.addEventListener('click', handleClickOutside);
      return () => window.removeEventListener('click', handleClickOutside);
    }
  }, [showZoomPresets]);

  // Auto-center on active search hit
  useEffect(() => {
    if (!containerRef.current || !activeHit || activeHit.page_number !== activePageNumber) return;

    const svgX = activeHit.bbox.x;
    const svgY = currentPage.height_points - (activeHit.bbox.y + activeHit.bbox.height);

    const hitCenterX = (svgX + activeHit.bbox.width / 2) * scale;
    const hitCenterY = (svgY + activeHit.bbox.height / 2) * scale;

    const container = containerRef.current;
    const targetScrollLeft = hitCenterX - container.clientWidth / 2;
    const targetScrollTop = hitCenterY - container.clientHeight / 2;

    container.scrollTo({
      left: Math.max(0, targetScrollLeft),
      top: Math.max(0, targetScrollTop),
      behavior: 'smooth',
    });
  }, [activeHitIndex, activePageNumber, scale, activeHit, currentPage.height_points]);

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
            maxWidth: '540px',
            width: '100%',
            padding: '36px 32px 28px',
            borderRadius: '16px',
            backgroundColor: isDragOver ? 'rgba(2, 132, 199, 0.08)' : 'rgba(13, 18, 31, 0.82)',
            border: isDragOver
              ? '2px dashed #38bdf8'
              : '1px dashed rgba(255, 255, 255, 0.18)',
            backdropFilter: 'blur(16px)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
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
                  borderRadius: '50%',
                  background: 'rgba(56, 189, 248, 0.1)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 0 24px rgba(56, 189, 248, 0.25)',
                }}
              >
                <Loader2 size={28} color="#38bdf8" className="spin-slow" />
              </div>

              <div style={{ textAlign: 'center' }}>
                <h3 style={{ fontSize: '17px', fontWeight: 600, color: '#f8fafc', margin: '0 0 6px 0', letterSpacing: '-0.01em' }}>
                  Processing securely in memory...
                </h3>
                <p style={{ fontSize: '12.5px', color: '#94a3b8', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
                  Your file never touches permanent storage or cloud databases. All parsing occurs strictly within your temporary sandboxed session.
                </p>
              </div>

              {/* In-Upload Security & Zero-Storage Assurance */}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '7px 16px',
                  borderRadius: '20px',
                  backgroundColor: 'rgba(16, 185, 129, 0.08)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  color: '#6ee7b7',
                  fontSize: '11.5px',
                  fontWeight: 500,
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.2)',
                }}
              >
                <Lock size={12} color="#10b981" />
                <span>Zero Data Retention • Strict Privacy Guarantee</span>
              </div>
            </div>
          ) : (
            <>
              <div
                style={{
                  width: '60px',
                  height: '60px',
                  borderRadius: '16px',
                  background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.2) 0%, rgba(56, 189, 248, 0.05) 100%)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '16px',
                  color: '#38bdf8',
                  boxShadow: '0 8px 24px rgba(2, 132, 199, 0.2)',
                }}
              >
                <Upload size={26} />
              </div>

              <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#f8fafc', margin: '0 0 8px 0', letterSpacing: '-0.01em' }}>
                Load Master PDF Document
              </h2>
              <p style={{ fontSize: '13px', color: '#94a3b8', maxWidth: '400px', lineHeight: '1.5', margin: '0 0 20px 0' }}>
                Drag and drop your engineering drawing book, P&ID master set, or specification document here, or click to browse.
              </p>

              <button
                type="button"
                style={{
                  background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                  border: '1px solid rgba(56, 189, 248, 0.4)',
                  color: '#ffffff',
                  padding: '10px 22px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(2, 132, 199, 0.35)',
                  transition: 'all 0.15s ease',
                }}
              >
                <FileText size={15} />
                Select PDF File
              </button>

              <span style={{ fontSize: '11px', color: '#64748b', marginTop: '10px', display: 'block' }}>
                PDF engineering drawings, P&IDs, or specifications up to 500MB
              </span>

              {/* Enterprise Security & Privacy Trust Badge */}
              <div
                style={{
                  marginTop: '22px',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(11, 19, 32, 0.8)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  width: '100%',
                  boxSizing: 'border-box',
                  textAlign: 'left',
                  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.2)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div
                      style={{
                        width: '22px',
                        height: '22px',
                        borderRadius: '5px',
                        backgroundColor: 'rgba(16, 185, 129, 0.15)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#10b981',
                        flexShrink: 0,
                      }}
                    >
                      <ShieldCheck size={14} />
                    </div>
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: '#34d399', letterSpacing: '-0.01em' }}>
                      100% Secure & Client-Session Private
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '3px 8px',
                      borderRadius: '12px',
                      backgroundColor: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      color: '#6ee7b7',
                      fontSize: '10px',
                      fontWeight: 600,
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      flexShrink: 0,
                    }}
                  >
                    <span
                      style={{
                        width: '5px',
                        height: '5px',
                        borderRadius: '50%',
                        backgroundColor: '#10b981',
                        boxShadow: '0 0 6px #10b981',
                      }}
                    />
                    <span>Zero Server Storage</span>
                  </div>
                </div>

                <p style={{ margin: 0, fontSize: '12px', color: '#94a3b8', lineHeight: 1.5 }}>
                  Your documents are processed securely in your isolated session and are <span style={{ color: '#f1f5f9', fontWeight: 500 }}>never stored on external servers or retained in any cloud database</span>. Safe for proprietary drawings and confidential sets.
                </p>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '8px',
                    paddingTop: '10px',
                    borderTop: '1px solid rgba(255, 255, 255, 0.07)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      fontSize: '11px',
                      color: '#cbd5e1',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Lock size={12} color="#10b981" />
                    <span>No Server Storage</span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      fontSize: '11px',
                      color: '#cbd5e1',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Cpu size={12} color="#38bdf8" />
                    <span>In-Memory Sandbox</span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '6px 8px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      fontSize: '11px',
                      color: '#cbd5e1',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <ShieldCheck size={12} color="#10b981" />
                    <span>Confidential & Safe</span>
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
                    padding: '8px 12px',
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
          height: '38px',
          borderBottom: '1px solid var(--border-hairline)',
          backgroundColor: 'rgba(13, 18, 31, 0.95)',
          backdropFilter: 'blur(10px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 12px',
          zIndex: 10,
          overflowX: 'auto',
          whiteSpace: 'nowrap',
          gap: '8px',
        }}
      >
        {/* Left: Active Page Navigation Info */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => togglePageSelection(activePageNumber)}
            title="Select Sheet for Work Pack [Space]"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 8px',
              borderRadius: '4px',
              background: isSelected ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-surface)',
              border: isSelected
                ? '1px solid rgba(16, 185, 129, 0.4)'
                : '1px solid var(--border-subtle)',
              color: isSelected ? 'var(--tier-1-native)' : 'var(--text-secondary)',
              cursor: 'pointer',
              fontSize: '11px',
              fontWeight: 600,
            }}
          >
            {isSelected ? <CheckSquare size={13} /> : <Square size={13} />}
            <span>{isSelected ? 'Selected' : 'Select'}</span>
          </button>

          <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}>
            Sheet {activePageNumber}/{document.total_pages}
          </span>
        </div>

        {/* Center: Tools, Zoom, Fit and Rotation Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {/* Tool Modes: Pointer vs Hand */}
          <div style={{ display: 'flex', alignItems: 'center', backgroundColor: 'var(--bg-surface)', borderRadius: '4px', border: '1px solid var(--border-hairline)', padding: '2px' }}>
            <button
              type="button"
              onClick={() => setIsPanMode(false)}
              style={{
                background: !isPanMode ? 'rgba(56, 189, 248, 0.2)' : 'transparent',
                border: 'none',
                color: !isPanMode ? '#38bdf8' : 'var(--text-secondary)',
                padding: '3px 5px',
                borderRadius: '3px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
              title="Pointer / Select Tool"
            >
              <MousePointer size={12} />
            </button>
            <button
              type="button"
              onClick={() => setIsPanMode(true)}
              style={{
                background: isPanMode ? 'rgba(56, 189, 248, 0.2)' : 'transparent',
                border: 'none',
                color: isPanMode ? '#38bdf8' : 'var(--text-secondary)',
                padding: '3px 5px',
                borderRadius: '3px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
              title="Pan / Hand Tool (Drag to Pan)"
            >
              <Hand size={12} />
            </button>
          </div>

          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--border-subtle)', margin: '0 1px' }} />

          {/* Zoom Out Button */}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(25, z <= 100 ? z - 15 : z - 25))}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 6px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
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
              className="font-mono"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-primary)',
                padding: '3px 5px',
                borderRadius: '4px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '3px',
                fontSize: '11px',
                fontWeight: 600,
                minWidth: '52px',
                justifyContent: 'space-between',
              }}
              title="Select Zoom Preset"
            >
              <span>{zoom}%</span>
              <ChevronDown size={11} color="var(--text-tertiary)" />
            </button>

            {showZoomPresets && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  marginTop: '4px',
                  backgroundColor: '#0c101d',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: '6px',
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.7)',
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
                      background: zoom === lvl ? 'rgba(56, 189, 248, 0.15)' : 'transparent',
                      color: zoom === lvl ? '#38bdf8' : '#cbd5e1',
                      border: 'none',
                      borderRadius: '4px',
                      padding: '4px 8px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontFamily: 'var(--font-mono)',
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
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 6px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
            }}
            title="Zoom In (Ctrl + Scroll Up)"
          >
            <ZoomIn size={13} />
          </button>

          {/* Fit Width Button */}
          <button
            type="button"
            onClick={handleFitWidth}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 6px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '11px',
              fontWeight: 500,
            }}
            title="Fit Width to Viewport"
          >
            <Maximize2 size={11} />
            Fit
          </button>

          {/* 100% Reset Button */}
          <button
            type="button"
            onClick={() => setZoom(100)}
            style={{
              background: zoom === 100 ? 'rgba(56, 189, 248, 0.15)' : 'var(--bg-surface)',
              border: zoom === 100 ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid var(--border-hairline)',
              color: zoom === 100 ? '#38bdf8' : 'var(--text-secondary)',
              padding: '3px 6px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              fontSize: '11px',
              fontWeight: 500,
            }}
            title="Reset Zoom to 100% (1:1)"
          >
            1:1
          </button>

          <div style={{ width: '1px', height: '14px', backgroundColor: 'var(--border-subtle)', margin: '0 1px' }} />

          {/* Rotation Control */}
          <button
            type="button"
            onClick={rotateClockwise}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 6px',
              borderRadius: '4px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '11px',
              fontWeight: 500,
            }}
            title="Rotate Clockwise (90°)"
          >
            <RotateCw size={11} />
            {rotation}°
          </button>
        </div>

        {/* Right: Hit Indicator & Highlight Box Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Highlight Box Toggle Button */}
          {(searchResponse?.hits?.length || 0) > 0 && (
            <button
              type="button"
              onClick={toggleHighlights}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 8px',
                borderRadius: '4px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                backgroundColor: showHighlights ? 'rgba(56, 189, 248, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                border: showHighlights ? '1px solid rgba(56, 189, 248, 0.4)' : '1px solid var(--border-hairline)',
                color: showHighlights ? '#38bdf8' : 'var(--text-muted)',
              }}
              title={showHighlights ? "Highlight Boxes Visible: Click to hide bounding boxes (Hotkey: H)" : "Highlight Boxes Hidden: Click to reveal bounding boxes (Hotkey: H)"}
            >
              {showHighlights ? <Eye size={11} /> : <EyeOff size={11} />}
              <span>{showHighlights ? 'Highlights: ON' : 'Highlights: OFF'}</span>
            </button>
          )}

          {pageHits.length > 0 ? (
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: showHighlights ? '#38bdf8' : 'var(--text-muted)',
                backgroundColor: showHighlights ? 'rgba(56, 189, 248, 0.12)' : 'rgba(255, 255, 255, 0.04)',
                padding: '2px 6px',
                borderRadius: '4px',
                border: showHighlights ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid var(--border-hairline)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <Crosshair size={11} />
              {pageHits.length} hit{pageHits.length > 1 ? 's' : ''}
            </span>
          ) : (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>0 hits</span>
          )}
        </div>

      </div>

      {/* Main High-DPI Canvas Viewport & Coordinate Overlay */}
      {/* Container uses margin: auto child pattern to prevent top/left scroll clipping */}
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
          backgroundColor: '#05070c',
          padding: '32px',
          cursor: isPanMode ? (isDragging ? 'grabbing' : 'grab') : 'default',
          userSelect: isDragging ? 'none' : 'auto',
        }}
      >
        {/* Centering Wrapper: margin: auto provides centered framing when small, and starts at (0,0) when overflowing */}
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
          {/* Outer Visual Boundary: accommodates 90°/270° rotation without clipping */}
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
                backgroundColor: '#0c101d',
                borderRadius: '4px',
                boxShadow: '0 12px 40px rgba(0, 0, 0, 0.8)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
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
                {showHighlights && pageHits.map((hit, idx) => {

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
        </div>
      </div>
    </main>
  );
};
