'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Sparkles,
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
  ArrowRight,
  Sliders,
} from 'lucide-react';
import {
  CoverPageConfig,
  CoverPageTemplate,
  DEFAULT_COVER_PAGE_CONFIG,
} from '../types';
import {
  getAllTemplates,
  getCustomTemplates,
  createCustomTemplate,
  renameCustomTemplate,
  updateCustomTemplateConfig,
  duplicateTemplate,
  deleteCustomTemplate,
  TEMPLATES_CHANGED_EVENT,
} from '../utils/coverPageTemplateStorage';
import { SlidingPill } from './SlidingIndicator';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';

interface CoverPageTemplateManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentConfig: CoverPageConfig;
  onApplyTemplate: (template: CoverPageTemplate) => void;
}

export const CoverPageTemplateManagerModal: React.FC<CoverPageTemplateManagerModalProps> = ({
  isOpen,
  onClose,
  currentConfig,
  onApplyTemplate,
}) => {
  // ─── State ─────────────────────────────────────────────────────────────────
  const [templates, setTemplates] = useState<CoverPageTemplate[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<'all' | 'custom' | 'builtin'>('all');
  const categoryGroupRef = useRef<HTMLDivElement>(null);

  // Sub-dialog states
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [saveBadge, setSaveBadge] = useState('Custom');

  const [editTarget, setEditTarget] = useState<CoverPageTemplate | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editBadge, setEditBadge] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<CoverPageTemplate | null>(null);
  const [overwriteTarget, setOverwriteTarget] = useState<CoverPageTemplate | null>(null);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = (msg: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage(msg);
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  // Reload templates on open or storage change
  const reloadTemplates = () => {
    setTemplates(getAllTemplates());
  };

  useEffect(() => {
    if (isOpen) {
      reloadTemplates();
    }
  }, [isOpen]);

  useEffect(() => {
    const handleStorageChange = () => reloadTemplates();
    window.addEventListener(TEMPLATES_CHANGED_EVENT, handleStorageChange);
    return () => window.removeEventListener(TEMPLATES_CHANGED_EVENT, handleStorageChange);
  }, []);

  // Handle ESC key for modal and sub-modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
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
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, saveModalOpen, editTarget, deleteTarget, overwriteTarget, onClose]);

  // ─── Filtered Templates ────────────────────────────────────────────────────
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

  const customCount = useMemo(() => templates.filter((t) => !t.isBuiltIn).length, [templates]);
  const builtinCount = useMemo(() => templates.filter((t) => t.isBuiltIn).length, [templates]);

  // ─── Actions ───────────────────────────────────────────────────────────────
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
    showToast(`Saved template "${created.name}"`);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editName.trim()) return;

    renameCustomTemplate(editTarget.id, {
      name: editName.trim(),
      description: editDescription.trim(),
      badge: editBadge.trim(),
    });

    setEditTarget(null);
    reloadTemplates();
    showToast(`Template renamed to "${editName.trim()}"`);
  };

  const handleConfirmOverwrite = () => {
    if (!overwriteTarget) return;

    updateCustomTemplateConfig(overwriteTarget.id, currentConfig);
    setOverwriteTarget(null);
    reloadTemplates();
    showToast(`Updated template "${overwriteTarget.name}"`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;

    const name = deleteTarget.name;
    deleteCustomTemplate(deleteTarget.id);
    setDeleteTarget(null);
    reloadTemplates();
    showToast(`Template "${name}" deleted`);
  };

  const handleDuplicate = (template: CoverPageTemplate) => {
    const cloned = duplicateTemplate(template);
    reloadTemplates();
    showToast(`Duplicated "${template.name}" as "${cloned.name}"`);
  };

  const handleApply = (template: CoverPageTemplate) => {
    onApplyTemplate(template);
    showToast(`Applied "${template.name}" layout to Cover Page`);
  };

  const { shouldRender, isExiting } = useModalPresence(isOpen);

  if (!shouldRender) return null;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{
        backgroundColor: 'rgba(22, 22, 22, 0.56)',
        zIndex: 120,
        padding: '20px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '920px',
          maxWidth: '96vw',
          maxHeight: '90vh',
          backgroundColor: 'var(--surface)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--neutral-1)',
          boxShadow: 'var(--shadow-popover)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ─── Header ──────────────────────────────────────────────────────── */}
        <div
          style={{
            padding: '16px 22px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt, #FFFFFF)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ink)',
              }}
            >
              <Layers size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: 'var(--ink)' }}>
                  Cover page templates
                </h3>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    fontFamily: 'var(--font-mono)',
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    color: 'var(--muted)',
                  }}
                >
                  {templates.length}
                </span>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--muted)' }}>
                Pick a built-in layout or save your own template
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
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
            title="Close Template Manager (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        {/* ─── Toolbar (Search, Filter Tabs, Save Action) ─────────────────────── */}
        <div
          style={{
            padding: '12px 22px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--canvas)',
          }}
        >
          {/* Left: Search input & Category Tabs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 360px' }}>
            <div
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                flex: '1 1 200px',
              }}
            >
              <Search
                size={14}
                style={{ position: 'absolute', left: '10px', color: 'var(--muted)', pointerEvents: 'none' }}
              />
              <input
                type="text"
                placeholder="Search templates by name, badge, description..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  padding: '7px 28px 7px 32px',
                  fontSize: '12px',
                  borderRadius: 'var(--radius-xs)',
                  border: '1px solid var(--neutral-1)',
                  backgroundColor: '#FFFFFF',
                  color: 'var(--ink)',
                  outline: 'none',
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  style={{
                    position: 'absolute',
                    right: '8px',
                    background: 'none',
                    border: 'none',
                    color: 'var(--muted)',
                    cursor: 'pointer',
                    padding: '2px',
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {/* Category Filter Pills */}
            <div
              ref={categoryGroupRef}
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                backgroundColor: 'var(--surface)',
                borderRadius: 'var(--radius-sm)',
                padding: '2px',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <SlidingPill
                containerRef={categoryGroupRef}
                activeKey={filterCategory}
                variant="primary"
                borderRadius="var(--radius-xs)"
              />
              <button
                type="button"
                data-sliding-active={filterCategory === 'all' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setFilterCategory('all')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  color: filterCategory === 'all' ? 'var(--on-primary)' : 'var(--muted)',
                }}
              >
                All (<RollingNumber value={templates.length} ariaLive="off" />)
              </button>
              <button
                type="button"
                data-sliding-active={filterCategory === 'custom' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setFilterCategory('custom')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  color: filterCategory === 'custom' ? 'var(--on-primary)' : 'var(--muted)',
                }}
              >
                Custom (<RollingNumber value={customCount} ariaLive="off" />)
              </button>
              <button
                type="button"
                data-sliding-active={filterCategory === 'builtin' ? 'true' : undefined}
                className="btn-press-soft"
                onClick={() => setFilterCategory('builtin')}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: 'transparent',
                  color: filterCategory === 'builtin' ? 'var(--on-primary)' : 'var(--muted)',
                }}
              >
                Presets (<RollingNumber value={builtinCount} ariaLive="off" />)
              </button>
            </div>
          </div>

          {/* Right: Save Current as Template Action */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                setSaveName('');
                setSaveDescription('');
                setSaveBadge('Custom');
                setSaveModalOpen(true);
              }}
              className="btn-primary"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 13px',
                fontSize: '11.5px',
                fontWeight: 600,
                borderRadius: 'var(--radius-xs)',
                cursor: 'pointer',
              }}
              title="Save current studio settings as a reusable custom template"
            >
              <Plus size={14} />
              <span>Save Current as Template</span>
            </button>
          </div>
        </div>

        {/* ─── Body: Template Grid / List ───────────────────────────────────── */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '18px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            backgroundColor: '#FFFFFF',
          }}
        >
          {filteredTemplates.length === 0 ? (
            <div
              style={{
                padding: '48px 20px',
                textAlign: 'center',
                color: 'var(--muted)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <Layers size={36} color="var(--neutral-1)" />
              <div>
                <p style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: 'var(--ink)' }}>
                  No templates match your search
                </p>
                <p style={{ margin: '4px 0 0', fontSize: '12px' }}>
                  {searchQuery ? `Try clearing "${searchQuery}" or switching filters.` : 'Save your first custom template using the button above.'}
                </p>
              </div>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))',
                gap: '12px',
              }}
            >
              {filteredTemplates.map((template) => {
                const cfg = template.config || {};
                const rowModeLabel =
                  cfg.audit_table_row_mode === 'by_slice' ? 'By Slice' : 'By Document';
                const signoffCount = cfg.signoff_boxes?.filter((b) => b.visible).length ?? 3;
                const hasAuditTable = cfg.show_audit_table !== false;

                return (
                  <div
                    key={template.id}
                    style={{
                      borderRadius: '8px',
                      border: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--canvas)',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '10px',
                      transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = 'var(--primary)';
                      e.currentTarget.style.boxShadow = 'var(--shadow-sm)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = 'var(--neutral-1)';
                      e.currentTarget.style.boxShadow = 'none';
                    }}
                  >
                    {/* Top Row: Title, Badges */}
                    <div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <h4
                            style={{
                              margin: 0,
                              fontSize: '13px',
                              fontWeight: 700,
                              color: 'var(--ink)',
                              lineHeight: 1.3,
                            }}
                          >
                            {template.name}
                          </h4>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              padding: '2px 6px',
                              borderRadius: 'var(--radius-xs)',
                              backgroundColor: 'var(--surface-alt)',
                              color: 'var(--muted)',
                              border: '1px solid var(--neutral-1)',
                            }}
                          >
                            {template.badge || 'Standard'}
                          </span>

                          {template.isBuiltIn ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '9px',
                                fontWeight: 700,
                                padding: '2px 5px',
                                borderRadius: '4px',
                                backgroundColor: 'var(--neutral-1)',
                                color: 'var(--muted)',
                              }}
                              title="Protected Factory Preset"
                            >
                              <Shield size={10} />
                              Preset
                            </span>
                          ) : (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '9px',
                                fontWeight: 700,
                                padding: '2px 5px',
                                borderRadius: '4px',
                                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                                color: '#059669',
                                border: '1px solid rgba(16, 185, 129, 0.25)',
                              }}
                              title="Custom Template"
                            >
                              <User size={10} />
                              Custom
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Description */}
                      <p
                        style={{
                          margin: '6px 0 0',
                          fontSize: '11px',
                          color: 'var(--muted)',
                          lineHeight: 1.35,
                          minHeight: '28px',
                        }}
                      >
                        {template.description || 'No description provided.'}
                      </p>

                      {/* Config specs preview pills */}
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '5px',
                          marginTop: '8px',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: '3px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid var(--neutral-1)',
                            color: 'var(--ink)',
                          }}
                        >
                          Mode: {rowModeLabel}
                        </span>

                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: '3px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid var(--neutral-1)',
                            color: 'var(--ink)',
                          }}
                        >
                          <RollingNumber value={signoffCount} ariaLive="off" /> Sign-off{signoffCount !== 1 ? 's' : ''}
                        </span>

                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: '3px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid var(--neutral-1)',
                            color: hasAuditTable ? 'var(--ink)' : 'var(--muted)',
                          }}
                        >
                          {hasAuditTable ? 'Audit Table: ON' : 'Audit Table: OFF'}
                        </span>

                        {template.updatedAt && !template.isBuiltIn && (
                          <span
                            style={{
                              fontSize: '9px',
                              color: 'var(--muted)',
                              marginLeft: 'auto',
                              alignSelf: 'center',
                            }}
                          >
                            Edited {new Date(template.updatedAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Bottom Row: Actions */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        borderTop: '1px solid var(--neutral-1)',
                        paddingTop: '8px',
                        marginTop: '4px',
                      }}
                    >
                      {/* Secondary Management Action Icons */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {/* Duplicate */}
                        <button
                          type="button"
                          onClick={() => handleDuplicate(template)}
                          style={iconBtnStyle}
                          title="Duplicate this template as a copy"
                        >
                          <Copy size={13} />
                        </button>

                        {/* Custom Template specific actions: Update, Rename, Delete */}
                        {!template.isBuiltIn && (
                          <>
                            {/* Update with current settings */}
                            <button
                              type="button"
                              onClick={() => setOverwriteTarget(template)}
                              style={iconBtnStyle}
                              title="Overwrite this template with current Cover Page Studio settings"
                            >
                              <RefreshCw size={13} />
                            </button>

                            {/* Rename / Edit metadata */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditTarget(template);
                                setEditName(template.name);
                                setEditDescription(template.description || '');
                                setEditBadge(template.badge || 'Custom');
                              }}
                              style={iconBtnStyle}
                              title="Rename and edit template metadata"
                            >
                              <Pencil size={13} />
                            </button>

                            {/* Delete */}
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(template)}
                              style={{
                                ...iconBtnStyle,
                                color: '#DC2626',
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.backgroundColor = 'rgba(220, 38, 38, 0.15)';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.backgroundColor = 'transparent';
                              }}
                              title="Delete custom template"
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>

                      {/* Primary Apply Button */}
                      <button
                        type="button"
                        onClick={() => handleApply(template)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 12px',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          borderRadius: 'var(--radius-xs)',
                          backgroundColor: 'var(--primary)',
                          color: '#FFFFFF',
                          border: 'none',
                          cursor: 'pointer',
                          transition: 'opacity 0.15s ease',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.opacity = '0.9')}
                        onMouseLeave={(e) => (e.currentTarget.style.opacity = '1')}
                      >
                        <Check size={12} />
                        <span>Apply Layout</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ─── Footer ──────────────────────────────────────────────────────── */}
        <div
          style={{
            padding: '12px 22px',
            borderTop: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt, #FFFFFF)',
          }}
        >
          <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
            Templates include all titles, sign-off roles, table sort rules, and visual color themes.
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '6px 16px',
              fontSize: '12px',
              fontWeight: 600,
              borderRadius: 'var(--radius-xs)',
              backgroundColor: 'var(--neutral-1)',
              border: 'none',
              color: 'var(--ink)',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>

        {/* ─── Sub-Modal: Save As New Template ─────────────────────────────── */}
        {saveModalOpen && (
          <div
            style={overlayStyle}
            onClick={() => setSaveModalOpen(false)}
          >
            <div
              style={dialogBoxStyle}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} color="var(--primary)" />
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#161616' }}>
                    Save As New Cover Page Template
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(false)}
                  style={{ background: 'none', border: 'none', color: '#47474F', cursor: 'pointer', padding: '4px' }}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveAsNew}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Template Name *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="e.g. Hazardous Area Package Manifest"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Category / Badge</label>
                  <input
                    type="text"
                    placeholder="e.g. Safety, QA, Offshore, Commissioning"
                    value={saveBadge}
                    onChange={(e) => setSaveBadge(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '18px' }}>
                  <label style={labelStyle}>Description (Optional)</label>
                  <textarea
                    rows={2}
                    placeholder="Describe the engineering workflow or intended use..."
                    value={saveDescription}
                    onChange={(e) => setSaveDescription(e.target.value)}
                    style={{ ...dialogInputStyle, resize: 'vertical' }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setSaveModalOpen(false)}
                    style={dialogCancelBtnStyle}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
                  >
                    Save Template
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Rename / Edit Template ───────────────────────────── */}
        {editTarget && (
          <div
            style={overlayStyle}
            onClick={() => setEditTarget(null)}
          >
            <div
              style={dialogBoxStyle}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Pencil size={16} color="var(--primary)" />
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#161616' }}>
                    Rename & Edit Template
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  style={{ background: 'none', border: 'none', color: '#47474F', cursor: 'pointer', padding: '4px' }}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleEditSubmit}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Template Name *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={labelStyle}>Category / Badge</label>
                  <input
                    type="text"
                    value={editBadge}
                    onChange={(e) => setEditBadge(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '18px' }}>
                  <label style={labelStyle}>Description</label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    style={{ ...dialogInputStyle, resize: 'vertical' }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setEditTarget(null)}
                    style={dialogCancelBtnStyle}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Confirm Overwrite ─────────────────────────────────── */}
        {overwriteTarget && (
          <div
            style={overlayStyle}
            onClick={() => setOverwriteTarget(null)}
          >
            <div
              style={dialogBoxStyle}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(8, 145, 178, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#0891B2',
                  }}
                >
                  <RefreshCw size={18} />
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#161616' }}>
                    Overwrite Template?
                  </h4>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#47474F' }}>
                    Update &ldquo;{overwriteTarget.name}&rdquo; with current studio configuration.
                  </p>
                </div>
              </div>

              <p style={{ fontSize: '12.5px', color: '#161616', lineHeight: 1.5, margin: '12px 0 20px' }}>
                This will replace the saved header titles, sign-offs, and table settings of this template with your currently active studio settings.
              </p>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setOverwriteTarget(null)}
                  style={dialogCancelBtnStyle}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmOverwrite}
                  className="btn-primary"
                  style={{ padding: '7px 16px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
                >
                  Yes, Overwrite Template
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Sub-Modal: Confirm Delete ────────────────────────────────────── */}
        {deleteTarget && (
          <div
            style={overlayStyle}
            onClick={() => setDeleteTarget(null)}
          >
            <div
              style={dialogBoxStyle}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(220, 38, 38, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#DC2626',
                  }}
                >
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#161616' }}>
                    Delete Template?
                  </h4>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#47474F' }}>
                    This action cannot be undone.
                  </p>
                </div>
              </div>

              <p style={{ fontSize: '12.5px', color: '#161616', lineHeight: 1.5, margin: '12px 0 20px' }}>
                Are you sure you want to permanently delete custom template &ldquo;
                <strong style={{ color: '#161616' }}>{deleteTarget.name}</strong>&rdquo; from your workstation?
              </p>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  style={dialogCancelBtnStyle}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  style={{
                    padding: '7px 16px',
                    fontSize: '12px',
                    fontWeight: 600,
                    borderRadius: '4px',
                    backgroundColor: '#DC2626',
                    color: '#FFFFFF',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  Delete Template
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Toast Feedback ──────────────────────────────────────────────── */}
        {toastMessage && (
          <div
            style={{
              position: 'absolute',
              bottom: '24px',
              right: '24px',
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
              zIndex: 160,
              animation: 'fadeIn 0.2s ease',
            }}
          >
            <Check size={14} color="#10B981" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
};

// ─── Style Helpers ───────────────────────────────────────────────────────────
const iconBtnStyle: React.CSSProperties = {
  width: '28px',
  height: '28px',
  borderRadius: '4px',
  backgroundColor: '#FFFFFF',
  border: '1px solid var(--neutral-1, #D6D6DF)',
  color: 'var(--muted, #47474F)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
};

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.75)',
  backdropFilter: 'blur(4px)',
  zIndex: 140,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '16px',
};

const dialogBoxStyle: React.CSSProperties = {
  width: '460px',
  maxWidth: '92vw',
  backgroundColor: '#FFFFFF',
  borderRadius: '12px',
  border: '1px solid var(--neutral-1, #D6D6DF)',
  boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(0, 0, 0, 0.1)',
  padding: '24px',
  color: '#161616',
  position: 'relative',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '11px',
  fontWeight: 700,
  color: '#47474F',
  marginBottom: '5px',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
};

const dialogInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 12px',
  fontSize: '12px',
  borderRadius: '4px',
  border: '1px solid var(--neutral-1, #D6D6DF)',
  backgroundColor: '#F8F9FA',
  color: '#161616',
  outline: 'none',
  boxSizing: 'border-box',
};

const dialogCancelBtnStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: '12px',
  fontWeight: 600,
  borderRadius: '4px',
  backgroundColor: '#F1F3F5',
  border: '1px solid var(--neutral-1, #D6D6DF)',
  color: '#161616',
  cursor: 'pointer',
};
