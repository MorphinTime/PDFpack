'use client';

import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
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
  ArrowUp,
  Download,
  Layers,
  ZoomIn,
  ZoomOut,
  Ruler,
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
  Loader2,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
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
  summarizeTemplate,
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

// ─── Studio Tab Order & Config ──────────────────────────────────────────────
type StudioTabId = 'audit' | 'header' | 'fields' | 'signoff' | 'status';
const STUDIO_TAB_ORDER: readonly StudioTabId[] = ['audit', 'header', 'fields', 'signoff', 'status'];

// ─── Tap Pill Glide Indicator (Leading edge shoots ahead, trailing catches up) ─
interface GlideRect {
  left: number;
  right: number;
  top: number;
  height: number;
  ready: boolean;
}

const StudioGlidePill: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
  activeKey: string | number;
  activeSelector: string;
  variant: 'tab' | 'seg';
}> = ({ containerRef, activeKey, activeSelector, variant }) => {
  const prevLeftRef = useRef<number | null>(null);
  const prevKeyRef = useRef<string | number>(activeKey);
  const [geom, setGeom] = useState<GlideRect>({ left: 0, right: 0, top: 0, height: 0, ready: false });
  const [enableTransition, setEnableTransition] = useState(false);
  const [isGliding, setIsGliding] = useState(false);
  const [direction, setDirection] = useState<'left' | 'right' | 'none'>('none');
  const [sheenSeq, setSheenSeq] = useState(0);

  const measure = useCallback(
    (isSelectionChange: boolean) => {
      const container = containerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) return;

      const left = target.offsetLeft;
      const right = Math.max(0, container.clientWidth - (target.offsetLeft + target.offsetWidth));
      const top = target.offsetTop;
      const height = target.offsetHeight;

      if (isSelectionChange && prevLeftRef.current !== null && prevLeftRef.current !== left) {
        setDirection(left > prevLeftRef.current ? 'right' : 'left');
        setIsGliding(true);
        setSheenSeq((s) => s + 1);
      } else if (!isSelectionChange) {
        setIsGliding(false);
      }

      prevLeftRef.current = left;
      setGeom({ left, right, top, height, ready: true });
    },
    [containerRef, activeSelector]
  );

  useLayoutEffect(() => {
    const changed = prevKeyRef.current !== activeKey;
    prevKeyRef.current = activeKey;
    measure(changed);
  }, [activeKey, measure]);

  useEffect(() => {
    if (!geom.ready) return;
    const raf = requestAnimationFrame(() => setEnableTransition(true));
    return () => cancelAnimationFrame(raf);
  }, [geom.ready]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let active = true;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure(false)) : null;
    if (ro) {
      ro.observe(container);
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (target) ro.observe(target);
    }
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        if (active) measure(false);
      });
    }
    return () => {
      active = false;
      ro?.disconnect();
    };
  }, [containerRef, activeSelector, activeKey, measure]);

  if (!geom.ready) return null;

  const classes = [
    'cp-glide-pill',
    variant === 'tab' ? 'cp-glide-pill--tab' : 'cp-glide-pill--seg',
    enableTransition && isGliding ? 'cp-glide-pill--animate' : '',
    direction === 'right'
      ? 'cp-glide-pill--dir-right'
      : direction === 'left'
        ? 'cp-glide-pill--dir-left'
        : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      aria-hidden="true"
      className={classes}
      style={{
        left: `${geom.left}px`,
        right: `${geom.right}px`,
        top: `${geom.top}px`,
        height: `${geom.height}px`,
      }}
    >
      {sheenSeq > 0 && direction !== 'none' && (
        <span
          key={sheenSeq}
          className={`cp-glide-sheen ${
            direction === 'left' ? 'cp-glide-sheen--left' : 'cp-glide-sheen--right'
          }`}
        />
      )}
    </span>
  );
};

// ─── Accessible Toggle Squash Switch ─────────────────────────────────────────
const StudioSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  showStatus?: boolean;
}> = ({ checked, onToggle, labelledBy, ariaLabel, showStatus = true }) => {
  const [squashSeq, setSquashSeq] = useState(0);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : ariaLabel}
      className="cp-switch-btn"
      onClick={() => {
        setSquashSeq((s) => s + 1);
        onToggle();
      }}
    >
      {showStatus && (
        <span className={`cp-master-status${checked ? ' cp-master-status--on' : ''}`}>
          {checked ? 'Shown' : 'Hidden'}
        </span>
      )}
      <span className="cp-switch-track" aria-hidden="true">
        <span
          key={squashSeq}
          className={`cp-switch-thumb${squashSeq > 0 ? ' cp-switch-thumb--squash' : ''}`}
        />
      </span>
    </button>
  );
};

// ─── Stable Audit Document Type Input Component ─────────────────────────────
const AuditDocTypeInput: React.FC<{
  value: string;
  listId: string;
  ariaLabel?: string;
  onChange: (val: string) => void;
}> = ({ value, listId, ariaLabel = 'Document type', onChange }) => {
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
      aria-label={ariaLabel}
      className="cp-input cp-input--compact"
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onBlur={() => {
        isFocusedRef.current = false;
      }}
      placeholder="Document type..."
      style={{ fontWeight: 600 }}
    />
  );
};

