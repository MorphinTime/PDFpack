'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback, useId } from 'react';
import {
  Download,
  X,
  FileText,
  Loader2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  Pencil,
  RotateCcw,
  ChevronDown,
  Eye,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import {
  getExportDownloadUrl,
  downloadWorkPackBlob,
  fetchWorkPackBlob,
  renameExportWorkPack,
} from '../lib/api';

const COLLAPSED_SHEET_THRESHOLD = 4;
const COLLAPSED_SHEET_VISIBLE = 3;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

function formatExpiry(expiresAt?: string): { short: string; full: string } {
  if (!expiresAt) {
    return { short: '7 days', full: '7 days from export' };
  }
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime())) {
    return { short: '7 days', full: '7 days from export' };
  }
  if (parsed.getTime() <= Date.now()) {
    return { short: 'Expired', full: 'Expired' };
  }
  const short = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(parsed);
  const full = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
  return { short, full };
}

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

interface CopyMorphButtonProps {
  copied: boolean;
  onClick: () => void;
  label?: string;
  copiedLabel?: string;
  title: string;
  variant?: 'hero' | 'detail';
}

const CopyMorphButton: React.FC<CopyMorphButtonProps> = ({
  copied,
  onClick,
  label = 'Copy',
  copiedLabel = 'Copied',
  title,
  variant = 'hero',
}) => {
  const cls =
    variant === 'hero'
      ? `erm-icon-action${copied ? ' erm-icon-action--copied' : ''}`
      : `btn-ghost erm-copy-btn${copied ? ' erm-copy-btn--copied' : ''}`;

  return (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      title={title}
      aria-label={copied ? copiedLabel : title}
    >
      <span className="erm-copy-glyphs" aria-hidden="true">
        <span className="erm-copy-glyph erm-copy-glyph--copy">
          <Copy size={13} strokeWidth={1.5} />
        </span>
        <span className="erm-copy-glyph erm-copy-glyph--check">
          <Check size={13} strokeWidth={2} />
        </span>
      </span>
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
};

interface SheetEntry {
  key: string;
  index: number;
  documentName: string;
  pageNumber: number;
  outputPage: number;
}

export const ExportResultModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModal,
    exportResult,
    document: activeDocument,
    selectedPages,
    workpackSheets,
    updateExportFilename,
  } = useWorkstationStore();

  const titleId = useId();
  const descId = useId();
  const detailsPanelId = useId();
  const extraSheetsId = useId();

  const surfaceRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const downloadBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isEditingRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fileSizeBytes, setFileSizeBytes] = useState<number | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sheetsExpanded, setSheetsExpanded] = useState(false);

  const docStem = activeDocument?.filename
    ? activeDocument.filename.replace(/\.[^/.]+$/, '').replace(/[^\w\-.]/g, '_')
    : workpackSheets.length > 0
      ? 'MultiSource_WorkPack'
      : 'WorkPack';

  const defaultStem = useMemo(() => {
    if (!exportResult) return 'WorkPack';
    const raw = exportResult.filename || `${docStem}_${exportResult.output_pages}p.pdf`;
    return raw.replace(/\.pdf$/i, '');
  }, [exportResult, docStem]);

  const [customStem, setCustomStem] = useState<string>(defaultStem);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState<string>(defaultStem);
  const [editError, setEditError] = useState<string | null>(null);
  const [renameWarning, setRenameWarning] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isSavingRename, setIsSavingRename] = useState(false);
  const [shakeCount, setShakeCount] = useState(0);

  // React 19 state reset when export changes or modal reopens (avoids cascading setState in effects)
  const exportKey = `${exportResult?.export_id ?? ''}::${defaultStem}`;
  const [prevExportKey, setPrevExportKey] = useState(exportKey);
  const [prevModalOpen, setPrevModalOpen] = useState(exportModalOpen);

  if (exportKey !== prevExportKey) {
    setPrevExportKey(exportKey);
    setCustomStem(defaultStem);
    setEditValue(defaultStem);
    setIsEditing(false);
    setEditError(null);
    setRenameWarning(null);
    setSaveSuccess(false);
    setActionError(null);
    setDownloadSuccess(false);
    setFileSizeBytes(null);
    setCopiedField(null);
    setDetailsOpen(false);
    setSheetsExpanded(false);
  }

  if (exportModalOpen !== prevModalOpen) {
    setPrevModalOpen(exportModalOpen);
    if (exportModalOpen) {
      setActionError(null);
      setDownloadSuccess(false);
      setSaveSuccess(false);
      setRenameWarning(null);
      setIsEditing(false);
      setEditError(null);
    }
  }

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    isEditingRef.current = isEditing;
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const { shouldRender, isExiting } = useModalPresence(exportModalOpen);

  // Focus management: move focus into modal, trap Tab, restore on close
  useEffect(() => {
    if (!exportModalOpen) return;

    previousFocusRef.current =
      typeof window !== 'undefined' && window.document.activeElement instanceof HTMLElement
        ? window.document.activeElement
        : null;

    const raf = requestAnimationFrame(() => {
      downloadBtnRef.current?.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isEditingRef.current) return;
        e.preventDefault();
        setExportModal(false);
        return;
      }

      if (e.key === 'Tab' && surfaceRef.current) {
        const focusable = Array.from(
          surfaceRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => {
          if (el.offsetParent === null) return false;
          const style = window.getComputedStyle(el);
          return style.visibility !== 'hidden';
        });

        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = window.document.activeElement;

        if (e.shiftKey) {
          if (active === first || !surfaceRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !surfaceRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current && window.document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [exportModalOpen, setExportModal]);

  const rawSheetCount =
    workpackSheets.length > 0 ? workpackSheets.length : selectedPages.length;
  const coverIncluded = Boolean(
    exportResult && rawSheetCount > 0 && exportResult.output_pages === rawSheetCount + 1
  );

  const sheetEntries = useMemo<SheetEntry[]>(() => {
    const startPage = coverIncluded ? 2 : 1;
    if (workpackSheets.length > 0) {
      return workpackSheets.map((sheet, i) => ({
        key: sheet.id || `sheet-${i}`,
        index: i + 1,
        documentName: sheet.documentName || activeDocument?.filename || 'Document',
        pageNumber: sheet.pageNumber,
        outputPage: startPage + i,
      }));
    }
    return selectedPages.map((pageNumber, i) => ({
      key: `page-${pageNumber}-${i}`,
      index: i + 1,
      documentName: activeDocument?.filename || 'Document',
      pageNumber,
      outputPage: startPage + i,
    }));
  }, [workpackSheets, selectedPages, activeDocument?.filename, coverIncluded]);

  if (!shouldRender || !exportResult) return null;

  const finalFilename = `${customStem}.pdf`;
  const downloadPath = `/api/v1/exports/${exportResult.export_id}/download/${encodeURIComponent(finalFilename)}`;
  const finalDownloadUrl = getExportDownloadUrl(downloadPath);
  const totalPages = exportResult.output_pages;
  const expiry = formatExpiry(exportResult.expires_at);
  const hasMarkups = Boolean(
    exportResult.markup_style_applied && exportResult.markup_style_applied !== 'NONE'
  );
  const markupCount = exportResult.annotations_count || 0;
  const markupLabel =
    exportResult.markup_style_applied === 'CALLOUT_BOX'
      ? pluralize(markupCount, 'callout box', 'callout boxes')
      : pluralize(markupCount, 'highlight', 'highlights');

  const subtitleText =
    rawSheetCount > 0
      ? coverIncluded
        ? `${rawSheetCount} ${pluralize(rawSheetCount, 'sheet', 'sheets')} plus cover page, copied without re-encoding`
        : `${rawSheetCount} ${pluralize(rawSheetCount, 'sheet', 'sheets')} copied without re-encoding`
      : 'Selected pages copied without re-encoding';

  const shouldCollapseSheets = sheetEntries.length > COLLAPSED_SHEET_THRESHOLD;
  const visibleSheets = shouldCollapseSheets
    ? sheetEntries.slice(0, COLLAPSED_SHEET_VISIBLE)
    : sheetEntries;
  const hiddenSheets = shouldCollapseSheets
    ? sheetEntries.slice(COLLAPSED_SHEET_VISIBLE)
    : [];

  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        setCopiedField(fieldName);
        scheduleTimeout(() => {
          setCopiedField((cur) => (cur === fieldName ? null : cur));
        }, 2000);
      }
    } catch (err) {
      console.warn('Clipboard copy failed:', err);
    }
  };

  const startRename = () => {
    setEditValue(customStem);
    setEditError(null);
    setRenameWarning(null);
    setIsEditing(true);
  };

  const handleSaveRename = async () => {
    const raw = editValue.trim();
    if (!raw) {
      setEditError('Enter a file name.');
      setShakeCount((c) => c + 1);
      inputRef.current?.focus();
      return;
    }

    const sanitized = raw
      .replace(/\.pdf$/i, '')
      .replace(/[/\\:*?"<>|\x00-\x1F\x7F]/g, '_')
      .trim();

    if (!sanitized) {
      setEditError('Enter a valid file name.');
      setShakeCount((c) => c + 1);
      inputRef.current?.focus();
      return;
    }

    const newFilename = `${sanitized}.pdf`;
    setCustomStem(sanitized);
    setIsEditing(false);
    setEditError(null);
    setRenameWarning(null);
    setSaveSuccess(true);
    scheduleTimeout(() => setSaveSuccess(false), 2600);

    updateExportFilename(newFilename);

    setIsSavingRename(true);
    try {
      await renameExportWorkPack(exportResult.export_id, newFilename);
    } catch (err) {
      console.warn('Backend rename persistence failed:', err);
      setRenameWarning('Name applies to this download, but could not be saved on the server.');
    } finally {
      setIsSavingRename(false);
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
    setRenameWarning(null);
    updateExportFilename(origFilename);
    try {
      await renameExportWorkPack(exportResult.export_id, origFilename);
    } catch (err) {
      console.warn('Reset persistence failed:', err);
    }
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCancelRename();
    }
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    setActionError(null);
    try {
      const size = await downloadWorkPackBlob(downloadPath, finalFilename);
      if (typeof size === 'number' && size > 0) {
        setFileSizeBytes(size);
      }
      setDownloadSuccess(true);
      scheduleTimeout(() => setDownloadSuccess(false), 3500);
    } catch (err: unknown) {
      console.error('WorkPack download failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Could not download the file. Try the direct link instead.';
      setActionError(message);
    } finally {
      setIsDownloading(false);
    }
  };

  const handlePreview = async () => {
    setActionError(null);
    const popup = window.open('', '_blank');
    if (!popup) {
      setActionError('Pop-up blocked. Allow pop-ups for this site or use Direct link.');
      return;
    }
    popup.opener = null;
    setIsPreviewing(true);
    try {
      const blob = await fetchWorkPackBlob(downloadPath);
      if (blob.size > 0) {
        setFileSizeBytes(blob.size);
      }
      const pdfBlob =
        blob.type === 'application/pdf'
          ? blob
          : new Blob([blob], { type: 'application/pdf' });
      const blobUrl = window.URL.createObjectURL(pdfBlob);
      popup.location.href = blobUrl;
      scheduleTimeout(() => {
        window.URL.revokeObjectURL(blobUrl);
      }, 60_000);
    } catch (err: unknown) {
      popup.close();
      console.error('WorkPack preview failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Could not open preview. Try downloading the PDF instead.';
      setActionError(message);
    } finally {
      setIsPreviewing(false);
    }
  };

  const showSourceSha = Boolean(
    exportResult.source_sha256 &&
      exportResult.source_sha256 !== exportResult.output_sha256
  );

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={() => setExportModal(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      <div
        ref={surfaceRef}
        className={`modal-surface erm-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Success Tick (470ms draw) */}
        <div className="erm-header">
          <div className="erm-header-main">
            <div className="erm-tick-wrap" aria-hidden="true">
              <svg className="erm-tick-svg" viewBox="0 0 40 40">
                <circle className="erm-tick-circle" cx="20" cy="20" r="18" />
                <path className="erm-tick-check" d="M12.5 20.5L17.5 25.5L27.5 15" />
              </svg>
            </div>
            <div>
              <h3 id={titleId} className="erm-title">
                WorkPack ready
              </h3>
              <p id={descId} className="erm-subtitle">
                {subtitleText}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportModal(false)}
            className="btn-ghost erm-close-btn"
            aria-label="Close modal"
            title="Close (Esc)"
          >
            <X size={17} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="erm-body">
          {/* Primary Hero File Card */}
          <div
            className={`erm-file-card erm-cascade${isEditing ? ' erm-file-card--editing' : ''}${saveSuccess ? ' erm-file-card--saved' : ''}`}
            style={{ '--erm-delay': '60ms' } as React.CSSProperties}
          >
            <div className="erm-file-top">
              <div className="erm-doc-badge" aria-hidden="true">
                <FileText size={19} strokeWidth={1.5} />
                <span className="erm-doc-badge-ext">PDF</span>
              </div>

              <div className="erm-file-main">
                <div className="erm-file-label-row">
                  <span className="erm-file-eyebrow">Exported file</span>
                  {saveSuccess && (
                    <span className="erm-saved-pill motion-pop-check" role="status">
                      <Check size={11} strokeWidth={2.2} aria-hidden="true" />
                      Renamed
                    </span>
                  )}
                </div>

                {isEditing ? (
                  <div className="erm-rename-wrap">
                    <div className="erm-rename-row">
                      <div
                        key={shakeCount}
                        className={`erm-rename-input-group${editError ? ' erm-rename-input-group--error motion-shake' : ''}`}
                      >
                        <input
                          ref={inputRef}
                          type="text"
                          value={editValue}
                          onChange={(e) => {
                            setEditValue(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onKeyDown={handleRenameKeyDown}
                          placeholder="File name"
                          className="erm-rename-input"
                          aria-label="Rename export file"
                          aria-invalid={editError ? true : undefined}
                        />
                        <span className="erm-rename-ext">.pdf</span>
                      </div>

                      <button
                        type="button"
                        id="save-rename-btn"
                        onClick={handleSaveRename}
                        disabled={isSavingRename}
                        className="btn-primary erm-rename-btn"
                      >
                        {isSavingRename ? (
                          <Loader2 size={13} className="spin-slow" aria-hidden="true" />
                        ) : (
                          <Check size={13} strokeWidth={2} aria-hidden="true" />
                        )}
                        Save
                      </button>

                      <button
                        type="button"
                        onClick={handleCancelRename}
                        className="btn-ghost erm-rename-btn"
                      >
                        Cancel
                      </button>
                    </div>

                    {editError ? (
                      <span className="erm-rename-error" role="alert">
                        <AlertCircle size={12} aria-hidden="true" />
                        {editError}
                      </span>
                    ) : (
                      <span className="erm-rename-hint">
                        Enter to save, Esc to cancel. Invalid path characters become underscores.
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="erm-filename-row">
                    <button
                      type="button"
                      className="erm-filename-trigger"
                      onClick={startRename}
                      title={`Click to rename ${finalFilename}`}
                    >
                      <span className="erm-filename-text">{finalFilename}</span>
                    </button>

                    <div className="erm-filename-actions">
                      <button
                        type="button"
                        className="erm-icon-action"
                        onClick={startRename}
                        title="Rename file"
                      >
                        <Pencil size={12} strokeWidth={1.5} aria-hidden="true" />
                        <span>Rename</span>
                      </button>

                      <CopyMorphButton
                        copied={copiedField === 'filename'}
                        onClick={() => copyToClipboard(finalFilename, 'filename')}
                        title="Copy filename"
                        variant="hero"
                      />

                      {customStem !== defaultStem && (
                        <button
                          type="button"
                          className="erm-icon-action erm-icon-action--icon-only"
                          onClick={handleResetToOriginal}
                          title={`Restore ${defaultStem}.pdf`}
                          aria-label="Restore original filename"
                        >
                          <RotateCcw size={12} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {renameWarning && (
                  <span className="erm-rename-error" role="alert">
                    <AlertCircle size={12} aria-hidden="true" />
                    {renameWarning}
                  </span>
                )}
              </div>
            </div>

            {/* Scannable Meta Summary Strip */}
            <div className="erm-meta-strip">
              <span className="erm-meta-item">
                <span className="erm-meta-strong">
                  <RollingNumber value={totalPages} ariaLive="polite" />
                </span>{' '}
                {pluralize(totalPages, 'page', 'pages')}
              </span>

              {coverIncluded && (
                <>
                  <span className="erm-meta-dot" aria-hidden="true" />
                  <span className="erm-meta-item">
                    {rawSheetCount} {pluralize(rawSheetCount, 'sheet', 'sheets')} + cover
                  </span>
                </>
              )}

              {fileSizeBytes !== null && (
                <>
                  <span className="erm-meta-dot" aria-hidden="true" />
                  <span className="erm-meta-item">{formatFileSize(fileSizeBytes)}</span>
                </>
              )}

              <span className="erm-meta-dot" aria-hidden="true" />
              <span className="erm-meta-item">Lossless</span>

              {hasMarkups && (
                <>
                  <span className="erm-meta-dot" aria-hidden="true" />
                  <span className="erm-meta-chip">
                    <Check size={11} strokeWidth={2.2} aria-hidden="true" />
                    <RollingNumber value={markupCount} ariaLive="polite" /> {markupLabel} embedded
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Conditional Safety Notice */}
          {exportResult.warning_watermark_applied && (
            <div
              className="erm-warning erm-cascade"
              style={{ '--erm-delay': '95ms' } as React.CSSProperties}
              role="alert"
            >
              <ShieldAlert size={16} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                Some sheets were only partly indexed or exported with an override. A warning banner is stamped on those sheets.
              </span>
            </div>
          )}

          {/* Included Pages Sequence */}
          {(coverIncluded || sheetEntries.length > 0) && (
            <div
              className="erm-section-card erm-cascade"
              style={{ '--erm-delay': '110ms' } as React.CSSProperties}
            >
              <div className="erm-section-header">
                <div className="erm-section-title-group">
                  <span className="erm-section-title">Included pages</span>
                  <span className="erm-count-badge">{totalPages}</span>
                </div>
                <span className="erm-section-meta">Export order</span>
              </div>

              <div className="erm-sheet-list">
                {coverIncluded && (
                  <div className="erm-sheet-row erm-sheet-row--cover">
                    <div className="erm-sheet-left">
                      <span className="erm-sheet-idx erm-sheet-idx--cover">Cover</span>
                      <span className="erm-sheet-doc">WorkPack cover page</span>
                    </div>
                    <div className="erm-sheet-right">
                      <span className="erm-sheet-out">p. 1</span>
                    </div>
                  </div>
                )}

                {visibleSheets.map((entry) => (
                  <div key={entry.key} className="erm-sheet-row">
                    <div className="erm-sheet-left">
                      <span className="erm-sheet-idx">#{entry.index}</span>
                      <span className="erm-sheet-doc" title={entry.documentName}>
                        {entry.documentName}
                      </span>
                    </div>
                    <div className="erm-sheet-right">
                      <span className="erm-sheet-tag">Sheet {entry.pageNumber}</span>
                      <span className="erm-sheet-out">p. {entry.outputPage}</span>
                    </div>
                  </div>
                ))}
              </div>

              {hiddenSheets.length > 0 && (
                <>
                  <div
                    id={extraSheetsId}
                    className="erm-accordion"
                    data-open={sheetsExpanded}
                  >
                    <div className="erm-accordion-clip">
                      <div className="erm-accordion-inner erm-sheet-list">
                        {hiddenSheets.map((entry) => (
                          <div key={entry.key} className="erm-sheet-row">
                            <div className="erm-sheet-left">
                              <span className="erm-sheet-idx">#{entry.index}</span>
                              <span className="erm-sheet-doc" title={entry.documentName}>
                                {entry.documentName}
                              </span>
                            </div>
                            <div className="erm-sheet-right">
                              <span className="erm-sheet-tag">Sheet {entry.pageNumber}</span>
                              <span className="erm-sheet-out">p. {entry.outputPage}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="erm-expand-btn"
                    aria-expanded={sheetsExpanded}
                    aria-controls={extraSheetsId}
                    onClick={() => setSheetsExpanded((open) => !open)}
                  >
                    <span>
                      {sheetsExpanded
                        ? 'Show fewer'
                        : `Show all ${sheetEntries.length} sheets`}
                    </span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      className={`erm-chevron${sheetsExpanded ? ' erm-chevron--open' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </>
              )}
            </div>
          )}

          {/* Secondary: Verification & Details (Progressive Disclosure Accordion) */}
          <div
            className="erm-section-card erm-cascade"
            style={{ '--erm-delay': '160ms' } as React.CSSProperties}
          >
            <button
              type="button"
              className="erm-details-trigger"
              aria-expanded={detailsOpen}
              aria-controls={detailsPanelId}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              <span className="erm-section-title-group">
                <ShieldCheck
                  size={15}
                  strokeWidth={1.75}
                  style={{
                    color: exportResult.integrity_verified
                      ? 'var(--success-text)'
                      : 'var(--muted)',
                    flexShrink: 0,
                  }}
                  aria-hidden="true"
                />
                <span className="erm-section-title">Verification and details</span>
              </span>

              <span className="erm-details-summary">
                <span>
                  {exportResult.integrity_verified ? 'Verified' : 'SHA-256'} ·{' '}
                  {expiry.short === 'Expired' ? 'Expired' : `Expires ${expiry.short}`}
                </span>
                <ChevronDown
                  size={15}
                  strokeWidth={1.75}
                  className={`erm-chevron${detailsOpen ? ' erm-chevron--open' : ''}`}
                  aria-hidden="true"
                />
              </span>
            </button>

            <div
              id={detailsPanelId}
              className="erm-accordion"
              data-open={detailsOpen}
            >
              <div className="erm-accordion-clip">
                <div className="erm-accordion-inner">
                  <div className="erm-details-body">
                    <div className="erm-detail-row">
                      <div className="erm-detail-info">
                        <span className="erm-detail-label">Output SHA-256</span>
                        <span
                          className="erm-detail-value"
                          title={exportResult.output_sha256}
                        >
                          {exportResult.output_sha256}
                        </span>
                      </div>
                      <CopyMorphButton
                        copied={copiedField === 'sha256'}
                        onClick={() =>
                          copyToClipboard(exportResult.output_sha256, 'sha256')
                        }
                        label="Copy"
                        copiedLabel="Copied"
                        title="Copy output SHA-256 checksum"
                        variant="detail"
                      />
                    </div>

                    {showSourceSha && (
                      <div className="erm-detail-row">
                        <div className="erm-detail-info">
                          <span className="erm-detail-label">Source SHA-256</span>
                          <span
                            className="erm-detail-value"
                            title={exportResult.source_sha256}
                          >
                            {exportResult.source_sha256}
                          </span>
                        </div>
                        <CopyMorphButton
                          copied={copiedField === 'source_sha256'}
                          onClick={() =>
                            copyToClipboard(exportResult.source_sha256, 'source_sha256')
                          }
                          label="Copy"
                          copiedLabel="Copied"
                          title="Copy source SHA-256 checksum"
                          variant="detail"
                        />
                      </div>
                    )}

                    <div className="erm-detail-row">
                      <div className="erm-detail-info">
                        <span className="erm-detail-label">Export ID</span>
                        <span
                          className="erm-detail-value"
                          title={exportResult.export_id}
                        >
                          {exportResult.export_id}
                        </span>
                      </div>
                      <CopyMorphButton
                        copied={copiedField === 'export_id'}
                        onClick={() =>
                          copyToClipboard(exportResult.export_id, 'export_id')
                        }
                        label="Copy"
                        copiedLabel="Copied"
                        title="Copy export ID"
                        variant="detail"
                      />
                    </div>

                    <div className="erm-detail-grid">
                      <div className="erm-detail-info">
                        <span className="erm-detail-label">Integrity</span>
                        <span
                          className="erm-detail-value erm-detail-value--sans"
                          style={{
                            color: exportResult.integrity_verified
                              ? 'var(--success-text)'
                              : 'var(--ink)',
                          }}
                        >
                          {exportResult.integrity_verified
                            ? 'Checksum verified'
                            : 'Not verified'}
                        </span>
                      </div>
                      <div className="erm-detail-info">
                        <span className="erm-detail-label">Available until</span>
                        <span className="erm-detail-value erm-detail-value--sans">
                          {expiry.full}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Error Banner */}
        {actionError && (
          <div className="erm-error-banner" role="alert">
            <AlertCircle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Footer */}
        <div className="erm-footer">
          <a
            href={finalDownloadUrl}
            download={finalFilename}
            target="_self"
            rel="noopener noreferrer"
            className="erm-direct-link"
            title="Download directly using your browser"
          >
            <span>Direct link</span>
            <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" />
          </a>

          <div className="erm-footer-actions">
            <button
              type="button"
              onClick={() => setExportModal(false)}
              className="btn-muted erm-footer-btn"
            >
              Close
            </button>

            <button
              type="button"
              onClick={handlePreview}
              disabled={isPreviewing}
              className="btn-secondary erm-footer-btn"
              title="Open PDF in a new tab"
            >
              {isPreviewing ? (
                <>
                  <Loader2 size={14} className="spin-slow" aria-hidden="true" />
                  <span>Opening…</span>
                </>
              ) : (
                <>
                  <Eye size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Preview</span>
                </>
              )}
            </button>

            <button
              ref={downloadBtnRef}
              type="button"
              id="download-workpack-btn"
              onClick={handleDownload}
              disabled={isDownloading}
              aria-busy={isDownloading}
              className={`btn-primary erm-download-btn${downloadSuccess ? ' erm-download-btn--done' : ''}`}
            >
              {isDownloading ? (
                <>
                  <Loader2 size={14} className="spin-slow" aria-hidden="true" />
                  <span>Downloading…</span>
                  <span className="erm-btn-progress" aria-hidden="true" />
                </>
              ) : downloadSuccess ? (
                <>
                  <Check size={15} strokeWidth={2.2} className="motion-pop-check" aria-hidden="true" />
                  <span>Downloaded</span>
                </>
              ) : (
                <>
                  <Download size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>Download PDF</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
