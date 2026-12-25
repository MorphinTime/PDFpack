'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Search,
  Plus,
  Copy,
  Pencil,
  Trash2,
  RefreshCw,
  Shield,
  User,
  Check,
  AlertTriangle,
  Layers,
  BookmarkPlus,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { CoverPageConfig, CoverPageTemplate } from '../types';
import {
  getAllTemplates,
  getCustomTemplates,
  createCustomTemplate,
  renameCustomTemplate,
  updateCustomTemplateConfig,
  duplicateTemplate,
  deleteCustomTemplate,
  restoreCustomTemplate,
  TEMPLATES_CHANGED_EVENT,
} from '../utils/coverPageTemplateStorage';
import { SlidingPill } from './SlidingIndicator';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import {
  CoverSheetMiniPreview,
  summarizeTemplate,
  isConfigMatchingTemplate,
} from './CoverSheetMiniPreview';

type FilterCategory = 'all' | 'custom' | 'builtin';

const TAB_ORDER: FilterCategory[] = ['all', 'custom', 'builtin'];
const UNDO_WINDOW_MS = 5000;
const COPY_FEEDBACK_MS = 1300;
const DELETE_COLLAPSE_MS = 210;

interface CoverPageTemplateManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentConfig: CoverPageConfig;
  onApplyTemplate: (template: CoverPageTemplate) => void;
  activeTemplateId?: string | null;
}

interface ToastState {
  id: number;
  message: string;
  kind: 'success' | 'undo';
  undoData?: {
    template: CoverPageTemplate;
    index: number;
  };
}

