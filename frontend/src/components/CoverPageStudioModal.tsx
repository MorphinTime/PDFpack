'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { confirmDialog } from './ConfirmModal';
import {
  X,
  FileText,
  Sliders,
  Settings2,
  Table,
  PenLine,
  Shield,
  ShieldCheck,
  RotateCcw,
  Plus,
  Trash2,
  GripVertical,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  Download,
  Layers,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Check,
  Sparkles,
  Info,
  Clock,
  UserCheck,
  FileCheck2,
  Hash,
  AlertTriangle,
  Search,
  ArrowRight,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { SlidingPill } from './SlidingIndicator';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import {
  CoverPageConfig,
  CoverPageFieldConfig,
  CoverPageSignoffConfig,
  CoverPageCustomRowConfig,
  DEFAULT_COVER_PAGE_CONFIG,
  AuditTableSortBy,
  AuditTableSortOrder,
  AuditTableRowMode,
  COMMON_DOCUMENT_TYPES,
  inferDocumentType,
  CoverPageTemplate,
} from '../types';
import {
  getAllTemplates,
  createCustomTemplate,
  TEMPLATES_CHANGED_EVENT,
} from '../utils/coverPageTemplateStorage';
import { CoverPageTemplateManagerModal } from './CoverPageTemplateManagerModal';


// ─── Color Themes ────────────────────────────────────────────────────────────
const FRAME_COLOR_OPTIONS: Array<{ name: string; rgb: [number, number, number] | null; hex: string }> = [
  { name: 'Navy Steel (Default)', rgb: null, hex: '#263B5C' },
  { name: 'Dark Slate', rgb: [0.12, 0.16, 0.24], hex: '#1E293B' },
  { name: 'Obsidian Black', rgb: [0.08, 0.08, 0.1], hex: '#14141A' },
  { name: 'Industrial Red', rgb: [0.8, 0.15, 0.15], hex: '#DC2626' },
  { name: 'Ocean Cyan', rgb: [0.05, 0.4, 0.55], hex: '#0891B2' },
  { name: 'Forest Emerald', rgb: [0.05, 0.45, 0.25], hex: '#059669' },
];

// ─── Stable Audit Document Type Input Component ─────────────────────────────
const AuditDocTypeInput: React.FC<{
  value: string;
  listId: string;
  onChange: (val: string) => void;
}> = ({ value, listId, onChange }) => {
  const [localVal, setLocalVal] = useState(value);
  const isFocusedRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setLocalVal(value);
    }
  }, [value]);

  return (
    <input
      type="text"
      value={localVal}
      list={listId}
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={(e) => {
        isFocusedRef.current = true;
        e.currentTarget.style.borderColor = 'var(--primary)';
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        e.currentTarget.style.borderColor = 'var(--neutral-1)';
      }}
      placeholder="Doc Type..."
      style={{
        width: '100%',
        padding: '4px 8px',
        fontSize: '11px',
        fontWeight: 600,
        borderRadius: 'var(--radius-xs)',
        border: '1px solid var(--neutral-1)',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        outline: 'none',
      }}
    />
  );
};

// ─── Stable Custom Text Input Component ─────────────────────────────────────
const AuditCustomTextInput: React.FC<{
  value: string;
  placeholder?: string;
  onChange: (val: string) => void;
  textAlign?: 'left' | 'right';
}> = ({ value, placeholder, onChange, textAlign = 'left' }) => {
  const [localVal, setLocalVal] = useState(value);
  const isFocusedRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setLocalVal(value);
    }
  }, [value]);

  return (
    <input
      type="text"
      value={localVal}
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={(e) => {
        isFocusedRef.current = true;
        e.currentTarget.style.borderColor = 'var(--primary)';
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        e.currentTarget.style.borderColor = 'var(--neutral-1)';
      }}
      placeholder={placeholder}
      style={{
        width: '100%',
        padding: '4px 8px',
        fontSize: '11px',
        fontWeight: 500,
        borderRadius: 'var(--radius-xs)',
        border: '1px solid var(--neutral-1)',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        outline: 'none',
        textAlign,
      }}
    />
  );
};

