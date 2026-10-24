'use client';

import React, { useState, useCallback } from 'react';
import {
  Settings2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  GripVertical,
  RotateCcw,
  FileText,
  AlignLeft,
  Shield,
  PenLine,
  ToggleLeft,
  ToggleRight,
  Info,
} from 'lucide-react';
import { CoverPageConfig, CoverPageFieldConfig, CoverPageSignoffConfig } from '../types';
import { DEFAULT_COVER_PAGE_CONFIG } from '../types';

interface CoverPageEditorProps {
  config: CoverPageConfig;
  onChange: (config: CoverPageConfig) => void;
  onReset: () => void;
}

// ─── Mini Toggle ─────────────────────────────────────────────────────────────
const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label?: string }> = ({
  checked,
  onChange,
  label,
}) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    title={label}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      background: 'transparent',
      border: 'none',
      padding: 0,
      cursor: 'pointer',
      color: checked ? 'var(--primary)' : 'var(--faint)',
    }}
  >
    {checked ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
    {label && (
      <span style={{ fontSize: '11px', fontWeight: 500, color: checked ? 'var(--ink)' : 'var(--muted)' }}>
        {label}
      </span>
    )}
  </button>
);

// ─── Section Header ───────────────────────────────────────────────────────────
const SectionHeader: React.FC<{
  icon: React.ReactNode;
  title: string;
  open: boolean;
  onToggle: () => void;
  badge?: string;
}> = ({ icon, title, open, onToggle, badge }) => (
  <button
    type="button"
    onClick={onToggle}
    style={{
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '7px 10px',
      background: open ? 'var(--surface-alt)' : 'transparent',
      border: 'none',
      borderRadius: 'var(--radius-sm)',
      cursor: 'pointer',
      transition: 'background 0.15s',
    }}
    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-alt)')}
    onMouseLeave={(e) => (e.currentTarget.style.background = open ? 'var(--surface-alt)' : 'transparent')}
  >
    <span style={{ color: 'var(--primary)', opacity: 0.85 }}>{icon}</span>
    <span style={{ flex: 1, textAlign: 'left', fontSize: '11px', fontWeight: 600, color: 'var(--ink)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
      {title}
    </span>
    {badge && (
      <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--muted)', background: 'var(--neutral-1)', padding: '1px 5px', borderRadius: '8px' }}>
        {badge}
      </span>
    )}
    <span style={{ color: 'var(--muted)' }}>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </span>
  </button>
);

// ─── Inline Text Input ────────────────────────────────────────────────────────
const InlineInput: React.FC<{
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  monospace?: boolean;
}> = ({ value, placeholder, onChange, monospace }) => (
  <input
    type="text"
    value={value}
    placeholder={placeholder || ''}
    onChange={(e) => onChange(e.target.value)}
    style={{
      flex: 1,
      padding: '4px 8px',
      fontSize: monospace ? '10px' : '11px',
      fontFamily: monospace ? 'var(--font-mono, monospace)' : 'inherit',
      color: 'var(--ink)',
      background: 'var(--canvas)',
      border: '1px solid var(--neutral-1)',
      borderRadius: 'var(--radius-xs)',
      outline: 'none',
      minWidth: 0,
      width: '100%',
    }}
    onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--primary)')}
    onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--neutral-1)')}
  />
);

