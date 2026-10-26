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

export interface CoverPageCustomRowConfig {
  id: string;
  doc_type: string;
  document_name: string;
  pages: string;
  visible: boolean;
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
  custom_audit_rows?: CoverPageCustomRowConfig[];
}

// Default config — mirrors current backend values
export const DEFAULT_COVER_PAGE_CONFIG: CoverPageConfig = {
  enabled: true,
  header: {
    title: 'Enter Cover Page Title Here',
    subtitle: 'Enter Cover Page Subtitle Here',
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
  custom_audit_rows: [],
};

export interface CoverPageTemplate {
  id: string;
  name: string;
  description: string;
  badge: string;
  isBuiltIn: boolean;
  createdAt: string;
  updatedAt: string;
  config: Partial<CoverPageConfig>;
}

export const BUILTIN_PRESET_TEMPLATES: CoverPageTemplate[] = [
  {
    id: 'preset-industrial-standard',
    name: 'Industrial Standard',
    badge: 'Standard',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    description: 'Standard air-gapped industrial export certificate with full audit trail and 3-tier PE sign-off.',
    config: {
      ...DEFAULT_COVER_PAGE_CONFIG,
      header: {
        title: 'Enter Cover Page Title Here',
        subtitle: 'Enter Cover Page Subtitle Here',
        title_font_size: 13.0,
        subtitle_font_size: 9.0,
      },
      show_status_banner: true,
      show_audit_table: true,
      show_signoff_grid: true,
      audit_table_row_mode: 'by_document',
      audit_table_sort_by: 'idx',
      audit_table_sort_order: 'asc',
      frame_color: null,
    },
  },
  {
    id: 'preset-strict-qa-safety',
    name: 'Strict QA & Safety',
    badge: 'High Security',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    description: 'Enhanced for hazardous environments, featuring rigorous LOTO sign-offs and explicit inspection rows.',
    config: {
      ...DEFAULT_COVER_PAGE_CONFIG,
      header: {
        title: 'SAFETY & CRITICAL ISOLATION WORK PACK MANIFEST',
        subtitle: 'Lossless Engineering Extraction · Verified Against Master Technical Vault',
        title_font_size: 13.5,
        subtitle_font_size: 9.0,
      },
      signoff_boxes: [
        { role_label: 'Safety / LOTO Officer', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Lead Process Engineer', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Field QA Inspector', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Operations Supervisor', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
      show_status_banner: true,
      show_audit_table: true,
      show_signoff_grid: true,
      audit_table_row_mode: 'by_slice',
      audit_table_sort_by: 'doc_type',
      audit_table_sort_order: 'asc',
      frame_color: [0.12, 0.2, 0.35],
    },
  },
  {
    id: 'preset-executive-dossier',
    name: 'Executive Engineering Dossier',
    badge: 'Executive',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    description: 'Clean high-level presentation for executive stakeholders, highlighting master sources and PE authorization.',
    config: {
      ...DEFAULT_COVER_PAGE_CONFIG,
      header: {
        title: 'ENGINEERING WORK-PACK DOSSIER CERTIFICATE',
        subtitle: 'Compiled Technical Documentation & Verified Slices',
        title_font_size: 14.0,
        subtitle_font_size: 9.5,
      },
      provenance_fields: [
        { label: 'Work-Pack Identifier:', value: null, visible: true },
        { label: 'Generation Timestamp:', value: null, visible: true },
        { label: 'Authorized Reviewer:', value: null, visible: true },
        { label: 'Master Source Files:', value: null, visible: true },
        { label: 'Total Constituent Sheets:', value: null, visible: true },
      ],
      signoff_boxes: [
        { role_label: 'Project Director', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Chief Technical Engineer (PE)', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
      show_status_banner: true,
      show_audit_table: true,
      show_signoff_grid: true,
      audit_table_row_mode: 'by_document',
      audit_table_sort_by: 'document_name',
      audit_table_sort_order: 'asc',
      frame_color: [0.15, 0.23, 0.36],
    },
  },
  {
    id: 'preset-minimalist-airgap-slip',
    name: 'Minimalist Air-Gap Slip',
    badge: 'Minimal',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    description: 'Compact and ink-efficient cover slip focusing strictly on source traceability without signature boxes.',
    config: {
      ...DEFAULT_COVER_PAGE_CONFIG,
      header: {
        title: 'TECHNICAL DOSSIER TRANSMITTAL SLIP',
        subtitle: 'Air-Gapped Page Extraction Log',
        title_font_size: 12.0,
        subtitle_font_size: 8.5,
      },
      show_status_banner: false,
      show_signoff_grid: false,
      show_audit_table: true,
      audit_table_row_mode: 'by_slice',
      audit_table_sort_by: 'idx',
      audit_table_sort_order: 'asc',
      frame_color: [0.3, 0.35, 0.45],
    },
  },
  {
    id: 'preset-field-commissioning-pack',
    name: 'Field Commissioning Pack',
    badge: 'Field Ops',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    description: 'Tailored for field turnarounds, commissioning runs, and subcontractor punch-list verifications.',
    config: {
      ...DEFAULT_COVER_PAGE_CONFIG,
      header: {
        title: 'FACILITY COMMISSIONING & STARTUP WORK PACK',
        subtitle: 'Field-Verified Technical Documentation & Punch-List Slices',
        title_font_size: 13.5,
        subtitle_font_size: 9.0,
      },
      provenance_fields: [
        { label: 'Work-Pack Identifier:', value: null, visible: true },
        { label: 'Facility Unit / Tag:', value: null, visible: true },
        { label: 'Commissioning Stage:', value: 'Cold Loop / Dry Run', visible: true },
        { label: 'Constituent Sheets Exported:', value: null, visible: true },
        { label: 'Lead Commissioning Engineer:', value: null, visible: true },
      ],
      signoff_boxes: [
        { role_label: 'Lead Commissioning Eng', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Electrical / I&C Lead', name: null, visible: true, include_signature_line: true, include_date: true },
        { role_label: 'Subcontractor Rep', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
      show_status_banner: true,
      show_audit_table: true,
      show_signoff_grid: true,
      audit_table_row_mode: 'by_slice',
      audit_table_sort_by: 'doc_type',
      audit_table_sort_order: 'asc',
      frame_color: [0.05, 0.4, 0.55],
    },
  },
];

