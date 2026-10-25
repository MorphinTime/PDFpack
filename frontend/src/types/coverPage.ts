/**
 * Cover Page Customization Types
 * Mirrors pdfpack_common/models.py CoverPage* Pydantic models.
 * null value = AUTO (use backend-computed default).
 */

export interface CoverPageFieldConfig {
  label: string;
  value: string | null; // null = AUTO-compute from context
  visible: boolean;
  font_size?: number;
}

export interface CoverPageSignoffConfig {
  role_label: string;
  name: string | null; // null = AUTO (authorized_by user)
  visible: boolean;
  include_signature_line: boolean;
  include_date: boolean;
}

export interface CoverPageHeaderConfig {
  title: string;
  subtitle: string;
  title_font_size?: number;
  subtitle_font_size?: number;
}

export type AuditTableSortBy = 'idx' | 'doc_type' | 'document_name' | 'slices';
export type AuditTableSortOrder = 'asc' | 'desc';
export type AuditTableRowMode = 'by_document' | 'by_slice';

export const COMMON_DOCUMENT_TYPES = [
  'P&ID',
  'Engineering Drawing',
  'Electrical Schematic',
  'Datasheet',
  'Procedure / SOP',
  'Specification',
  'Safety / LOTO',
  'Inspection Report',
  'Technical Document',
] as const;

export function inferDocumentType(filename: string): string {
  const fn = (filename || '').toLowerCase();
  if (fn.includes('pid') || fn.includes('p&id')) return 'P&ID';
  if (fn.includes('dwg') || fn.includes('drawing') || fn.includes('cad')) return 'Engineering Drawing';
  if (fn.includes('elec') || fn.includes('wiring') || fn.includes('schematic')) return 'Electrical Schematic';
  if (fn.includes('data') || fn.includes('datasheet')) return 'Datasheet';
  if (fn.includes('spec') || fn.includes('specification')) return 'Specification';
  if (fn.includes('sop') || fn.includes('procedure') || fn.includes('manual')) return 'Procedure / SOP';
  if (fn.includes('loto') || fn.includes('safety') || fn.includes('isolation')) return 'Safety / LOTO';
  if (fn.includes('report') || fn.includes('inspection')) return 'Inspection Report';
  return 'Technical Document';
}

export interface CoverPageConfig {
  enabled: boolean;
  header: CoverPageHeaderConfig;
  provenance_fields: CoverPageFieldConfig[];
  signoff_boxes: CoverPageSignoffConfig[];
  show_status_banner: boolean;
  show_audit_table: boolean;
  show_signoff_grid: boolean;
  frame_color?: [number, number, number] | null; // RGB 0.0–1.0
  margin?: number;
  audit_table_sort_by?: AuditTableSortBy;
  audit_table_sort_order?: AuditTableSortOrder;
  audit_table_row_mode?: AuditTableRowMode;
}

// Default config — mirrors current backend values
export const DEFAULT_COVER_PAGE_CONFIG: CoverPageConfig = {
  enabled: true,
  header: {
    title: 'PDFPACK INDUSTRIAL PROVENANCE & SAFETY AUDIT MANIFEST',
    subtitle: 'Deterministic Air-Gapped Work-Pack Export Certificate',
    title_font_size: 13.0,
    subtitle_font_size: 9.0,
  },
  provenance_fields: [
    { label: 'Work-Pack Identifier:', value: null, visible: true },
    { label: 'Generation Timestamp:', value: null, visible: true },
    { label: 'Master Source File:', value: null, visible: true },
    { label: 'Constituent Sheets Exported:', value: null, visible: true },
    { label: 'Authorized Reviewer:', value: null, visible: true },
  ],
  signoff_boxes: [
    { role_label: 'Prepared By', name: null, visible: true, include_signature_line: true, include_date: true },
    { role_label: 'Technical Reviewer (PE)', name: null, visible: true, include_signature_line: true, include_date: true },
    { role_label: 'Safety / LOTO Officer', name: null, visible: true, include_signature_line: true, include_date: true },
  ],
  show_status_banner: true,
  show_audit_table: true,
  show_signoff_grid: true,
  frame_color: null,
  margin: 36.0,
  audit_table_sort_by: 'idx',
  audit_table_sort_order: 'asc',
  audit_table_row_mode: 'by_document',
};
