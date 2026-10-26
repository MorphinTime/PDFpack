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
  Upload,
  FileText,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Cpu,
  Hand,
  MousePointer,
  Eye,
  EyeOff,
  Lock,
  CheckCircle2,
  Minimize2,
  Highlighter,
  UploadCloud,
  Database,
  AlertTriangle,
  X,
} from 'lucide-react';

import { MatchTier } from '../types';
import { BatchUploadProgress } from './BatchUploadProgress';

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
    setActiveHit,
    selectedPages,
    togglePageSelection,
    uploadFile,
    batchUploadFiles,
    batchUploadState,
    vaultDocuments,
    setVaultModal,
    setBatchModal,
    clearBatchUploadState,
    isUploading,
    uploadError,
    showHighlights,
    toggleHighlights,
    exportMarkupStyle,
    setExportMarkupStyle,
    excludedHitIndicesForExport,
    toggleHitExclusionForExport,
  } = useWorkstationStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const batchFileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [isPanMode, setIsPanMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredGlobalHitIdx, setHoveredGlobalHitIdx] = useState<number | null>(null);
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

  // Drag-and-drop file upload handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const pdfFiles = Array.from(files).filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      if (pdfFiles.length === 1) {
        uploadFile(pdfFiles[0]);
      } else if (pdfFiles.length > 1) {
        await batchUploadFiles(pdfFiles);
      }
    }
  };

  const handleSingleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      uploadFile(file);
      e.target.value = '';
    }
  };

  const handleBatchFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const pdfFiles = Array.from(files).filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      e.target.value = '';
      if (pdfFiles.length > 0) {
        await batchUploadFiles(pdfFiles);
      }
    }
  };

  const previewUrl = document
    ? getPagePreviewUrl(document.document_id, activePageNumber, 150)
    : '';

  // Empty State: Prompt to upload master PDF or Batch Ingest into Vault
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
          padding: '24px 20px',
          position: 'relative',
          overflow: 'hidden',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Full Viewport Drag & Drop Glassmorphic Overlay */}
        {isDragOver && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(6px)',
              border: '2px dashed var(--primary)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px',
              zIndex: 50,
              pointerEvents: 'none',
              animation: 'fadeIn 0.15s ease-out',
            }}
          >
            <div
              style={{
                width: '64px',
                height: '64px',
                borderRadius: '16px',
                backgroundColor: 'rgba(229, 50, 45, 0.08)',
                border: '1px solid rgba(229, 50, 45, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
                boxShadow: '0 8px 24px rgba(229, 50, 45, 0.15)',
              }}
            >
              <UploadCloud size={32} />
            </div>
            <div style={{ textAlign: 'center' }}>
              <h3 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--ink)', margin: 0 }}>
                Drop PDF drawings here
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '4px', margin: 0 }}>
                Single PDF loads into Viewport • Multiple PDFs automatically batch ingest into Vault
              </p>
            </div>
          </div>
        )}

        {/* Hidden File Inputs */}
        <input
          ref={singleFileInputRef}
          type="file"
          accept=".pdf"
          style={{ display: 'none' }}
          onChange={handleSingleFileInputChange}
        />
        <input
          ref={batchFileInputRef}
          type="file"
          accept=".pdf"
          multiple
          style={{ display: 'none' }}
          onChange={handleBatchFileInputChange}
        />

        <div
          style={{
            maxWidth: '680px',
            width: '100%',
            padding: '34px 36px 28px',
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
            transition: 'all 0.2s ease',
            boxSizing: 'border-box',
            position: 'relative',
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
                Drag and drop your document here, or click to Select PDF File.
              </p>

              {/* Action Buttons Bar: Select PDF File + Batch Upload PDFs */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  width: '100%',
                }}
              >
                {/* Primary Action: Select Single Master PDF */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    singleFileInputRef.current?.click();
                  }}
                  className="btn-primary"
                  style={{
                    height: '44px',
                    padding: '0 24px',
                    fontSize: '14px',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 2px 8px rgba(229, 50, 45, 0.28)',
                    borderRadius: 'var(--radius-none)',
                    cursor: 'pointer',
                  }}
                  title="Select single master PDF to open immediately in viewport"
                >
                  <FileText size={16} />
                  <span>Select PDF File</span>
                </button>

                {/* Batch Action: Batch Upload Multiple PDFs to Vault */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    batchFileInputRef.current?.click();
                  }}
                  style={{
                    height: '44px',
                    padding: '0 20px',
                    fontSize: '14px',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    borderRadius: 'var(--radius-none)',
                    border: '1.5px solid var(--primary)',
                    backgroundColor: 'rgba(229, 50, 45, 0.05)',
                    color: 'var(--primary)',
                    cursor: 'pointer',
                    boxShadow: '0 1px 4px rgba(229, 50, 45, 0.1)',
                    transition: 'all 0.15s ease',
                  }}
                  title="Batch ingest multiple PDF drawings into the Vault with parallel transfer"
                >
                  <UploadCloud size={17} />
                  <span>Batch Upload PDFs</span>
                </button>

                {/* Vault Explorer Trigger (if docs exist) */}
                {vaultDocuments.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setVaultModal(true);
                    }}
                    style={{
                      height: '44px',
                      padding: '0 18px',
                      fontSize: '13.5px',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      borderRadius: 'var(--radius-none)',
                      border: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--canvas)',
                      color: 'var(--body)',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                    title="Open Vault Console to inspect and switch between stored documents"
                  >
                    <Database size={15} color="var(--primary)" />
                    <span>Open Vault ({vaultDocuments.length})</span>
                  </button>
                )}
              </div>

              <span style={{ fontSize: '12px', color: 'var(--faint)', marginTop: '12px', display: 'block' }}>
                PDF format • Max file size: 500 MB • Optimized for large files
              </span>

              {/* Compact Ingestion Status Capsule: Re-opens Batch Upload Modal */}
              {batchUploadState && (
                <div
                  onClick={() => setBatchModal(true)}
                  style={{
                    marginTop: '16px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    backgroundColor: batchUploadState.isActive
                      ? 'rgba(229, 50, 45, 0.05)'
                      : batchUploadState.failedCount > 0
                        ? '#FFFBEB'
                        : '#F0FDF4',
                    border: `1px solid ${batchUploadState.isActive
                      ? 'rgba(229, 50, 45, 0.25)'
                      : batchUploadState.failedCount > 0
                        ? 'rgba(217, 119, 6, 0.3)'
                        : 'rgba(5, 150, 105, 0.3)'
                      }`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    cursor: 'pointer',
                    width: '100%',
                    boxSizing: 'border-box',
                    transition: 'all 0.15s ease',
                  }}
                  title="Click to view full batch progress and item queue dialog"
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, overflow: 'hidden' }}>
                    {batchUploadState.isActive ? (
                      <Loader2 size={14} className="spin-slow" color="var(--primary)" />
                    ) : batchUploadState.failedCount > 0 ? (
                      <AlertTriangle size={14} color="#D97706" />
                    ) : (
                      <CheckCircle2 size={14} color="#059669" />
                    )}

                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
                      {batchUploadState.isActive
                        ? `Ingesting ${batchUploadState.current} of ${batchUploadState.total} (${batchUploadState.overallPercent}%)`
                        : batchUploadState.failedCount > 0
                          ? `Batch Complete (${batchUploadState.completedCount}/${batchUploadState.total} Succeeded)`
                          : `Batch Complete (${batchUploadState.completedCount} Files Ready)`}
                    </span>

                    {batchUploadState.isActive && (
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '220px',
                        }}
                      >
                        • {batchUploadState.currentFilename}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 600,
                        color: 'var(--primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      View Progress & Queue →
                    </span>
                    {!batchUploadState.isActive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearBatchUploadState();
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: '2px',
                          cursor: 'pointer',
                          color: 'var(--muted)',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                        title="Dismiss"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )}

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
      {/* Top Controls Toolbar: Grouped by Use Case (Interaction, Zoom, Presets, Markup) */}
      <div
        style={{
          width: '100%',
          height: '42px',
          borderBottom: '1px solid var(--neutral-1)',
          backgroundColor: 'var(--surface-alt)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          padding: '0 12px',
          boxSizing: 'border-box',
          zIndex: 15,
          whiteSpace: 'nowrap',
          overflowX: 'auto',
          flexShrink: 0,
        }}
      >
        {/* Left: Viewport & Navigation Tools Grouped by Use Case */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Tool Group 1: Interaction Mode (Pointer vs Pan) */}
          <div
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--canvas)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              padding: '2px',
              gap: '2px',
              boxSizing: 'border-box',
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={() => setIsPanMode(false)}
              style={{
                height: '22px',
                padding: '0 8px',
                borderRadius: 'var(--radius-xs)',
                background: !isPanMode ? 'var(--surface-alt)' : 'transparent',
                border: !isPanMode ? '1px solid var(--neutral-1)' : '1px solid transparent',
                boxShadow: !isPanMode ? '0 1px 2px rgba(0, 0, 0, 0.05)' : 'none',
                color: !isPanMode ? 'var(--primary)' : 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              title="Pointer / Selection Tool (V)"
            >
              <MousePointer size={13} />
            </button>
            <button
              type="button"
              onClick={() => setIsPanMode(true)}
              style={{
                height: '22px',
                padding: '0 8px',
                borderRadius: 'var(--radius-xs)',
                background: isPanMode ? 'var(--surface-alt)' : 'transparent',
                border: isPanMode ? '1px solid var(--neutral-1)' : '1px solid transparent',
                boxShadow: isPanMode ? '0 1px 2px rgba(0, 0, 0, 0.05)' : 'none',
                color: isPanMode ? 'var(--primary)' : 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              title="Pan Hand Tool (H)"
            >
              <Hand size={13} />
            </button>
          </div>

          {/* Group Divider */}
          <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

          {/* Tool Group 2: Consolidated Zoom Stepper Control */}
          <div
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              backgroundColor: 'var(--canvas)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              overflow: 'hidden',
              boxSizing: 'border-box',
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(25, z <= 100 ? z - 15 : z - 25))}
              style={{
                height: '100%',
                width: '26px',
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 'none',
                color: 'var(--body)',
                cursor: 'pointer',
                transition: 'background-color 0.15s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              title="Zoom Out (Ctrl + Scroll Down)"
            >
              <ZoomOut size={13} />
            </button>

            <button
              type="button"
              onClick={() => setZoom(100)}
              style={{
                height: '100%',
                padding: '0 8px',
                fontSize: '11px',
                fontWeight: 600,
                fontFamily: 'var(--font-mono)',
                color: 'var(--ink)',
                borderLeft: '1px solid var(--neutral-1)',
                borderRight: '1px solid var(--neutral-1)',
                backgroundColor: '#FFFFFF',
                borderTop: 'none',
                borderBottom: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: '46px',
                userSelect: 'none',
                transition: 'background-color 0.15s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FAFAFD')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#FFFFFF')}
              title="Current Zoom Level (Click to reset 100%)"
            >
              {zoom}%
            </button>

            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(500, z < 100 ? z + 15 : z + 25))}
              style={{
                height: '100%',
                width: '26px',
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 'none',
                color: 'var(--body)',
                cursor: 'pointer',
                transition: 'background-color 0.15s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              title="Zoom In (Ctrl + Scroll Up)"
            >
              <ZoomIn size={13} />
            </button>
          </div>

          {/* Group Divider */}
          <div style={{ width: '1px', height: '18px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

          {/* Tool Group 3: View Presets & Canvas Orientation */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {/* Fit Window */}
            <button
              type="button"
              onClick={handleFitPage}
              style={{
                height: '28px',
                padding: '0 9px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '12px',
                fontWeight: 500,
                gap: '5px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                color: 'var(--ink)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'var(--canvas)')}
              title="Fit Entire Sheet to Window"
            >
              <Maximize2 size={13} />
              <span>Fit Window</span>
            </button>

            {/* 1:1 Reset Button */}
            <button
              type="button"
              onClick={() => setZoom(100)}
              style={{
                height: '28px',
                padding: '0 8px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '11px',
                fontWeight: zoom === 100 ? 600 : 500,
                fontFamily: 'var(--font-mono)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: zoom === 100 ? '#FEF2F2' : 'var(--canvas)',
                color: zoom === 100 ? 'var(--primary)' : 'var(--muted)',
                border: zoom === 100 ? '1px solid rgba(229, 50, 45, 0.35)' : '1px solid var(--neutral-1)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
              onMouseEnter={(e) => {
                if (zoom !== 100) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
              }}
              onMouseLeave={(e) => {
                if (zoom !== 100) e.currentTarget.style.backgroundColor = 'var(--canvas)';
              }}
              title="1:1 (Actual Size / 100% Zoom)"
            >
              1:1
            </button>

            {/* Rotation Control */}
            <button
              type="button"
              onClick={rotateClockwise}
              style={{
                height: '28px',
                padding: '0 8px',
                borderRadius: 'var(--radius-sm)',
                fontSize: '12px',
                fontWeight: rotation !== 0 ? 600 : 500,
                gap: '5px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: rotation !== 0 ? '#FEF2F2' : 'var(--canvas)',
                border: rotation !== 0 ? '1px solid rgba(229, 50, 45, 0.35)' : '1px solid var(--neutral-1)',
                color: rotation !== 0 ? 'var(--primary)' : 'var(--ink)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
              onMouseEnter={(e) => {
                if (rotation === 0) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
              }}
              onMouseLeave={(e) => {
                if (rotation === 0) e.currentTarget.style.backgroundColor = 'var(--canvas)';
              }}
              title="Rotate Clockwise (90°)"
            >
              <RotateCw size={13} />
              <span>{rotation}°</span>
            </button>
          </div>
        </div>

        {/* Right: Search Highlights & Export Markup */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Highlight Box Toggle Button */}
          <button
            type="button"
            onClick={toggleHighlights}
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0 9px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              backgroundColor: showHighlights ? '#FEF2F2' : 'var(--canvas)',
              border: showHighlights ? '1px solid rgba(229, 50, 45, 0.35)' : '1px solid var(--neutral-1)',
              color: showHighlights ? 'var(--primary)' : 'var(--muted)',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (!showHighlights) e.currentTarget.style.backgroundColor = 'var(--canvas)';
            }}
            title={showHighlights ? "Highlight Boxes Visible: Click to hide (Hotkey: H)" : "Highlight Boxes Hidden: Click to reveal (Hotkey: H)"}
          >
            {showHighlights ? <Eye size={13} /> : <EyeOff size={13} />}
            <span>Highlights</span>
          </button>

          {/* Export Markup Quick Cycle Tool */}
          <button
            type="button"
            onClick={() => {
              if (exportMarkupStyle === 'CALLOUT_BOX') setExportMarkupStyle('HIGHLIGHT');
              else if (exportMarkupStyle === 'HIGHLIGHT') setExportMarkupStyle('NONE');
              else setExportMarkupStyle('CALLOUT_BOX');
            }}
            style={{
              height: '28px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0 9px',
              borderRadius: 'var(--radius-sm)',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              backgroundColor:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? '#FEF2F2'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '#FFFBEB'
                    : 'var(--canvas)',
              border:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? '1px solid rgba(229, 50, 45, 0.35)'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '1px solid #FCD34D'
                    : '1px solid var(--neutral-1)',
              color:
                exportMarkupStyle === 'CALLOUT_BOX'
                  ? 'var(--primary)'
                  : exportMarkupStyle === 'HIGHLIGHT'
                    ? '#D97706'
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
            {exportMarkupStyle === 'CALLOUT_BOX' ? (
              <Square size={12} strokeWidth={2.2} />
            ) : exportMarkupStyle === 'HIGHLIGHT' ? (
              <Highlighter size={12} strokeWidth={2.2} />
            ) : (
              <Square size={12} strokeWidth={1.5} color="var(--muted)" />
            )}
            <span>
              Export:{' '}
              {exportMarkupStyle === 'CALLOUT_BOX'
                ? 'CAD Box'
                : exportMarkupStyle === 'HIGHLIGHT'
                  ? 'Highlight'
                  : 'Clean'}
            </span>
          </button>
        </div>
      </div>

      {/* Real-time Ingestion Progress Strip when batch upload is active or completed */}
      <BatchUploadProgress variant="compact" />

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

                {/* Pass 1: Render crisp, high-readability highlight & CAD bounding boxes */}
                {showHighlights && pageHits.map((hit, idx) => {
                  const svgX = hit.bbox.x;
                  const svgY = currentPage.height_points - (hit.bbox.y + hit.bbox.height);
                  const color = getTierColor(hit.match_tier);
                  const globalIdx = searchResponse.hits.indexOf(hit);
                  const isTargetHit = globalIdx >= 0 && activeHitIndex === globalIdx;
                  const isHovered = globalIdx >= 0 && hoveredGlobalHitIdx === globalIdx;
                  const isExcluded = globalIdx >= 0 && excludedHitIndicesForExport.includes(globalIdx);
                  const isMarkupActive = exportMarkupStyle !== 'NONE' && !isExcluded;

                  return (
                    <g
                      key={`box-${idx}`}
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
                      {/* Outer Highlight / Callout Rectangle */}
                      {exportMarkupStyle === 'CALLOUT_BOX' ? (
                        <rect
                          x="-3"
                          y="-3"
                          width={hit.bbox.width + 6}
                          height={hit.bbox.height + 6}
                          rx="2"
                          fill="none"
                          stroke={isMarkupActive ? '#DC2626' : 'var(--muted)'}
                          strokeWidth={isTargetHit ? '3' : isHovered ? '2.5' : isMarkupActive ? '2' : '1.5'}
                          strokeDasharray={isExcluded ? '3,3' : 'none'}
                          className={isTargetHit ? 'pulsing-box' : undefined}
                          style={{
                            ['--pulse-color' as any]: '#DC2626',
                          }}
                        />
                      ) : (
                        <rect
                          x="-3"
                          y="-3"
                          width={hit.bbox.width + 6}
                          height={hit.bbox.height + 6}
                          rx="2"
                          fill="none"
                          stroke={color}
                          strokeWidth={isTargetHit ? '3' : isHovered ? '2.5' : '1.75'}
                          strokeDasharray={hit.match_tier === 'OCR_CONFUSION' ? '4,2' : 'none'}
                          className={isTargetHit ? 'pulsing-box' : undefined}
                          style={{
                            ['--pulse-color' as any]: color,
                          }}
                        />
                      )}

                      {/* Inner Shaded Highlight with multiply blend mode so underlying text stays completely crisp */}
                      <rect
                        x="0"
                        y="0"
                        width={hit.bbox.width}
                        height={hit.bbox.height}
                        fill={exportMarkupStyle === 'HIGHLIGHT' && isMarkupActive ? '#F59E0B' : color}
                        fillOpacity={
                          isExcluded
                            ? '0.06'
                            : exportMarkupStyle === 'HIGHLIGHT'
                              ? (isTargetHit ? '0.38' : isHovered ? '0.30' : '0.22')
                              : (isTargetHit ? '0.32' : isHovered ? '0.24' : '0.15')
                        }
                        rx="1"
                        style={{ mixBlendMode: 'multiply' }}
                      />
                    </g>
                  );
                })}

                {/* Pass 2: Floating Metadata Badge (Rendered ONLY for active hit or hovered hit to prevent clutter) */}
                {showHighlights && pageHits.map((hit, idx) => {
                  const svgX = hit.bbox.x;
                  const svgY = currentPage.height_points - (hit.bbox.y + hit.bbox.height);
                  const color = getTierColor(hit.match_tier);
                  const globalIdx = searchResponse.hits.indexOf(hit);
                  const isTargetHit = globalIdx >= 0 && activeHitIndex === globalIdx;
                  const isHovered = globalIdx >= 0 && hoveredGlobalHitIdx === globalIdx;

                  if (!isTargetHit && !isHovered) {
                    return null;
                  }

                  const isExcluded = globalIdx >= 0 && excludedHitIndicesForExport.includes(globalIdx);
                  const isMarkupActive = exportMarkupStyle !== 'NONE' && !isExcluded;

                  return (
                    <g
                      key={`badge-${idx}`}
                      transform={`translate(${svgX}, ${svgY})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      <g transform="translate(0, -10)">
                        <rect
                          x="0"
                          y="-14"
                          width={Math.max(120, hit.matched_text.length * 8 + (isMarkupActive ? 68 : 40))}
                          height="18"
                          rx="3"
                          fill="var(--ink)"
                          stroke={isMarkupActive && exportMarkupStyle === 'CALLOUT_BOX' ? '#DC2626' : color}
                          strokeWidth="1.5"
                          filter="drop-shadow(0 2px 4px rgba(0,0,0,0.25))"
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
                          {isMarkupActive && ` · [${exportMarkupStyle === 'CALLOUT_BOX' ? 'BOX' : 'HL'}]`}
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
