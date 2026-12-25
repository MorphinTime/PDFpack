/**
 * PDFpack Cover Page Template Storage & Management Service
 * Provides robust client-side persistence, validation, import/export,
 * cloning, and CRUD operations for Cover Page templates.
 */

import {
  CoverPageConfig,
  CoverPageTemplate,
  BUILTIN_PRESET_TEMPLATES,
  DEFAULT_COVER_PAGE_CONFIG,
} from '../types';

export const TEMPLATES_STORAGE_KEY = 'pdfpack_custom_cover_templates_v2';
export const TEMPLATES_CHANGED_EVENT = 'pdfpack_cover_page_templates_changed';

/**
 * Dispatches a custom event to keep all listening UI components in sync.
 */
function notifyTemplatesChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TEMPLATES_CHANGED_EVENT));
  }
}

/**
 * Loads custom templates from persistent local storage safely.
 */
export function getCustomTemplates(): CoverPageTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (t) => t && typeof t.id === 'string' && typeof t.name === 'string' && t.config
      );
    }
  } catch (err) {
    console.error('Failed to read custom cover page templates from localStorage:', err);
  }
  return [];
}

/**
 * Persists custom templates to local storage.
 */
export function saveCustomTemplates(templates: CoverPageTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
    notifyTemplatesChanged();
  } catch (err) {
    console.error('Failed to save custom cover page templates to localStorage:', err);
  }
}

/**
 * Retrieves all templates: Custom templates followed by Factory Presets.
 */
export function getAllTemplates(): CoverPageTemplate[] {
  const custom = getCustomTemplates();
  return [...custom, ...BUILTIN_PRESET_TEMPLATES];
}

/**
 * Finds a template by its unique ID.
 */
export function getTemplateById(id: string): CoverPageTemplate | undefined {
  return getAllTemplates().find((t) => t.id === id);
}

/**
 * Creates and saves a new custom template from the current cover page configuration.
 */
export function createCustomTemplate(params: {
  name: string;
  description?: string;
  badge?: string;
  config: CoverPageConfig;
}): CoverPageTemplate {
  const now = new Date().toISOString();
  const id = `custom-tmpl-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  // Deep clone configuration to avoid unintended mutation
  const cleanConfig: Partial<CoverPageConfig> = JSON.parse(JSON.stringify(params.config));

  const newTemplate: CoverPageTemplate = {
    id,
    name: params.name.trim() || 'Untitled Custom Template',
    description: (params.description || '').trim() || 'Custom engineered cover page layout.',
    badge: (params.badge || '').trim() || 'Custom',
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
    config: cleanConfig,
  };

  const existing = getCustomTemplates();
  const updated = [newTemplate, ...existing];
  saveCustomTemplates(updated);
  return newTemplate;
}

/**
 * Updates an existing custom template's metadata (rename, description, badge).
 */
export function renameCustomTemplate(
  id: string,
  updates: { name: string; description?: string; badge?: string }
): boolean {
  const existing = getCustomTemplates();
  const idx = existing.findIndex((t) => t.id === id);
  if (idx === -1) return false;

  const target = existing[idx];
  existing[idx] = {
    ...target,
    name: updates.name.trim() || target.name,
    description: updates.description !== undefined ? updates.description.trim() : target.description,
    badge: updates.badge !== undefined ? updates.badge.trim() : target.badge,
    updatedAt: new Date().toISOString(),
  };

  saveCustomTemplates(existing);
  return true;
}

/**
 * Overwrites an existing custom template's layout configuration with a new snapshot.
 */
export function updateCustomTemplateConfig(id: string, config: CoverPageConfig): boolean {
  const existing = getCustomTemplates();
  const idx = existing.findIndex((t) => t.id === id);
  if (idx === -1) return false;

  const cleanConfig: Partial<CoverPageConfig> = JSON.parse(JSON.stringify(config));

  existing[idx] = {
    ...existing[idx],
    config: cleanConfig,
    updatedAt: new Date().toISOString(),
  };

  saveCustomTemplates(existing);
  return true;
}

/**
 * Duplicates any template (Preset or Custom) into a new custom template.
 */
export function duplicateTemplate(source: CoverPageTemplate): CoverPageTemplate {
  const now = new Date().toISOString();
  const id = `custom-tmpl-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const cleanConfig: Partial<CoverPageConfig> = JSON.parse(JSON.stringify(source.config));

  const cloned: CoverPageTemplate = {
    id,
    name: `${source.name} (Copy)`,
    description: source.description,
    badge: source.isBuiltIn ? `${source.badge} Copy` : source.badge,
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
    config: cleanConfig,
  };

  const existing = getCustomTemplates();
  saveCustomTemplates([cloned, ...existing]);
  return cloned;
}

/**
 * Deletes a custom template by ID. Built-in presets are protected and cannot be deleted.
 */
export function deleteCustomTemplate(id: string): boolean {
  const existing = getCustomTemplates();
  const filtered = existing.filter((t) => t.id !== id);
  if (filtered.length === existing.length) return false;

  saveCustomTemplates(filtered);
  return true;
}

/**
 * Restores a previously deleted custom template back into storage (used for undo).
 */
export function restoreCustomTemplate(template: CoverPageTemplate, index?: number): boolean {
  if (template.isBuiltIn) return false;
  const existing = getCustomTemplates();
  if (existing.some((t) => t.id === template.id)) return false;

  const insertAt =
    typeof index === 'number' && index >= 0 && index <= existing.length ? index : 0;
  const next = [...existing];
  next.splice(insertAt, 0, template);
  saveCustomTemplates(next);
  return true;
}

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