// ─── Stable Custom Text Input Component ─────────────────────────────────────
const AuditCustomTextInput: React.FC<{
  value: string;
  placeholder?: string;
  ariaLabel?: string;
  onChange: (val: string) => void;
  textAlign?: 'left' | 'right';
  mono?: boolean;
}> = ({ value, placeholder, ariaLabel, onChange, textAlign = 'left', mono = false }) => {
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
      aria-label={ariaLabel}
      className={`cp-input cp-input--compact${mono ? ' cp-input--mono' : ''}`}
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onBlur={() => {
        isFocusedRef.current = false;
      }}
      placeholder={placeholder}
      style={{ fontWeight: 500, textAlign }}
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

  // Active editor tab & directional slide state
  const [activeTab, setActiveTab] = useState<StudioTabId>('audit');
  const [tabSlideDir, setTabSlideDir] = useState<'initial' | 'from-right' | 'from-left'>('initial');
  const [tabSwitchSeq, setTabSwitchSeq] = useState(0);
  const [removingRowIds, setRemovingRowIds] = useState<Set<string>>(() => new Set());
  const removeTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const selectTab = useCallback(
    (next: StudioTabId) => {
      if (next === activeTab) return;
      const fromIdx = STUDIO_TAB_ORDER.indexOf(activeTab);
      const toIdx = STUDIO_TAB_ORDER.indexOf(next);
      setTabSlideDir(toIdx > fromIdx ? 'from-right' : 'from-left');
      setTabSwitchSeq((s) => s + 1);
      setActiveTab(next);
    },
    [activeTab]
  );

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % STUDIO_TAB_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + STUDIO_TAB_ORDER.length) % STUDIO_TAB_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = STUDIO_TAB_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = STUDIO_TAB_ORDER[nextIdx];
    selectTab(nextTab);
    const tabEl = studioTabsRef.current?.querySelector<HTMLButtonElement>(`#cp-tab-${nextTab}`);
    tabEl?.focus();
    tabEl?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  };

  useEffect(() => {
    const timers = removeTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Live preview viewport, zoom, guides & direct-edit state
  const previewCanvasRef = useRef<HTMLDivElement | null>(null);
  const resizeSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(72);
  const [fitToContainer, setFitToContainer] = useState<boolean>(true);
  const [showGuides, setShowGuides] = useState<boolean>(false);
  const [isInstantZoom, setIsInstantZoom] = useState<boolean>(true);
  const [guidesToggleSeq, setGuidesToggleSeq] = useState<number>(0);

  const computeFitZoom = useCallback(() => {
    const el = previewCanvasRef.current;
    if (!el) return null;
    const availW = Math.max(200, el.clientWidth - 56);
    const availH = Math.max(240, el.clientHeight - 78);
    const raw = Math.min(availW / 595, availH / 842) * 100;
    return Math.max(40, Math.min(140, Math.floor(raw)));
  }, []);

  useEffect(() => {
    if (!coverPageModalOpen) return;
    const el = previewCanvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const applyObservedFit = () => {
      if (!fitToContainer) return;
      const nextFit = computeFitZoom();
      if (nextFit === null) return;
      setIsInstantZoom(true);
      setZoomLevel(nextFit);
      if (resizeSettleTimerRef.current) clearTimeout(resizeSettleTimerRef.current);
      resizeSettleTimerRef.current = setTimeout(() => {
        setIsInstantZoom(false);
      }, 140);
    };
    const ro = new ResizeObserver(applyObservedFit);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (resizeSettleTimerRef.current) clearTimeout(resizeSettleTimerRef.current);
    };
  }, [coverPageModalOpen, fitToContainer, computeFitZoom]);

  useEffect(() => {
    if (!coverPageModalOpen) return;
    const el = previewCanvasRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 5 : -5;
      setFitToContainer(false);
      setIsInstantZoom(true);
      setZoomLevel((z) => Math.max(40, Math.min(160, z + delta)));
      if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = setTimeout(() => {
        setIsInstantZoom(false);
      }, 140);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current);
    };
  }, [coverPageModalOpen]);

  const stepZoom = useCallback((delta: number) => {
    setFitToContainer(false);
    setIsInstantZoom(false);
    setZoomLevel((z) => Math.max(40, Math.min(160, z + delta)));
  }, []);

  const applyFitZoom = useCallback(() => {
    setFitToContainer(true);
    setIsInstantZoom(false);
    const nextFit = computeFitZoom();
    if (nextFit !== null) setZoomLevel(nextFit);
  }, [computeFitZoom]);

  const toggleActualSize = useCallback(() => {
    if (fitToContainer || zoomLevel !== 100) {
      setFitToContainer(false);
      setIsInstantZoom(false);
      setZoomLevel(100);
    } else {
      applyFitZoom();
    }
  }, [fitToContainer, zoomLevel, applyFitZoom]);

  // Drag and drop state
  const [dragFieldIdx, setDragFieldIdx] = useState<number | null>(null);
  const [dragOverFieldIdx, setDragOverFieldIdx] = useState<number | null>(null);
  const [dragSignoffIdx, setDragSignoffIdx] = useState<number | null>(null);
  const [dragOverSignoffIdx, setDragOverSignoffIdx] = useState<number | null>(null);
  const [removingFieldIdx, setRemovingFieldIdx] = useState<number | null>(null);
  const [removingSignoffIdx, setRemovingSignoffIdx] = useState<number | null>(null);
  const [bannerRevealSeq, setBannerRevealSeq] = useState<number>(0);

  // Template management state
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [templatesList, setTemplatesList] = useState<CoverPageTemplate[]>([]);
  const [dropdownSearch, setDropdownSearch] = useState('');
  const [dropdownActiveIdx, setDropdownActiveIdx] = useState<number>(-1);
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const templatesTriggerRef = useRef<HTMLButtonElement | null>(null);
  const dropdownSearchRef = useRef<HTMLInputElement | null>(null);
  const dropdownItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const presetMenuPresence = useModalPresence(presetMenuOpen, 150);
  const studioTabsRef = useRef<HTMLDivElement | null>(null);
  const auditGroupRef = useRef<HTMLDivElement | null>(null);
  const auditSortRef = useRef<HTMLDivElement | null>(null);
  const marginSegRef = useRef<HTMLDivElement | null>(null);
  const [headerToggleSeq, setHeaderToggleSeq] = useState(0);
  const [resetSpinSeq, setResetSpinSeq] = useState(0);

  // Quick save dialog state
  const [quickSaveModalOpen, setQuickSaveModalOpen] = useState(false);
  const [quickSaveName, setQuickSaveName] = useState('');
  const [quickSaveBadge, setQuickSaveBadge] = useState('Custom');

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

  // Close dropdown on outside click & focus filter when opening
  useEffect(() => {
    if (!presetMenuOpen) return;
    const focusRaf = window.requestAnimationFrame(() => {
      dropdownSearchRef.current?.focus();
    });
    const handleOutsideClick = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [presetMenuOpen]);

  // Identify template matching current settings (ignoring enabled flag)
  const matchingTemplateId = useMemo(() => {
    const { enabled: _currEnabled, ...currRest } = coverPageConfig;
    void _currEnabled;
    const currentKey = JSON.stringify(currRest);
    for (const tmpl of templatesList) {
      const merged = { ...DEFAULT_COVER_PAGE_CONFIG, ...tmpl.config };
      const { enabled: _tmplEnabled, ...tmplRest } = merged;
      void _tmplEnabled;
      if (JSON.stringify(tmplRest) === currentKey) {
        return tmpl.id;
      }
    }
    return null;
  }, [coverPageConfig, templatesList]);

  // Filtered dropdown templates
  const filteredDropdownTemplates = useMemo(() => {
    const q = dropdownSearch.trim().toLowerCase();
    if (!q) return templatesList;
    return templatesList.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.badge && t.badge.toLowerCase().includes(q))
    );
  }, [templatesList, dropdownSearch]);

  const dropdownListMeta = useMemo(() => {
    const hasSearch = dropdownSearch.trim().length > 0;
    const customItems = hasSearch ? [] : filteredDropdownTemplates.filter((t) => !t.isBuiltIn);
    const presetItems = hasSearch ? [] : filteredDropdownTemplates.filter((t) => t.isBuiltIn);
    const showGroups = !hasSearch && customItems.length > 0 && presetItems.length > 0;
    return {
      showGroups,
      customCount: customItems.length,
      items: showGroups ? [...customItems, ...presetItems] : filteredDropdownTemplates,
    };
  }, [filteredDropdownTemplates, dropdownSearch]);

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
      config: coverPageConfig,
    });
    setQuickSaveModalOpen(false);
    setQuickSaveName('');
    setQuickSaveBadge('Custom');
    showStudioToast(`Saved template "${created.name}"`);
  };

  // Close layered overlays first on ESC, then studio modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!coverPageModalOpen || e.key !== 'Escape') return;
      if (presetMenuOpen) {
        e.preventDefault();
        setPresetMenuOpen(false);
        templatesTriggerRef.current?.focus();
        return;
      }
      if (quickSaveModalOpen) {
        e.preventDefault();
        setQuickSaveModalOpen(false);
        return;
      }
      if (templateManagerOpen) return;
      setCoverPageModal(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [coverPageModalOpen, presetMenuOpen, quickSaveModalOpen, templateManagerOpen, setCoverPageModal]);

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
    showStudioToast('Added custom row');
  };

  const patchCustomAuditRow = (rowId: string, patch: Partial<CoverPageCustomRowConfig>) => {
    const next = (coverPageConfig.custom_audit_rows || []).map((r) =>
      r.id === rowId ? { ...r, ...patch } : r
    );
    patchConfig({ custom_audit_rows: next });
  };

  const removeCustomAuditRow = (rowId: string) => {
    if (removingRowIds.has(rowId)) return;
    setRemovingRowIds((prev) => {
      const nextSet = new Set(prev);
      nextSet.add(rowId);
      return nextSet;
    });
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(rowId);
      const currentRows = useWorkstationStore.getState().coverPageConfig.custom_audit_rows || [];
      const nextRows = currentRows.filter((r) => r.id !== rowId);
      useWorkstationStore.getState().setCoverPageConfig({
        ...useWorkstationStore.getState().coverPageConfig,
        custom_audit_rows: nextRows,
      });
      setRemovingRowIds((prev) => {
        const nextSet = new Set(prev);
        nextSet.delete(rowId);
        return nextSet;
      });
      showStudioToast('Removed custom row');
    }, 240);
    removeTimersRef.current.set(rowId, timer);
  };

  const addField = () => {
    patchConfig({
      provenance_fields: [
        ...coverPageConfig.provenance_fields,
        { label: 'Custom Specification:', value: '', visible: true },
      ],
    });
    showStudioToast('Added metadata field');
  };

  const removeField = (idx: number) => {
    if (removingFieldIdx !== null) return;
    setRemovingFieldIdx(idx);
    const timerKey = `field-${idx}`;
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(timerKey);
      const current = useWorkstationStore.getState().coverPageConfig;
      useWorkstationStore.getState().setCoverPageConfig({
        ...current,
        provenance_fields: current.provenance_fields.filter((_, i) => i !== idx),
      });
      setRemovingFieldIdx(null);
      showStudioToast('Removed metadata field');
    }, 240);
    removeTimersRef.current.set(timerKey, timer);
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
    showStudioToast('Added approval box');
  };

  const removeSignoff = (idx: number) => {
    if (removingSignoffIdx !== null) return;
    setRemovingSignoffIdx(idx);
    const timerKey = `signoff-${idx}`;
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(timerKey);
      const current = useWorkstationStore.getState().coverPageConfig;
      useWorkstationStore.getState().setCoverPageConfig({
        ...current,
        signoff_boxes: current.signoff_boxes.filter((_, i) => i !== idx),
      });
      setRemovingSignoffIdx(null);
      showStudioToast('Removed approval box');
    }, 240);
    removeTimersRef.current.set(timerKey, timer);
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

  const sheetCountLabel = workpackSheets.length === 1 ? 'sheet' : 'sheets';
  const sourceFileCountLabel = uniqueDocIds.length === 1 ? 'source file' : 'source files';
  const footerStatusAnnouncement =
    workpackSheets.length === 0
      ? 'No sheets in work pack yet. Add sheets from the viewer to export.'
      : `${workpackSheets.length} ${sheetCountLabel} across ${uniqueDocIds.length} ${sourceFileCountLabel}. ${
          coverPageConfig.enabled ? 'Cover page included.' : 'Cover page excluded.'
        }`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cp-studio-title"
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
        <header className="cp-hdr">
          {/* Left Title and Status Icon */}
          <div className="cp-hdr-identity">
            <div className="cp-hdr-icon-tile" aria-hidden="true">
              <FileCheck2 size={18} />
              <span
                key={headerToggleSeq > 0 ? `pip-${headerToggleSeq}` : 'pip-init'}
                className={`cp-hdr-icon-pip${coverPageConfig.enabled ? ' cp-hdr-icon-pip--on' : ''}${
                  headerToggleSeq > 0 ? ' cp-hdr-icon-pip--pop' : ''
                }`}
              />
            </div>

            <div className="cp-hdr-titles">
              <h2 id="cp-studio-title" className="cp-hdr-title">
                Cover Page Studio
              </h2>
              <p className="cp-hdr-subtitle">
                Edit your cover sheet with a live preview
              </p>
            </div>
          </div>

          {/* Right Header Actions */}
          <div className="cp-hdr-actions">
            {/* Master Toggle Pill (Toggle Squash + GPU label cross-fade) */}
            <button
              type="button"
              id="cover-page-master-toggle-btn"
              role="switch"
              aria-checked={coverPageConfig.enabled}
              className="cp-hdr-switch-pill"
              onClick={() => {
                setHeaderToggleSeq((s) => s + 1);
                patchConfig({ enabled: !coverPageConfig.enabled });
              }}
              title="Include or skip the cover page when exporting the work pack"
            >
              <span className="cp-hdr-mini-track" aria-hidden="true">
                <span
                  key={headerToggleSeq}
                  className={`cp-hdr-mini-thumb${headerToggleSeq > 0 ? ' cp-hdr-mini-thumb--squash' : ''}`}
                />
              </span>
              <span className="cp-swap-label">
                <span data-active={coverPageConfig.enabled ? 'true' : 'false'}>
                  Included in work pack
                </span>
                <span data-active={coverPageConfig.enabled ? 'false' : 'true'}>
                  Cover page excluded
                </span>
              </span>
            </button>

            {/* Templates Menu & Collapsible Reset Group */}
            <div className="cp-hdr-tools-group">
              <div style={{ position: 'relative' }} ref={presetMenuRef}>
                <button
                  ref={templatesTriggerRef}
                  type="button"
                  id="cover-page-templates-btn"
                  className="cp-hdr-templates-btn"
                  data-open={presetMenuOpen ? 'true' : 'false'}
                  aria-expanded={presetMenuOpen}
                  aria-haspopup="dialog"
                  aria-controls="cp-templates-menu"
                  onClick={() => {
                    setPresetMenuOpen((p) => {
                      const next = !p;
                      if (next) setDropdownActiveIdx(-1);
                      return next;
                    });
                  }}
                  title="Choose a template or manage saved templates"
                >
                  <Layers size={14} className="cp-hdr-templates-icon" aria-hidden="true" />
                  <span>Templates</span>
                  {templatesList.length > 0 && (
                    <span className="cp-hdr-count-badge">
                      <RollingNumber value={templatesList.length} ariaLive="off" />
                    </span>
                  )}
                  <ChevronDown size={13} className="cp-hdr-chevron" aria-hidden="true" />
                </button>

                {presetMenuPresence.shouldRender && (
                  <div
                    id="cp-templates-menu"
                    role="dialog"
                    aria-label="Cover page templates"
                    className={`motion-dropdown-tr cp-tmpl-menu${
                      presetMenuPresence.isExiting ? ' cp-tmpl-menu--exiting' : ''
                    }`}
                  >
                    {/* Dropdown Header */}
                    <div className="cp-tmpl-menu-head">
                      <span className="cp-tmpl-menu-title-group">
                        <span className="cp-tmpl-menu-title">Cover page templates</span>
                        <span className="cp-tmpl-menu-count" aria-hidden="true">
                          <RollingNumber value={templatesList.length} ariaLive="off" />
                        </span>
                      </span>
                      <span className="cp-tmpl-kbd-hint" aria-hidden="true">
                        <kbd className="cp-tmpl-kbd">Esc</kbd>
                      </span>
                    </div>

                    {/* Dropdown Quick Filter */}
                    <div className="cp-tmpl-search-wrap">
                      <label htmlFor="cp-tmpl-filter-input" className="sr-only">
                        Filter templates
                      </label>
                      <Search size={13} className="cp-tmpl-search-icon" aria-hidden="true" />
                      <input
                        ref={dropdownSearchRef}
                        id="cp-tmpl-filter-input"
                        type="text"
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={presetMenuOpen}
                        aria-controls="cp-tmpl-listbox"
                        aria-activedescendant={
                          dropdownActiveIdx >= 0 && dropdownActiveIdx < dropdownListMeta.items.length
                            ? `cp-tmpl-opt-${dropdownActiveIdx}`
                            : undefined
                        }
                        className="cp-tmpl-search-input"
                        placeholder="Filter by name or tag..."
                        value={dropdownSearch}
                        onChange={(e) => {
                          setDropdownSearch(e.target.value);
                          setDropdownActiveIdx(0);
                        }}
                        onKeyDown={(e) => {
                          const total = dropdownListMeta.items.length;
                          if (total === 0) return;
                          let nextIdx: number | null = null;
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            nextIdx = (dropdownActiveIdx + 1) % total;
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            nextIdx = dropdownActiveIdx <= 0 ? total - 1 : dropdownActiveIdx - 1;
                          } else if (e.key === 'Home') {
                            e.preventDefault();
                            nextIdx = 0;
                          } else if (e.key === 'End') {
                            e.preventDefault();
                            nextIdx = total - 1;
                          } else if (e.key === 'Enter' && dropdownActiveIdx >= 0) {
                            e.preventDefault();
                            const picked = dropdownListMeta.items[dropdownActiveIdx];
                            if (picked) {
                              applyTemplateConfig(picked);
                              setPresetMenuOpen(false);
                              templatesTriggerRef.current?.focus();
                            }
                            return;
                          }
                          if (nextIdx !== null) {
                            setDropdownActiveIdx(nextIdx);
                            const nextTmpl = dropdownListMeta.items[nextIdx];
                            if (nextTmpl) {
                              dropdownItemRefs.current[nextTmpl.id]?.scrollIntoView({
                                block: 'nearest',
                              });
                            }
                          }
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                      {dropdownSearch && (
                        <button
                          type="button"
                          className="cp-tmpl-search-clear"
                          aria-label="Clear filter"
                          onClick={() => {
                            setDropdownSearch('');
                            setDropdownActiveIdx(-1);
                            dropdownSearchRef.current?.focus();
                          }}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {/* Template List Container (Grouped + Staggered Cascade) */}
                    <div id="cp-tmpl-listbox" className="cp-tmpl-list" role="listbox" aria-label="Templates">
                      {dropdownListMeta.items.length === 0 ? (
                        <div className="cp-tmpl-empty">
                          <span className="cp-tmpl-empty-title">No matching templates</span>
                          <span>Try another keyword or clear the filter.</span>
                        </div>
                      ) : (
                        dropdownListMeta.items.map((tmpl, flatIdx) => {
                          const isActiveTemplate = tmpl.id === matchingTemplateId;
                          const isHighlighted = flatIdx === dropdownActiveIdx;
                          const summary = summarizeTemplate(tmpl);
                          const signoffText =
                            summary.hasSignoffGrid && summary.visibleSignoffs > 0
                              ? `${summary.visibleSignoffs} sign-off${summary.visibleSignoffs === 1 ? '' : 's'}`
                              : 'No sign-offs';
                          const showCustomHeading = dropdownListMeta.showGroups && flatIdx === 0;
                          const showPresetHeading =
                            dropdownListMeta.showGroups && flatIdx === dropdownListMeta.customCount;

                          return (
                            <React.Fragment key={tmpl.id}>
                              {showCustomHeading && (
                                <div className="cp-tmpl-group-label" role="presentation">
                                  Custom
                                </div>
                              )}
                              {showPresetHeading && (
                                <div className="cp-tmpl-group-label" role="presentation">
                                  Presets
                                </div>
                              )}
                              <div
                                className="cp-tmpl-item-slot"
                                style={{ animationDelay: `${Math.min(flatIdx, 6) * 45}ms` }}
                              >
                                <button
                                  ref={(el) => {
                                    dropdownItemRefs.current[tmpl.id] = el;
                                  }}
                                  id={`cp-tmpl-opt-${flatIdx}`}
                                  type="button"
                                  role="option"
                                  aria-selected={isActiveTemplate}
                                  className="cp-tmpl-item"
                                  data-active={isActiveTemplate ? 'true' : 'false'}
                                  data-highlighted={isHighlighted ? 'true' : 'false'}
                                  onMouseEnter={() => setDropdownActiveIdx(flatIdx)}
                                  onClick={() => {
                                    applyTemplateConfig(tmpl);
                                    setPresetMenuOpen(false);
                                    templatesTriggerRef.current?.focus();
                                  }}
                                >
                                  <span
                                    className="cp-tmpl-accent-bar"
                                    style={{ backgroundColor: summary.frameHex }}
                                    aria-hidden="true"
                                  />

                                  <span className="cp-tmpl-item-body">
                                    <span className="cp-tmpl-item-top">
                                      <span className="cp-tmpl-item-name">{tmpl.name}</span>
                                      {!tmpl.isBuiltIn && (
                                        <span className="cp-tmpl-custom-pill">Custom</span>
                                      )}
                                    </span>
                                    <span className="cp-tmpl-item-meta">
                                      {summary.hasAuditTable ? summary.rowModeLabel : 'Table off'} · {signoffText}
                                    </span>
                                  </span>

                                  <span className="cp-tmpl-item-end" aria-hidden="true">
                                    {isActiveTemplate ? (
                                      <span className="cp-tmpl-active-badge">
                                        <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                                          <path
                                            d="M3 8.5L6.5 12L13 4.5"
                                            stroke="currentColor"
                                            strokeWidth="2.8"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            className="cp-tm-check-path"
                                          />
                                        </svg>
                                      </span>
                                    ) : (
                                      <ArrowRight size={13} className="cp-tmpl-apply-hint" />
                                    )}
                                  </span>
                                </button>
                              </div>
                            </React.Fragment>
                          );
                        })
                      )}
                    </div>

                    {/* Dropdown Bottom Actions (single clear manager CTA) */}
                    <div className="cp-tmpl-menu-foot">
                      <button
                        type="button"
                        className="cp-tmpl-save-btn"
                        onClick={() => {
                          setPresetMenuOpen(false);
                          setQuickSaveName('');
                          setQuickSaveBadge('Custom');
                          setQuickSaveModalOpen(true);
                        }}
                      >
                        <Plus size={13} aria-hidden="true" />
                        <span>Save current...</span>
                      </button>

                      <button
                        type="button"
                        className="btn-primary btn-arrow-right cp-tmpl-mgr-btn"
                        onClick={() => {
                          setPresetMenuOpen(false);
                          setTemplateManagerOpen(true);
                        }}
                      >
                        <span>Manage library</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Smoothly Collapsible Reset Defaults Button */}
              <div className="cp-hdr-reset-slot" data-visible={isModified ? 'true' : 'false'}>
                <div className="cp-hdr-reset-clip">
                  <button
                    type="button"
                    className="cp-hdr-reset-btn"
                    tabIndex={isModified ? 0 : -1}
                    aria-hidden={!isModified}
                    onClick={async () => {
                      const confirmed = await confirmDialog({
                        title: 'Reset cover page?',
                        message: 'All cover page settings, titles, and fields will return to defaults.',
                        confirmLabel: 'Reset',
                        variant: 'warning',
                      });
                      if (confirmed) {
                        setResetSpinSeq((s) => s + 1);
                        resetCoverPageConfig();
                      }
                    }}
                    title="Reset all settings to defaults"
                  >
                    <RotateCcw
                      key={resetSpinSeq}
                      size={13}
                      aria-hidden="true"
                      className={resetSpinSeq > 0 ? 'cp-hdr-reset-icon--spin' : undefined}
                    />
                    <span>Reset</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="cp-hdr-divider" aria-hidden="true" />

            {/* Close Button */}
            <button
              type="button"
              id="cover-page-studio-close-btn"
              className="cp-hdr-close-btn btn-hit-expand"
              onClick={() => setCoverPageModal(false)}
              aria-label="Close Cover Page Studio"
              title="Close (Esc)"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* ── Main Studio Body: Side-by-Side Grid ─────────────────────────── */}
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

          {/* ══════════════════════════════════════════════════════════════════
              LEFT PANE: EDITOR CONTROLS
             ══════════════════════════════════════════════════════════════════ */}
          <div className="cp-editor-pane">
            {/* Navigation Tabs Bar */}
            <div className="cp-tabs-bar">
              <div
                ref={studioTabsRef}
                className="cp-tabs-track"
                role="tablist"
                aria-label="Cover page sections"
              >
                <StudioGlidePill
                  containerRef={studioTabsRef}
                  activeKey={activeTab}
                  activeSelector='[aria-selected="true"]'
                  variant="tab"
                />
                {[
                  { id: 'audit' as const, label: 'Audit Table', title: 'Document summary table and rows', icon: <Table size={13} aria-hidden="true" />, count: auditRows.length },
                  { id: 'header' as const, label: 'Header & Frame', title: 'Title, frame color, and margin', icon: <FileText size={13} aria-hidden="true" /> },
                  { id: 'fields' as const, label: 'Document Fields', title: 'Cover sheet metadata fields', icon: <Sliders size={13} aria-hidden="true" />, count: coverPageConfig.provenance_fields.filter((f) => f.visible).length },
                  { id: 'signoff' as const, label: 'Sign-off Grid', title: 'Approval signature boxes', icon: <PenLine size={13} aria-hidden="true" />, count: coverPageConfig.signoff_boxes.filter((b) => b.visible).length },
                  { id: 'status' as const, label: 'Safety Banner', title: 'Verification banner', icon: <ShieldCheck size={13} aria-hidden="true" /> },
                ].map((tab, tabIdx) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`cp-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={`cp-panel-${tab.id}`}
                      tabIndex={isActive ? 0 : -1}
                      title={tab.title}
                      className="cp-tab-btn"
                      onClick={(e) => {
                        selectTab(tab.id);
                        e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
                      }}
                      onKeyDown={(e) => handleTabKeyDown(e, tabIdx)}
                    >
                      <span
                        key={isActive && tabSwitchSeq > 0 ? `${tab.id}-${tabSwitchSeq}` : tab.id}
                        className={`cp-tab-icon${isActive && tabSwitchSeq > 0 ? ' cp-tab-icon--pop' : ''}`}
                      >
                        {tab.icon}
                      </span>
                      <span className="cp-tab-label" data-label={tab.label}>
                        {tab.label}
                      </span>
                      {typeof tab.count === 'number' && (
                        <span
                          className={`cp-tab-count${tab.count === 0 ? ' cp-tab-count--zero' : ''}`}
                        >
                          <RollingNumber value={tab.count} ariaLive="polite" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Form Content */}
            <div className="cp-editor-body overscroll-contain">

              {/* ────────────────── TAB 1: AUDIT TABLE & SLICES ────────────────── */}
              {activeTab === 'audit' && (
                <div
                  key={`audit-${tabSwitchSeq}`}
                  id="cp-panel-audit"
                  role="tabpanel"
                  aria-labelledby="cp-tab-audit"
                  className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
                >
                  {/* Master Audit Table Toggle Card */}
                  <div className="cp-card cp-master-card">
                    <span id="cp-audit-toggle-label" className="cp-master-title">
                      Include document summary table
                    </span>
                    <StudioSwitch
                      checked={Boolean(coverPageConfig.show_audit_table)}
                      labelledBy="cp-audit-toggle-label"
                      onToggle={() => patchConfig({ show_audit_table: !coverPageConfig.show_audit_table })}
                    />
                  </div>

                  {!coverPageConfig.show_audit_table && (
                    <div className="cp-hidden-note">
                      <EyeOff size={14} aria-hidden="true" />
                      <span>The summary table is hidden from the exported cover page.</span>
                    </div>
                  )}

                  {/* Accordion Reveal for Table Controls & Rows */}
                  <div className="cp-accordion" data-open={coverPageConfig.show_audit_table ? 'true' : 'false'}>
                    <div className="cp-accordion-clip">
                      <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_audit_table}>
                        {/* Unified Table Options Card: Grouping, Sort Order & Sort By */}
                        <div className="cp-card cp-controls-card">
                          <div className="cp-controls-row">
                            {/* Grouping Mode */}
                            <div>
                              <span id="cp-group-label" className="cp-field-label">Group rows</span>
                              <div
                                ref={auditGroupRef}
                                className="cp-seg-track"
                                role="group"
                                aria-labelledby="cp-group-label"
                              >
                                <StudioGlidePill
                                  containerRef={auditGroupRef}
                                  activeKey={coverPageConfig.audit_table_row_mode || 'by_document'}
                                  activeSelector='[aria-pressed="true"]'
                                  variant="seg"
                                />
                                {[
                                  { id: 'by_document' as const, label: 'By document' },
                                  { id: 'by_slice' as const, label: 'By slice' },
                                ].map((mode) => {
                                  const isSel = (coverPageConfig.audit_table_row_mode || 'by_document') === mode.id;
                                  return (
                                    <button
                                      key={mode.id}
                                      type="button"
                                      aria-pressed={isSel}
                                      className="cp-seg-btn"
                                      disabled={!coverPageConfig.show_audit_table}
                                      onClick={() => patchConfig({ audit_table_row_mode: mode.id })}
                                    >
                                      {mode.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Sort Order */}
                            <div>
                              <span id="cp-sort-dir-label" className="cp-field-label">Sort order</span>
                              <button
                                type="button"
                                aria-labelledby="cp-sort-dir-label cp-sort-dir-value"
                                className="cp-sort-dir-btn"
                                disabled={!coverPageConfig.show_audit_table}
                                onClick={() =>
                                  patchConfig({
                                    audit_table_sort_order:
                                      coverPageConfig.audit_table_sort_order === 'asc' ? 'desc' : 'asc',
                                  })
                                }
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                                  <span
                                    className={`cp-sort-dir-icon${
                                      coverPageConfig.audit_table_sort_order === 'desc' ? ' cp-sort-dir-icon--desc' : ''
                                    }`}
                                    aria-hidden="true"
                                  >
                                    <ArrowUp size={14} strokeWidth={2.2} />
                                  </span>
                                  <span id="cp-sort-dir-value">
                                    {coverPageConfig.audit_table_sort_order === 'desc' ? 'Descending' : 'Ascending'}
                                  </span>
                                </span>
                                <span className="cp-sort-dir-range">
                                  {coverPageConfig.audit_table_sort_order === 'desc' ? 'Z–A · N–1' : 'A–Z · 1–N'}
                                </span>
                              </button>
                            </div>
                          </div>

                          <div className="cp-controls-divider" />

                          {/* Sort By Primary Key */}
                          <div className="cp-controls-section">
                            <span id="cp-sort-key-label" className="cp-field-label">Sort by</span>
                            <div
                              ref={auditSortRef}
                              className="cp-seg-track cp-seg-track--grid-4"
                              role="group"
                              aria-labelledby="cp-sort-key-label"
                            >
                              <StudioGlidePill
                                containerRef={auditSortRef}
                                activeKey={coverPageConfig.audit_table_sort_by || 'idx'}
                                activeSelector='[aria-pressed="true"]'
                                variant="seg"
                              />
                              {[
                                { key: 'idx' as const, label: 'Index' },
                                { key: 'doc_type' as const, label: 'Type' },
                                { key: 'document_name' as const, label: 'Name' },
                                { key: 'slices' as const, label: 'Page' },
                              ].map((col) => {
                                const isSel = (coverPageConfig.audit_table_sort_by || 'idx') === col.key;
                                return (
                                  <button
                                    key={col.key}
                                    type="button"
                                    aria-pressed={isSel}
                                    className="cp-seg-btn"
                                    disabled={!coverPageConfig.show_audit_table}
                                    onClick={() => patchConfig({ audit_table_sort_by: col.key })}
                                  >
                                    {col.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>

                        {/* Summary Rows Container Card */}
                        <div className="cp-card cp-rows-card">
                          <div className="cp-rows-header">
                            <div className="cp-rows-heading">
                              <span>Summary rows</span>
                              <span className="cp-rows-badge">
                                <RollingNumber value={auditRows.length} ariaLive="polite" />
                              </span>
                            </div>

                            {auditRows.length > 0 && (
                              <button
                                type="button"
                                className="btn-primary cp-add-btn"
                                disabled={!coverPageConfig.show_audit_table}
                                onClick={addCustomAuditRow}
                              >
                                <Plus size={13} aria-hidden="true" />
                                <span>Add row</span>
                              </button>
                            )}
                          </div>

                          {auditRows.length === 0 ? (
                            <div className="cp-empty-state">
                              {/* Minimal monochromatic wireframe preview of summary rows */}
                              <div className="cp-empty-wireframe" aria-hidden="true">
                                <div className="cp-empty-wireframe-head">
                                  <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '28px' }} />
                                  <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--accent" style={{ width: '16px' }} />
                                </div>
                                {[0, 1, 2].map((i) => (
                                  <div key={i} className="cp-empty-wireframe-row">
                                    <span className="cp-empty-wireframe-bar" style={{ width: '100%' }} />
                                    <span className="cp-empty-wireframe-bar" style={{ width: i === 1 ? '72%' : '90%' }} />
                                    <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '100%' }} />
                                  </div>
                                ))}
                              </div>

                              <div className="cp-empty-title">No summary rows yet</div>
                              <div className="cp-empty-desc">
                                Add sheets to your WorkPack or add a custom row for reference documents.
                              </div>
                              <button
                                type="button"
                                className="btn-primary cp-empty-cta"
                                disabled={!coverPageConfig.show_audit_table}
                                onClick={addCustomAuditRow}
                              >
                                <Plus size={14} aria-hidden="true" />
                                <span>Add custom row</span>
                              </button>
                            </div>
                          ) : (
                            <div className="cp-table-scroll overscroll-contain">
                              {/* Sticky Table Header */}
                              <div className="cp-table-head">
                                <span>#</span>
                                <span>Type</span>
                                <span>Document name</span>
                                <span style={{ textAlign: 'right' }}>Pages / ref</span>
                                <span style={{ textAlign: 'center' }}>Actions</span>
                              </div>

                              {/* Table Rows with Staggered List Cascade & Delete Collapse */}
                              <div>
                                {auditRows.map((row, rowIdx) => {
                                  const isRemoving = removingRowIds.has(row.id);
                                  return (
                                    <div
                                      key={row.id}
                                      className={[
                                        'cp-table-row-slot',
                                        row.isCustom ? 'cp-table-row-slot--custom' : '',
                                        isRemoving ? 'cp-table-row-slot--removing' : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' ')}
                                      style={{ animationDelay: `${Math.min(rowIdx, 6) * 50}ms` }}
                                    >
                                      <div className={`cp-table-row${!row.visible ? ' cp-table-row--hidden' : ''}`}>
                                        <span className="cp-row-idx">#{row.idx}</span>

                                        <div>
                                          <AuditDocTypeInput
                                            value={row.docType}
                                            listId={`doctype-list-${row.id}`}
                                            ariaLabel={`Document type for row ${row.idx}`}
                                            onChange={(val) => {
                                              if (row.isCustom) {
                                                patchCustomAuditRow(row.id, { doc_type: val });
                                              } else {
                                                row.sheets.forEach((sh) =>
                                                  updateWorkpackSheet(sh.id, { documentType: val, sliceName: val })
                                                );
                                              }
                                            }}
                                          />
                                          <datalist id={`doctype-list-${row.id}`}>
                                            {COMMON_DOCUMENT_TYPES.map((dt) => (
                                              <option key={dt} value={dt} />
                                            ))}
                                          </datalist>
                                        </div>

                                        {row.isCustom ? (
                                          <AuditCustomTextInput
                                            value={row.filename}
                                            ariaLabel={`Document name for row ${row.idx}`}
                                            placeholder="Document or standard name..."
                                            onChange={(val) => patchCustomAuditRow(row.id, { document_name: val })}
                                          />
                                        ) : (
                                          <div className="cp-row-filename" title={row.filename}>
                                            {row.filename}
                                          </div>
                                        )}

                                        {row.isCustom ? (
                                          <AuditCustomTextInput
                                            value={row.slicesDisplay}
                                            ariaLabel={`Pages or reference for row ${row.idx}`}
                                            placeholder="Ref, [1], All"
                                            textAlign="right"
                                            mono
                                            onChange={(val) => patchCustomAuditRow(row.id, { pages: val })}
                                          />
                                        ) : (
                                          <div className="cp-row-pages" title={row.slicesDisplay}>
                                            {row.slicesDisplay}
                                          </div>
                                        )}

                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                          {row.isCustom ? (
                                            <>
                                              <button
                                                type="button"
                                                aria-label={row.visible ? `Hide row ${row.idx} on cover page` : `Show row ${row.idx} on cover page`}
                                                aria-pressed={row.visible}
                                                className={`cp-row-icon-btn${row.visible ? ' cp-row-icon-btn--active' : ''}`}
                                                onClick={() => patchCustomAuditRow(row.id, { visible: !row.visible })}
                                                title={row.visible ? 'Hide on cover page' : 'Show on cover page'}
                                              >
                                                {row.visible ? (
                                                  <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                                                ) : (
                                                  <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                                                )}
                                              </button>
                                              <button
                                                type="button"
                                                aria-label={`Delete custom row ${row.idx}`}
                                                className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                                                onClick={() => removeCustomAuditRow(row.id)}
                                                title="Delete custom row"
                                              >
                                                <Trash2 size={14} aria-hidden="true" />
                                              </button>
                                            </>
                                          ) : (
                                            <span className="cp-row-badge">Sheet</span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 2: HEADER & FRAMING ────────────────── */}
              {activeTab === 'header' && (
                <div
                  key={`header-${tabSwitchSeq}`}
                  id="cp-panel-header"
                  role="tabpanel"
                  aria-labelledby="cp-tab-header"
                  className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
                >
                  <div className="cp-card cp-controls-card cp-section-cascade" style={{ animationDelay: '0ms' }}>
                    <div className="cp-controls-section" style={{ paddingTop: '14px' }}>
                      <label htmlFor="cp-header-title" className="cp-field-label">Cover page title</label>
                      <input
                        id="cp-header-title"
                        type="text"
                        value={coverPageConfig.header.title}
                        onChange={(e) => patchHeader('title', e.target.value)}
                        placeholder="Enter cover sheet title..."
                        className="cp-input"
                      />
                    </div>

                    <div className="cp-controls-divider" />

                    <div className="cp-controls-section">
                      <label htmlFor="cp-header-subtitle" className="cp-field-label">Cover page subtitle</label>
                      <input
                        id="cp-header-subtitle"
                        type="text"
                        value={coverPageConfig.header.subtitle}
                        onChange={(e) => patchHeader('subtitle', e.target.value)}
                        placeholder="Enter subtitle..."
                        className="cp-input"
                      />
                    </div>
                  </div>

                  <div className="cp-card cp-controls-card cp-section-cascade" style={{ animationDelay: '50ms' }}>
                    {/* Frame Color Picker */}
                    <div className="cp-controls-section" style={{ paddingTop: '14px' }}>
                      <span id="cp-frame-color-label" className="cp-field-label">Outer frame color</span>
                      <div
                        role="group"
                        aria-labelledby="cp-frame-color-label"
                        className="cp-swatch-grid"
                      >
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
                              aria-pressed={isSelected}
                              className="cp-swatch-btn"
                              onClick={() => patchConfig({ frame_color: opt.rgb })}
                            >
                              <span
                                aria-hidden="true"
                                className="cp-swatch-chip"
                                style={{ backgroundColor: opt.hex }}
                              >
                                {isSelected && (
                                  <Check key="sel" size={11} strokeWidth={3} className="cp-swatch-check" />
                                )}
                              </span>
                              <span style={{ fontSize: '11.5px', fontWeight: isSelected ? 600 : 500, color: 'var(--ink)', lineHeight: 1.25 }}>
                                {opt.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="cp-controls-divider" />

                    {/* Margin Selector */}
                    <div className="cp-controls-section">
                      <span id="cp-margin-label" className="cp-field-label">Page margin</span>
                      <div
                        ref={marginSegRef}
                        className="cp-seg-track"
                        role="group"
                        aria-labelledby="cp-margin-label"
                      >
                        <StudioGlidePill
                          containerRef={marginSegRef}
                          activeKey={coverPageConfig.margin || 36}
                          activeSelector='[aria-pressed="true"]'
                          variant="seg"
                        />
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
                              aria-pressed={isSel}
                              className="cp-seg-btn"
                              onClick={() => patchConfig({ margin: m.pt })}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 3: PROVENANCE FIELDS ────────────────── */}
              {activeTab === 'fields' && (
                <div
                  key={`fields-${tabSwitchSeq}`}
                  id="cp-panel-fields"
                  role="tabpanel"
                  aria-labelledby="cp-tab-fields"
                  className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
                >
                  <div className="cp-card cp-rows-card">
                    <div className="cp-rows-header">
                      <div className="cp-rows-heading">
                        <span>Document metadata fields</span>
                        <span className="cp-rows-badge">
                          <RollingNumber value={coverPageConfig.provenance_fields.length} ariaLive="polite" />
                        </span>
                      </div>
                      {coverPageConfig.provenance_fields.length > 0 && (
                        <button
                          type="button"
                          className="btn-primary cp-add-btn"
                          onClick={addField}
                        >
                          <Plus size={13} aria-hidden="true" />
                          <span>Add field</span>
                        </button>
                      )}
                    </div>

                    {coverPageConfig.provenance_fields.length === 0 ? (
                      <div className="cp-empty-state">
                        <div className="cp-empty-wireframe" aria-hidden="true">
                          {[0, 1, 2].map((i) => (
                            <div key={i} style={{ display: 'grid', gridTemplateColumns: '32px 1fr', gap: '6px', alignItems: 'center' }}>
                              <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" />
                              <span className="cp-empty-wireframe-bar" style={{ width: i === 1 ? '68%' : '92%' }} />
                            </div>
                          ))}
                        </div>
                        <div className="cp-empty-title">No metadata fields yet</div>
                        <div className="cp-empty-desc">
                          Add a field to display document details on the cover page.
                        </div>
                        <button
                          type="button"
                          className="btn-primary cp-empty-cta"
                          onClick={addField}
                        >
                          <Plus size={14} aria-hidden="true" />
                          <span>Add field</span>
                        </button>
                      </div>
                    ) : (
                      <div className="cp-table-scroll overscroll-contain" style={{ maxHeight: '460px' }}>
                        <div className="cp-table-head cp-fields-head">
                          <span />
                          <span>Label</span>
                          <span>Value</span>
                          <span style={{ textAlign: 'center' }}>Actions</span>
                        </div>

                        <div className="cp-fields-list">
                          {coverPageConfig.provenance_fields.map((f, idx) => {
                            const isRemoving = removingFieldIdx === idx;
                            const isDropAbove = dragFieldIdx !== null && dragOverFieldIdx === idx && dragFieldIdx > idx;
                            const isDropBelow = dragFieldIdx !== null && dragOverFieldIdx === idx && dragFieldIdx < idx;
                            return (
                              <div
                                key={idx}
                                className={`cp-list-slot${isRemoving ? ' cp-list-slot--removing' : ''}`}
                                style={{ animationDelay: `${Math.min(idx, 6) * 50}ms` }}
                              >
                                <div
                                  draggable
                                  onDragStart={() => setDragFieldIdx(idx)}
                                  onDragOver={(e) => {
                                    e.preventDefault();
                                    if (dragFieldIdx !== null && dragFieldIdx !== idx) setDragOverFieldIdx(idx);
                                  }}
                                  onDragLeave={() => {
                                    if (dragOverFieldIdx === idx) setDragOverFieldIdx(null);
                                  }}
                                  onDrop={() => {
                                    if (dragFieldIdx !== null) moveField(dragFieldIdx, idx);
                                    setDragFieldIdx(null);
                                    setDragOverFieldIdx(null);
                                  }}
                                  onDragEnd={() => {
                                    setDragFieldIdx(null);
                                    setDragOverFieldIdx(null);
                                  }}
                                  className={[
                                    'cp-drag-card',
                                    'cp-fields-row',
                                    dragFieldIdx === idx ? 'cp-drag-card--dragging' : '',
                                    isDropAbove ? 'cp-drag-card--over-above' : '',
                                    isDropBelow ? 'cp-drag-card--over-below' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  style={{ opacity: f.visible ? 1 : 0.48 }}
                                >
                                  <span className="cp-drag-handle" aria-hidden="true">
                                    <GripVertical size={14} />
                                  </span>

                                  <input
                                    type="text"
                                    aria-label={`Field ${idx + 1} label`}
                                    value={f.label}
                                    onChange={(e) => patchField(idx, { label: e.target.value })}
                                    placeholder="Field label..."
                                    className="cp-input cp-input--compact"
                                    style={{ fontWeight: 600 }}
                                  />

                                  <input
                                    type="text"
                                    aria-label={`Field ${idx + 1} value`}
                                    value={f.value ?? ''}
                                    onChange={(e) => patchField(idx, { value: e.target.value === '' ? null : e.target.value })}
                                    placeholder={`Auto: ${getResolvedFieldValue(f)}`}
                                    className="cp-input cp-input--compact cp-input--mono"
                                  />

                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                    <button
                                      type="button"
                                      aria-label={f.visible ? `Hide field ${idx + 1}` : `Show field ${idx + 1}`}
                                      aria-pressed={f.visible}
                                      className={`cp-row-icon-btn${f.visible ? ' cp-row-icon-btn--active' : ''}`}
                                      onClick={() => patchField(idx, { visible: !f.visible })}
                                      title={f.visible ? 'Hide field on cover page' : 'Show field on cover page'}
                                    >
                                      {f.visible ? (
                                        <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                                      ) : (
                                        <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Remove field ${idx + 1}`}
                                      className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                                      onClick={() => removeField(idx)}
                                      title="Remove field"
                                    >
                                      <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 4: SIGN-OFF GRID ────────────────── */}
              {activeTab === 'signoff' && (
                <div
                  key={`signoff-${tabSwitchSeq}`}
                  id="cp-panel-signoff"
                  role="tabpanel"
                  aria-labelledby="cp-tab-signoff"
                  className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
                >
                  <div className="cp-card cp-master-card">
                    <span id="cp-signoff-toggle-label" className="cp-master-title">
                      Include sign-off approval grid
                    </span>
                    <StudioSwitch
                      checked={Boolean(coverPageConfig.show_signoff_grid)}
                      labelledBy="cp-signoff-toggle-label"
                      onToggle={() => patchConfig({ show_signoff_grid: !coverPageConfig.show_signoff_grid })}
                    />
                  </div>

                  {!coverPageConfig.show_signoff_grid && (
                    <div className="cp-hidden-note">
                      <EyeOff size={14} aria-hidden="true" />
                      <span>Sign-off boxes are hidden from the exported cover page.</span>
                    </div>
                  )}

                  <div className="cp-accordion" data-open={coverPageConfig.show_signoff_grid ? 'true' : 'false'}>
                    <div className="cp-accordion-clip">
                      <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_signoff_grid}>
                        <div className="cp-card cp-rows-card">
                          <div className="cp-rows-header">
                            <div className="cp-rows-heading">
                              <span>Approval roles</span>
                              <span className="cp-rows-badge">
                                <RollingNumber value={coverPageConfig.signoff_boxes.length} ariaLive="polite" />
                                <span>/5</span>
                              </span>
                            </div>
                            {coverPageConfig.signoff_boxes.length > 0 && coverPageConfig.signoff_boxes.length < 5 && (
                              <button
                                type="button"
                                className="btn-primary cp-add-btn"
                                disabled={!coverPageConfig.show_signoff_grid}
                                onClick={addSignoff}
                              >
                                <Plus size={13} aria-hidden="true" />
                                <span>Add box</span>
                              </button>
                            )}
                          </div>

                          {coverPageConfig.signoff_boxes.length === 0 ? (
                            <div className="cp-empty-state">
                              <div className="cp-empty-wireframe" aria-hidden="true">
                                <div className="cp-empty-wireframe-boxes">
                                  {[0, 1].map((i) => (
                                    <div key={i} className="cp-empty-wireframe-box">
                                      <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '75%' }} />
                                      <span className="cp-empty-wireframe-bar" style={{ width: '100%', height: '3px', marginTop: '6px' }} />
                                      <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--accent" style={{ width: '50%', height: '3px' }} />
                                    </div>
                                  ))}
                                </div>
                              </div>
                              <div className="cp-empty-title">No approval boxes yet</div>
                              <div className="cp-empty-desc">
                                Add a role box to collect signatures on the cover page.
                              </div>
                              <button
                                type="button"
                                className="btn-primary cp-empty-cta"
                                disabled={!coverPageConfig.show_signoff_grid}
                                onClick={addSignoff}
                              >
                                <Plus size={14} aria-hidden="true" />
                                <span>Add box</span>
                              </button>
                            </div>
                          ) : (
                            <div className="cp-signoff-list">
                              {coverPageConfig.signoff_boxes.map((box, idx) => {
                                const isRemoving = removingSignoffIdx === idx;
                                const isDropAbove = dragSignoffIdx !== null && dragOverSignoffIdx === idx && dragSignoffIdx > idx;
                                const isDropBelow = dragSignoffIdx !== null && dragOverSignoffIdx === idx && dragSignoffIdx < idx;
                                return (
                                  <div
                                    key={idx}
                                    className={`cp-list-slot${isRemoving ? ' cp-list-slot--removing' : ''}`}
                                    style={{ animationDelay: `${Math.min(idx, 6) * 50}ms` }}
                                  >
                                    <div
                                      draggable={Boolean(coverPageConfig.show_signoff_grid)}
                                      onDragStart={() => setDragSignoffIdx(idx)}
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        if (dragSignoffIdx !== null && dragSignoffIdx !== idx) setDragOverSignoffIdx(idx);
                                      }}
                                      onDragLeave={() => {
                                        if (dragOverSignoffIdx === idx) setDragOverSignoffIdx(null);
                                      }}
                                      onDrop={() => {
                                        if (dragSignoffIdx !== null) moveSignoff(dragSignoffIdx, idx);
                                        setDragSignoffIdx(null);
                                        setDragOverSignoffIdx(null);
                                      }}
                                      onDragEnd={() => {
                                        setDragSignoffIdx(null);
                                        setDragOverSignoffIdx(null);
                                      }}
                                      className={[
                                        'cp-drag-card',
                                        'cp-signoff-card',
                                        !box.visible ? 'cp-signoff-card--hidden' : '',
                                        dragSignoffIdx === idx ? 'cp-drag-card--dragging' : '',
                                        isDropAbove ? 'cp-drag-card--over-above' : '',
                                        isDropBelow ? 'cp-drag-card--over-below' : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' ')}
                                    >
                                      <div className="cp-signoff-card-head">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          <span className="cp-drag-handle" aria-hidden="true">
                                            <GripVertical size={14} />
                                          </span>
                                          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                                            Box #{idx + 1}
                                          </span>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                                          <button
                                            type="button"
                                            aria-label={box.visible ? `Hide sign-off box ${idx + 1}` : `Show sign-off box ${idx + 1}`}
                                            aria-pressed={box.visible}
                                            className={`cp-row-icon-btn${box.visible ? ' cp-row-icon-btn--active' : ''}`}
                                            disabled={!coverPageConfig.show_signoff_grid}
                                            onClick={() => patchSignoff(idx, { visible: !box.visible })}
                                            title={box.visible ? 'Hide box' : 'Show box'}
                                          >
                                            {box.visible ? (
                                              <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                                            ) : (
                                              <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={`Delete sign-off box ${idx + 1}`}
                                            className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                                            disabled={!coverPageConfig.show_signoff_grid}
                                            onClick={() => removeSignoff(idx)}
                                            title="Delete sign-off box"
                                          >
                                            <Trash2 size={14} aria-hidden="true" />
                                          </button>
                                        </div>
                                      </div>

                                      <div className="cp-signoff-grid">
                                        <div>
                                          <label htmlFor={`cp-signoff-role-${idx}`} className="cp-field-label" style={{ marginBottom: '4px' }}>
                                            Role title
                                          </label>
                                          <input
                                            id={`cp-signoff-role-${idx}`}
                                            type="text"
                                            value={box.role_label}
                                            onChange={(e) => patchSignoff(idx, { role_label: e.target.value })}
                                            placeholder="e.g. Lead Process Engineer"
                                            className="cp-input cp-input--compact"
                                            disabled={!coverPageConfig.show_signoff_grid}
                                          />
                                        </div>

                                        <div>
                                          <label htmlFor={`cp-signoff-name-${idx}`} className="cp-field-label" style={{ marginBottom: '4px' }}>
                                            Signee name
                                          </label>
                                          <input
                                            id={`cp-signoff-name-${idx}`}
                                            type="text"
                                            value={box.name ?? ''}
                                            onChange={(e) => patchSignoff(idx, { name: e.target.value === '' ? null : e.target.value })}
                                            placeholder="Auto: Lead Project Engineer"
                                            className="cp-input cp-input--compact"
                                            disabled={!coverPageConfig.show_signoff_grid}
                                          />
                                        </div>
                                      </div>

                                      <div className="cp-signoff-options">
                                        <label
                                          className="cp-check-label"
                                          data-disabled={!coverPageConfig.show_signoff_grid ? 'true' : undefined}
                                        >
                                          <input
                                            type="checkbox"
                                            className="cp-check-native"
                                            checked={box.include_signature_line}
                                            disabled={!coverPageConfig.show_signoff_grid}
                                            onChange={(e) => patchSignoff(idx, { include_signature_line: e.target.checked })}
                                          />
                                          <span className="cp-check-box" aria-hidden="true">
                                            <svg viewBox="0 0 12 12" width="10" height="10" fill="none">
                                              <path
                                                className="cp-check-tick"
                                                d="M2.2 6.3L4.8 8.9L9.8 3.4"
                                                stroke="currentColor"
                                                strokeWidth="2"
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                              />
                                            </svg>
                                          </span>
                                          <span>Signature line</span>
                                        </label>

                                        <label
                                          className="cp-check-label"
                                          data-disabled={!coverPageConfig.show_signoff_grid ? 'true' : undefined}
                                        >
                                          <input
                                            type="checkbox"
                                            className="cp-check-native"
                                            checked={box.include_date}
                                            disabled={!coverPageConfig.show_signoff_grid}
                                            onChange={(e) => patchSignoff(idx, { include_date: e.target.checked })}
                                          />
                                          <span className="cp-check-box" aria-hidden="true">
                                            <svg viewBox="0 0 12 12" width="10" height="10" fill="none">
                                              <path
                                                className="cp-check-tick"
                                                d="M2.2 6.3L4.8 8.9L9.8 3.4"
                                                stroke="currentColor"
                                                strokeWidth="2"
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                              />
                                            </svg>
                                          </span>
                                          <span>Date stamp</span>
                                        </label>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ────────────────── TAB 5: SAFETY BANNER ────────────────── */}
              {activeTab === 'status' && (
                <div
                  key={`status-${tabSwitchSeq}`}
                  id="cp-panel-status"
                  role="tabpanel"
                  aria-labelledby="cp-tab-status"
                  className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
                >
                  <div className="cp-card cp-master-card cp-section-cascade" style={{ animationDelay: '0ms' }}>
                    <span id="cp-banner-toggle-label" className="cp-master-title">
                      Show verification banner
                    </span>
                    <StudioSwitch
                      checked={Boolean(coverPageConfig.show_status_banner)}
                      labelledBy="cp-banner-toggle-label"
                      onToggle={() => {
                        const next = !coverPageConfig.show_status_banner;
                        patchConfig({ show_status_banner: next });
                        if (next) setBannerRevealSeq((s) => s + 1);
                      }}
                    />
                  </div>

                  {!coverPageConfig.show_status_banner && (
                    <div className="cp-hidden-note">
                      <EyeOff size={14} aria-hidden="true" />
                      <span>The verification banner is hidden from the exported cover page.</span>
                    </div>
                  )}

                  <div className="cp-accordion" data-open={coverPageConfig.show_status_banner ? 'true' : 'false'}>
                    <div className="cp-accordion-clip">
                      <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_status_banner}>
                        <div className="cp-seal-card cp-section-cascade" style={{ animationDelay: '50ms' }}>
                          <div className="cp-seal-main">
                            <span
                              key={`seal-${tabSwitchSeq}-${bannerRevealSeq}`}
                              className="cp-seal-badge"
                              aria-hidden="true"
                            >
                              <svg viewBox="0 0 28 28" width="28" height="28" fill="none">
                                <circle
                                  cx="14"
                                  cy="14"
                                  r="12"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  className="cp-seal-circle"
                                />
                                <path
                                  d="M9 14.3L12.4 17.7L19.2 10.6"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  className="cp-seal-tick"
                                />
                              </svg>
                            </span>
                            <div>
                              <div className="cp-seal-title">Verified seal (standard)</div>
                              <p className="cp-seal-copy">
                                VERIFIED:{' '}
                                <RollingNumber value={workpackSheets.length} ariaLive="polite" />{' '}
                                {workpackSheets.length === 1 ? 'sheet' : 'sheets'} compiled from source documents
                              </p>
                            </div>
                          </div>

                          <div className="cp-seal-meta">
                            <span className="cp-seal-meta-item">
                              <ShieldCheck size={13} aria-hidden="true" />
                              <span>Emerald seal</span>
                            </span>
                            <span className="cp-seal-meta-item">
                              <span>Below title block</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
              RIGHT PANE: LIVE INTERACTIVE VECTOR WYSIWYG PREVIEW
             ══════════════════════════════════════════════════════════════════ */}
          {(() => {
            const marginPt = coverPageConfig.margin || 36;
            const previewScale = zoomLevel / 100;
            const invScale = 1 / Math.max(previewScale, 0.25);
            const fieldLabelColW = Math.max(126, 180 - marginPt - 16);
            const visibleFields = coverPageConfig.provenance_fields.filter((f) => f.visible);
            const visibleSignoffs = coverPageConfig.signoff_boxes.filter((b) => b.visible);
            const maxPreviewRows = 14;
            const overflowRowsCount = Math.max(0, previewAuditRows.length - maxPreviewRows);
            const sheetTitle = coverPageConfig.header.title.trim();
            const sheetSubtitle = coverPageConfig.header.subtitle.trim();
            const titleFontSize = coverPageConfig.header.title_font_size ?? 13;
            const subtitleFontSize = coverPageConfig.header.subtitle_font_size ?? 9;
            const isAtActualSize = !fitToContainer && zoomLevel === 100;
            const totalExportedPages = workpackSheets.length + (coverPageConfig.enabled ? 1 : 0);

            const handleRegionKeyDown = (e: React.KeyboardEvent, tab: StudioTabId) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectTab(tab);
              }
            };

            const renderRegionChrome = (tab: StudioTabId, label: string) => (
              <>
                <span className="cp-pv-region-tag" style={{ scale: invScale }} aria-hidden="true">
                  {label}
                </span>
                {tabSwitchSeq > 0 && activeTab === tab && (
                  <span
                    key={`${tab}-${tabSwitchSeq}`}
                    className="cp-pv-pulse-ring"
                    aria-hidden="true"
                  />
                )}
              </>
            );

            return (
              <section className="cp-pv-pane" aria-label="Cover page live preview">
                {/* Preview Toolbar (height matches left tab rail divider) */}
                <div className="cp-pv-toolbar">
                  <div className="cp-pv-toolbar-meta">
                    <span className="cp-pv-title">Live preview</span>
                    <span className="cp-pv-spec">A4 · 595 × 842 pt</span>
                  </div>

                  <div className="cp-pv-toolbar-controls">
                    <button
                      type="button"
                      className="cp-pv-tool-btn cp-pv-guides-btn"
                      aria-pressed={showGuides}
                      onClick={() => {
                        setGuidesToggleSeq((s) => s + 1);
                        setShowGuides((g) => !g);
                      }}
                      title={showGuides ? 'Hide margin and frame guides' : 'Show margin and frame guides'}
                    >
                      <Ruler
                        key={guidesToggleSeq > 0 ? `ruler-${guidesToggleSeq}` : 'ruler-init'}
                        size={13}
                        aria-hidden="true"
                        className={guidesToggleSeq > 0 ? 'cp-pv-ruler-nudge' : undefined}
                      />
                      <span>Guides</span>
                    </button>

                    <span className="cp-pv-toolbar-sep" aria-hidden="true" />

                    <div className="cp-pv-zoom-group" role="group" aria-label="Preview zoom">
                      <button
                        type="button"
                        className="cp-pv-tool-btn cp-pv-icon-btn"
                        aria-label="Zoom out"
                        title="Zoom out (Ctrl/Cmd + scroll)"
                        disabled={zoomLevel <= 40}
                        onClick={() => stepZoom(-10)}
                      >
                        <ZoomOut size={13} aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        className={`cp-pv-zoom-readout${isInstantZoom ? ' cp-pv-zoom-readout--instant' : ''}`}
                        aria-label={`Zoom ${zoomLevel} percent. Click for ${isAtActualSize ? 'fit to view' : '100 percent actual size'}`}
                        title={isAtActualSize ? 'Click to fit full page' : 'Click for 100% actual size'}
                        onClick={toggleActualSize}
                      >
                        <RollingNumber value={zoomLevel} suffix="%" staggerMs={50} ariaLive="off" />
                      </button>

                      <button
                        type="button"
                        className="cp-pv-tool-btn cp-pv-icon-btn"
                        aria-label="Zoom in"
                        title="Zoom in (Ctrl/Cmd + scroll)"
                        disabled={zoomLevel >= 160}
                        onClick={() => stepZoom(10)}
                      >
                        <ZoomIn size={13} aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      className="cp-pv-tool-btn cp-pv-fit-btn"
                      aria-pressed={fitToContainer}
                      title="Fit full page in view (double-click canvas)"
                      onClick={applyFitZoom}
                    >
                      Fit
                    </button>
                  </div>
                </div>

                {/* Scrollable Drafting Canvas */}
                <div
                  ref={previewCanvasRef}
                  className="cp-pv-canvas overscroll-contain"
                  onDoubleClick={(e) => {
                    if (e.target === e.currentTarget) {
                      if (fitToContainer) toggleActualSize();
                      else applyFitZoom();
                    }
                  }}
                >
                  <div className="cp-pv-stage">
                    {/* Explicit sizer box prevents clipping when zoomed in */}
                    <div
                      className={`cp-pv-sizer${isInstantZoom ? ' cp-pv-sizer--instant' : ''}`}
                      style={{
                        width: `${595 * previewScale}px`,
                        height: `${842 * previewScale}px`,
                      }}
                    >
                      {/* Native 1:1 pt vector A4 sheet scaled smoothly via transform */}
                      <div
                        className={`cp-pv-sheet${isInstantZoom ? ' cp-pv-sheet--instant' : ''}`}
                        style={{
                          transform: `scale(${previewScale})`,
                        }}
                      >
                        {/* Outer PDF Frame (inset strictly by margin; inner elements carry PDF offsets) */}
                        <div
                          className="cp-pv-frame"
                          style={{
                            inset: `${marginPt}px`,
                            borderColor: currentFrameHex,
                          }}
                        >
                          {/* 1. Header Block (flush inside top of frame, height 70 pt) */}
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label="Edit header and frame"
                            className="cp-pv-region cp-pv-header-block"
                            style={{ borderBottomColor: currentFrameHex }}
                            onClick={() => selectTab('header')}
                            onKeyDown={(e) => handleRegionKeyDown(e, 'header')}
                          >
                            {renderRegionChrome('header', 'Edit header')}
                            <div
                              className={`cp-pv-sheet-title${!sheetTitle ? ' cp-pv-sheet-placeholder' : ''}`}
                              style={{ fontSize: `${titleFontSize}px` }}
                            >
                              {sheetTitle || 'Enter Cover Page Title Here'}
                            </div>
                            <div
                              className={`cp-pv-sheet-subtitle${!sheetSubtitle ? ' cp-pv-sheet-placeholder' : ''}`}
                              style={{ fontSize: `${subtitleFontSize}px` }}
                            >
                              {sheetSubtitle || 'Enter Cover Page Subtitle Here'}
                            </div>
                          </div>

                          {/* 2. Verification Status Banner (inset 10 pt inside frame) */}
                          {coverPageConfig.show_status_banner && (
                            <div
                              role="button"
                              tabIndex={0}
                              aria-label="Edit verification banner"
                              className="cp-pv-region cp-pv-block-in cp-pv-banner"
                              onClick={() => selectTab('status')}
                              onKeyDown={(e) => handleRegionKeyDown(e, 'status')}
                            >
                              {renderRegionChrome('status', 'Edit banner')}
                              <span className="cp-pv-banner-text">
                                VERIFIED: {workpackSheets.length}{' '}
                                {workpackSheets.length === 1 ? 'sheet' : 'sheets'} compiled from source documents
                              </span>
                            </div>
                          )}

                          {/* 3. Provenance Metadata Fields (16 pt inset from frame) */}
                          {visibleFields.length > 0 && (
                            <div
                              role="button"
                              tabIndex={0}
                              aria-label="Edit document fields"
                              className="cp-pv-region cp-pv-fields"
                              onClick={() => selectTab('fields')}
                              onKeyDown={(e) => handleRegionKeyDown(e, 'fields')}
                            >
                              {renderRegionChrome('fields', 'Edit fields')}
                              {visibleFields.map((field, i) => (
                                <div
                                  key={i}
                                  className="cp-pv-field-row"
                                  style={{
                                    gridTemplateColumns: `${fieldLabelColW}px minmax(0, 1fr)`,
                                    fontSize: `${field.font_size ?? 8.5}px`,
                                  }}
                                >
                                  <span className="cp-pv-field-label">{field.label}</span>
                                  <span className="cp-pv-field-value">
                                    {getResolvedFieldValue(field)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* 4. Included Documents & Pages Audit Table (10 pt inset inside frame) */}
                          {coverPageConfig.show_audit_table && (
                            <div
                              role="button"
                              tabIndex={0}
                              aria-label="Edit document summary table"
                              className="cp-pv-region cp-pv-block-in cp-pv-audit"
                              onClick={() => selectTab('audit')}
                              onKeyDown={(e) => handleRegionKeyDown(e, 'audit')}
                            >
                              {renderRegionChrome('audit', 'Edit table')}
                              <div className="cp-pv-audit-heading">INCLUDED DOCUMENTS &amp; PAGES:</div>

                              <div className="cp-pv-audit-table">
                                <div className="cp-pv-audit-head">
                                  <span>Idx</span>
                                  <span>Document Type</span>
                                  <span>Source Document Name</span>
                                  <span style={{ textAlign: 'right' }}>Source Page</span>
                                </div>

                                {previewAuditRows.length === 0 ? (
                                  <div className="cp-pv-audit-empty">
                                    No documents or pages added yet.
                                  </div>
                                ) : (
                                  previewAuditRows.slice(0, maxPreviewRows).map((row, rIdx) => (
                                    <div
                                      key={row.id}
                                      className={`cp-pv-audit-row${rIdx % 2 === 0 ? ' cp-pv-audit-row--alt' : ''}`}
                                    >
                                      <span className="cp-pv-audit-idx">#{row.idx}</span>
                                      <span className="cp-pv-audit-type" title={row.docType}>
                                        {row.docType}
                                      </span>
                                      <span className="cp-pv-audit-name" title={row.filename}>
                                        {row.filename}
                                      </span>
                                      <span className="cp-pv-audit-pages" title={row.slicesDisplay}>
                                        {row.slicesDisplay}
                                      </span>
                                    </div>
                                  ))
                                )}

                                {overflowRowsCount > 0 && (
                                  <div className="cp-pv-audit-overflow">
                                    ... and {overflowRowsCount} additional source{' '}
                                    {overflowRowsCount === 1 ? 'row' : 'rows'} not shown on page 1.
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* 5. Sign-off Approval Grid (pinned near bottom, 10 pt inset) */}
                          {coverPageConfig.show_signoff_grid && visibleSignoffs.length > 0 && (
                            <div
                              role="button"
                              tabIndex={0}
                              aria-label="Edit sign-off grid"
                              className="cp-pv-region cp-pv-block-in cp-pv-signoff"
                              style={{
                                gridTemplateColumns: `repeat(${visibleSignoffs.length}, minmax(0, 1fr))`,
                              }}
                              onClick={() => selectTab('signoff')}
                              onKeyDown={(e) => handleRegionKeyDown(e, 'signoff')}
                            >
                              {renderRegionChrome('signoff', 'Edit sign-off')}
                              {visibleSignoffs.map((box, bIdx) => (
                                <div key={bIdx} className="cp-pv-signoff-box">
                                  <div className="cp-pv-signoff-role">{box.role_label}</div>
                                  <div className="cp-pv-signoff-name">
                                    Name: {box.name ? box.name : 'Lead Project Engineer'}
                                  </div>
                                  {box.include_signature_line && (
                                    <div className="cp-pv-signoff-sig">
                                      <span>Signature:</span>
                                      <span className="cp-pv-signoff-line" aria-hidden="true" />
                                    </div>
                                  )}
                                  {box.include_date && (
                                    <div className="cp-pv-signoff-date">
                                      Date: {nowUtcString.substring(0, 10)}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Optional Print Margin & Content-Safe Guides Overlay */}
                        {showGuides && (
                          <div className="cp-pv-guides" aria-hidden="true">
                            <span className="cp-pv-guide-band cp-pv-guide-band--top" style={{ height: `${marginPt}px` }} />
                            <span className="cp-pv-guide-band cp-pv-guide-band--bottom" style={{ height: `${marginPt}px` }} />
                            <span
                              className="cp-pv-guide-band cp-pv-guide-band--left"
                              style={{ top: `${marginPt}px`, bottom: `${marginPt}px`, width: `${marginPt}px` }}
                            />
                            <span
                              className="cp-pv-guide-band cp-pv-guide-band--right"
                              style={{ top: `${marginPt}px`, bottom: `${marginPt}px`, width: `${marginPt}px` }}
                            />
                            <span className="cp-pv-guide-outer" style={{ inset: `${marginPt}px` }} />
                            <span className="cp-pv-guide-safe" style={{ inset: `${marginPt + 10}px` }} />
                            <span
                              className="cp-pv-guide-label"
                              style={{ left: `${marginPt}px`, top: `${Math.max(4, marginPt - 22)}px`, scale: invScale }}
                            >
                              {marginPt} pt margin
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Excluded Overlay (rendered unscaled inside sizer so text stays crisp at every zoom) */}
                      {!coverPageConfig.enabled && (
                        <div className="cp-pv-excluded-overlay">
                          <div className="cp-pv-excluded-card">
                            <span className="cp-pv-excluded-icon" aria-hidden="true">
                              <EyeOff size={20} />
                            </span>
                            <div className="cp-pv-excluded-title">Cover page excluded</div>
                            <p className="cp-pv-excluded-copy">
                              This sheet won&apos;t be added when you export.
                            </p>
                            <button
                              type="button"
                              className="btn-primary cp-pv-excluded-btn"
                              onClick={() => {
                                setHeaderToggleSeq((s) => s + 1);
                                patchConfig({ enabled: true });
                              }}
                            >
                              Include cover page
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Subtle Canvas Caption (only adds info not already in footer) */}
                    <div className="cp-pv-caption">
                      <span>
                        {!coverPageConfig.enabled
                          ? 'Excluded from export'
                          : workpackSheets.length > 0
                            ? `Page 1 of ${totalExportedPages} · Cover sheet`
                            : 'Cover sheet preview'}
                      </span>
                      {coverPageConfig.show_audit_table && overflowRowsCount > 0 && (
                        <>
                          <span className="cp-pv-caption-dot" aria-hidden="true">·</span>
                          <span className="cp-pv-caption-warn">
                            <AlertTriangle size={11} aria-hidden="true" />
                            <span>
                              {overflowRowsCount} more {overflowRowsCount === 1 ? 'row' : 'rows'} omitted on page 1
                            </span>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}
        </div>

        {/* ── Studio Modal Footer ─────────────────────────────────────────── */}
        <footer className="cp-ftr">
          {/* Left Work Pack Status Strip */}
          <div
            className="cp-ftr-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="sr-only">{footerStatusAnnouncement}</span>

            {workpackSheets.length === 0 ? (
              <>
                <span className="cp-ftr-chip cp-ftr-chip--warn" aria-hidden="true">
                  <AlertTriangle size={12} />
                  <span>No sheets added</span>
                </span>
                <span className="cp-ftr-metric" aria-hidden="true">
                  Add sheets from the viewer to export.
                </span>
              </>
            ) : (
              <>
                <span
                  className={`cp-ftr-chip${coverPageConfig.enabled ? ' cp-ftr-chip--on' : ''}`}
                  aria-hidden="true"
                >
                  <span
                    key={headerToggleSeq > 0 ? `ftr-icon-${headerToggleSeq}` : 'ftr-icon-init'}
                    className={`cp-ftr-chip-icon${headerToggleSeq > 0 ? ' cp-ftr-chip-icon--pop' : ''}`}
                  >
                    {coverPageConfig.enabled ? <Check size={12} strokeWidth={2.4} /> : <EyeOff size={12} />}
                  </span>
                  <span className="cp-swap-label">
                    <span data-active={coverPageConfig.enabled ? 'true' : 'false'}>
                      Cover included
                    </span>
                    <span data-active={coverPageConfig.enabled ? 'false' : 'true'}>
                      Cover excluded
                    </span>
                  </span>
                </span>

                <span className="cp-ftr-sep" aria-hidden="true" />

                <span className="cp-ftr-metric" aria-hidden="true">
                  <Layers size={14} className="cp-ftr-metric-icon" />
                  <span className="cp-ftr-stats">
                    <span className="cp-ftr-stat">
                      <strong className="cp-ftr-num">
                        <RollingNumber value={workpackSheets.length} ariaLive="off" />
                      </strong>
                      <span>{sheetCountLabel}</span>
                    </span>
                    <span className="cp-ftr-dot">·</span>
                    <span className="cp-ftr-stat">
                      <strong className="cp-ftr-num">
                        <RollingNumber value={uniqueDocIds.length} ariaLive="off" />
                      </strong>
                      <span>{sourceFileCountLabel}</span>
                    </span>
                  </span>
                </span>
              </>
            )}
          </div>

          {/* Right Action Buttons */}
          <div className="cp-ftr-actions">
            <button
              type="button"
              onClick={() => setCoverPageModal(false)}
              className="btn-ghost cp-ftr-done-btn"
              title="Close and keep your edits (Esc)"
            >
              Done
            </button>

            <button
              type="button"
              onClick={() => {
                setCoverPageModal(false);
                triggerExport();
              }}
              disabled={workpackSheets.length === 0 || isExporting}
              className="btn-primary btn-download cp-ftr-export-btn"
              title={
                workpackSheets.length === 0
                  ? 'Add at least one sheet to your work pack before exporting'
                  : 'Export work pack PDF'
              }
            >
              {isExporting ? (
                <>
                  <Loader2 size={15} className="cp-spin" aria-hidden="true" />
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <Download size={15} aria-hidden="true" />
                  <span>Export Work Pack</span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>

      {/* Template Manager Modal */}
      <CoverPageTemplateManagerModal
        isOpen={templateManagerOpen}
        onClose={() => setTemplateManagerOpen(false)}
        currentConfig={coverPageConfig}
        activeTemplateId={matchingTemplateId}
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

              <div style={{ marginBottom: '16px' }}>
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
          className="cp-toast"
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            bottom: '74px',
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
          }}
        >
          <Check size={14} color="#10B981" aria-hidden="true" />
          <span>{studioToast}</span>
        </div>
      )}
    </div>
  );
};

