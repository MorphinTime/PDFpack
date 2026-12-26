import { SEARCH_MODES } from './searchGuide';

export type TutorialStepId =
  | 'overview'
  | 'vault'
  | 'search'
  | 'tiers'
  | 'workpack'
  | 'export';

export interface TutorialStepMeta {
  id: TutorialStepId;
  shortTitle: string;
  title: string;
  summary: string;
}

export const TUTORIAL_STORAGE_KEY = 'pdfpack_tutorial_dismissed';

export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  {
    id: 'overview',
    shortTitle: 'Overview',
    title: 'How PDFpack works',
    summary:
      'PDFpack searches engineering drawings and scanned PDFs on your machine, marks each match with its exact page coordinates, and exports selected pages as WorkPacks.',
  },
  {
    id: 'vault',
    shortTitle: 'Upload & vault',
    title: 'Add and open PDFs',
    summary:
      'Store drawings in your local vault, check Page 1 orientation before OCR, and switch between files without losing your place.',
  },
  {
    id: 'search',
    shortTitle: 'Search modes',
    title: `${SEARCH_MODES.length} ways to search`,
    summary:
      'Pick a mode based on what you know. Search ignores case and checks OCR lookalikes by default, or change options from the ? button in the search bar.',
  },
  {
    id: 'tiers',
    shortTitle: 'Match tiers',
    title: 'Read match confidence',
    summary:
      'Every result is labeled by how it matched. Exact text and OCR hits stay separate from near-matches and fuzzy guesses.',
  },
  {
    id: 'workpack',
    shortTitle: 'WorkPack',
    title: 'Build WorkPacks and cover pages',
    summary:
      'Pick pages from one or more PDFs, reorder them, and customize the cover page before exporting.',
  },
  {
    id: 'export',
    shortTitle: 'Export & keys',
    title: 'Verify, export, and move faster',
    summary:
      'Exports slice original PDF bytes without re-encoding and check SHA-256 hashes before and after slicing.',
  },
];

export interface SearchExample {
  mode: string;
  query: string;
  description: string;
}

export const SEARCH_EXAMPLES: SearchExample[] = SEARCH_MODES.map((m) => ({
  mode: m.badge,
  query: m.example,
  description: m.whenToUse,
}));

export interface TierLegendItem {
  tier: number;
  label: string;
  colorVar: string;
  glowVar: string;
  description: string;
}

export const MATCH_TIERS: TierLegendItem[] = [
  {
    tier: 1,
    label: 'Exact native',
    colorVar: 'var(--tier-1-native)',
    glowVar: 'var(--tier-1-glow)',
    description: 'Exact match found in digital vector text.',
  },
  {
    tier: 2,
    label: 'Exact OCR',
    colorVar: 'var(--tier-2-ocr)',
    glowVar: 'var(--tier-2-glow)',
    description: 'Exact match read from a scanned drawing by local OCR.',
  },
  {
    tier: 3,
    label: 'Normalized',
    colorVar: 'var(--tier-3-norm)',
    glowVar: 'var(--tier-3-glow)',
    description: 'Matched after ignoring case, spacing, or delimiter differences.',
  },
  {
    tier: 4,
    label: 'OCR lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    description: 'Swapped similar characters such as O/0, I/1/L, S/5, or B/8.',
  },
  {
    tier: 5,
    label: 'Fuzzy match',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    description: 'Within one character edit on noisy or low-quality scans.',
  },
];

export interface ShortcutItem {
  keys: string[];
  action: string;
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  { keys: ['J', 'K'], action: 'Jump to next or previous match' },
  { keys: ['Space'], action: 'Add or remove the current page in your WorkPack' },
  { keys: ['H'], action: 'Show or hide match highlight boxes' },
  { keys: ['E'], action: 'Export the current WorkPack' },
  { keys: ['V'], action: 'Open or close the Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close the active modal or clear search' },
];
