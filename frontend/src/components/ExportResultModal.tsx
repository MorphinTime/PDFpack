'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  CheckCircle2,
  Download,
  X,
  FileText,
  Loader2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  Layers,
  Sparkles,
  Clock,
  ShieldAlert,
  Pencil,
  RotateCcw,
} from 'lucide-react';
import { getExportDownloadUrl, downloadWorkPackBlob, renameExportWorkPack } from '../lib/api';

export const ExportResultModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModal,
    exportResult,
    document,
    selectedPages,
    workpackSheets,
    updateExportFilename,
  } = useWorkstationStore();

  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Rename state
  const docStem = document?.filename
    ? document.filename.replace(/\.[^/.]+$/, '').replace(/[^\w\-.]/g, '_')
    : workpackSheets.length > 0
      ? 'MultiSource_WorkPack'
      : 'WorkPack';

  const defaultStem = useMemo(() => {
    if (!exportResult) return 'WorkPack';
    const raw = exportResult.filename || `${docStem}_${exportResult.output_pages}p.pdf`;
    return raw.replace(/\.pdf$/i, '');
  }, [exportResult?.filename, exportResult?.output_pages, docStem]);

  const [customStem, setCustomStem] = useState<string>(defaultStem);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState<string>(defaultStem);
  const [editError, setEditError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSavingRename, setIsSavingRename] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync state whenever active exportResult changes
  useEffect(() => {
    setCustomStem(defaultStem);
    setEditValue(defaultStem);
    setIsEditing(false);
    setEditError(null);
  }, [defaultStem, exportResult?.export_id]);

  // Focus and select input on entering edit mode
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  if (!exportModalOpen || !exportResult) return null;

  const finalFilename = `${customStem}.pdf`;
  const finalDownloadUrl = exportResult
    ? getExportDownloadUrl(
        `/api/v1/exports/${exportResult.export_id}/download/${encodeURIComponent(finalFilename)}`
      )
    : '';

  // Copy helper with brief visual confirmation
  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopiedField(fieldName);
        setTimeout(() => {
          setCopiedField((cur) => (cur === fieldName ? null : cur));
        }, 2000);
      }
    } catch (err) {
      console.warn('Clipboard copy failed:', err);
    }
  };

  const handleSaveRename = async () => {
    const raw = editValue.trim();
    if (!raw) {
      setEditError('Filename cannot be empty.');
      return;
    }
    // Sanitize illegal path/OS characters: / \ : * ? " < > | and strip duplicate .pdf
    const sanitized = raw.replace(/\.pdf$/i, '').replace(/[/\\:*?"<>|\x00-\x1F\x7F]/g, '_').trim();
    if (!sanitized) {
      setEditError('Please enter a valid filename.');
      return;
    }

    const newFilename = `${sanitized}.pdf`;
    setCustomStem(sanitized);
    setIsEditing(false);
    setEditError(null);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);

    // Update frontend store immediately
    updateExportFilename(newFilename);

    // Persist to backend
    if (exportResult?.export_id) {
      setIsSavingRename(true);
      try {
        await renameExportWorkPack(exportResult.export_id, newFilename);
      } catch (err) {
        console.warn('Backend rename persistence failed (non-critical):', err);
      } finally {
        setIsSavingRename(false);
      }
    }
  };

  const handleCancelRename = () => {
    setEditValue(customStem);
    setIsEditing(false);
    setEditError(null);
  };

  const handleResetToOriginal = async () => {
    const origFilename = `${defaultStem}.pdf`;
    setCustomStem(defaultStem);
    setEditValue(defaultStem);
    setIsEditing(false);
    setEditError(null);
    updateExportFilename(origFilename);
    if (exportResult?.export_id) {
      try {
        await renameExportWorkPack(exportResult.export_id, origFilename);
      } catch (err) {
        console.warn('Reset persistence failed:', err);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleCancelRename();
    }
  };

  const handleDownload = async () => {
    if (!exportResult) return;
    setIsDownloading(true);
    setDownloadError(null);
    try {
      const downloadPath = `/api/v1/exports/${exportResult.export_id}/download/${encodeURIComponent(finalFilename)}`;
      await downloadWorkPackBlob(downloadPath, finalFilename);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 4000);
    } catch (err: any) {
      console.error('Work pack download failed:', err);
      setDownloadError(err.message || 'Download streaming failed. You can use the direct link below.');
    } finally {
      setIsDownloading(false);
    }
  };


  return (
    <div
      className="modal-backdrop"
      onClick={() => setExportModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        className="modal-surface"
        style={{
          width: '740px',
          maxWidth: '94vw',
          maxHeight: '90vh',
          fontFamily: 'var(--font-sans)',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 'var(--radius-sm)',
          boxShadow: 'var(--shadow-md)',
          backgroundColor: 'var(--surface-alt)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '20px 28px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: '#F0FDF4',
                border: '1px solid rgba(5, 150, 105, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#059669',
                flexShrink: 0,
              }}
            >
              <CheckCircle2 size={24} />
            </div>
            <div>
              <h3
                id="export-modal-title"
                style={{
                  fontSize: '17px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  margin: 0,
                  letterSpacing: '-0.01em',
                }}
              >
                Work Pack Ready for Download
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '3px', margin: 0 }}>
                Your selected pages have been extracted and verified with zero quality loss.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportModal(false)}
            className="btn-ghost"
            style={{
              height: '34px',
              width: '34px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            title="Close modal (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Content */}
        <div
          style={{
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
            backgroundColor: 'var(--canvas)',
            overflowY: 'auto',
          }}
        >
          {/* Target File Card */}
          <div
            style={{
              padding: '18px 20px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              boxShadow: 'var(--shadow-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: 1 }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: 'var(--primary)',
                }}
              >
                <FileText size={22} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <span
                  style={{
                    fontSize: '11px',
                    textTransform: 'uppercase',
                    color: 'var(--muted)',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                  }}
                >
                  Exported PDF Document
                </span>
                {isEditing ? (
                  <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          border: editError ? '1px solid #DC2626' : '1.5px solid var(--primary)',
                          borderRadius: 'var(--radius-xs)',
                          backgroundColor: '#FFFFFF',
                          boxShadow: '0 0 0 2px rgba(229, 50, 45, 0.12)',
                          overflow: 'hidden',
                          maxWidth: '420px',
                          flex: 1,
                        }}
                      >
                        <input
                          ref={inputRef}
                          type="text"
                          value={editValue}
                          onChange={(e) => {
                            setEditValue(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onKeyDown={handleKeyDown}
                          placeholder="Enter file name..."
                          className="font-mono"
                          style={{
                            border: 'none',
                            outline: 'none',
                            padding: '6px 10px',
                            fontSize: '13px',
                            fontWeight: 600,
                            color: 'var(--ink)',
                            width: '100%',
                            minWidth: '200px',
                            background: 'transparent',
                          }}
                          aria-label="Rename export file"
                        />
                        <span
                          style={{
                            padding: '6px 8px',
                            fontSize: '12px',
                            fontFamily: 'monospace',
                            fontWeight: 600,
                            color: 'var(--muted)',
                            backgroundColor: 'var(--canvas)',
                            borderLeft: '1px solid var(--neutral-1)',
                            userSelect: 'none',
                          }}
                        >
                          .pdf
                        </span>
                      </div>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          id="save-rename-btn"
                          onClick={handleSaveRename}
                          disabled={isSavingRename}
                          className="btn-primary"
                          style={{
                            height: '32px',
                            padding: '0 12px',
                            fontSize: '12px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {isSavingRename ? <Loader2 size={13} className="spin-slow" /> : <Check size={13} />}
                          Save
                        </button>

                        <button
                          type="button"
                          onClick={handleCancelRename}
                          className="btn-secondary"
                          style={{
                            height: '32px',
                            padding: '0 10px',
                            fontSize: '12px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <X size={13} />
                          Cancel
                        </button>

                        {editValue !== defaultStem && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditValue(defaultStem);
                              setEditError(null);
                            }}
                            className="btn-ghost"
                            style={{
                              height: '32px',
                              padding: '0 8px',
                              fontSize: '11px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              color: 'var(--muted)',
                            }}
                            title="Reset to default generated filename"
                          >
                            <RotateCcw size={11} />
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    {editError ? (
                      <span style={{ fontSize: '11px', color: '#DC2626', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <AlertCircle size={12} />
                        {editError}
                      </span>
                    ) : (
                      <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        Press <strong>Enter</strong> to save, <strong>Esc</strong> to cancel. Invalid characters (/ \ : * ? &quot; &lt; &gt; |) will be sanitized.
                      </span>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
                    <div
                      onClick={() => {
                        setIsEditing(true);
                        setEditValue(customStem);
                        setEditError(null);
                      }}
                      title="Click to rename file"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                        padding: '2px 6px',
                        marginLeft: '-6px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'transparent',
                        transition: 'background-color 0.15s ease',
                        maxWidth: '100%',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--canvas)')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                    >
                      <p
                        className="font-mono"
                        style={{
                          fontSize: '14px',
                          fontWeight: 600,
                          color: 'var(--ink)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          margin: 0,
                        }}
                        title={finalFilename}
                      >
                        {finalFilename}
                      </p>
                      <span
                        style={{
                          fontSize: '11px',
                          color: 'var(--primary)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          padding: '1px 6px',
                          borderRadius: 'var(--radius-xs)',
                          backgroundColor: 'rgba(229, 50, 45, 0.08)',
                          fontWeight: 600,
                        }}
                      >
                        <Pencil size={11} />
                        Rename
                      </span>
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(finalFilename, 'filename')}
                        title="Copy filename"
                        style={{
                          background: 'none',
                          border: '1px solid var(--neutral-1)',
                          cursor: 'pointer',
                          color: copiedField === 'filename' ? '#059669' : 'var(--muted)',
                          padding: '2px 6px',
                          borderRadius: 'var(--radius-xs)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          fontWeight: 500,
                          backgroundColor: 'var(--surface-alt)',
                        }}
                      >
                        {copiedField === 'filename' ? (
                          <>
                            <Check size={12} style={{ color: '#059669' }} />
                            <span style={{ color: '#059669', fontWeight: 600 }}>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={12} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      {customStem !== defaultStem && (
                        <button
                          type="button"
                          onClick={handleResetToOriginal}
                          title={`Reset to original: ${defaultStem}.pdf`}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--muted)',
                            padding: '2px 6px',
                            borderRadius: 'var(--radius-xs)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            fontSize: '11px',
                          }}
                        >
                          <RotateCcw size={11} />
                          <span>Reset</span>
                        </button>
                      )}

                      {saveSuccess && (
                        <span
                          style={{
                            fontSize: '11px',
                            color: '#059669',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <Check size={12} />
                          Renamed!
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {document?.filename && (
                  <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                    Source: {document.filename}
                  </p>
                )}
                {exportResult.markup_style_applied && exportResult.markup_style_applied !== 'NONE' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: '10px',
                        backgroundColor: exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#FEF2F2' : '#FFFBEB',
                        color: exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#DC2626' : '#D97706',
                        border: `1px solid ${exportResult.markup_style_applied === 'CALLOUT_BOX' ? '#FCA5A5' : '#FDE68A'}`,
                      }}
                    >
                      ✓ {exportResult.annotations_count || 0} {exportResult.markup_style_applied === 'CALLOUT_BOX' ? 'CAD Callout Boxes' : 'Highlights'} Embedded
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                justifyContent: 'center',
                flexShrink: 0,
                borderLeft: '1px solid var(--neutral-1)',
                paddingLeft: '16px',
              }}
            >
              <span
                style={{
                  fontSize: '18px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                }}
              >
                {exportResult.output_pages} Pages
              </span>
            </div>
          </div>

          {/* Safety Notice (Only shown if unindexed pages or override applied) */}
          {exportResult.warning_watermark_applied && (
            <div
              style={{
                padding: '12px 16px',
                backgroundColor: '#FEF9E7',
                border: '1px solid rgba(217, 119, 6, 0.35)',
                borderRadius: 'var(--radius-sm)',
                color: '#92400E',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <ShieldAlert size={18} style={{ flexShrink: 0, color: '#D97706' }} />
              <span>
                <strong>Safety Notice:</strong> Some sheets have partial coverage or were exported with an override. An indelible warning banner is stamped on those sheets.
              </span>
            </div>
          )}

          {/* Key Facts (Clean 3-Column Deck) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#F0F9FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#0284C7',
                  flexShrink: 0,
                }}
              >
                <Layers size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Compiled Sheets
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)', margin: '2px 0 0 0' }}>
                  {workpackSheets.length > 0 ? workpackSheets.length : selectedPages.length} Sheets Included
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#F0FDF4',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#059669',
                  flexShrink: 0,
                }}
              >
                <Sparkles size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Vector Quality
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: '#059669', margin: '2px 0 0 0' }}>
                  100% Lossless
                </p>
              </div>
            </div>

            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: '#FFFBEB',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#D97706',
                  flexShrink: 0,
                }}
              >
                <Clock size={18} />
              </div>
              <div>
                <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  Storage Window
                </span>
                <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)', margin: '2px 0 0 0' }}>
                  Available 7 Days
                </p>
              </div>
            </div>
          </div>

          {/* Included Sheets Sequence */}
          {(workpackSheets.length > 0 || selectedPages.length > 0) && (
            <div
              style={{
                padding: '14px 18px',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                  Included Sheets in Order
                </span>
                <span style={{ fontSize: '11px', color: '#059669', fontWeight: 600 }}>
                  Sequence preserved
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px',
                  alignItems: 'center',
                  maxHeight: '120px',
                  overflowY: 'auto',
                }}
              >
                {workpackSheets.length > 0
                  ? workpackSheets.map((sheet, i) => (
                    <div
                      key={sheet.id || i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--neutral-1)',
                        fontSize: '11.5px',
                      }}
                    >
                      <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                        #{i + 1}
                      </span>
                      <span style={{ fontSize: '10px', color: 'var(--muted)', fontWeight: 600 }}>
                        [{sheet.documentName.length > 14 ? sheet.documentName.slice(0, 12) + '...' : sheet.documentName}]
                      </span>
                      <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Sheet {sheet.pageNumber}</span>
                    </div>
                  ))
                  : selectedPages.map((pageNumber, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--neutral-1)',
                        fontSize: '12px',
                      }}
                    >
                      <span className="font-mono" style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 700 }}>
                        #{i + 1}
                      </span>
                      <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Sheet {pageNumber}</span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* SHA-256 Checksum Box (Clean & simple copy) */}
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '14px',
            }}
          >
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase' }}>
                SHA-256 Verification Hash
              </span>
              <p
                className="font-mono"
                style={{
                  fontSize: '12px',
                  color: 'var(--ink)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  marginTop: '2px',
                  margin: '2px 0 0 0',
                }}
                title={exportResult.output_sha256}
              >
                {exportResult.output_sha256}
              </p>
            </div>

            <button
              type="button"
              onClick={() => copyToClipboard(exportResult.output_sha256, 'sha256')}
              className="btn-ghost"
              style={{
                height: '32px',
                padding: '0 12px',
                fontSize: '12px',
                gap: '6px',
                flexShrink: 0,
                color: copiedField === 'sha256' ? '#059669' : 'var(--ink)',
                borderColor: copiedField === 'sha256' ? '#059669' : 'var(--neutral-1)',
              }}
            >
              {copiedField === 'sha256' ? (
                <>
                  <Check size={13} style={{ color: '#059669' }} />
                  <span style={{ color: '#059669', fontWeight: 600 }}>Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={13} />
                  <span>Copy Hash</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Download Error Banner */}
        {downloadError && (
          <div
            style={{
              padding: '10px 16px',
              backgroundColor: '#FDF2F2',
              border: '1px solid rgba(229, 50, 45, 0.3)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--primary)',
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              margin: '0 28px 10px 28px',
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Modal Footer */}
        <div
          style={{
            padding: '16px 28px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          {/* Direct link alternative */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>Trouble downloading?</span>
            <a
              href={finalDownloadUrl}
              download={finalFilename}
              target="_self"
              rel="noopener noreferrer"
              style={{
                fontSize: '12px',
                color: 'var(--primary)',
                textDecoration: 'underline',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              Direct Link
              <ExternalLink size={11} />
            </a>
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              type="button"
              onClick={() => setExportModal(false)}
              className="btn-secondary"
              style={{
                height: '38px',
                padding: '0 16px',
                fontSize: '13px',
                color: 'var(--body)',
              }}
            >
              Close
            </button>

            <button
              type="button"
              id="download-workpack-btn"
              onClick={handleDownload}
              disabled={isDownloading}
              className="btn-primary"
              style={{
                height: '38px',
                padding: '0 20px',
                fontSize: '13px',
              }}
            >
              {isDownloading ? (
                <>
                  <Loader2 size={15} className="spin-slow" />
                  <span>Downloading...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <CheckCircle2 size={15} />
                  <span>Downloaded!</span>
                </>
              ) : (
                <>
                  <Download size={15} />
                  <span>Download Work Pack (.PDF)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
