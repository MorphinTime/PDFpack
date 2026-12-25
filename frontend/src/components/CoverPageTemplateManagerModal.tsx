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
  ChevronDown,
  PenLine,
  Calendar,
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
  summarizeTemplate,
  isConfigMatchingTemplate,
  TEMPLATES_CHANGED_EVENT,
} from '../utils/coverPageTemplateStorage';
import { SlidingPill } from './SlidingIndicator';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';

type FilterCategory = 'all' | 'custom' | 'builtin';

const TAB_ORDER: FilterCategory[] = ['all', 'custom', 'builtin'];
const UNDO_WINDOW_MS = 5000;
const COPY_FEEDBACK_MS = 1300;
const DELETE_COLLAPSE_MS = 200;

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
  const [listSlideDir, setListSlideDir] = useState<'left' | 'right' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fieldsExpanded, setFieldsExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Sub-dialog states (snapshots preserve labels during exit transitions)
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveBadge, setSaveBadge] = useState('Custom');

  const [editTarget, setEditTarget] = useState<CoverPageTemplate | null>(null);
  const [editSnapshot, setEditSnapshot] = useState<CoverPageTemplate | null>(null);
  const [editName, setEditName] = useState('');
  const [editBadge, setEditBadge] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<CoverPageTemplate | null>(null);
  const [deleteSnapshot, setDeleteSnapshot] = useState<CoverPageTemplate | null>(null);

  const [overwriteTarget, setOverwriteTarget] = useState<CoverPageTemplate | null>(null);
  const [overwriteSnapshot, setOverwriteSnapshot] = useState<CoverPageTemplate | null>(null);

  // Toast feedback (supports 5s Undo Countdown Ring on delete)
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastSeqRef = useRef(0);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Focus & sliding indicator refs
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const categoryGroupRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const openerRef = useRef<HTMLElement | null>(null);

  // Presence hooks for smooth enter/exit transitions
  const mainPresence = useModalPresence(isOpen, 185);
  const savePresence = useModalPresence(saveModalOpen, 150);
  const editPresence = useModalPresence(Boolean(editTarget), 150);
  const overwritePresence = useModalPresence(Boolean(overwriteTarget), 150);
  const deletePresence = useModalPresence(Boolean(deleteTarget), 150);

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
      const duration = kind === 'undo' ? UNDO_WINDOW_MS : 3000;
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
        setListSlideDir(null);
        setFieldsExpanded(false);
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

  // Escape closes top layer; Tab stays inside top dialog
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
          ? dialogRef.current?.querySelector<HTMLElement>(
              '.cp-tm-sub-dialog:not(.cp-tm-sub-dialog--exiting)'
            )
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

  const listMeta = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = templates.filter((t) => {
      if (filterCategory === 'custom' && t.isBuiltIn) return false;
      if (filterCategory === 'builtin' && !t.isBuiltIn) return false;
      if (!query) return true;
      return (
        t.name.toLowerCase().includes(query) ||
        (t.badge && t.badge.toLowerCase().includes(query))
      );
    });

    const hasSearch = query.length > 0;
    const customItems = hasSearch || filterCategory !== 'all' ? [] : filtered.filter((t) => !t.isBuiltIn);
    const presetItems = hasSearch || filterCategory !== 'all' ? [] : filtered.filter((t) => t.isBuiltIn);
    const showGroups = !hasSearch && filterCategory === 'all' && customItems.length > 0 && presetItems.length > 0;

    return {
      items: showGroups ? [...customItems, ...presetItems] : filtered,
      customItemsCount: customItems.length,
      showGroups,
    };
  }, [templates, searchQuery, filterCategory]);

  // Deliberate selection only (click / keyboard) — never thrashes on cursor hover
  const selectedTemplate = useMemo(() => {
    if (selectedId) {
      const found = listMeta.items.find((t) => t.id === selectedId);
      if (found) return found;
    }
    if (resolvedActiveId) {
      const activeFound = listMeta.items.find((t) => t.id === resolvedActiveId);
      if (activeFound) return activeFound;
    }
    return listMeta.items[0] ?? null;
  }, [listMeta.items, selectedId, resolvedActiveId]);

  const selectedSummary = useMemo(
    () => (selectedTemplate ? summarizeTemplate(selectedTemplate) : null),
    [selectedTemplate]
  );

  const selectedIsActive =
    selectedTemplate !== null &&
    selectedTemplate.id === resolvedActiveId &&
    currentConfig.enabled;

  // Keep selected row visible when navigating with keyboard
  useEffect(() => {
    if (!isOpen || !selectedTemplate) return;
    rowRefs.current[selectedTemplate.id]?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, selectedTemplate]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  const handleSelectCategory = (next: FilterCategory) => {
    if (next === filterCategory) return;
    const prevIdx = TAB_ORDER.indexOf(filterCategory);
    const nextIdx = TAB_ORDER.indexOf(next);
    setListSlideDir(nextIdx > prevIdx ? 'right' : 'left');
    setFilterCategory(next);
  };

  const handleSelectTemplate = (id: string) => {
    if (id === selectedId) return;
    setSelectedId(id);
    setFieldsExpanded(false);
  };

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    const items = listMeta.items;
    if (items.length === 0) return;

    const currentIdx = selectedTemplate ? items.findIndex((t) => t.id === selectedTemplate.id) : -1;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (currentIdx + 1) % items.length;
      handleSelectTemplate(items[nextIdx].id);
      rowRefs.current[items[nextIdx].id]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
      handleSelectTemplate(items[nextIdx].id);
      rowRefs.current[items[nextIdx].id]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      handleSelectTemplate(items[0].id);
      rowRefs.current[items[0].id]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = items[items.length - 1];
      handleSelectTemplate(last.id);
      rowRefs.current[last.id]?.focus();
    } else if (e.key === 'Enter' && selectedTemplate) {
      e.preventDefault();
      handleApply(selectedTemplate);
    }
  };

  const openSaveDialog = () => {
    setSaveName('');
    setSaveBadge('Custom');
    setSaveModalOpen(true);
  };

  const openEditDialog = (template: CoverPageTemplate) => {
    setEditSnapshot(template);
    setEditTarget(template);
    setEditName(template.name);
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
      badge: saveBadge.trim() || 'Custom',
      config: currentConfig,
    });

    setSaveModalOpen(false);
    setSaveName('');
    setSaveBadge('Custom');
    reloadTemplates();
    setSelectedId(created.id);
    setFilterCategory((prev) => (prev === 'builtin' ? 'all' : prev));
    showToast(`Saved "${created.name}"`);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editName.trim()) return;

    const updatedName = editName.trim();
    renameCustomTemplate(editTarget.id, {
      name: updatedName,
      badge: editBadge.trim() || 'Custom',
    });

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
    showToast(`Updated "${name}"`);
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
      if (selectedId === target.id) setSelectedId(null);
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
      setSelectedId(template.id);
      showToast(`Restored "${template.name}"`);
    } else {
      setToast(null);
    }
  };

  const handleDuplicate = (template: CoverPageTemplate) => {
    const cloned = duplicateTemplate(template);
    reloadTemplates();
    setSelectedId(cloned.id);
    setFilterCategory((prev) => (prev === 'builtin' ? 'all' : prev));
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

  const filterResultAnnouncement = `${listMeta.items.length} ${
    listMeta.items.length === 1 ? 'template' : 'templates'
  } shown`;

  const activeOverwrite = overwriteTarget ?? overwriteSnapshot;
  const activeDelete = deleteTarget ?? deleteSnapshot;
  const activeEdit = editTarget ?? editSnapshot;

  const selectedCategoryBadge =
    selectedTemplate?.badge &&
    selectedTemplate.badge.trim().toLowerCase() !== 'custom' &&
    selectedTemplate.badge.trim().toLowerCase() !== 'preset'
      ? selectedTemplate.badge
      : null;

  const visibleFields = selectedSummary
    ? selectedSummary.merged.provenance_fields.filter((f) => f.visible)
    : [];

  const visibleSignoffs = selectedSummary
    ? selectedSummary.merged.signoff_boxes.filter((b) => b.visible)
    : [];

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
        {/* ─── Top Header (fixed height) ───────────────────────────────────── */}
        <header className="cp-tm-hdr">
          <div className="cp-tm-header-left">
            <div className="cp-tm-hdr-icon" aria-hidden="true">
              <Layers size={16} />
            </div>
            <div className="cp-tm-title-row">
              <h3 id="cp-tm-title" className="cp-tm-hdr-title">
                Cover page templates
              </h3>
              <span className="cp-tm-count-chip" aria-hidden="true">
                <RollingNumber value={templates.length} ariaLive="off" />
              </span>
            </div>
          </div>

          <div className="cp-tm-hdr-actions">
            <button
              type="button"
              onClick={openSaveDialog}
              className="btn-primary btn-press-soft cp-tm-save-cta"
            >
              <Plus size={14} aria-hidden="true" />
              <span>Save current</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="cp-hdr-close-btn cp-tm-close-icon"
              aria-label="Close template library"
              title="Close (Esc)"
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* ─── Fixed-Height Master–Detail Body ─────────────────────────────── */}
        <div className="cp-tm-body">
          {/* Left Pane: Search + Filter + Selectable Primary List */}
          <div className="cp-tm-sidebar">
            <div className="cp-tm-sidebar-controls">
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
                  placeholder="Search by name or tag..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' && listMeta.items.length > 0) {
                      e.preventDefault();
                      const first = listMeta.items[0];
                      handleSelectTemplate(first.id);
                      rowRefs.current[first.id]?.focus();
                    }
                  }}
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
                  borderRadius="5px"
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

            <div className="cp-tm-list-scroll">
              {listMeta.items.length === 0 ? (
                <div className="cp-tm-list-empty">
                  <div className="cp-tm-empty-icon" aria-hidden="true">
                    {filterCategory === 'custom' && !searchQuery ? (
                      <BookmarkPlus size={18} />
                    ) : (
                      <Search size={17} />
                    )}
                  </div>
                  <p className="cp-tm-empty-title">
                    {searchQuery
                      ? `No match for "${searchQuery.trim()}"`
                      : filterCategory === 'custom'
                        ? 'No custom templates yet'
                        : 'No presets available'}
                  </p>
                  <p className="cp-tm-empty-desc">
                    {searchQuery
                      ? 'Clear your search or switch tabs.'
                      : filterCategory === 'custom'
                        ? 'Save your current studio settings to reuse them.'
                        : 'Switch back to All templates.'}
                  </p>
                  {searchQuery ? (
                    <button
                      type="button"
                      className="cp-tm-sub-cancel"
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
                      onClick={openSaveDialog}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Save current</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                <div
                  key={filterCategory}
                  role="listbox"
                  aria-label="Cover page templates"
                  className="cp-tm-list"
                  data-slide-dir={listSlideDir ?? undefined}
                  onKeyDown={handleListKeyDown}
                >
                  {listMeta.items.map((template, idx) => {
                    const summary = summarizeTemplate(template);
                    const isActiveMatch = template.id === resolvedActiveId && currentConfig.enabled;
                    const isSelected = selectedTemplate?.id === template.id;
                    const isRemoving = removingId === template.id;
                    const showCustomHeading = listMeta.showGroups && idx === 0;
                    const showPresetHeading =
                      listMeta.showGroups && idx === listMeta.customItemsCount;

                    const signoffText =
                      summary.hasSignoffGrid && summary.visibleSignoffs > 0
                        ? `${summary.visibleSignoffs} sign-off${summary.visibleSignoffs === 1 ? '' : 's'}`
                        : 'No sign-offs';

                    return (
                      <React.Fragment key={template.id}>
                        {showCustomHeading && (
                          <div className="cp-tm-group-label" role="presentation">
                            Custom
                          </div>
                        )}
                        {showPresetHeading && (
                          <div className="cp-tm-group-label" role="presentation">
                            Presets
                          </div>
                        )}
                        <div
                          className="cp-tm-row-slot"
                          data-removing={isRemoving ? 'true' : undefined}
                          style={{ animationDelay: `${Math.min(idx, 7) * 35}ms` }}
                        >
                          <button
                            ref={(el) => {
                              rowRefs.current[template.id] = el;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className="cp-tm-row"
                            data-selected={isSelected ? 'true' : 'false'}
                            data-active={isActiveMatch ? 'true' : 'false'}
                            onClick={() => handleSelectTemplate(template.id)}
                            onDoubleClick={() => handleApply(template)}
                          >
                            <span
                              className="cp-tm-row-bar"
                              style={{ backgroundColor: summary.frameHex }}
                              aria-hidden="true"
                            />

                            <span className="cp-tm-row-text">
                              <span className="cp-tm-row-name">{template.name}</span>
                              <span className="cp-tm-row-meta">
                                {summary.hasAuditTable ? summary.rowModeLabel : 'Table off'} · {signoffText}
                              </span>
                            </span>

                            <span className="cp-tm-row-end">
                              {isActiveMatch ? (
                                <span className="cp-tm-active-dot" title="Currently in use">
                                  <DrawnCheck size={10} strokeWidth={3} />
                                </span>
                              ) : !template.isBuiltIn ? (
                                <span className="cp-tm-row-tag">Custom</span>
                              ) : null}
                            </span>
                          </button>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Pane: Roomy Detail View (internal scroll, never resizes modal) */}
          <section className="cp-tm-detail" aria-label="Selected template details">
            {selectedTemplate && selectedSummary ? (
              <div key={selectedTemplate.id} className="cp-tm-detail-inner">
                {/* Pinned Primary Header + Action Strip */}
                <div className="cp-tm-detail-head">
                  <div className="cp-tm-detail-badges">
                    {selectedIsActive && (
                      <span className="cp-tm-pill cp-tm-pill--active">
                        <DrawnCheck size={10} strokeWidth={3} />
                        In use
                      </span>
                    )}
                    {selectedTemplate.isBuiltIn ? (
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
                    {selectedCategoryBadge && (
                      <span className="cp-tm-pill cp-tm-pill--category">
                        {selectedCategoryBadge}
                      </span>
                    )}
                    {!selectedTemplate.isBuiltIn && selectedTemplate.updatedAt && (
                      <span className="cp-tm-updated-label">
                        Updated {new Date(selectedTemplate.updatedAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>

                  <h4 className="cp-tm-detail-title">{selectedTemplate.name}</h4>

                  <div className="cp-tm-detail-actions">
                    <button
                      type="button"
                      className={`cp-tm-apply-btn ${
                        selectedIsActive ? 'cp-tm-apply-btn--active' : 'cp-tm-apply-btn--primary'
                      }`}
                      onClick={() => handleApply(selectedTemplate)}
                    >
                      <Check size={14} aria-hidden="true" />
                      <span>{selectedIsActive ? 'Re-apply template' : 'Apply template'}</span>
                    </button>

                    <button
                      type="button"
                      className="cp-tm-action-btn"
                      data-copied={copiedId === selectedTemplate.id ? 'true' : 'false'}
                      onClick={() => handleDuplicate(selectedTemplate)}
                    >
                      {copiedId === selectedTemplate.id ? (
                        <>
                          <DrawnCheck size={12} strokeWidth={2.8} />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={13} aria-hidden="true" />
                          <span>Duplicate</span>
                        </>
                      )}
                    </button>

                    {!selectedTemplate.isBuiltIn && (
                      <>
                        <button
                          type="button"
                          className="cp-tm-action-btn"
                          title="Update with current studio settings"
                          onClick={() => openOverwriteDialog(selectedTemplate)}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          <span>Update</span>
                        </button>

                        <button
                          type="button"
                          className="cp-tm-action-btn"
                          onClick={() => openEditDialog(selectedTemplate)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          className="cp-tm-action-btn cp-tm-action-btn--danger"
                          aria-label={`Delete ${selectedTemplate.name}`}
                          title="Delete template"
                          onClick={() => openDeleteDialog(selectedTemplate)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Scrollable Hierarchical Content Body */}
                <div className="cp-tm-detail-scroll">
                  {/* Primary Summary Metrics */}
                  <div className="cp-tm-stats-grid">
                    <div className="cp-tm-stat-tile">
                      <span className="cp-tm-stat-lbl">Audit table</span>
                      <span className="cp-tm-stat-val">
                        {selectedSummary.hasAuditTable ? selectedSummary.rowModeLabel : 'Hidden'}
                      </span>
                    </div>
                    <div className="cp-tm-stat-tile">
                      <span className="cp-tm-stat-lbl">Sign-offs</span>
                      <span className="cp-tm-stat-val">
                        {selectedSummary.hasSignoffGrid && visibleSignoffs.length > 0
                          ? `${visibleSignoffs.length} role${visibleSignoffs.length === 1 ? '' : 's'}`
                          : 'None'}
                      </span>
                    </div>
                    <div className="cp-tm-stat-tile">
                      <span className="cp-tm-stat-lbl">Frame</span>
                      <span className="cp-tm-stat-val">
                        <span
                          className="cp-tm-swatch-dot"
                          style={{ backgroundColor: selectedSummary.frameHex }}
                          aria-hidden="true"
                        />
                        <span className="cp-tm-stat-truncate">{selectedSummary.frameName}</span>
                      </span>
                    </div>
                    <div className="cp-tm-stat-tile">
                      <span className="cp-tm-stat-lbl">Margin</span>
                      <span className="cp-tm-stat-val cp-tm-mono">{selectedSummary.marginPt} pt</span>
                    </div>
                  </div>

                  {/* Secondary Sub-Section: Cover & Table */}
                  <div className="cp-tm-section">
                    <h5 className="cp-tm-section-title">Cover &amp; table</h5>
                    <div className="cp-tm-kv-card">
                      <div className="cp-tm-kv-row">
                        <span className="cp-tm-kv-lbl">Title</span>
                        <span className="cp-tm-kv-val">
                          {selectedSummary.merged.header.title || '—'}
                        </span>
                      </div>
                      <div className="cp-tm-kv-row">
                        <span className="cp-tm-kv-lbl">Subtitle</span>
                        <span className="cp-tm-kv-val cp-tm-kv-val--muted">
                          {selectedSummary.merged.header.subtitle || '—'}
                        </span>
                      </div>
                      <div className="cp-tm-kv-row">
                        <span className="cp-tm-kv-lbl">Status banner</span>
                        <span className="cp-tm-kv-val">
                          {selectedSummary.hasBanner ? 'Shown' : 'Hidden'}
                        </span>
                      </div>
                      {selectedSummary.hasAuditTable && (
                        <div className="cp-tm-kv-row">
                          <span className="cp-tm-kv-lbl">Sort order</span>
                          <span className="cp-tm-kv-val cp-tm-kv-val--inline">
                            <span>{selectedSummary.sortLabel}</span>
                            {selectedSummary.sortOrder === 'desc' ? (
                              <ArrowDown size={12} aria-hidden="true" />
                            ) : (
                              <ArrowUp size={12} aria-hidden="true" />
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Secondary Sub-Section: Sign-off Roles */}
                  {selectedSummary.hasSignoffGrid && visibleSignoffs.length > 0 && (
                    <div className="cp-tm-section">
                      <h5 className="cp-tm-section-title">
                        Sign-off roles
                        <span className="cp-tm-section-count">{visibleSignoffs.length}</span>
                      </h5>
                      <div className="cp-tm-roles-grid">
                        {visibleSignoffs.map((box, i) => (
                          <div key={`${box.role_label}-${i}`} className="cp-tm-role-card">
                            <span className="cp-tm-role-name">{box.role_label}</span>
                            <span className="cp-tm-role-meta">
                              {box.include_signature_line && (
                                <span className="cp-tm-role-flag">
                                  <PenLine size={11} aria-hidden="true" />
                                  Signature
                                </span>
                              )}
                              {box.include_date && (
                                <span className="cp-tm-role-flag">
                                  <Calendar size={11} aria-hidden="true" />
                                  Date
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Tertiary Sub-Section: Accordion Reveal for Header Fields */}
                  <div className="cp-tm-section">
                    <button
                      type="button"
                      className="cp-tm-accordion-trigger"
                      aria-expanded={fieldsExpanded}
                      aria-controls="cp-tm-fields-panel"
                      onClick={() => setFieldsExpanded((prev) => !prev)}
                    >
                      <span className="cp-tm-accordion-title">
                        Header fields
                        <span className="cp-tm-section-count">{visibleFields.length}</span>
                      </span>
                      <ChevronDown
                        size={15}
                        className="cp-tm-accordion-chevron"
                        data-open={fieldsExpanded ? 'true' : 'false'}
                        aria-hidden="true"
                      />
                    </button>

                    <div
                      id="cp-tm-fields-panel"
                      className="cp-tm-accordion-body"
                      data-open={fieldsExpanded ? 'true' : 'false'}
                    >
                      <div className="cp-tm-accordion-clip">
                        <div className="cp-tm-kv-card cp-tm-kv-card--nested">
                          {visibleFields.length === 0 ? (
                            <div className="cp-tm-kv-empty">All header fields are hidden.</div>
                          ) : (
                            visibleFields.map((field, i) => (
                              <div key={`${field.label}-${i}`} className="cp-tm-kv-row">
                                <span className="cp-tm-kv-lbl">
                                  {field.label.replace(/:$/, '')}
                                </span>
                                <span className="cp-tm-kv-val cp-tm-kv-val--muted">
                                  {field.value && field.value.trim() ? field.value : 'Auto'}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="cp-tm-detail-empty">
                <Layers size={28} color="var(--neutral-1)" aria-hidden="true" />
                <p className="cp-tm-empty-title">No template selected</p>
                <p className="cp-tm-empty-desc">
                  Choose a template from the list to inspect its settings and apply it.
                </p>
              </div>
            )}
          </section>
        </div>

        {/* ─── Footer (fixed height) ───────────────────────────────────────── */}
        <footer className="cp-tm-footer">
          <span className="cp-tm-footer-note">
            Click a template to inspect · Double-click or press Enter to apply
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
                  <h4 id="cp-tm-save-title" className="cp-tm-sub-title">
                    Save current layout
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(false)}
                  className="cp-hdr-close-btn cp-tm-close-icon"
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
                  <h4 id="cp-tm-edit-title" className="cp-tm-sub-title">
                    Edit template
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="cp-hdr-close-btn cp-tm-close-icon"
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
              <div className="cp-tm-sub-head">
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--info" aria-hidden="true">
                    <RefreshCw size={15} />
                  </div>
                  <h4 id="cp-tm-overwrite-title" className="cp-tm-sub-title">
                    Update &ldquo;{activeOverwrite.name}&rdquo;?
                  </h4>
                </div>
              </div>

              <p className="cp-tm-sub-copy">
                Replaces its saved titles, fields, sign-offs, table order, and frame color with the settings currently open in Cover Page Studio.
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
                  Update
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
              <div className="cp-tm-sub-head">
                <div className="cp-tm-sub-title-group">
                  <div className="cp-tm-sub-icon cp-tm-sub-icon--danger" aria-hidden="true">
                    <AlertTriangle size={15} />
                  </div>
                  <h4 id="cp-tm-delete-title" className="cp-tm-sub-title">
                    Delete &ldquo;{activeDelete.name}&rdquo;?
                  </h4>
                </div>
              </div>

              <p className="cp-tm-sub-copy">
                Removes &ldquo;<strong>{activeDelete.name}</strong>&rdquo; from your saved templates. You can undo for 5 seconds right after deleting.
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
              bottom: '56px',
              right: '20px',
              backgroundColor: '#161616',
              color: '#F8FAFC',
              border: '1px solid #33333B',
              borderRadius: '8px',
              padding: '9px 14px',
              fontSize: '12px',
              fontWeight: 500,
              boxShadow: '0 10px 26px rgba(22, 22, 22, 0.3)',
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