// ─── Main Component ───────────────────────────────────────────────────────────
export const CoverPageEditor: React.FC<CoverPageEditorProps> = ({ config, onChange, onReset }) => {
  const [sections, setSections] = useState({
    header: false,
    toggles: true,
    fields: false,
    signoff: false,
  });

  const toggleSection = (key: keyof typeof sections) =>
    setSections((s) => ({ ...s, [key]: !s[key] }));

  // ─── Patch helpers ─────────────────────────────────────────────────────────
  const patchHeader = useCallback(
    (key: 'title' | 'subtitle', val: string) =>
      onChange({ ...config, header: { ...config.header, [key]: val } }),
    [config, onChange]
  );

  const patchField = useCallback(
    (idx: number, patch: Partial<CoverPageFieldConfig>) => {
      const next = config.provenance_fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
      onChange({ ...config, provenance_fields: next });
    },
    [config, onChange]
  );

  const addField = () =>
    onChange({
      ...config,
      provenance_fields: [
        ...config.provenance_fields,
        { label: 'Custom Field:', value: '', visible: true },
      ],
    });

  const removeField = (idx: number) =>
    onChange({
      ...config,
      provenance_fields: config.provenance_fields.filter((_, i) => i !== idx),
    });

  const patchSignoff = useCallback(
    (idx: number, patch: Partial<CoverPageSignoffConfig>) => {
      const next = config.signoff_boxes.map((b, i) => (i === idx ? { ...b, ...patch } : b));
      onChange({ ...config, signoff_boxes: next });
    },
    [config, onChange]
  );

  const addSignoff = () =>
    onChange({
      ...config,
      signoff_boxes: [
        ...config.signoff_boxes,
        { role_label: 'Custom Role', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
    });

  const removeSignoff = (idx: number) =>
    onChange({
      ...config,
      signoff_boxes: config.signoff_boxes.filter((_, i) => i !== idx),
    });

  const isModified = JSON.stringify(config) !== JSON.stringify(DEFAULT_COVER_PAGE_CONFIG);

  // ─── Drag state for provenance fields ──────────────────────────────────────
  const [dragFieldIdx, setDragFieldIdx] = useState<number | null>(null);
  const [dragSignoffIdx, setDragSignoffIdx] = useState<number | null>(null);

  const moveField = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...config.provenance_fields];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    onChange({ ...config, provenance_fields: arr });
  };

  const moveSignoff = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...config.signoff_boxes];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    onChange({ ...config, signoff_boxes: arr });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>

      {/* ── Master Toggle + Reset ─────────────────────────────────────────── */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '6px 10px 4px',
      }}>
        <Toggle checked={config.enabled} onChange={(v) => onChange({ ...config, enabled: v })} label="Include Cover Page" />
        {isModified && (
          <button
            type="button"
            onClick={onReset}
            title="Reset all cover page settings to defaults"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '9.5px',
              fontWeight: 600,
              color: 'var(--muted)',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              padding: '2px 4px',
              borderRadius: 'var(--radius-xs)',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--primary)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--muted)'; }}
          >
            <RotateCcw size={11} />
            Reset
          </button>
        )}
      </div>

      {/* Only show detailed settings when cover page is enabled */}
      {config.enabled && (
        <>
          {/* ── Section: Header ─────────────────────────────────────────────── */}
          <SectionHeader
            icon={<FileText size={13} />}
            title="Header"
            open={sections.header}
            onToggle={() => toggleSection('header')}
          />
          {sections.header && (
            <div style={{ padding: '6px 10px 8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div>
                <label style={labelStyle}>Main Title</label>
                <InlineInput
                  value={config.header.title}
                  placeholder="Enter cover page title..."
                  onChange={(v) => patchHeader('title', v)}
                />
              </div>
              <div>
                <label style={labelStyle}>Subtitle</label>
                <InlineInput
                  value={config.header.subtitle}
                  placeholder="Enter subtitle..."
                  onChange={(v) => patchHeader('subtitle', v)}
                />
              </div>
            </div>
          )}

          {/* ── Section: Section Toggles ─────────────────────────────────────── */}
          <SectionHeader
            icon={<ToggleRight size={13} />}
            title="Sections"
            open={sections.toggles}
            onToggle={() => toggleSection('toggles')}
          />
          {sections.toggles && (
            <div style={{ padding: '6px 12px 10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={sectionLabelStyle}>Status Banner</span>
                <Toggle
                  checked={config.show_status_banner}
                  onChange={(v) => onChange({ ...config, show_status_banner: v })}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={sectionLabelStyle}>Source Audit Table</span>
                <Toggle
                  checked={config.show_audit_table}
                  onChange={(v) => onChange({ ...config, show_audit_table: v })}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={sectionLabelStyle}>Sign-off Grid</span>
                <Toggle
                  checked={config.show_signoff_grid}
                  onChange={(v) => onChange({ ...config, show_signoff_grid: v })}
                />
              </div>
            </div>
          )}

          {/* ── Section: Provenance Fields ───────────────────────────────────── */}
          <SectionHeader
            icon={<AlignLeft size={13} />}
            title="Provenance Fields"
            open={sections.fields}
            onToggle={() => toggleSection('fields')}
            badge={`${config.provenance_fields.filter((f) => f.visible).length} visible`}
          />
          {sections.fields && (
            <div style={{ padding: '4px 8px 8px', display: 'flex', flexDirection: 'column', gap: '0' }}>
              {/* Column headers */}
              <div style={{ display: 'grid', gridTemplateColumns: '14px 1fr 1fr 22px 22px', gap: '4px', padding: '2px 4px 4px', alignItems: 'center' }}>
                <span />
                <span style={colHeaderStyle}>Label</span>
                <span style={colHeaderStyle}>Value <span style={{ opacity: 0.55, fontSize: '8.5px' }}>(blank = AUTO)</span></span>
                <span />
                <span />
              </div>

              {config.provenance_fields.map((field, idx) => (
                <div
                  key={idx}
                  draggable
                  onDragStart={() => setDragFieldIdx(idx)}
                  onDragOver={(e) => { e.preventDefault(); }}
                  onDrop={() => { if (dragFieldIdx !== null) { moveField(dragFieldIdx, idx); setDragFieldIdx(null); } }}
                  onDragEnd={() => setDragFieldIdx(null)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '14px 1fr 1fr 22px 22px',
                    gap: '4px',
                    alignItems: 'center',
                    padding: '3px 4px',
                    borderRadius: 'var(--radius-xs)',
                    background: dragFieldIdx === idx ? 'var(--surface-alt)' : 'transparent',
                    opacity: field.visible ? 1 : 0.45,
                    transition: 'opacity 0.15s',
                    marginBottom: '2px',
                  }}
                >
                  {/* Drag Handle */}
                  <span style={{ color: 'var(--faint)', cursor: 'grab', display: 'flex', alignItems: 'center' }}>
                    <GripVertical size={11} />
                  </span>

                  {/* Label */}
                  <InlineInput
                    value={field.label}
                    placeholder="Label..."
                    onChange={(v) => patchField(idx, { label: v })}
                  />

                  {/* Value override */}
                  <InlineInput
                    value={field.value ?? ''}
                    placeholder="AUTO"
                    onChange={(v) => patchField(idx, { value: v === '' ? null : v })}
                    monospace
                  />

                  {/* Eye toggle */}
                  <button
                    type="button"
                    onClick={() => patchField(idx, { visible: !field.visible })}
                    title={field.visible ? 'Hide this field' : 'Show this field'}
                    style={iconBtnStyle}
                  >
                    {field.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>

                  {/* Delete */}
                  <button
                    type="button"
                    onClick={() => removeField(idx)}
                    title="Remove field"
                    style={{ ...iconBtnStyle, color: 'var(--faint)' }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}

              <button
                type="button"
                onClick={addField}
                style={addBtnStyle}
              >
                <Plus size={11} />
                Add Custom Field
              </button>
            </div>
          )}

          {/* ── Section: Sign-off Grid ───────────────────────────────────────── */}
          <SectionHeader
            icon={<PenLine size={13} />}
            title="Sign-off Boxes"
            open={sections.signoff}
            onToggle={() => toggleSection('signoff')}
            badge={`${config.signoff_boxes.filter((b) => b.visible).length} visible`}
          />
          {sections.signoff && (
            <div style={{ padding: '4px 8px 8px', display: 'flex', flexDirection: 'column', gap: '0' }}>
              {config.signoff_boxes.map((box, idx) => (
                <div
                  key={idx}
                  draggable
                  onDragStart={() => setDragSignoffIdx(idx)}
                  onDragOver={(e) => { e.preventDefault(); }}
                  onDrop={() => { if (dragSignoffIdx !== null) { moveSignoff(dragSignoffIdx, idx); setDragSignoffIdx(null); } }}
                  onDragEnd={() => setDragSignoffIdx(null)}
                  style={{
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '8px',
                    marginBottom: '6px',
                    background: dragSignoffIdx === idx ? 'var(--surface-alt)' : 'var(--canvas)',
                    opacity: box.visible ? 1 : 0.45,
                    transition: 'opacity 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                    <span style={{ color: 'var(--faint)', cursor: 'grab' }}>
                      <GripVertical size={11} />
                    </span>
                    <span style={{ flex: 1, fontSize: '10px', fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Box {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => patchSignoff(idx, { visible: !box.visible })}
                      title={box.visible ? 'Hide box' : 'Show box'}
                      style={iconBtnStyle}
                    >
                      {box.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSignoff(idx)}
                      title="Remove box"
                      style={{ ...iconBtnStyle, color: 'var(--faint)' }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--primary)')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--faint)')}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                    <div>
                      <label style={labelStyle}>Role Label</label>
                      <InlineInput
                        value={box.role_label}
                        placeholder="Role title..."
                        onChange={(v) => patchSignoff(idx, { role_label: v })}
                      />
                    </div>
                    <div>
                      <label style={labelStyle}>Name <span style={{ opacity: 0.55 }}>(blank = authorized_by)</span></label>
                      <InlineInput
                        value={box.name ?? ''}
                        placeholder="AUTO"
                        onChange={(v) => patchSignoff(idx, { name: v === '' ? null : v })}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '12px', paddingTop: '2px' }}>
                      <Toggle
                        checked={box.include_signature_line}
                        onChange={(v) => patchSignoff(idx, { include_signature_line: v })}
                        label="Signature line"
                      />
                      <Toggle
                        checked={box.include_date}
                        onChange={(v) => patchSignoff(idx, { include_date: v })}
                        label="Date field"
                      />
                    </div>
                  </div>
                </div>
              ))}

              {config.signoff_boxes.length < 5 && (
                <button
                  type="button"
                  onClick={addSignoff}
                  style={addBtnStyle}
                >
                  <Plus size={11} />
                  Add Sign-off Box
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

// ─── Style constants ──────────────────────────────────────────────────────────
const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '9.5px',
  fontWeight: 600,
  color: 'var(--muted)',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  marginBottom: '3px',
};

const sectionLabelStyle: React.CSSProperties = {
  fontSize: '11px',
  color: 'var(--ink)',
  fontWeight: 500,
};

const colHeaderStyle: React.CSSProperties = {
  fontSize: '9px',
  fontWeight: 700,
  color: 'var(--muted)',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
};

const iconBtnStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  padding: '3px',
  borderRadius: 'var(--radius-xs)',
  color: 'var(--muted)',
  width: '22px',
  height: '22px',
};

const addBtnStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '4px',
  fontSize: '10.5px',
  fontWeight: 600,
  color: 'var(--muted)',
  background: 'transparent',
  border: '1px dashed var(--neutral-1)',
  borderRadius: 'var(--radius-sm)',
  padding: '5px 10px',
  cursor: 'pointer',
  width: '100%',
  justifyContent: 'center',
  marginTop: '4px',
  transition: 'border-color 0.15s, color 0.15s',
};
