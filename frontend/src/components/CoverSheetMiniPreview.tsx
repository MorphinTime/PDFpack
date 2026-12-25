'use client';

import React from 'react';
import {
  CoverPageConfig,
  CoverPageTemplate,
  DEFAULT_COVER_PAGE_CONFIG,
} from '../types';

const KNOWN_FRAME_COLORS: Array<{ name: string; rgb: [number, number, number] | null; hex: string }> = [
  { name: 'Navy Steel', rgb: null, hex: '#263B5C' },
  { name: 'Dark Slate', rgb: [0.12, 0.16, 0.24], hex: '#1E293B' },
  { name: 'Obsidian Black', rgb: [0.08, 0.08, 0.1], hex: '#14141A' },
  { name: 'Industrial Red', rgb: [0.8, 0.15, 0.15], hex: '#DC2626' },
  { name: 'Ocean Cyan', rgb: [0.05, 0.4, 0.55], hex: '#0891B2' },
  { name: 'Forest Emerald', rgb: [0.05, 0.45, 0.25], hex: '#059669' },
  { name: 'Steel Blue', rgb: [0.12, 0.2, 0.35], hex: '#1F3359' },
  { name: 'Dossier Slate', rgb: [0.15, 0.23, 0.36], hex: '#263B5C' },
  { name: 'Air-Gap Gray', rgb: [0.3, 0.35, 0.45], hex: '#4D5973' },
];