export const CoverPageStudioModal: React.FC = () => {
  const {
    coverPageModalOpen,
    setCoverPageModal,
    coverPageConfig,
    setCoverPageConfig,
    resetCoverPageConfig,
    workpackSheets,
    updateWorkpackSheet,
    document: activeDoc,
    triggerExport,
    isExporting,
    searchResponse,
  } = useWorkstationStore();

  // Active editor tab
  const [activeTab, setActiveTab] = useState<'audit' | 'header' | 'fields' | 'signoff' | 'status'>('audit');

  // Preview zoom level (percentage)
  const [zoomLevel, setZoomLevel] = useState<number>(85);
  const [fitToContainer, setFitToContainer] = useState<boolean>(true);

  // Drag and drop state
  const [dragFieldIdx, setDragFieldIdx] = useState<number | null>(null);
  const [dragSignoffIdx, setDragSignoffIdx] = useState<number | null>(null);

  // Template management state
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [templatesList, setTemplatesList] = useState<CoverPageTemplate[]>([]);
  const [dropdownSearch, setDropdownSearch] = useState('');
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const studioTabsRef = useRef<HTMLDivElement | null>(null);
  const auditSortRef = useRef<HTMLDivElement | null>(null);

  // Quick save dialog state
  const [quickSaveModalOpen, setQuickSaveModalOpen] = useState(false);
  const [quickSaveName, setQuickSaveName] = useState('');
  const [quickSaveBadge, setQuickSaveBadge] = useState('Custom');
  const [quickSaveDesc, setQuickSaveDesc] = useState('');

  // Studio Toast state
  const [studioToast, setStudioToast] = useState<string | null>(null);
  const studioToastTimer = useRef<NodeJS.Timeout | null>(null);

  const showStudioToast = (msg: string) => {
    if (studioToastTimer.current) clearTimeout(studioToastTimer.current);
    setStudioToast(msg);
    studioToastTimer.current = setTimeout(() => {
      setStudioToast(null);
    }, 3000);
  };

  // Sync templates on mount and storage events
  useEffect(() => {
    setTemplatesList(getAllTemplates());
    const handleSync = () => setTemplatesList(getAllTemplates());
    window.addEventListener(TEMPLATES_CHANGED_EVENT, handleSync);
    return () => window.removeEventListener(TEMPLATES_CHANGED_EVENT, handleSync);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    if (presetMenuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [presetMenuOpen]);

  // Filtered dropdown templates
  const filteredDropdownTemplates = useMemo(() => {
    const q = dropdownSearch.trim().toLowerCase();
    if (!q) return templatesList;
    return templatesList.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.badge && t.badge.toLowerCase().includes(q)) ||
        (t.description && t.description.toLowerCase().includes(q))
    );
  }, [templatesList, dropdownSearch]);

  const applyTemplateConfig = (template: CoverPageTemplate) => {
    setCoverPageConfig({
      ...DEFAULT_COVER_PAGE_CONFIG,
      ...template.config,
      enabled: true,
    });
    showStudioToast(`Applied template: "${template.name}"`);
  };

  const handleQuickSaveTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSaveName.trim()) return;
    const created = createCustomTemplate({
      name: quickSaveName.trim(),
      badge: quickSaveBadge.trim() || 'Custom',
      description: quickSaveDesc.trim(),
      config: coverPageConfig,
    });
    setQuickSaveModalOpen(false);
    setQuickSaveName('');
    setQuickSaveDesc('');
    setQuickSaveBadge('Custom');
    showStudioToast(`Saved template "${created.name}"`);
  };

  // Close on ESC
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!coverPageModalOpen) return;
      if (e.key === 'Escape') {
        setCoverPageModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [coverPageModalOpen, setCoverPageModal]);

  // ─── Computed Values for Live Auto Fill (Client Safe) ──────────────────────
  const [nowUtcString, setNowUtcString] = useState<string>('2026-10-25 12:00:00 UTC');

  useEffect(() => {
    setNowUtcString(new Date().toISOString().replace('T', ' ').substring(0, 19) + ' UTC');
  }, []);
  const uniqueDocIds = Array.from(new Set(workpackSheets.map((s) => s.documentId)));
  const uniqueDocNames = Array.from(new Set(workpackSheets.map((s) => s.documentName)));
  const primaryDocName = uniqueDocNames[0] || (activeDoc?.filename ?? 'Industrial_Master_Spec.pdf');
  const mockSha256 = activeDoc?.sha256 ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  // Computed audit rows based on sort, grouping mode, and custom added rows
  const auditRows = useMemo(() => {
    const sortBy = coverPageConfig.audit_table_sort_by || 'idx';
    const sortOrder = coverPageConfig.audit_table_sort_order || 'asc';
    const rowMode = coverPageConfig.audit_table_row_mode || 'by_document';

    let constituentRows: Array<{
      id: string;
      idx: number;
      docType: string;
      filename: string;
      slicesDisplay: string;
      rawPages: number[] | string;
      sheets: typeof workpackSheets;
      isCustom: boolean;
      visible: boolean;
    }> = [];

    if (workpackSheets && workpackSheets.length > 0) {
      if (rowMode === 'by_slice') {
        constituentRows = workpackSheets.map((sheet, i) => ({
          id: sheet.id,
          idx: i + 1,
          docType: sheet.documentType || inferDocumentType(sheet.documentName),
          filename: sheet.documentName,
          slicesDisplay: sheet.sliceName ? `P.${sheet.pageNumber} (${sheet.sliceName})` : `[${sheet.pageNumber}]`,
          rawPages: [sheet.pageNumber],
          sheets: [sheet],
          isCustom: false,
          visible: true,
        }));
      } else {
        // Group by documentId (stable key so focus is never lost on typing)
        const grouped: Record<string, {
          idx: number;
          docType: string;
          filename: string;
          pages: number[];
          sheets: typeof workpackSheets;
        }> = {};

        let idxCounter = 0;
        for (const s of workpackSheets) {
          const docType = s.documentType || inferDocumentType(s.documentName);
          const groupKey = s.documentId;
          if (!grouped[groupKey]) {
            idxCounter++;
            grouped[groupKey] = {
              idx: idxCounter,
              docType,
              filename: s.documentName,
              pages: [],
              sheets: [],
            };
          }
          if (!grouped[groupKey].pages.includes(s.pageNumber)) {
            grouped[groupKey].pages.push(s.pageNumber);
          }
          grouped[groupKey].sheets.push(s);
        }

        constituentRows = Object.entries(grouped).map(([key, g]) => ({
          id: key,
          idx: g.idx,
          docType: g.docType,
          filename: g.filename,
          slicesDisplay: `[${g.pages.join(', ')}]`,
          rawPages: g.pages,
          sheets: g.sheets,
          isCustom: false,
          visible: true,
        }));
      }
    }

    // Custom user-added rows
    const customRows = (coverPageConfig.custom_audit_rows || []).map((crow, cIdx) => ({
      id: crow.id,
      idx: constituentRows.length + cIdx + 1,
      docType: crow.doc_type || 'Technical Document',
      filename: crow.document_name || 'Additional Reference Document',
      slicesDisplay: crow.pages || 'Ref',
      rawPages: crow.pages || 'Ref',
      sheets: [] as typeof workpackSheets,
      isCustom: true,
      visible: crow.visible !== false,
    }));

    let allRows = [...constituentRows, ...customRows];

    // Sort rows
    allRows.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'doc_type') {
        cmp = a.docType.localeCompare(b.docType);
        if (cmp === 0) cmp = a.filename.localeCompare(b.filename);
      } else if (sortBy === 'document_name') {
        cmp = a.filename.localeCompare(b.filename);
      } else if (sortBy === 'slices') {
        cmp = a.slicesDisplay.localeCompare(b.slicesDisplay);
      } else {
        cmp = a.idx - b.idx;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });

    return allRows;
  }, [
    workpackSheets,
    coverPageConfig.audit_table_sort_by,
    coverPageConfig.audit_table_sort_order,
    coverPageConfig.audit_table_row_mode,
    coverPageConfig.custom_audit_rows,
  ]);

  const previewAuditRows = useMemo(() => {
    return auditRows.filter((r) => r.visible !== false);
  }, [auditRows]);

  // Patch Helpers
  const patchConfig = useCallback((patch: Partial<CoverPageConfig>) => {
    setCoverPageConfig({ ...coverPageConfig, ...patch });
  }, [coverPageConfig, setCoverPageConfig]);

  const patchHeader = (key: 'title' | 'subtitle', val: string) => {
    patchConfig({ header: { ...coverPageConfig.header, [key]: val } });
  };

  const patchField = (idx: number, patch: Partial<CoverPageFieldConfig>) => {
    const next = coverPageConfig.provenance_fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    patchConfig({ provenance_fields: next });
  };

  // Custom Audit Rows Helpers
  const addCustomAuditRow = () => {
    const newRow: CoverPageCustomRowConfig = {
      id: `custom-row-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      doc_type: 'Specification',
      document_name: 'Supplemental Reference Document.pdf',
      pages: 'Ref Only',
      visible: true,
    };
    const next = [...(coverPageConfig.custom_audit_rows || []), newRow];
    patchConfig({ custom_audit_rows: next });
    showStudioToast('Added new row to Document Summary table');
  };

  const patchCustomAuditRow = (rowId: string, patch: Partial<CoverPageCustomRowConfig>) => {
    const next = (coverPageConfig.custom_audit_rows || []).map((r) =>
      r.id === rowId ? { ...r, ...patch } : r
    );
    patchConfig({ custom_audit_rows: next });
  };

  const removeCustomAuditRow = (rowId: string) => {
    const next = (coverPageConfig.custom_audit_rows || []).filter((r) => r.id !== rowId);
    patchConfig({ custom_audit_rows: next });
    showStudioToast('Removed row from Document Summary table');
  };

  const addField = () => {
    patchConfig({
      provenance_fields: [
        ...coverPageConfig.provenance_fields,
        { label: 'Custom Specification:', value: '', visible: true },
      ],
    });
  };

  const removeField = (idx: number) => {
    patchConfig({
      provenance_fields: coverPageConfig.provenance_fields.filter((_, i) => i !== idx),
    });
  };

  const moveField = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...coverPageConfig.provenance_fields];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    patchConfig({ provenance_fields: arr });
  };

  const patchSignoff = (idx: number, patch: Partial<CoverPageSignoffConfig>) => {
    const next = coverPageConfig.signoff_boxes.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    patchConfig({ signoff_boxes: next });
  };

  const addSignoff = () => {
    if (coverPageConfig.signoff_boxes.length >= 5) return;
    patchConfig({
      signoff_boxes: [
        ...coverPageConfig.signoff_boxes,
        { role_label: 'QA / Field Engineer', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
    });
  };

  const removeSignoff = (idx: number) => {
    patchConfig({
      signoff_boxes: coverPageConfig.signoff_boxes.filter((_, i) => i !== idx),
    });
  };

  const moveSignoff = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...coverPageConfig.signoff_boxes];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    patchConfig({ signoff_boxes: arr });
  };

  // Resolve Auto values for preview
  const getResolvedFieldValue = (field: CoverPageFieldConfig) => {
    if (field.value !== null && field.value !== '') return field.value;
    const lbl = field.label.toLowerCase();
    if (lbl.includes('identifier') || lbl.includes('id')) {
      return activeDoc ? `EXP-${activeDoc.document_id.substring(0, 8).toUpperCase()}` : 'EXP-98B2C4E1';
    }
    if (lbl.includes('timestamp') || lbl.includes('date')) return nowUtcString;
    if (lbl.includes('sha') || lbl.includes('digest')) return mockSha256.substring(0, 32) + '...';
    if (lbl.includes('source') || lbl.includes('file')) {
      return uniqueDocNames.length > 1 ? `${uniqueDocNames.length} master documents (${primaryDocName}, ...)` : primaryDocName;
    }
    if (lbl.includes('sheet') || lbl.includes('page') || lbl.includes('constituent')) {
      return `${workpackSheets.length} pages compiled losslessly`;
    }
    if (lbl.includes('reviewer') || lbl.includes('authoriz')) return 'Lead Project Engineer';
    return '(Computed at export)';
  };

  // Frame border color
  const currentFrameHex = useMemo(() => {
    if (!coverPageConfig.frame_color) return '#263B5C';
    const [r, g, b] = coverPageConfig.frame_color;
    return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
  }, [coverPageConfig.frame_color]);

  // Is config modified from default
  const isModified = JSON.stringify(coverPageConfig) !== JSON.stringify(DEFAULT_COVER_PAGE_CONFIG);

  const { shouldRender, isExiting } = useModalPresence(coverPageModalOpen);

  if (!shouldRender) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{
        zIndex: 1050,
        backgroundColor: 'rgba(22, 22, 22, 0.56)',
        padding: '16px',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* ── Main Studio Window Container ─────────────────────────────────── */}
      <div
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: 'min(96vw, 1580px)',
          height: 'min(94vh, 960px)',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'var(--surface-alt)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--neutral-1)',
          boxShadow: 'var(--shadow-popover)',
          overflow: 'hidden',
        }}
      >
        {/* ── Studio Modal Header ─────────────────────────────────────────── */}
        <div
          style={{
            height: '60px',
            padding: '0 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--canvas)',
            flexShrink: 0,
          }}
        >
          {/* Left Title and Badges */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                backgroundColor: 'rgba(229, 50, 45, 0.1)',
                border: '1px solid rgba(229, 50, 45, 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
              }}
            >
              <FileCheck2 size={20} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h2 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}>
                  Cover Page Studio
                </h2>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: coverPageConfig.enabled ? 'rgba(5, 150, 105, 0.1)' : 'var(--neutral-1)',
                    color: coverPageConfig.enabled ? '#047857' : 'var(--muted)',
                    border: `1px solid ${coverPageConfig.enabled ? 'rgba(5, 150, 105, 0.25)' : 'transparent'}`,
                  }}
                >
                  {coverPageConfig.enabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: '1px 0 0 0' }}>
                Edit your cover sheet with a live preview
              </p>
            </div>
          </div>

          {/* Right Header Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Master Toggle Pill */}
            <button
              type="button"
              id="cover-page-master-toggle-btn"
              className={`btn-press${coverPageConfig.enabled ? ' motion-pop-check' : ''}`}
              onClick={() => patchConfig({ enabled: !coverPageConfig.enabled })}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 14px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: coverPageConfig.enabled ? 'var(--status-success)' : 'var(--surface-alt)',
                border: `1px solid ${coverPageConfig.enabled ? 'var(--status-success)' : 'var(--neutral-1)'}`,
                color: coverPageConfig.enabled ? 'var(--on-primary)' : 'var(--muted)',
                cursor: 'pointer',
                fontSize: '12px',
                fontWeight: 600,
              }}
              title="Toggle inclusion of Cover Page in the exported Work Pack"
            >
              {coverPageConfig.enabled ? <Check size={14} /> : null}
              <span>{coverPageConfig.enabled ? 'Included in WorkPack' : 'Cover Page OFF'}</span>
            </button>

            {/* Templates Menu & Manager Trigger */}
            <div style={{ position: 'relative' }} ref={presetMenuRef}>

              <button
                type="button"
                id="cover-page-templates-btn"
                className="btn-press"
                onClick={() => setPresetMenuOpen((p) => !p)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
                onMouseEnter={(e) => (e.currentTarget.style.borderColor = 'var(--primary)')}
                onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--neutral-1)')}
                title="Select preset or manage custom cover page templates"
              >
                <Layers size={14} color="var(--muted)" />
                <span>Templates</span>
                {templatesList.length > 0 && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 500,
                      fontFamily: 'var(--font-mono)',
                      backgroundColor: 'var(--canvas)',
                      color: 'var(--muted)',
                      padding: '1px 5px',
                      borderRadius: 'var(--radius-xs)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    {templatesList.length}
                  </span>
                )}
                <ChevronDown size={12} color="var(--muted)" />
              </button>

              {presetMenuOpen && (
                <div
                  className="motion-dropdown-tr"
                  style={{
                    position: 'absolute',
                    top: '100%',
                    right: 0,
                    marginTop: '6px',
                    width: '360px',
                    backgroundColor: 'var(--surface-alt)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--neutral-1)',
                    boxShadow: 'var(--shadow-popover)',
                    padding: '8px',
                    zIndex: 40,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  {/* Dropdown Header & Quick Manage */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '4px 6px 6px',
                      borderBottom: '1px solid var(--neutral-1)',
                      marginBottom: '4px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        color: 'var(--muted)',
                      }}
                    >
                      Cover page templates
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPresetMenuOpen(false);
                        setTemplateManagerOpen(true);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'var(--primary)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: '2px 4px',
                      }}
                    >
                      <span>Manage Library</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>

                  {/* Dropdown Quick Filter */}
                  <div style={{ position: 'relative', marginBottom: '4px' }}>
                    <Search
                      size={12}
                      style={{
                        position: 'absolute',
                        left: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--muted)',
                      }}
                    />
                    <input
                      type="text"
                      placeholder="Filter templates..."
                      value={dropdownSearch}
                      onChange={(e) => setDropdownSearch(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        width: '100%',
                        padding: '5px 8px 5px 26px',
                        fontSize: '11px',
                        borderRadius: '4px',
                        border: '1px solid var(--neutral-1)',
                        backgroundColor: 'var(--canvas)',
                        color: 'var(--ink)',
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  {/* Template List Container */}
                  <div
                    style={{
                      maxHeight: '260px',
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    {filteredDropdownTemplates.length === 0 ? (
                      <div
                        style={{
                          padding: '16px 8px',
                          textAlign: 'center',
                          fontSize: '11.5px',
                          color: 'var(--muted)',
                        }}
                      >
                        No matching templates found.
                      </div>
                    ) : (
                      filteredDropdownTemplates.map((tmpl) => (
                        <button
                          key={tmpl.id}
                          type="button"
                          onClick={() => {
                            applyTemplateConfig(tmpl);
                            setPresetMenuOpen(false);
                          }}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '7px 9px',
                            borderRadius: '6px',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                            transition: 'background-color 0.1s ease',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--canvas)')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                              {tmpl.name}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <span
                                style={{
                                  fontSize: '9px',
                                  fontWeight: 700,
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  backgroundColor: tmpl.isBuiltIn
                                    ? 'var(--neutral-1)'
                                    : 'rgba(16, 185, 129, 0.12)',
                                  color: tmpl.isBuiltIn ? 'var(--muted)' : '#059669',
                                }}
                              >
                                {tmpl.badge}
                              </span>
                            </div>
                          </div>
                          <span style={{ fontSize: '10.5px', color: 'var(--muted)', lineHeight: 1.3 }}>
                            {tmpl.description}
                          </span>
                        </button>
                      ))
                    )}
                  </div>

                  {/* Dropdown Bottom Actions */}
                  <div
                    style={{
                      borderTop: '1px solid var(--neutral-1)',
                      marginTop: '4px',
                      paddingTop: '6px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '6px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPresetMenuOpen(false);
                        setQuickSaveName('');
                        setQuickSaveDesc('');
                        setQuickSaveBadge('Custom');
                        setQuickSaveModalOpen(true);
                      }}
                      style={{
                        flex: 1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '5px',
                        padding: '6px 8px',
                        fontSize: '11px',
                        fontWeight: 600,
                        borderRadius: '4px',
                        backgroundColor: 'var(--canvas)',
                        border: '1px solid var(--neutral-1)',
                        color: 'var(--ink)',
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={12} color="var(--primary)" />
                      <span>Save Current as New...</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPresetMenuOpen(false);
                        setTemplateManagerOpen(true);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                        padding: '6px 10px',
                        fontSize: '11px',
                        fontWeight: 600,
                        borderRadius: '4px',
                        backgroundColor: 'var(--primary)',
                        border: 'none',
                        color: '#FFFFFF',
                        cursor: 'pointer',
                      }}
                    >
                      <span>Manager</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Reset Defaults Button */}
            {isModified && (
              <button
                type="button"
                onClick={async () => {
                  const confirmed = await confirmDialog({
                    title: 'Reset cover page?',
                    message: 'All cover page settings, titles, and fields will return to defaults.',
                    confirmLabel: 'Reset',
                    variant: 'warning',
                  });
                  if (confirmed) {
                    resetCoverPageConfig();
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'transparent',
                  border: '1px solid var(--neutral-1)',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  fontSize: '11.5px',
                  fontWeight: 600,
                }}
                title="Reset all settings to defaults"
              >
                <RotateCcw size={13} />
                <span>Reset</span>
              </button>
            )}

            {/* Close Button */}
            <button
              type="button"
              id="cover-page-studio-close-btn"
              onClick={() => setCoverPageModal(false)}
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '6px',
                backgroundColor: 'transparent',
                border: 'none',
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--neutral-1)';
                e.currentTarget.style.color = 'var(--ink)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.color = 'var(--muted)';
              }}
              title="Close Cover Page Studio (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ── Main Studio Body: Side-by-Side Grid ─────────────────────────── */}
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

          {/* ══════════════════════════════════════════════════════════════════
              LEFT PANE: COMPREHENSIVE EDITOR CONTROLS (No space restriction)
             ══════════════════════════════════════════════════════════════════ */}
          <div
            style={{
              width: 'clamp(660px, 46%, 720px)',
              minWidth: '640px',
              borderRight: '1px solid var(--neutral-1)',
              backgroundColor: 'var(--surface-alt)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            {/* Navigation Tabs Bar */}
            <div
              ref={studioTabsRef}
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                padding: '0 8px',
                borderBottom: '1px solid var(--neutral-1)',
                backgroundColor: 'var(--canvas)',
                overflowX: 'auto',
                gap: '2px',
              }}
            >
              <SlidingPill
                containerRef={studioTabsRef}
                activeKey={activeTab}
                borderRadius="var(--radius-xs)"
                style={{
                  backgroundColor: 'var(--surface-alt)',
                  borderColor: 'var(--neutral-1)',
                  boxShadow: 'var(--shadow-sm)',
                }}
              />
              {[
                { id: 'audit' as const, label: 'Audit Table', title: 'Audit Table & Slices', icon: <Table size={13} />, count: auditRows.length },
                { id: 'header' as const, label: 'Header & Frame', title: 'Header & Frame Settings', icon: <FileText size={13} /> },
                { id: 'fields' as const, label: 'Document Fields', title: 'Provenance & Metadata Fields', icon: <Sliders size={13} />, count: coverPageConfig.provenance_fields.filter((f) => f.visible).length },
                { id: 'signoff' as const, label: 'Sign-off Grid', title: 'Sign-off Matrix & Roles', icon: <PenLine size={13} />, count: coverPageConfig.signoff_boxes.filter((b) => b.visible).length },
                { id: 'status' as const, label: 'Safety Banner', title: 'Verification Seal & Banner', icon: <ShieldCheck size={13} /> },
              ].map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-sliding-active={isActive ? 'true' : undefined}
                    className="btn-press-soft"
                    title={tab.title}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '8px 10px',
                      margin: '4px 0',
                      border: 'none',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: 'transparent',
                      color: isActive ? 'var(--primary)' : 'var(--muted)',
                      fontSize: '11px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    <span>{tab.icon}</span>
                    <span>{tab.label}</span>
                    {typeof tab.count === 'number' && (
                      <span
                        style={{
                          fontSize: '9.5px',
                          fontWeight: 700,
                          padding: '1px 5px',
                          borderRadius: '10px',
                          backgroundColor: isActive ? 'rgba(229, 50, 45, 0.12)' : 'var(--neutral-1)',
                          color: isActive ? 'var(--primary)' : 'var(--muted)',
                        }}
                      >
                        <RollingNumber value={tab.count} ariaLive="polite" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Scrollable Form Content */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '18px' }}>

              {/* ────────────────── TAB 1: AUDIT TABLE & SLICES ────────────────── */}
              {activeTab === 'audit' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {/* Master Audit Table Toggle */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                        Include Document Summary Table
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                        Prints the list of source files, document types, and included pages on the cover page.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchConfig({ show_audit_table: !coverPageConfig.show_audit_table })}
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: coverPageConfig.show_audit_table ? 'var(--primary)' : 'var(--neutral-1)',
                        color: coverPageConfig.show_audit_table ? '#FFFFFF' : 'var(--muted)',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {coverPageConfig.show_audit_table ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {coverPageConfig.show_audit_table && (
                    <>
                      {/* Controls: Grouping Mode & Sorting */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: '12px',
                          padding: '12px 14px',
                          backgroundColor: 'var(--canvas)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--neutral-1)',
                        }}
                      >
                        {/* Grouping Mode */}
                        <div>
                          <label style={fieldLabelStyle}>Row Grouping Mode</label>
                          <div style={{ display: 'flex', gap: '4px', marginTop: '4px' }}>
                            {[
                              { id: 'by_document' as const, label: 'By Document' },
                              { id: 'by_slice' as const, label: 'By Slice' },
                            ].map((mode) => {
                              const isSel = (coverPageConfig.audit_table_row_mode || 'by_document') === mode.id;
                              return (
                                <button
                                  key={mode.id}
                                  type="button"
                                  onClick={() => patchConfig({ audit_table_row_mode: mode.id })}
                                  style={{
                                    flex: 1,
                                    padding: '6px 8px',
                                    fontSize: '11px',
                                    fontWeight: isSel ? 700 : 500,
                                    borderRadius: 'var(--radius-xs)',
                                    backgroundColor: isSel ? 'var(--surface-alt)' : 'transparent',
                                    color: isSel ? 'var(--primary)' : 'var(--muted)',
                                    border: `1px solid ${isSel ? 'var(--primary)' : 'transparent'}`,
                                    boxShadow: isSel ? 'var(--shadow-sm)' : 'none',
                                    cursor: 'pointer',
                                  }}
                                >
                                  {mode.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Sort Order Direction */}
                        <div>
                          <label style={fieldLabelStyle}>Sort Direction</label>
                          <button
                            type="button"
                            onClick={() =>
                              patchConfig({
                                audit_table_sort_order: coverPageConfig.audit_table_sort_order === 'asc' ? 'desc' : 'asc',
                              })
                            }
                            style={{
                              width: '100%',
                              marginTop: '4px',
                              padding: '6px 10px',
                              fontSize: '11px',
                              fontWeight: 600,
                              borderRadius: 'var(--radius-xs)',
                              backgroundColor: 'var(--surface-alt)',
                              border: '1px solid var(--neutral-1)',
                              color: 'var(--ink)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              cursor: 'pointer',
                            }}
                          >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <ArrowUpDown size={12} color="var(--primary)" />
                              <span>{coverPageConfig.audit_table_sort_order === 'desc' ? 'Descending (Z → A / N → 1)' : 'Ascending (A → Z / 1 → N)'}</span>
                            </span>
                            <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--primary)' }}>
                              {coverPageConfig.audit_table_sort_order === 'desc' ? '↓ DESC' : '↑ ASC'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Sort Columns Grid */}
                      <div>
                        <label style={fieldLabelStyle}>Sort Primary Key</label>
                        <div
                          ref={auditSortRef}
                          style={{
                            position: 'relative',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(4, 1fr)',
                            gap: '4px',
                            marginTop: '4px',
                            padding: '3px',
                            backgroundColor: 'var(--canvas)',
                            border: '1px solid var(--neutral-1)',
                            borderRadius: 'var(--radius-xs)',
                          }}
                        >
                          <SlidingPill
                            containerRef={auditSortRef}
                            activeKey={coverPageConfig.audit_table_sort_by || 'idx'}
                            variant="primary"
                            borderRadius="var(--radius-xs)"
                          />
                          {[
                            { key: 'idx' as const, label: 'Idx (#)' },
                            { key: 'doc_type' as const, label: 'Document Type' },
                            { key: 'document_name' as const, label: 'Document Name' },
                            { key: 'slices' as const, label: 'Source Page' },
                          ].map((col) => {
                            const isSel = (coverPageConfig.audit_table_sort_by || 'idx') === col.key;
                            return (
                              <button
                                key={col.key}
                                type="button"
                                data-sliding-active={isSel ? 'true' : undefined}
                                className="btn-press-soft"
                                onClick={() => patchConfig({ audit_table_sort_by: col.key })}
                                style={{
                                  position: 'relative',
                                  zIndex: 1,
                                  padding: '6px 4px',
                                  fontSize: '10.5px',
                                  fontWeight: isSel ? 700 : 500,
                                  borderRadius: 'var(--radius-xs)',
                                  backgroundColor: 'transparent',
                                  color: isSel ? 'var(--on-primary)' : 'var(--muted)',
                                  border: '1px solid transparent',
                                  cursor: 'pointer',
                                  textAlign: 'center',
                                }}
                              >
                                {col.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Document Summary Table Rows Editor */}
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                          <div>
                            <label style={{ ...fieldLabelStyle, marginBottom: 0 }}>
                              Document Summary Rows & Sheets ({auditRows.length} Total)
                            </label>
                            <div style={{ fontSize: '10.5px', color: 'var(--muted)', marginTop: '2px' }}>
                              Add custom rows for external specifications for compiled sheets.
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={addCustomAuditRow}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '5px 10px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--primary)',
                              color: '#FFFFFF',
                              border: 'none',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              boxShadow: 'var(--shadow-sm)',
                              transition: 'opacity 0.15s ease',
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
                            onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                          >
                            <Plus size={13} />
                            <span>Add Row</span>
                          </button>
                        </div>

                        {auditRows.length === 0 ? (
                          <div
                            style={{
                              padding: '30px 16px',
                              textAlign: 'center',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'var(--canvas)',
                              border: '1px dashed var(--neutral-1)',
                              color: 'var(--muted)',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <Table size={24} color="var(--faint)" style={{ margin: '0 auto 4px' }} />
                            <div style={{ fontSize: '13px', fontWeight: 600 }}>Document Summary Table is Empty</div>
                            <div style={{ fontSize: '11px', color: 'var(--muted)', maxWidth: '320px' }}>
                              Add constituent sheets to your WorkPack binder or add custom rows for auxiliary engineering specifications.
                            </div>
                            <button
                              type="button"
                              onClick={addCustomAuditRow}
                              style={{
                                marginTop: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '6px 12px',
                                borderRadius: 'var(--radius-xs)',
                                backgroundColor: 'var(--primary)',
                                color: '#FFFFFF',
                                border: 'none',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              <Plus size={12} />
                              <span>Add Custom Row</span>
                            </button>
                          </div>
                        ) : (
                          <div
                            style={{
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--neutral-1)',
                              overflow: 'hidden',
                              backgroundColor: 'var(--surface-alt)',
                            }}
                          >
                            {/* Table Header */}
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '36px 170px 1fr 100px 58px',
                                gap: '8px',
                                padding: '8px 12px',
                                backgroundColor: 'var(--canvas)',
                                borderBottom: '1px solid var(--neutral-1)',
                                fontSize: '10px',
                                fontWeight: 700,
                                color: 'var(--muted)',
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em',
                                alignItems: 'center',
                              }}
                            >
                              <span>Idx</span>
                              <span>Document Type</span>
                              <span>Source File / Document Name</span>
                              <span style={{ textAlign: 'right' }}>Pages / Ref</span>
                              <span style={{ textAlign: 'center' }}>Actions</span>
                            </div>

                            {/* Table Rows */}
                            <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
                              {auditRows.map((row) => (
                                <div
                                  key={row.id}
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: '36px 170px 1fr 100px 58px',
                                    gap: '8px',
                                    alignItems: 'center',
                                    padding: '7px 12px',
                                    borderBottom: '1px solid var(--neutral-1)',
                                    backgroundColor: row.isCustom ? 'rgba(2, 132, 199, 0.02)' : 'transparent',
                                    opacity: row.visible ? 1 : 0.45,
                                    transition: 'opacity 0.15s ease',
                                  }}
                                >
                                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)' }}>
                                    #{row.idx}
                                  </span>

                                  {/* Document Type with Auto-suggestions */}
                                  <div>
                                    <AuditDocTypeInput
                                      value={row.docType}
                                      listId={`doctype-list-${row.id}`}
                                      onChange={(val) => {
                                        if (row.isCustom) {
                                          patchCustomAuditRow(row.id, { doc_type: val });
                                        } else {
                                          row.sheets.forEach((sh) => updateWorkpackSheet(sh.id, { documentType: val, sliceName: val }));
                                        }
                                      }}
                                    />
                                    <datalist id={`doctype-list-${row.id}`}>
                                      {COMMON_DOCUMENT_TYPES.map((dt) => (
                                        <option key={dt} value={dt} />
                                      ))}
                                    </datalist>
                                  </div>

                                  {/* Source Document File Name */}
                                  {row.isCustom ? (
                                    <AuditCustomTextInput
                                      value={row.filename}
                                      placeholder="Document or standard name..."
                                      onChange={(val) => patchCustomAuditRow(row.id, { document_name: val })}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        fontSize: '11px',
                                        color: 'var(--ink)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        fontWeight: 500,
                                      }}
                                      title={row.filename}
                                    >
                                      {row.filename}
                                    </div>
                                  )}

                                  {/* Slices / Pages Indicator */}
                                  {row.isCustom ? (
                                    <AuditCustomTextInput
                                      value={row.slicesDisplay}
                                      placeholder="Ref, [1], All..."
                                      textAlign="right"
                                      onChange={(val) => patchCustomAuditRow(row.id, { pages: val })}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        color: 'var(--primary)',
                                        textAlign: 'right',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                      title={row.slicesDisplay}
                                    >
                                      {row.slicesDisplay}
                                    </div>
                                  )}

                                  {/* Actions */}
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                                    {row.isCustom ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => patchCustomAuditRow(row.id, { visible: !row.visible })}
                                          style={{
                                            background: 'transparent',
                                            border: 'none',
                                            color: row.visible ? 'var(--primary)' : 'var(--muted)',
                                            cursor: 'pointer',
                                            padding: '2px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                          }}
                                          title={row.visible ? 'Hide row on cover page' : 'Show row on cover page'}
                                        >
                                          {row.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => removeCustomAuditRow(row.id)}
                                          style={{
                                            background: 'transparent',
                                            border: 'none',
                                            color: 'var(--faint)',
                                            cursor: 'pointer',
                                            padding: '2px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.color = '#EF4444')}
                                          onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                                          title="Delete custom row"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </>
                                    ) : (
                                      <span
                                        style={{
                                          fontSize: '8.5px',
                                          fontWeight: 600,
                                          color: 'var(--muted)',
                                          backgroundColor: 'var(--canvas)',
                                          border: '1px solid var(--neutral-1)',
                                          padding: '1px 5px',
                                          borderRadius: '3px',
                                        }}
                                      >
                                        Sheet
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ────────────────── TAB 2: HEADER & FRAMING ────────────────── */}
              {activeTab === 'header' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {/* Main Title */}
                  <div>
                    <label style={fieldLabelStyle}>Cover Page Title</label>
                    <input
                      type="text"
                      value={coverPageConfig.header.title}
                      onChange={(e) => patchHeader('title', e.target.value)}
                      placeholder="Enter main cover sheet title..."
                      style={textInputStyle}
                    />
                  </div>

                  {/* Subtitle */}
                  <div>
                    <label style={fieldLabelStyle}>COVER PAGE SUBTITLE</label>
                    <input
                      type="text"
                      value={coverPageConfig.header.subtitle}
                      onChange={(e) => patchHeader('subtitle', e.target.value)}
                      placeholder="Enter subtitle..."
                      style={textInputStyle}
                    />
                  </div>

                  {/* Frame Color Picker */}
                  <div>
                    <label style={fieldLabelStyle}>Outer Frame Color</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '6px' }}>
                      {FRAME_COLOR_OPTIONS.map((opt) => {
                        const isSelected =
                          (opt.rgb === null && coverPageConfig.frame_color === null) ||
                          (opt.rgb !== null &&
                            coverPageConfig.frame_color !== null &&
                            JSON.stringify(opt.rgb) === JSON.stringify(coverPageConfig.frame_color));
                        return (
                          <button
                            key={opt.name}
                            type="button"
                            onClick={() => patchConfig({ frame_color: opt.rgb })}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: isSelected ? 'var(--canvas)' : 'var(--surface-alt)',
                              border: `2px solid ${isSelected ? 'var(--primary)' : 'var(--neutral-1)'}`,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              textAlign: 'left',
                            }}
                          >
                            <span
                              style={{
                                width: '16px',
                                height: '16px',
                                borderRadius: '4px',
                                backgroundColor: opt.hex,
                                border: '1px solid rgba(0,0,0,0.2)',
                                flexShrink: 0,
                              }}
                            />
                            <span style={{ fontSize: '11px', fontWeight: isSelected ? 700 : 500, color: 'var(--ink)' }}>
                              {opt.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Margin Selector */}
                  <div>
                    <label style={fieldLabelStyle}>Page Margin Offset</label>
                    <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                      {[
                        { pt: 24, label: 'Compact (24 pt)' },
                        { pt: 36, label: 'Standard (36 pt)' },
                        { pt: 48, label: 'Spacious (48 pt)' },
                      ].map((m) => {
                        const isSel = (coverPageConfig.margin || 36) === m.pt;
                        return (
                          <button
                            key={m.pt}
                            type="button"
                            onClick={() => patchConfig({ margin: m.pt })}
                            style={{
                              flex: 1,
                              padding: '8px',
                              fontSize: '11.5px',
                              fontWeight: isSel ? 700 : 500,
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: isSel ? 'var(--canvas)' : 'var(--surface-alt)',
                              border: `1px solid ${isSel ? 'var(--primary)' : 'var(--neutral-1)'}`,
                              color: isSel ? 'var(--primary)' : 'var(--muted)',
                              cursor: 'pointer',
                            }}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 3: PROVENANCE FIELDS ────────────────── */}
              {activeTab === 'fields' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                        Document Metadata Fields
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        Drag to reorder. Leave values blank to auto-compute from session state.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={addField}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--primary)',
                        color: '#FFFFFF',
                        border: 'none',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={13} />
                      <span>Add Field</span>
                    </button>
                  </div>

                  {/* Header Row */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '24px 180px 1fr 32px 32px',
                      gap: '8px',
                      padding: '4px 8px',
                      fontSize: '10px',
                      fontWeight: 700,
                      color: 'var(--muted)',
                      textTransform: 'uppercase',
                    }}
                  >
                    <span />
                    <span>Label</span>
                    <span>Value (Blank = Auto Computed)</span>
                    <span style={{ textAlign: 'center' }}>Show</span>
                    <span style={{ textAlign: 'center' }}>Del</span>
                  </div>

                  {/* Drag and Drop Fields List */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {coverPageConfig.provenance_fields.map((f, idx) => (
                      <div
                        key={idx}
                        draggable
                        onDragStart={() => setDragFieldIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragFieldIdx !== null) {
                            moveField(dragFieldIdx, idx);
                            setDragFieldIdx(null);
                          }
                        }}
                        onDragEnd={() => setDragFieldIdx(null)}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '24px 180px 1fr 32px 32px',
                          gap: '8px',
                          alignItems: 'center',
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: dragFieldIdx === idx ? 'var(--surface-alt)' : 'var(--canvas)',
                          border: '1px solid var(--neutral-1)',
                          opacity: f.visible ? 1 : 0.45,
                          transition: 'opacity 0.15s ease',
                        }}
                      >
                        {/* Drag Handle */}
                        <span style={{ cursor: 'grab', color: 'var(--faint)', display: 'flex', alignItems: 'center' }}>
                          <GripVertical size={14} />
                        </span>

                        {/* Field Label Input */}
                        <input
                          type="text"
                          value={f.label}
                          onChange={(e) => patchField(idx, { label: e.target.value })}
                          placeholder="Field Label..."
                          style={{
                            padding: '6px 8px',
                            fontSize: '11px',
                            fontWeight: 600,
                            borderRadius: 'var(--radius-xs)',
                            border: '1px solid var(--neutral-1)',
                            backgroundColor: 'var(--surface-alt)',
                            color: 'var(--ink)',
                            outline: 'none',
                          }}
                        />

                        {/* Value Override Input */}
                        <input
                          type="text"
                          value={f.value ?? ''}
                          onChange={(e) => patchField(idx, { value: e.target.value === '' ? null : e.target.value })}
                          placeholder={`AUTO: ${getResolvedFieldValue(f)}`}
                          style={{
                            padding: '6px 8px',
                            fontSize: '11px',
                            fontFamily: 'var(--font-mono, monospace)',
                            borderRadius: 'var(--radius-xs)',
                            border: '1px solid var(--neutral-1)',
                            backgroundColor: 'var(--surface-alt)',
                            color: 'var(--ink)',
                            outline: 'none',
                          }}
                        />

                        {/* Visibility Toggle */}
                        <button
                          type="button"
                          onClick={() => patchField(idx, { visible: !f.visible })}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: f.visible ? 'var(--primary)' : 'var(--muted)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                          title={f.visible ? 'Hide field on cover page' : 'Show field on cover page'}
                        >
                          {f.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                        </button>

                        {/* Delete Button */}
                        <button
                          type="button"
                          onClick={() => removeField(idx)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--faint)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
                          onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                          title="Remove field"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 4: SIGN-OFF GRID ────────────────── */}
              {activeTab === 'signoff' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {/* Master Sign-off Toggle */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                        Enable Sign-off Approval Grid
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                        Places authorization boxes along the bottom edge of the cover page.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchConfig({ show_signoff_grid: !coverPageConfig.show_signoff_grid })}
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: coverPageConfig.show_signoff_grid ? 'var(--primary)' : 'var(--neutral-1)',
                        color: coverPageConfig.show_signoff_grid ? '#FFFFFF' : 'var(--muted)',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {coverPageConfig.show_signoff_grid ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {coverPageConfig.show_signoff_grid && (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={fieldLabelStyle}>
                          Authorization Roles & Boxes (<RollingNumber value={coverPageConfig.signoff_boxes.length} ariaLive="polite" />/5)
                        </span>
                        {coverPageConfig.signoff_boxes.length < 5 && (
                          <button
                            type="button"
                            onClick={addSignoff}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-xs)',
                              backgroundColor: 'var(--primary)',
                              color: '#FFFFFF',
                              border: 'none',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            <Plus size={12} />
                            <span>Add Box</span>
                          </button>
                        )}
                      </div>

                      {/* Sign-off Cards List */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {coverPageConfig.signoff_boxes.map((box, idx) => (
                          <div
                            key={idx}
                            draggable
                            onDragStart={() => setDragSignoffIdx(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (dragSignoffIdx !== null) {
                                moveSignoff(dragSignoffIdx, idx);
                                setDragSignoffIdx(null);
                              }
                            }}
                            onDragEnd={() => setDragSignoffIdx(null)}
                            style={{
                              padding: '12px 14px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: dragSignoffIdx === idx ? 'var(--surface-alt)' : 'var(--canvas)',
                              border: '1px solid var(--neutral-1)',
                              opacity: box.visible ? 1 : 0.45,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '8px',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span style={{ cursor: 'grab', color: 'var(--faint)' }}>
                                  <GripVertical size={14} />
                                </span>
                                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase' }}>
                                  Box #{idx + 1}
                                </span>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <button
                                  type="button"
                                  onClick={() => patchSignoff(idx, { visible: !box.visible })}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: box.visible ? 'var(--primary)' : 'var(--muted)',
                                    cursor: 'pointer',
                                  }}
                                  title={box.visible ? 'Hide box' : 'Show box'}
                                >
                                  {box.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeSignoff(idx)}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--faint)',
                                    cursor: 'pointer',
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                                  title="Delete sign-off box"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                              <div>
                                <label style={{ fontSize: '9.5px', fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: '2px' }}>
                                  ROLE TITLE
                                </label>
                                <input
                                  type="text"
                                  value={box.role_label}
                                  onChange={(e) => patchSignoff(idx, { role_label: e.target.value })}
                                  placeholder="e.g. Lead Process Engineer..."
                                  style={textInputStyle}
                                />
                              </div>

                              <div>
                                <label style={{ fontSize: '9.5px', fontWeight: 600, color: 'var(--muted)', display: 'block', marginBottom: '2px' }}>
                                  SIGNEE NAME (BLANK = AUTHORIZED USER)
                                </label>
                                <input
                                  type="text"
                                  value={box.name ?? ''}
                                  onChange={(e) => patchSignoff(idx, { name: e.target.value === '' ? null : e.target.value })}
                                  placeholder="AUTO: Lead Project Engineer"
                                  style={textInputStyle}
                                />
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: '16px', paddingTop: '4px' }}>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--ink)', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={box.include_signature_line}
                                  onChange={(e) => patchSignoff(idx, { include_signature_line: e.target.checked })}
                                  style={{ accentColor: 'var(--primary)' }}
                                />
                                <span>Include Signature Line</span>
                              </label>

                              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--ink)', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={box.include_date}
                                  onChange={(e) => patchSignoff(idx, { include_date: e.target.checked })}
                                  style={{ accentColor: 'var(--primary)' }}
                                />
                                <span>Include Date Stamp</span>
                              </label>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ────────────────── TAB 5: SAFETY BANNER ────────────────── */}
              {activeTab === 'status' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                        Show Verification / Caution Banner
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                        Renders a green verification seal on the cover page.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => patchConfig({ show_status_banner: !coverPageConfig.show_status_banner })}
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: coverPageConfig.show_status_banner ? 'var(--primary)' : 'var(--neutral-1)',
                        color: coverPageConfig.show_status_banner ? '#FFFFFF' : 'var(--muted)',
                        border: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      {coverPageConfig.show_status_banner ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {/* Banner Preview Card */}
                  <div
                    style={{
                      padding: '14px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: '#F0FDF4',
                      border: '1px solid #86EFAC',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <ShieldCheck size={16} color="#15803D" />
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#15803D' }}>
                        VERIFIED SEAL (STANDARD)
                      </span>
                    </div>
                    <p style={{ fontSize: '11px', color: '#166534', margin: 0 }}>
                      VERIFIED: {workpackSheets.length} sheets compiled from source documents
                    </p>
                  </div>
                </div>
              )}

            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
              RIGHT PANE: LIVE INTERACTIVE VECTOR WYSIWYG PREVIEW
             ══════════════════════════════════════════════════════════════════ */}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              backgroundColor: '#0F172A',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {/* Live Preview Toolbar */}
            <div
              style={{
                height: '44px',
                padding: '0 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: '#1E293B',
                borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#E2E8F0', letterSpacing: '0.02em' }}>
                  LIVE PREVIEW
                </span>
                <span style={{ fontSize: '11px', color: '#94A3B8' }}>
                  A4 Sheet (595 × 842 pt)
                </span>
              </div>

              {/* Zoom Controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(50, z - 10))}
                  style={zoomBtnStyle}
                  title="Zoom Out"
                >
                  <ZoomOut size={13} />
                </button>
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#CBD5E1', minWidth: '40px', textAlign: 'center' }}>
                  {zoomLevel}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(130, z + 10))}
                  style={zoomBtnStyle}
                  title="Zoom In"
                >
                  <ZoomIn size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel(85)}
                  style={{ ...zoomBtnStyle, padding: '2px 8px', width: 'auto', fontSize: '10px', fontWeight: 600 }}
                  title="Reset Zoom to Fit"
                >
                  Fit
                </button>
              </div>
            </div>

            {/* Scrollable Drafting Canvas */}
            <div
              style={{
                flex: 1,
                overflow: 'auto',
                padding: '30px',
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'center',
                backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            >
              {/* Scaled A4 Sheet Container */}
              <div
                style={{
                  width: `${(595 * zoomLevel) / 100}px`,
                  minHeight: `${(842 * zoomLevel) / 100}px`,
                  backgroundColor: '#FFFFFF',
                  borderRadius: '2px',
                  boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.15)',
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  padding: `${((coverPageConfig.margin || 36) * zoomLevel) / 100}px`,
                  color: '#0F172A',
                  fontFamily: 'Helvetica, Arial, sans-serif',
                  boxSizing: 'border-box',
                  transformOrigin: 'top center',
                  transition: 'width 0.15s ease, min-height 0.15s ease',
                }}
              >
                {/* Vector Outer Frame Border */}
                <div
                  style={{
                    position: 'absolute',
                    inset: `${((coverPageConfig.margin || 36) * zoomLevel) / 100}px`,
                    border: `1.5px solid ${currentFrameHex}`,
                    pointerEvents: 'none',
                  }}
                />

                {/* 1. Inner Header Block */}
                <div
                  style={{
                    backgroundColor: '#0F172A',
                    border: `1.5px solid ${currentFrameHex}`,
                    padding: `${(14 * zoomLevel) / 100}px ${(16 * zoomLevel) / 100}px`,
                    marginBottom: `${(16 * zoomLevel) / 100}px`,
                  }}
                >
                  <div
                    style={{
                      fontSize: `${(12 * zoomLevel) / 100}px`,
                      fontWeight: 700,
                      color: '#F8FAFC',
                      letterSpacing: '0.02em',
                      textTransform: 'uppercase',
                      lineHeight: 1.25,
                    }}
                  >
                    {coverPageConfig.header.title || 'Enter Cover Page Title Here'}
                  </div>
                  <div
                    style={{
                      fontSize: `${(8.5 * zoomLevel) / 100}px`,
                      color: '#94A3B8',
                      marginTop: `${(4 * zoomLevel) / 100}px`,
                      fontWeight: 500,
                    }}
                  >
                    {coverPageConfig.header.subtitle || 'Enter Cover Page Subtitle Here'}
                  </div>
                </div>

                {/* 2. Status Banner */}
                {coverPageConfig.show_status_banner && (
                  <div
                    style={{
                      backgroundColor: '#F0FDF4',
                      border: '1px solid #22C55E',
                      padding: `${(6 * zoomLevel) / 100}px ${(12 * zoomLevel) / 100}px`,
                      marginBottom: `${(14 * zoomLevel) / 100}px`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: `${(6 * zoomLevel) / 100}px`,
                    }}
                  >
                    <span
                      style={{
                        fontSize: `${(8.5 * zoomLevel) / 100}px`,
                        fontWeight: 700,
                        color: '#15803D',
                        letterSpacing: '0.02em',
                      }}
                    >
                      VERIFIED: {workpackSheets.length} sheets compiled from source documents
                    </span>
                  </div>
                )}

                {/* 3. Provenance Specifications Table */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: `${(5 * zoomLevel) / 100}px`,
                    marginBottom: `${(16 * zoomLevel) / 100}px`,
                  }}
                >
                  {coverPageConfig.provenance_fields
                    .filter((f) => f.visible)
                    .map((field, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: `${(160 * zoomLevel) / 100}px 1fr`,
                          fontSize: `${(8 * zoomLevel) / 100}px`,
                          lineHeight: 1.3,
                        }}
                      >
                        <span style={{ color: '#64748B', fontWeight: 600 }}>{field.label}</span>
                        <span style={{ color: '#0F172A', fontWeight: 500, fontFamily: 'monospace' }}>
                          {getResolvedFieldValue(field)}
                        </span>
                      </div>
                    ))}
                </div>

                {/* 4. Constituent Master Sources & Extracted Page Audit Trail */}
                {coverPageConfig.show_audit_table && (
                  <div style={{ marginBottom: `${(16 * zoomLevel) / 100}px` }}>
                    <div
                      style={{
                        fontSize: `${(8 * zoomLevel) / 100}px`,
                        fontWeight: 700,
                        color: '#334155',
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        marginBottom: `${(5 * zoomLevel) / 100}px`,
                      }}
                    >
                      INCLUDED DOCUMENTS & PAGES:
                    </div>

                    <div
                      style={{
                        border: '1px solid #CBD5E1',
                        borderRadius: '2px',
                        overflow: 'hidden',
                      }}
                    >
                      {/* Audit Table Header */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: `${(28 * zoomLevel) / 100}px ${(130 * zoomLevel) / 100}px 1fr ${(90 * zoomLevel) / 100}px`,
                          gap: `${(4 * zoomLevel) / 100}px`,
                          padding: `${(4 * zoomLevel) / 100}px ${(8 * zoomLevel) / 100}px`,
                          backgroundColor: '#E2E8F0',
                          fontSize: `${(7.5 * zoomLevel) / 100}px`,
                          fontWeight: 700,
                          color: '#475569',
                          textTransform: 'uppercase',
                        }}
                      >
                        <span>Idx</span>
                        <span>Document Type</span>
                        <span>Source Document Name</span>
                        <span style={{ textAlign: 'right' }}>Source Page</span>
                      </div>

                      {/* Audit Table Rows */}
                      {previewAuditRows.length === 0 ? (
                        <div
                          style={{
                            padding: `${(12 * zoomLevel) / 100}px`,
                            textAlign: 'center',
                            fontSize: `${(8 * zoomLevel) / 100}px`,
                            color: '#94A3B8',
                          }}
                        >
                          No sheets or document entries compiled yet.
                        </div>
                      ) : (
                        previewAuditRows.slice(0, 14).map((row, rIdx) => (
                          <div
                            key={row.id}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: `${(28 * zoomLevel) / 100}px ${(130 * zoomLevel) / 100}px 1fr ${(90 * zoomLevel) / 100}px`,
                              gap: `${(4 * zoomLevel) / 100}px`,
                              alignItems: 'center',
                              padding: `${(3.5 * zoomLevel) / 100}px ${(8 * zoomLevel) / 100}px`,
                              backgroundColor: rIdx % 2 === 0 ? '#F8FAFC' : '#FFFFFF',
                              borderTop: '1px solid #E2E8F0',
                              fontSize: `${(7.5 * zoomLevel) / 100}px`,
                            }}
                          >
                            <span style={{ fontWeight: 700, color: '#64748B' }}>#{row.idx}</span>
                            <span style={{ fontWeight: 600, color: '#1E293B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {row.docType}
                            </span>
                            <span style={{ color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {row.filename}
                            </span>
                            <span style={{ fontWeight: 600, color: '#0284C7', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {row.slicesDisplay}
                            </span>
                          </div>
                        ))
                      )}

                      {previewAuditRows.length > 14 && (
                        <div
                          style={{
                            padding: `${(4 * zoomLevel) / 100}px ${(8 * zoomLevel) / 100}px`,
                            fontSize: `${(7 * zoomLevel) / 100}px`,
                            color: '#64748B',
                            backgroundColor: '#F8FAFC',
                            fontStyle: 'italic',
                          }}
                        >
                          ... and {previewAuditRows.length - 14} additional source rows in exported container.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 5. Sign-off Approval Grid (Attached at bottom) */}
                {coverPageConfig.show_signoff_grid && coverPageConfig.signoff_boxes.some((b) => b.visible) && (
                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: `${(16 * zoomLevel) / 100}px`,
                      display: 'grid',
                      gridTemplateColumns: `repeat(${coverPageConfig.signoff_boxes.filter((b) => b.visible).length}, 1fr)`,
                      gap: `${(8 * zoomLevel) / 100}px`,
                    }}
                  >
                    {coverPageConfig.signoff_boxes
                      .filter((b) => b.visible)
                      .map((box, bIdx) => (
                        <div
                          key={bIdx}
                          style={{
                            border: '1px solid #CBD5E1',
                            padding: `${(8 * zoomLevel) / 100}px ${(10 * zoomLevel) / 100}px`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: `${(4 * zoomLevel) / 100}px`,
                            backgroundColor: '#FFFFFF',
                          }}
                        >
                          <div
                            style={{
                              fontSize: `${(7.5 * zoomLevel) / 100}px`,
                              fontWeight: 700,
                              color: '#334155',
                              textTransform: 'uppercase',
                              borderBottom: '1px solid #E2E8F0',
                              paddingBottom: `${(3 * zoomLevel) / 100}px`,
                            }}
                          >
                            {box.role_label}
                          </div>
                          <div style={{ fontSize: `${(7 * zoomLevel) / 100}px`, color: '#64748B' }}>
                            Name: {box.name ? box.name : 'Lead Project Engineer'}
                          </div>
                          {box.include_signature_line && (
                            <div style={{ fontSize: `${(7 * zoomLevel) / 100}px`, color: '#64748B', marginTop: `${(8 * zoomLevel) / 100}px` }}>
                              Signature: __________________
                            </div>
                          )}
                          {box.include_date && (
                            <div style={{ fontSize: `${(7 * zoomLevel) / 100}px`, color: '#64748B', marginTop: `${(4 * zoomLevel) / 100}px` }}>
                              Date: {nowUtcString.substring(0, 10)}
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                )}

                {/* Disabled Overlay if Cover Page is OFF */}
                {!coverPageConfig.enabled && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backgroundColor: 'rgba(15, 23, 42, 0.85)',
                      backdropFilter: 'blur(3px)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '12px',
                      color: '#FFFFFF',
                      textAlign: 'center',
                      padding: '24px',
                    }}
                  >
                    <EyeOff size={32} color="#EF4444" />
                    <div style={{ fontSize: '15px', fontWeight: 700 }}>Cover Page is Disabled</div>
                    <div style={{ fontSize: '12px', color: '#94A3B8', maxWidth: '320px', lineHeight: 1.4 }}>
                      This cover page will NOT be prepended to the exported Work Pack. Click below to re-enable it.
                    </div>
                    <button
                      type="button"
                      onClick={() => patchConfig({ enabled: true })}
                      style={{
                        padding: '8px 16px',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--primary)',
                        color: '#FFFFFF',
                        border: 'none',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        marginTop: '6px',
                      }}
                    >
                      Enable Cover Page
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── Studio Modal Footer ─────────────────────────────────────────── */}
        <div
          style={{
            height: '56px',
            padding: '0 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--canvas)',
            flexShrink: 0,
          }}
        >
          {/* Left Dossier Status */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: 'var(--muted)' }}>
            <Layers size={14} color="var(--primary)" />
            <span>
              Included in Workpack:{' '}
              <strong style={{ color: 'var(--ink)' }}>
                <RollingNumber value={workpackSheets.length} ariaLive="polite" /> Sheets
              </strong> across{' '}
              <strong style={{ color: 'var(--ink)' }}>
                <RollingNumber value={uniqueDocIds.length} ariaLive="polite" /> Master Source Files
              </strong>
            </span>
          </div>

          {/* Right Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={() => setCoverPageModal(false)}
              style={{
                height: '36px',
                padding: '0 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                color: 'var(--ink)',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Done & Save Settings
            </button>

            <button
              type="button"
              onClick={() => {
                setCoverPageModal(false);
                triggerExport();
              }}
              disabled={workpackSheets.length === 0 || isExporting}
              className="btn-primary"
              style={{
                height: '36px',
                padding: '0 18px',
                fontSize: '12.5px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Download size={14} />
              <span>Export Work Pack Now</span>
            </button>
          </div>
        </div>
      </div>

      {/* Template Manager Modal */}
      <CoverPageTemplateManagerModal
        isOpen={templateManagerOpen}
        onClose={() => setTemplateManagerOpen(false)}
        currentConfig={coverPageConfig}
        onApplyTemplate={(tmpl) => {
          applyTemplateConfig(tmpl);
          setTemplateManagerOpen(false);
        }}
      />

      {/* Quick Save As New Template Modal */}
      {quickSaveModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            backdropFilter: 'blur(4px)',
            zIndex: 130,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setQuickSaveModalOpen(false)}
        >
          <div
            style={{
              width: '440px',
              maxWidth: '92vw',
              backgroundColor: '#FFFFFF',
              borderRadius: '10px',
              border: '1px solid var(--neutral-1)',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(0, 0, 0, 0.1)',
              padding: '22px',
              color: 'var(--ink, #161616)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={16} color="var(--primary)" />
                <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                  Save As Cover Page Template
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setQuickSaveModalOpen(false)}
                style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleQuickSaveTemplate}>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--muted)', marginBottom: '4px', textTransform: 'uppercase' }}>
                  Template Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Hazardous Area Package Manifest"
                  value={quickSaveName}
                  onChange={(e) => setQuickSaveName(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '12px',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                    backgroundColor: 'var(--surface-alt)',
                    color: 'var(--ink)',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--muted)', marginBottom: '4px', textTransform: 'uppercase' }}>
                  Category / Badge
                </label>
                <input
                  type="text"
                  placeholder="e.g. QA, Safety, Offshore, Client Pack"
                  value={quickSaveBadge}
                  onChange={(e) => setQuickSaveBadge(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '12px',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                    backgroundColor: 'var(--surface-alt)',
                    color: 'var(--ink)',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: 'var(--muted)', marginBottom: '4px', textTransform: 'uppercase' }}>
                  Description (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Describe the engineering workflow or intended use..."
                  value={quickSaveDesc}
                  onChange={(e) => setQuickSaveDesc(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '12px',
                    borderRadius: 'var(--radius-xs)',
                    border: '1px solid var(--neutral-1)',
                    backgroundColor: 'var(--surface-alt)',
                    color: 'var(--ink)',
                    outline: 'none',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setQuickSaveModalOpen(false)}
                  style={{
                    padding: '6px 12px',
                    fontSize: '12px',
                    fontWeight: 600,
                    borderRadius: '4px',
                    backgroundColor: 'transparent',
                    border: '1px solid var(--neutral-1)',
                    color: 'var(--muted)',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  style={{ padding: '6px 16px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
                >
                  Save Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Studio Toast Feedback */}
      {studioToast && (
        <div
          style={{
            position: 'absolute',
            bottom: '64px',
            right: '28px',
            backgroundColor: '#0F172A',
            color: '#F8FAFC',
            border: '1px solid #334155',
            borderRadius: '8px',
            padding: '10px 16px',
            fontSize: '12px',
            fontWeight: 600,
            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            zIndex: 100,
            animation: 'fadeIn 0.2s ease',
          }}
        >
          <Check size={14} color="#10B981" />
          <span>{studioToast}</span>
        </div>
      )}
    </div>
  );
};


// ─── Reusable Styles ─────────────────────────────────────────────────────────
const fieldLabelStyle: React.CSSProperties = {
  fontSize: '10px',
  fontWeight: 700,
  color: 'var(--muted)',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  display: 'block',
};

const textInputStyle: React.CSSProperties = {
  width: '100%',
  marginTop: '4px',
  padding: '7px 10px',
  fontSize: '12px',
  borderRadius: 'var(--radius-xs)',
  border: '1px solid var(--neutral-1)',
  backgroundColor: 'var(--canvas)',
  color: 'var(--ink)',
  outline: 'none',
  boxSizing: 'border-box',
};

const zoomBtnStyle: React.CSSProperties = {
  width: '26px',
  height: '26px',
  borderRadius: '4px',
  backgroundColor: 'rgba(255, 255, 255, 0.1)',
  border: 'none',
  color: '#E2E8F0',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
};
