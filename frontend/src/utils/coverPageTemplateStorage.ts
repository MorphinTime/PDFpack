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