export function resolveFrameColorHex(rgb?: [number, number, number] | null): string {
  if (!rgb) return '#263B5C';
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`.toUpperCase();
}

export function resolveFrameColorName(rgb?: [number, number, number] | null): string {
  if (!rgb) return 'Navy Steel';
  const match = KNOWN_FRAME_COLORS.find(
    (c) =>
      c.rgb &&
      Math.abs(c.rgb[0] - rgb[0]) < 0.02 &&
      Math.abs(c.rgb[1] - rgb[1]) < 0.02 &&
      Math.abs(c.rgb[2] - rgb[2]) < 0.02
  );
  if (match) return match.name;
  return resolveFrameColorHex(rgb);
}

const SORT_LABELS: Record<string, string> = {
  idx: 'Original order',
  doc_type: 'Document type',
  document_name: 'File name',
  slices: 'Sheet count',
};

export interface TemplateSummary {
  merged: CoverPageConfig;
  rowModeLabel: string;
  isBySlice: boolean;
  sortLabel: string;
  sortOrder: 'asc' | 'desc';
  hasBanner: boolean;
  hasAuditTable: boolean;
  hasSignoffGrid: boolean;
  visibleSignoffs: number;
  signoffRoles: string[];
  visibleFieldsCount: number;
  frameHex: string;
  frameName: string;
  marginPt: number;
}

export function summarizeTemplate(template: CoverPageTemplate): TemplateSummary {
  const merged: CoverPageConfig = {
    ...DEFAULT_COVER_PAGE_CONFIG,
    ...template.config,
    header: {
      ...DEFAULT_COVER_PAGE_CONFIG.header,
      ...(template.config?.header ?? {}),
    },
    provenance_fields:
      template.config?.provenance_fields ?? DEFAULT_COVER_PAGE_CONFIG.provenance_fields,
    signoff_boxes:
      template.config?.signoff_boxes ?? DEFAULT_COVER_PAGE_CONFIG.signoff_boxes,
  };

  const isBySlice = merged.audit_table_row_mode === 'by_slice';
  const visibleSignoffBoxes = merged.signoff_boxes.filter((b) => b.visible);
  const visibleFields = merged.provenance_fields.filter((f) => f.visible);
  const sortByKey = merged.audit_table_sort_by || 'idx';

  return {
    merged,
    rowModeLabel: isBySlice ? 'By slice' : 'By document',
    isBySlice,
    sortLabel: SORT_LABELS[sortByKey] ?? 'Original order',
    sortOrder: merged.audit_table_sort_order === 'desc' ? 'desc' : 'asc',
    hasBanner: merged.show_status_banner !== false,
    hasAuditTable: merged.show_audit_table !== false,
    hasSignoffGrid: merged.show_signoff_grid !== false,
    visibleSignoffs: visibleSignoffBoxes.length,
    signoffRoles: visibleSignoffBoxes.map((b) => b.role_label),
    visibleFieldsCount: visibleFields.length,
    frameHex: resolveFrameColorHex(merged.frame_color),
    frameName: resolveFrameColorName(merged.frame_color),
    marginPt: Math.round(merged.margin ?? 36),
  };
}

export function isConfigMatchingTemplate(
  currentConfig: CoverPageConfig,
  template: CoverPageTemplate
): boolean {
  const { enabled: _currEnabled, ...currRest } = currentConfig;
  void _currEnabled;
  const merged = { ...DEFAULT_COVER_PAGE_CONFIG, ...template.config };
  const { enabled: _tmplEnabled, ...tmplRest } = merged;
  void _tmplEnabled;
  return JSON.stringify(tmplRest) === JSON.stringify(currRest);
}

interface CoverSheetMiniPreviewProps {
  template: CoverPageTemplate;
  size: 'xs' | 'sm' | 'lg';
  className?: string;
}

/**
 * Deterministic miniature schematic of a cover-page layout.
 * Mirrors the template's real frame color, banner, provenance lines,
 * audit table density (by document vs by slice), and sign-off boxes.
 */
export const CoverSheetMiniPreview: React.FC<CoverSheetMiniPreviewProps> = ({
  template,
  size,
  className,
}) => {
  const summary = summarizeTemplate(template);
  const { merged, frameHex, hasBanner, hasAuditTable, hasSignoffGrid, isBySlice } = summary;
  const signoffBoxes = merged.signoff_boxes.filter((b) => b.visible).slice(0, 5);
  const provFields = merged.provenance_fields.filter((f) => f.visible).slice(0, 5);
  const signoffCount = Math.max(1, signoffBoxes.length);

  if (size === 'lg') {
    const sampleRows = isBySlice ? [1, 2, 3, 4] : [1, 2, 3];
    return (
      <div
        className={['cp-mini-sheet', 'cp-mini-sheet--lg', className].filter(Boolean).join(' ')}
        style={{ '--sheet-accent': frameHex } as React.CSSProperties}
        aria-hidden="true"
      >
        <div className="cp-mini-sheet-frame">
          {/* Header block */}
          <div className="cp-mini-lg-head">
            <div className="cp-mini-lg-bar" />
            <div className="cp-mini-lg-title">
              {merged.header.title || 'Untitled Cover Page'}
            </div>
            <div className="cp-mini-lg-subtitle">
              {merged.header.subtitle || 'Cover page subtitle'}
            </div>
          </div>

          {/* Optional status banner */}
          {hasBanner && (
            <div className="cp-mini-lg-banner">
              <span className="cp-mini-lg-banner-dot" />
              <span>VERIFIED EXPORT</span>
            </div>
          )}

          {/* Provenance lines */}
          <div className="cp-mini-lg-fields">
            {provFields.length > 0 ? (
              provFields.map((field, i) => (
                <div key={`${field.label}-${i}`} className="cp-mini-lg-field-row">
                  <span className="cp-mini-lg-field-lbl">{field.label.replace(/:$/, '')}</span>
                  <span className="cp-mini-lg-field-val" />
                </div>
              ))
            ) : (
              <div className="cp-mini-lg-muted">No header fields</div>
            )}
          </div>

          {/* Audit table */}
          {hasAuditTable && (
            <div className="cp-mini-lg-table">
              <div className="cp-mini-lg-table-head">
                <span>{isBySlice ? 'Slice' : 'Document'}</span>
                <span>Pages</span>
              </div>
              {sampleRows.map((row) => (
                <div key={row} className="cp-mini-lg-table-row">
                  <span className="cp-mini-lg-row-line" style={{ width: `${56 + ((row * 13) % 28)}%` }} />
                  <span className="cp-mini-lg-row-pill" />
                </div>
              ))}
            </div>
          )}

          {/* Sign-off boxes */}
          {hasSignoffGrid && signoffBoxes.length > 0 && (
            <div
              className="cp-mini-lg-signoffs"
              style={{
                gridTemplateColumns: `repeat(${Math.min(signoffCount, 3)}, minmax(0, 1fr))`,
              }}
            >
              {signoffBoxes.slice(0, 4).map((box, i) => (
                <div key={`${box.role_label}-${i}`} className="cp-mini-lg-signoff-box">
                  <span className="cp-mini-lg-signoff-role">{box.role_label}</span>
                  <span className="cp-mini-lg-signoff-sig" />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 'xs' (dropdown) and 'sm' (gallery card) crisp proportional wireframes
  const rowBars = isBySlice ? [82, 68, 76, 58] : [86, 64, 72];
  const visibleSignoffTicks = Math.min(Math.max(signoffBoxes.length, 0), 4);

  return (
    <div
      className={['cp-mini-sheet', `cp-mini-sheet--${size}`, className].filter(Boolean).join(' ')}
      style={{ '--sheet-accent': frameHex } as React.CSSProperties}
      aria-hidden="true"
    >
      <div className="cp-mini-sheet-frame">
        {/* Top accent bar */}
        <div className="cp-mini-wf-header">
          <span className="cp-mini-wf-accent-line" />
          <span className="cp-mini-wf-sub-line" />
        </div>

        {/* Status banner strip */}
        {hasBanner && <span className="cp-mini-wf-banner" />}

        {/* Provenance skeleton lines */}
        <div className="cp-mini-wf-meta">
          <span className="cp-mini-wf-line" style={{ width: '78%' }} />
          <span className="cp-mini-wf-line" style={{ width: '58%' }} />
        </div>

        {/* Audit table block */}
        {hasAuditTable ? (
          <div className="cp-mini-wf-table">
            <span className="cp-mini-wf-table-head" />
            {rowBars.slice(0, size === 'xs' ? 3 : 4).map((w, idx) => (
              <span key={idx} className="cp-mini-wf-table-row" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : (
          <div className="cp-mini-wf-spacer" />
        )}

        {/* Sign-off boxes strip */}
        {hasSignoffGrid && visibleSignoffTicks > 0 && (
          <div
            className="cp-mini-wf-signoffs"
            style={{ gridTemplateColumns: `repeat(${visibleSignoffTicks}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: visibleSignoffTicks }).map((_, idx) => (
              <span key={idx} className="cp-mini-wf-signoff-cell" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
