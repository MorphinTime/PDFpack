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
}

// Default config — exactly mirrors current hardcoded backend values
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
    { label: 'Source SHA-256 Digest:', value: null, visible: true },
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
};