const DrawnCheck: React.FC<{ size?: number; strokeWidth?: number; className?: string }> = ({
  size = 12,
  strokeWidth = 2.6,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M3 8.5L6.5 12L13 4.5"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="cp-tm-check-path"
    />
  </svg>
);

export const CoverPageTemplateManagerModal: React.FC<CoverPageTemplateManagerModalProps> = ({
  isOpen,
  onClose,
  currentConfig,
  onApplyTemplate,
  activeTemplateId,
}) => {
  // ─── Core Library State ────────────────────────────────────────────────────
  const [templates, setTemplates] = useState<CoverPageTemplate[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<FilterCategory>('all');
  const [slideDir, setSlideDir] = useState<'left' | 'right' | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Sub-dialog states (values kept during exit transition via snapshot refs/state)
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [saveBadge, setSaveBadge] = useState('Custom');

  const [editTarget, setEditTarget] = useState<CoverPageTemplate | null>(null);
  const [editSnapshot, setEditSnapshot] = useState<CoverPageTemplate | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editBadge, setEditBadge] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<CoverPageTemplate | null>(null);
  const [deleteSnapshot, setDeleteSnapshot] = useState<CoverPageTemplate | null>(null);

  const [overwriteTarget, setOverwriteTarget] = useState<CoverPageTemplate | null>(null);
  const [overwriteSnapshot, setOverwriteSnapshot] = useState<CoverPageTemplate | null>(null);

  // Toast feedback (supports Undo Countdown Ring on delete)
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastSeqRef = useRef(0);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs for focus management & sliding indicator
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const categoryGroupRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Sub-dialog presence hooks (smooth spring enter + accelerating exit)
  const mainPresence = useModalPresence(isOpen, 185);
  const savePresence = useModalPresence(saveModalOpen, 150);
  const editPresence = useModalPresence(Boolean(editTarget), 150);
  const overwritePresence = useModalPresence(Boolean(overwriteTarget), 150);
  const deletePresence = useModalPresence(Boolean(deleteTarget), 150);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
    };
  }, []);

  const showToast = useCallback(
    (message: string, opts?: { kind?: 'success' | 'undo'; undoData?: ToastState['undoData'] }) => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      const kind = opts?.kind ?? 'success';
      const duration = kind === 'undo' ? UNDO_WINDOW_MS : 3200;
      toastSeqRef.current += 1;
      setToast({
        id: toastSeqRef.current,
        message,
        kind,
        undoData: opts?.undoData,
      });
      toastTimeoutRef.current = setTimeout(() => {
        setToast(null);
        toastTimeoutRef.current = null;
      }, duration);
    },
    []
  );

  const reloadTemplates = useCallback(() => {
    setTemplates(getAllTemplates());
  }, []);

  // Load templates & manage focus when opening/closing
  useEffect(() => {
    if (isOpen) {
      openerRef.current = document.activeElement as HTMLElement | null;
      const raf = window.requestAnimationFrame(() => {
        reloadTemplates();
        setSlideDir(null);
        searchInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    } else if (openerRef.current) {
      const target = openerRef.current;
      openerRef.current = null;
      window.requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        } else {
          document.getElementById('cover-page-templates-btn')?.focus();
        }
      });
    }
  }, [isOpen, reloadTemplates]);

  useEffect(() => {
    const handleStorageChange = () => reloadTemplates();
    window.addEventListener(TEMPLATES_CHANGED_EVENT, handleStorageChange);
    return () => window.removeEventListener(TEMPLATES_CHANGED_EVENT, handleStorageChange);
  }, [reloadTemplates]);

  // Keep modal keyboard handling scoped: Escape closes top layer, Tab stays inside top dialog
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (saveModalOpen) {
          setSaveModalOpen(false);
        } else if (editTarget) {
          setEditTarget(null);
        } else if (deleteTarget) {
          setDeleteTarget(null);
        } else if (overwriteTarget) {
          setOverwriteTarget(null);
        } else {
          onClose();
        }
        return;
      }

      if (e.key === 'Tab') {
        const subOpen = Boolean(saveModalOpen || editTarget || deleteTarget || overwriteTarget);
        const container = subOpen
          ? dialogRef.current?.querySelector<HTMLElement>('.cp-tm-sub-dialog:not(.cp-tm-sub-dialog--exiting)')
          : dialogRef.current;
        if (!container) return;

        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (!active || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, saveModalOpen, editTarget, deleteTarget, overwriteTarget, onClose]);

  // ─── Derived Data ──────────────────────────────────────────────────────────
  const resolvedActiveId = useMemo(() => {
    if (activeTemplateId !== undefined) return activeTemplateId;
    for (const tmpl of templates) {
      if (isConfigMatchingTemplate(currentConfig, tmpl)) return tmpl.id;
    }
    return null;
  }, [activeTemplateId, templates, currentConfig]);

  const customCount = useMemo(() => templates.filter((t) => !t.isBuiltIn).length, [templates]);
  const builtinCount = useMemo(() => templates.filter((t) => t.isBuiltIn).length, [templates]);

  const filteredTemplates = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return templates.filter((t) => {
      if (filterCategory === 'custom' && t.isBuiltIn) return false;
      if (filterCategory === 'builtin' && !t.isBuiltIn) return false;
      if (!query) return true;
      return (
        t.name.toLowerCase().includes(query) ||
        (t.description && t.description.toLowerCase().includes(query)) ||
        (t.badge && t.badge.toLowerCase().includes(query))
      );
    });
  }, [templates, searchQuery, filterCategory]);

  // Keep inspected template pointed at a visible card (prefers active match on open)
  const inspectedTemplate = useMemo(() => {
    if (inspectedId) {
      const found = filteredTemplates.find((t) => t.id === inspectedId);
      if (found) return found;
    }
    if (resolvedActiveId) {
      const activeFound = filteredTemplates.find((t) => t.id === resolvedActiveId);
      if (activeFound) return activeFound;
    }
    return filteredTemplates[0] ?? null;
  }, [filteredTemplates, inspectedId, resolvedActiveId]);

  const inspectedSummary = useMemo(
    () => (inspectedTemplate ? summarizeTemplate(inspectedTemplate) : null),
    [inspectedTemplate]
  );

  // Show the dashed "Save current layout" tile to balance an odd row (e.g. 5 presets + 1 = 3x2 grid)
  const showGhostCard =
    !searchQuery.trim() &&
    filterCategory !== 'builtin' &&
    filteredTemplates.length > 0 &&
    filteredTemplates.length % 2 === 1;

  // ─── Actions ───────────────────────────────────────────────────────────────
  const handleSelectCategory = (next: FilterCategory) => {
    if (next === filterCategory) return;
    const prevIdx = TAB_ORDER.indexOf(filterCategory);
    const nextIdx = TAB_ORDER.indexOf(next);
    setSlideDir(nextIdx > prevIdx ? 'right' : 'left');
    setFilterCategory(next);
  };

  const openSaveDialog = () => {
    setSaveName('');
    setSaveDescription('');
    setSaveBadge('Custom');
    setSaveModalOpen(true);
  };

  const openEditDialog = (template: CoverPageTemplate) => {
    setEditSnapshot(template);
    setEditTarget(template);
    setEditName(template.name);
    setEditDescription(template.description || '');
    setEditBadge(template.badge || 'Custom');
  };

  const openOverwriteDialog = (template: CoverPageTemplate) => {
    setOverwriteSnapshot(template);
    setOverwriteTarget(template);
  };

  const openDeleteDialog = (template: CoverPageTemplate) => {
    setDeleteSnapshot(template);
    setDeleteTarget(template);
  };

  const handleSaveAsNew = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveName.trim()) return;

    const created = createCustomTemplate({
      name: saveName.trim(),
      description: saveDescription.trim(),
      badge: saveBadge.trim() || 'Custom',
      config: currentConfig,
    });

    setSaveModalOpen(false);
    setSaveName('');
    setSaveDescription('');
    setSaveBadge('Custom');
    reloadTemplates();
    setInspectedId(created.id);
    showToast(`Saved "${created.name}"`);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editName.trim()) return;

    renameCustomTemplate(editTarget.id, {
      name: editName.trim(),
      description: editDescription.trim(),
      badge: editBadge.trim() || 'Custom',
    });

    const updatedName = editName.trim();
    setEditTarget(null);
    reloadTemplates();
    showToast(`Updated "${updatedName}"`);
  };

  const handleConfirmOverwrite = () => {
    if (!overwriteTarget) return;

    const name = overwriteTarget.name;
    updateCustomTemplateConfig(overwriteTarget.id, currentConfig);
    setOverwriteTarget(null);
    reloadTemplates();
    showToast(`Updated "${name}" with current studio settings`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const customList = getCustomTemplates();
    const originalIdx = customList.findIndex((t) => t.id === target.id);

    setDeleteTarget(null);
    setRemovingId(target.id);

    if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
    deleteTimeoutRef.current = setTimeout(() => {
      deleteCustomTemplate(target.id);
      setRemovingId(null);
      reloadTemplates();
      if (inspectedId === target.id) setInspectedId(null);
      showToast(`Deleted "${target.name}"`, {
        kind: 'undo',
        undoData: { template: target, index: Math.max(0, originalIdx) },
      });
      deleteTimeoutRef.current = null;
    }, DELETE_COLLAPSE_MS);
  };

  const handleUndoDelete = () => {
    if (!toast?.undoData) return;
    const { template, index } = toast.undoData;
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = null;
    }
    const restored = restoreCustomTemplate(template, index);
    if (restored) {
      reloadTemplates();
      setInspectedId(template.id);
      showToast(`Restored "${template.name}"`);
    } else {
      setToast(null);
    }
  };

  const handleDuplicate = (template: CoverPageTemplate) => {
    const cloned = duplicateTemplate(template);
    reloadTemplates();
    setInspectedId(cloned.id);
    setCopiedId(template.id);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => {
      setCopiedId(null);
      copyTimeoutRef.current = null;
    }, COPY_FEEDBACK_MS);
    showToast(`Copied as "${cloned.name}"`);
  };

  const handleApply = (template: CoverPageTemplate) => {
    onApplyTemplate(template);
    showToast(`Applied "${template.name}"`);
  };

  if (!mainPresence.shouldRender) return null;

  const filterResultAnnouncement = `${filteredTemplates.length} ${
    filteredTemplates.length === 1 ? 'template' : 'templates'
  } shown`;

  const activeOverwrite = overwriteTarget ?? overwriteSnapshot;
  const activeDelete = deleteTarget ?? deleteSnapshot;
  const activeEdit = editTarget ?? editSnapshot;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cp-tm-title"
      className={`modal-backdrop cp-tm-backdrop${mainPresence.isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`modal-surface cp-tm-dialog${mainPresence.isExiting ? ' modal-surface--exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ─── Header (harmonized with Cover Page Studio) ──────────────────── */}
        <header className="cp-hdr">
          <div className="cp-tm-header-left">
            <div className="cp-hdr-icon-tile" aria-hidden="true">
              <Layers size={18} />
            </div>
            <div className="cp-hdr-titles">
              <div className="cp-tm-title-row">
                <h3 id="cp-tm-title" className="cp-hdr-title">
                  Cover page templates
                </h3>
                <span className="cp-tm-count-chip" aria-hidden="true">
                  <RollingNumber value={templates.length} ariaLive="off" />
                </span>
              </div>
              <p className="cp-hdr-subtitle">
                Browse presets or manage layouts you saved
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="cp-hdr-close-btn"
            aria-label="Close template library"
            title="Close (Esc)"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        {/* ─── Toolbar (Search, Segmented Filter, Save CTA) ────────────────── */}
        <div className="cp-tm-toolbar">
          <div className="cp-tm-toolbar-left">
            <div className="cp-tm-search-wrap">
              <label htmlFor="cp-tm-search" className="sr-only">
                Search templates
              </label>
              <Search size={14} className="cp-tm-search-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                id="cp-tm-search"
                type="text"
                className="cp-tm-search-input"
                placeholder="Search by name, tag, or description..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="cp-tmpl-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              ref={categoryGroupRef}
              className="cp-tm-seg-group"
              role="group"
              aria-label="Filter templates by type"
            >
              <SlidingPill
                containerRef={categoryGroupRef}
                activeKey={filterCategory}
                variant="primary"
                borderRadius="6px"
              />
              {(
                [
                  { id: 'all', label: 'All', count: templates.length },
                  { id: 'custom', label: 'Custom', count: customCount },
                  { id: 'builtin', label: 'Presets', count: builtinCount },
                ] as const
              ).map((tab) => {
                const isSelected = filterCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-sliding-active={isSelected ? 'true' : undefined}
                    aria-pressed={isSelected}
                    className="cp-tm-seg-btn"
                    onClick={() => handleSelectCategory(tab.id)}
                  >
                    <span>{tab.label}</span>
                    <span className="cp-tm-seg-count">
                      <RollingNumber value={tab.count} ariaLive="off" />
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {filterResultAnnouncement}
            </span>
          </div>

          <button
            type="button"
            onClick={openSaveDialog}
            className="btn-primary btn-press-soft cp-tm-save-cta"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Save current</span>
          </button>
        </div>

        {/* ─── Body: Gallery Grid + Sticky Live Preview Inspector ─────────── */}
        <div className="cp-tm-body">
          <div className="cp-tm-gallery-pane">
            {filteredTemplates.length === 0 ? (
              <div className="cp-tm-empty">
                <div className="cp-tm-empty-icon" aria-hidden="true">
                  {filterCategory === 'custom' && !searchQuery ? (
                    <BookmarkPlus size={22} />
                  ) : (
                    <Search size={20} />
                  )}
                </div>
                <p className="cp-tm-empty-title">
                  {searchQuery
                    ? `No templates match "${searchQuery.trim()}"`
                    : filterCategory === 'custom'
                      ? 'No custom templates yet'
                      : 'No presets available'}
                </p>
                <p className="cp-tm-empty-desc">
                  {searchQuery
                    ? 'Clear the search or switch tabs to see other templates.'
                    : filterCategory === 'custom'
                      ? 'Save your current studio settings to reuse them on future work packs.'
                      : 'Try switching back to All templates.'}
                </p>
                {searchQuery ? (
                  <button
                    type="button"
                    className="cp-tm-sub-cancel"
                    style={{ marginTop: '6px' }}
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                  >
                    Clear search
                  </button>
                ) : filterCategory === 'custom' ? (
                  <button
                    type="button"
                    className="btn-primary btn-press-soft cp-tm-save-cta"
                    style={{ marginTop: '6px' }}
                    onClick={openSaveDialog}
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>Save current layout</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <div
                key={filterCategory}
                className="cp-tm-grid"
                data-slide-dir={slideDir ?? undefined}
              >
                {filteredTemplates.map((template, idx) => {
                  const summary = summarizeTemplate(template);
                  const isActiveMatch = template.id === resolvedActiveId && currentConfig.enabled;
                  const isInspected = inspectedTemplate?.id === template.id;
                  const isCopied = copiedId === template.id;
                  const isRemoving = removingId === template.id;
                  const showCategoryBadge =
                    template.badge &&
                    template.badge.trim().toLowerCase() !== 'custom' &&
                    template.badge.trim().toLowerCase() !== 'preset';

                  return (
                    <div
                      key={template.id}
                      className="cp-tm-card-slot"
                      data-removing={isRemoving ? 'true' : undefined}
                      style={{ animationDelay: `${Math.min(idx, 7) * 50}ms` }}
                    >
                      <article
                        className="cp-tm-card"
                        data-active={isActiveMatch ? 'true' : 'false'}
                        data-selected={isInspected ? 'true' : 'false'}
                        aria-label={template.name}
                        onMouseEnter={() => setInspectedId(template.id)}
                        onFocusCapture={() => setInspectedId(template.id)}
                        onClick={() => setInspectedId(template.id)}
                      >
                        <div className="cp-tm-card-top">
                          <CoverSheetMiniPreview template={template} size="sm" />

                          <div className="cp-tm-card-info">
                            <div className="cp-tm-card-head">
                              <h4 className="cp-tm-card-title">{template.name}</h4>
                            </div>

                            <div className="cp-tm-card-badges">
                              {isActiveMatch && (
                                <span className="cp-tm-pill cp-tm-pill--active">
                                  <DrawnCheck size={10} strokeWidth={3} />
                                  In use
                                </span>
                              )}

                              {template.isBuiltIn ? (
                                <span className="cp-tm-pill cp-tm-pill--preset">
                                  <Shield size={10} aria-hidden="true" />
                                  Preset
                                </span>
                              ) : (
                                <span className="cp-tm-pill cp-tm-pill--custom">
                                  <User size={10} aria-hidden="true" />
                                  Custom
                                </span>
                              )}

                              {showCategoryBadge && (
                                <span className="cp-tm-pill cp-tm-pill--category">
                                  {template.badge}
                                </span>
                              )}
                            </div>

                            {template.description && (
                              <p className="cp-tm-card-desc">{template.description}</p>
                            )}

                            <div className="cp-tm-card-specs">
                              <span className="cp-tm-spec-chip">
                                <span
                                  className="cp-tm-swatch-dot"
                                  style={{ backgroundColor: summary.frameHex }}
                                  aria-hidden="true"
                                />
                                {summary.frameName}
                              </span>
                              <span className="cp-tm-spec-chip">{summary.rowModeLabel}</span>
                              <span className="cp-tm-spec-chip">
                                {summary.hasSignoffGrid && summary.visibleSignoffs > 0 ? (
                                  <>
                                    <RollingNumber value={summary.visibleSignoffs} ariaLive="off" />{' '}
                                    sign-off{summary.visibleSignoffs === 1 ? '' : 's'}
                                  </>
                                ) : (
                                  'No sign-offs'
                                )}
                              </span>
                              {!summary.hasAuditTable && (
                                <span className="cp-tm-spec-chip">Table off</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="cp-tm-card-foot">
                          <div className="cp-tm-card-tools">
                            <button
                              type="button"
                              className="cp-tm-icon-btn cp-tm-copy-btn"
                              data-copied={isCopied ? 'true' : 'false'}
                              aria-label={
                                isCopied
                                  ? `Copied ${template.name}`
                                  : `Duplicate ${template.name}`
                              }
                              title="Duplicate template"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDuplicate(template);
                              }}
                            >
                              {isCopied ? (
                                <>
                                  <DrawnCheck size={12} strokeWidth={2.8} />
                                  <span className="cp-tm-copy-label">Copied</span>
                                </>
                              ) : (
                                <Copy size={13} aria-hidden="true" />
                              )}
                            </button>

                            {!template.isBuiltIn && (
                              <>
                                <button
                                  type="button"
                                  className="cp-tm-icon-btn"
                                  aria-label={`Update ${template.name} with current settings`}
                                  title="Update with current studio settings"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openOverwriteDialog(template);
                                  }}
                                >
                                  <RefreshCw size={13} aria-hidden="true" />
                                </button>

                                <button
                                  type="button"
                                  className="cp-tm-icon-btn"
                                  aria-label={`Edit ${template.name}`}
                                  title="Edit name and details"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditDialog(template);
                                  }}
                                >
                                  <Pencil size={13} aria-hidden="true" />
                                </button>

                                <button
                                  type="button"
                                  className="cp-tm-icon-btn cp-tm-icon-btn--danger"
                                  aria-label={`Delete ${template.name}`}
                                  title="Delete template"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDeleteDialog(template);
                                  }}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>

                          <button
                            type="button"
                            className={`cp-tm-apply-btn ${
                              isActiveMatch ? 'cp-tm-apply-btn--active' : 'cp-tm-apply-btn--primary'
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleApply(template);
                            }}
                          >
                            <Check size={13} aria-hidden="true" />
                            <span>{isActiveMatch ? 'In use' : 'Apply'}</span>
                          </button>
                        </div>
                      </article>
                    </div>
                  );
                })}

                {showGhostCard && (
                  <div
                    className="cp-tm-card-slot"
                    style={{ animationDelay: `${Math.min(filteredTemplates.length, 7) * 50}ms` }}
                  >
                    <button
                      type="button"
                      className="cp-tm-ghost-card"
                      onClick={openSaveDialog}
                    >
                      <span className="cp-tm-ghost-icon" aria-hidden="true">
                        <Plus size={18} />
                      </span>
                      <span className="cp-tm-ghost-title">Save current layout</span>
                      <span className="cp-tm-ghost-sub">
                        Turn your open studio settings into a reusable template
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ─── Right Sticky Live Preview Inspector ───────────────────────── */}
          <aside className="cp-tm-inspector" aria-label="Selected template preview">
            {inspectedTemplate && inspectedSummary ? (
              <>
                <div className="cp-tm-inspector-scroll">
                  <div key={inspectedTemplate.id} className="cp-tm-inspector-content">
                    <div className="cp-tm-inspector-kicker">
                      <span>Preview</span>
                      {inspectedTemplate.id === resolvedActiveId && currentConfig.enabled ? (
                        <span className="cp-tm-pill cp-tm-pill--active">
                          <DrawnCheck size={10} strokeWidth={3} />
                          In use
                        </span>
                      ) : inspectedTemplate.isBuiltIn ? (
                        <span className="cp-tm-pill cp-tm-pill--preset">
                          <Shield size={10} aria-hidden="true" />
                          Preset
                        </span>
                      ) : (
                        <span className="cp-tm-pill cp-tm-pill--custom">
                          <User size={10} aria-hidden="true" />
                          Custom
                        </span>
                      )}
                    </div>

                    <div className="cp-tm-inspector-stage">
                      <CoverSheetMiniPreview template={inspectedTemplate} size="lg" />
                    </div>

                    <div className="cp-tm-inspector-head">
                      <h4 className="cp-tm-inspector-title">{inspectedTemplate.name}</h4>
                      {inspectedTemplate.description && (
                        <p className="cp-tm-inspector-desc">{inspectedTemplate.description}</p>
                      )}
                    </div>

                    <div className="cp-tm-inspector-details">
                      <div className="cp-tm-detail-row">
                        <span className="cp-tm-detail-lbl">Frame color</span>
                        <span className="cp-tm-detail-val">
                          <span
                            className="cp-tm-swatch-dot"
                            style={{ backgroundColor: inspectedSummary.frameHex }}
                            aria-hidden="true"
                          />
                          {inspectedSummary.frameName}
                        </span>
                      </div>

                      <div className="cp-tm-detail-row">
                        <span className="cp-tm-detail-lbl">Audit table</span>
                        <span className="cp-tm-detail-val">
                          {inspectedSummary.hasAuditTable ? inspectedSummary.rowModeLabel : 'Hidden'}
                        </span>
                      </div>

                      {inspectedSummary.hasAuditTable && (
                        <div className="cp-tm-detail-row">
                          <span className="cp-tm-detail-lbl">Sort order</span>
                          <span className="cp-tm-detail-val">
                            {inspectedSummary.sortLabel}
                            {inspectedSummary.sortOrder === 'desc' ? (
                              <ArrowDown size={12} aria-hidden="true" />
                            ) : (
                              <ArrowUp size={12} aria-hidden="true" />
                            )}
                          </span>
                        </div>
                      )}

                      <div className="cp-tm-detail-row">
                        <span className="cp-tm-detail-lbl">Status banner</span>
                        <span className="cp-tm-detail-val">
                          {inspectedSummary.hasBanner ? 'Shown' : 'Hidden'}
                        </span>
                      </div>

                      <div className="cp-tm-detail-row">
                        <span className="cp-tm-detail-lbl">Header fields</span>
                        <span className="cp-tm-detail-val">
                          {inspectedSummary.visibleFieldsCount} visible
                        </span>
                      </div>

                      <div className="cp-tm-detail-row">
                        <span className="cp-tm-detail-lbl">Margin</span>
                        <span className="cp-tm-detail-val" style={{ fontFamily: 'var(--font-mono)' }}>
                          {inspectedSummary.marginPt} pt
                        </span>
                      </div>

                      {!inspectedTemplate.isBuiltIn && inspectedTemplate.updatedAt && (
                        <div className="cp-tm-detail-row">
                          <span className="cp-tm-detail-lbl">Updated</span>
                          <span className="cp-tm-detail-val">
                            {new Date(inspectedTemplate.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                      )}
                    </div>

                    {inspectedSummary.hasSignoffGrid && inspectedSummary.signoffRoles.length > 0 && (
                      <div className="cp-tm-roles-wrap">
                        <span className="cp-tm-roles-lbl">
                          Sign-off roles ({inspectedSummary.signoffRoles.length})
                        </span>
                        <div className="cp-tm-roles-list">
                          {inspectedSummary.signoffRoles.map((role, i) => (
                            <span key={`${role}-${i}`} className="cp-tm-role-tag">
                              {role}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="cp-tm-inspector-foot">
                  <button
                    type="button"
                    className={`cp-tm-apply-btn cp-tm-inspector-cta ${
                      inspectedTemplate.id === resolvedActiveId && currentConfig.enabled
                        ? 'cp-tm-apply-btn--active'
                        : 'cp-tm-apply-btn--primary'
                    }`}
                    onClick={() => handleApply(inspectedTemplate)}
                  >
                    <Check size={14} aria-hidden="true" />
                    <span>
                      {inspectedTemplate.id === resolvedActiveId && currentConfig.enabled
                        ? 'Re-apply template'
                        : 'Apply template'}
                    </span>
                  </button>

                  <div className="cp-tm-inspector-sec-row">
                    <button
                      type="button"
                      className="cp-tm-inspector-sec-btn"
                      onClick={() => handleDuplicate(inspectedTemplate)}
                    >
                      {copiedId === inspectedTemplate.id ? (
                        <>
                          <DrawnCheck size={12} strokeWidth={2.8} />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" />
                          <span>Duplicate</span>
                        </>
                      )}
                    </button>

                    {!inspectedTemplate.isBuiltIn && (
                      <>
                        <button
                          type="button"
                          className="cp-tm-inspector-sec-btn"
                          onClick={() => openEditDialog(inspectedTemplate)}
                        >
                          <Pencil size={12} aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          className="cp-tm-icon-btn cp-tm-icon-btn--danger"
                          aria-label={`Delete ${inspectedTemplate.name}`}
                          title="Delete template"
                          onClick={() => openDeleteDialog(inspectedTemplate)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="cp-tm-empty" style={{ padding: '24px 18px' }}>
                <Layers size={24} color="var(--neutral-1)" aria-hidden="true" />
                <p className="cp-tm-empty-desc">
                  Select a template to preview its layout, fields, and sign-off roles.
                </p>
              </div>
            )}
          </aside>
        </div>

        {/* ─── Footer ──────────────────────────────────────────────────────── */}
        <footer className="cp-tm-footer">
          <span className="cp-tm-footer-note">
            Templates save titles, fields, sign-off roles, table order, and frame colors.
          </span>
          <button type="button" onClick={onClose} className="cp-tm-close-btn">
            Close
          </button>
        </footer>

        {/* ─── Sub-Modal: Save current layout ──────────────────────────────── */}
        {savePresence.shouldRender && (
          <div
            className={`cp-tm-sub-backdrop${savePresence.isExiting ? ' cp-tm-sub-backdrop--exiting' : ''}`}
            onClick={() => setSaveModalOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cp-tm-save-title"
              className={`cp-tm-sub-dialog${savePresence.isExiting ? ' cp-tm-sub-dialog--exiting' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cp-tm-sub-head">
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--primary" aria-hidden="true">
                    <BookmarkPlus size={16} />
                  </div>
                  <div>
                    <h4 id="cp-tm-save-title" className="cp-tm-sub-title">
                      Save current layout
                    </h4>
                    <p className="cp-tm-sub-subtitle">
                      Store your open Cover Page Studio settings as a template
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(false)}
                  className="cp-hdr-close-btn"
                  aria-label="Close save dialog"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleSaveAsNew}>
                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-save-name" className="cp-tm-label">
                    Name
                  </label>
                  <input
                    id="cp-tm-save-name"
                    type="text"
                    required
                    autoFocus
                    placeholder="e.g. Hazardous Area Package"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    className="cp-tm-field-input"
                  />
                </div>

                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-save-badge" className="cp-tm-label">
                    Tag
                  </label>
                  <input
                    id="cp-tm-save-badge"
                    type="text"
                    placeholder="e.g. Safety, QA, Offshore"
                    value={saveBadge}
                    onChange={(e) => setSaveBadge(e.target.value)}
                    className="cp-tm-field-input"
                  />
                </div>

                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-save-desc" className="cp-tm-label">
                    Description (optional)
                  </label>
                  <textarea
                    id="cp-tm-save-desc"
                    rows={2}
                    placeholder="When to use this layout..."
                    value={saveDescription}
                    onChange={(e) => setSaveDescription(e.target.value)}
                    className="cp-tm-field-input"
                    style={{ resize: 'vertical' }}
                  />
                </div>

                <div className="cp-tm-sub-actions">
                  <button
                    type="button"
                    onClick={() => setSaveModalOpen(false)}
                    className="cp-tm-sub-cancel"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary btn-press-soft cp-tm-sub-submit">
                    Save template
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Edit template ────────────────────────────────────── */}
        {editPresence.shouldRender && activeEdit && (
          <div
            className={`cp-tm-sub-backdrop${editPresence.isExiting ? ' cp-tm-sub-backdrop--exiting' : ''}`}
            onClick={() => setEditTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cp-tm-edit-title"
              className={`cp-tm-sub-dialog${editPresence.isExiting ? ' cp-tm-sub-dialog--exiting' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cp-tm-sub-head">
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--info" aria-hidden="true">
                    <Pencil size={15} />
                  </div>
                  <div>
                    <h4 id="cp-tm-edit-title" className="cp-tm-sub-title">
                      Edit template
                    </h4>
                    <p className="cp-tm-sub-subtitle">
                      Change the name, tag, or description
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="cp-hdr-close-btn"
                  aria-label="Close edit dialog"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleEditSubmit}>
                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-edit-name" className="cp-tm-label">
                    Name
                  </label>
                  <input
                    id="cp-tm-edit-name"
                    type="text"
                    required
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="cp-tm-field-input"
                  />
                </div>

                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-edit-badge" className="cp-tm-label">
                    Tag
                  </label>
                  <input
                    id="cp-tm-edit-badge"
                    type="text"
                    value={editBadge}
                    onChange={(e) => setEditBadge(e.target.value)}
                    className="cp-tm-field-input"
                  />
                </div>

                <div className="cp-tm-field">
                  <label htmlFor="cp-tm-edit-desc" className="cp-tm-label">
                    Description
                  </label>
                  <textarea
                    id="cp-tm-edit-desc"
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="cp-tm-field-input"
                    style={{ resize: 'vertical' }}
                  />
                </div>

                <div className="cp-tm-sub-actions">
                  <button
                    type="button"
                    onClick={() => setEditTarget(null)}
                    className="cp-tm-sub-cancel"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary btn-press-soft cp-tm-sub-submit">
                    Save changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Update (Overwrite) template ──────────────────────── */}
        {overwritePresence.shouldRender && activeOverwrite && (
          <div
            className={`cp-tm-sub-backdrop${overwritePresence.isExiting ? ' cp-tm-sub-backdrop--exiting' : ''}`}
            onClick={() => setOverwriteTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cp-tm-overwrite-title"
              className={`cp-tm-sub-dialog${overwritePresence.isExiting ? ' cp-tm-sub-dialog--exiting' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cp-tm-sub-head" style={{ marginBottom: '8px' }}>
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--info" aria-hidden="true">
                    <RefreshCw size={16} />
                  </div>
                  <div>
                    <h4 id="cp-tm-overwrite-title" className="cp-tm-sub-title">
                      Update &ldquo;{activeOverwrite.name}&rdquo;?
                    </h4>
                    <p className="cp-tm-sub-subtitle">
                      Save your open studio settings over this template
                    </p>
                  </div>
                </div>
              </div>

              <p className="cp-tm-sub-copy">
                This replaces its saved titles, header fields, sign-off roles, table order, and frame color with the settings currently open in Cover Page Studio.
              </p>

              <div className="cp-tm-sub-actions">
                <button
                  type="button"
                  onClick={() => setOverwriteTarget(null)}
                  className="cp-tm-sub-cancel"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmOverwrite}
                  className="btn-primary btn-press-soft cp-tm-sub-submit"
                >
                  Update template
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Delete template ──────────────────────────────────── */}
        {deletePresence.shouldRender && activeDelete && (
          <div
            className={`cp-tm-sub-backdrop${deletePresence.isExiting ? ' cp-tm-sub-backdrop--exiting' : ''}`}
            onClick={() => setDeleteTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cp-tm-delete-title"
              className={`cp-tm-sub-dialog${deletePresence.isExiting ? ' cp-tm-sub-dialog--exiting' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="cp-tm-sub-head" style={{ marginBottom: '8px' }}>
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--danger" aria-hidden="true">
                    <AlertTriangle size={16} />
                  </div>
                  <div>
                    <h4 id="cp-tm-delete-title" className="cp-tm-sub-title">
                      Delete &ldquo;{activeDelete.name}&rdquo;?
                    </h4>
                    <p className="cp-tm-sub-subtitle">
                      You can undo for 5 seconds right after deleting
                    </p>
                  </div>
                </div>
              </div>

              <p className="cp-tm-sub-copy">
                This removes &ldquo;<strong>{activeDelete.name}</strong>&rdquo; from your saved templates.
              </p>

              <div className="cp-tm-sub-actions">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="cp-tm-sub-cancel"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="cp-tm-sub-danger"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Toast Feedback (with Undo Countdown Ring on delete) ─────────── */}
        {toast && (
          <div
            key={toast.id}
            className="cp-toast"
            role="status"
            aria-live="polite"
            style={{
              position: 'absolute',
              bottom: '64px',
              right: '24px',
              backgroundColor: '#161616',
              color: '#F8FAFC',
              border: '1px solid #33333B',
              borderRadius: '10px',
              padding: '9px 14px',
              fontSize: '12px',
              fontWeight: 500,
              boxShadow: '0 12px 28px rgba(22, 22, 22, 0.34)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              zIndex: 160,
            }}
          >
            {toast.kind === 'undo' ? (
              <svg className="cp-tm-undo-ring" viewBox="0 0 20 20" aria-hidden="true">
                <circle
                  className="cp-tm-undo-ring-track"
                  cx="10"
                  cy="10"
                  r="8"
                  fill="none"
                  strokeWidth="2.2"
                />
                <circle
                  className="cp-tm-undo-ring-progress"
                  cx="10"
                  cy="10"
                  r="8"
                  fill="none"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <DrawnCheck size={14} strokeWidth={2.6} className="cp-tm-toast-check" />
            )}
            <span>{toast.message}</span>
            {toast.kind === 'undo' && (
              <button
                type="button"
                className="cp-tm-undo-btn"
                onClick={handleUndoDelete}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
