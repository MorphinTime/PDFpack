'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Sparkles,
  Search,
  Plus,
  Download,
  Upload,
  Copy,
  Pencil,
  Trash2,
  RefreshCw,
  Shield,
  User,
  Check,
  AlertTriangle,
  FileJson,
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
  exportTemplateAsJson,
  exportAllTemplatesAsJson,
  importTemplatesFromJson,
  TEMPLATES_CHANGED_EVENT,
} from '../utils/coverPageTemplateStorage';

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

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    showToast(`Template "${created.name}" saved to your library!`);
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
    showToast(`Template "${overwriteTarget.name}" updated with current settings!`);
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

  const handleExportSingle = (template: CoverPageTemplate) => {
    exportTemplateAsJson(template);
    showToast(`Exported "${template.name}" JSON file`);
  };

  const handleExportAll = () => {
    exportAllTemplatesAsJson();
    showToast(`Exported template backup package`);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        const result = importTemplatesFromJson(content);
        if (result.success) {
          reloadTemplates();
          showToast(result.message);
        } else {
          alert(`Import failed: ${result.message}`);
        }
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const handleApply = (template: CoverPageTemplate) => {
    onApplyTemplate(template);
    showToast(`Applied "${template.name}" layout to Cover Page`);
  };

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(5, 10, 20, 0.75)',
        backdropFilter: 'blur(6px)',
        zIndex: 120,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: '920px',
          maxWidth: '96vw',
          maxHeight: '90vh',
          backgroundColor: 'var(--surface)',
          borderRadius: '12px',
          border: '1px solid var(--neutral-1)',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          animation: 'fadeScaleIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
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
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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
              <Sparkles size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--ink)' }}>
                  Cover Page Template Manager
                </h3>
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 700,
                    padding: '1px 7px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--neutral-1)',
                    color: 'var(--muted)',
                  }}
                >
                  {templates.length} Available
                </span>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: 'var(--muted)' }}>
                Apply industrial standards, customize layouts, or manage your organization templates.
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

        {/* ─── Toolbar (Search, Filter Tabs, Global Actions) ─────────────────── */}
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
                  backgroundColor: 'var(--surface-alt)',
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
              style={{
                display: 'flex',
                alignItems: 'center',
                backgroundColor: 'var(--surface-alt)',
                borderRadius: '6px',
                padding: '2px',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <button
                type="button"
                onClick={() => setFilterCategory('all')}
                style={{
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterCategory === 'all' ? 'var(--primary)' : 'transparent',
                  color: filterCategory === 'all' ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                All ({templates.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterCategory('custom')}
                style={{
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterCategory === 'custom' ? 'var(--primary)' : 'transparent',
                  color: filterCategory === 'custom' ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                Custom ({customCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterCategory('builtin')}
                style={{
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterCategory === 'builtin' ? 'var(--primary)' : 'transparent',
                  color: filterCategory === 'builtin' ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                Presets ({builtinCount})
              </button>
            </div>
          </div>

          {/* Right: Actions (Save Current As New, Import, Export) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {/* Hidden file input for import */}
            <input
              type="file"
              ref={fileInputRef}
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleFileUpload}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                fontSize: '11.5px',
                fontWeight: 600,
                borderRadius: 'var(--radius-xs)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                color: 'var(--ink)',
                cursor: 'pointer',
              }}
              title="Import Cover Page template(s) from a JSON file"
            >
              <Upload size={13} />
              <span>Import</span>
            </button>

            <button
              type="button"
              onClick={handleExportAll}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                fontSize: '11.5px',
                fontWeight: 600,
                borderRadius: 'var(--radius-xs)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                color: 'var(--ink)',
                cursor: 'pointer',
              }}
              title="Export all templates as a backup JSON file"
            >
              <Download size={13} />
              <span>Export All</span>
            </button>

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
            backgroundColor: 'var(--surface)',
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
                      backgroundColor: 'var(--surface-alt)',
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
                              fontSize: '9.5px',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              backgroundColor: 'rgba(5, 145, 178, 0.12)',
                              color: '#0891B2',
                              border: '1px solid rgba(5, 145, 178, 0.25)',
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
                            backgroundColor: 'var(--canvas)',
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
                            backgroundColor: 'var(--canvas)',
                            border: '1px solid var(--neutral-1)',
                            color: 'var(--ink)',
                          }}
                        >
                          {signoffCount} Sign-off{signoffCount !== 1 ? 's' : ''}
                        </span>

                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: '3px',
                            backgroundColor: 'var(--canvas)',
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

                        {/* Export JSON */}
                        <button
                          type="button"
                          onClick={() => handleExportSingle(template)}
                          style={iconBtnStyle}
                          title="Export template as JSON"
                        >
                          <Download size={13} />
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
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ fontSize: '11px', color: 'var(--muted)' }}>
            Templates include all titles, sign-off roles, audit table sort rules, and visual color themes.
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                  Save As New Cover Page Template
                </h4>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveAsNew}>
                <div style={{ marginBottom: '12px' }}>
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

                <div style={{ marginBottom: '12px' }}>
                  <label style={labelStyle}>Category / Badge</label>
                  <input
                    type="text"
                    placeholder="e.g. Safety, QA, Offshore, Commissioning"
                    value={saveBadge}
                    onChange={(e) => setSaveBadge(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '16px' }}>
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
                    style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                  Rename & Edit Template
                </h4>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleEditSubmit}>
                <div style={{ marginBottom: '12px' }}>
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

                <div style={{ marginBottom: '12px' }}>
                  <label style={labelStyle}>Category / Badge</label>
                  <input
                    type="text"
                    value={editBadge}
                    onChange={(e) => setEditBadge(e.target.value)}
                    style={dialogInputStyle}
                  />
                </div>

                <div style={{ marginBottom: '16px' }}>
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
                    style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(8, 145, 178, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#0891B2',
                  }}
                >
                  <RefreshCw size={16} />
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                    Overwrite Template?
                  </h4>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--muted)' }}>
                    Update &ldquo;{overwriteTarget.name}&rdquo; with current studio configuration.
                  </p>
                </div>
              </div>

              <p style={{ fontSize: '12px', color: 'var(--ink)', lineHeight: 1.4, margin: '10px 0 16px' }}>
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
                  style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(220, 38, 38, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#DC2626',
                  }}
                >
                  <AlertTriangle size={16} />
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--ink)' }}>
                    Delete Template?
                  </h4>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--muted)' }}>
                    This action cannot be undone.
                  </p>
                </div>
              </div>

              <p style={{ fontSize: '12px', color: 'var(--ink)', lineHeight: 1.4, margin: '10px 0 16px' }}>
                Are you sure you want to permanently delete custom template &ldquo;
                <strong style={{ color: 'var(--ink)' }}>{deleteTarget.name}</strong>&rdquo; from your workstation?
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
                    padding: '6px 14px',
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
              zIndex: 150,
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
  backgroundColor: 'transparent',
  border: '1px solid var(--neutral-1)',
  color: 'var(--muted)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
};

const overlayStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  backgroundColor: 'rgba(0, 0, 0, 0.6)',
  backdropFilter: 'blur(3px)',
  zIndex: 130,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '16px',
};

const dialogBoxStyle: React.CSSProperties = {
  width: '420px',
  maxWidth: '92vw',
  backgroundColor: 'var(--surface)',
  borderRadius: '8px',
  border: '1px solid var(--neutral-1)',
  boxShadow: 'var(--shadow-lg)',
  padding: '18px',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '11px',
  fontWeight: 700,
  color: 'var(--muted)',
  marginBottom: '4px',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
};

const dialogInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '7px 10px',
  fontSize: '12px',
  borderRadius: 'var(--radius-xs)',
  border: '1px solid var(--neutral-1)',
  backgroundColor: 'var(--surface-alt)',
  color: 'var(--ink)',
  outline: 'none',
  boxSizing: 'border-box',
};

const dialogCancelBtnStyle: React.CSSProperties = {
  padding: '6px 12px',
  fontSize: '12px',
  fontWeight: 600,
  borderRadius: '4px',
  backgroundColor: 'transparent',
  border: '1px solid var(--neutral-1)',
  color: 'var(--muted)',
  cursor: 'pointer',
};
