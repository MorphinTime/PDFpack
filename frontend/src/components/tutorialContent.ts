import { SEARCH_MODES, type SearchModeId } from './searchGuide';
export {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_VERSION,
} from '../lib/tutorialStorage';

export type TutorialStepId =
  | 'upload'
  | 'index'
  | 'search'
  | 'verify'
  | 'workpack'
  | 'export';

export interface TutorialStepMeta {
  id: TutorialStepId;
  shortTitle: string;
  outcome: string;
  title: string;
  summary: string;
}

/**
 * Connected 6-step user journey.
 * Index 2 ("search") is preserved so header, matches, and zero-result links
 * continue to open straight to the search guide.
 */
export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  {
    id: 'upload',
    shortTitle: 'Upload PDF',
    outcome: 'Done when your file appears in Vault.',
    title: 'Upload a PDF',
    summary:
      'Click Upload PDF on the left of the top bar and pick a file. Files are stored on this PDFpack server in Vault (your list of saved PDFs). If Vault is collapsed, click the vertical Vault strip on the left edge (tooltip: Expand Vault panel).',
  },
  {
    id: 'index',
    shortTitle: 'Index',
    outcome: 'Done when the search box says Search active PDF.',
    title: 'Confirm & index',
    summary:
      'In Check page orientation, rotate page 1 upright if needed, then click Confirm & index. The server runs OCR (reading text from scanned images) and indexes digital text so you can search.',
  },
  {
    id: 'search',
    shortTitle: 'Search',
    outcome: 'Done when Matches shows hits with page numbers.',
    title: 'Search the PDF',
    summary:
      'Type a tag, word, or phrase in the top search box and press Enter. If Matches is collapsed, click the vertical Matches strip on the right edge (tooltip: Expand Matches panel).',
  },
  {
    id: 'verify',
    shortTitle: 'Check',
    outcome: 'Done when the page jumps to the boxed text.',
    title: 'Check a match',
    summary:
      'Click any card in Matches. Read the boxed text on the page and check its source before using it.',
  },
  {
    id: 'workpack',
    shortTitle: 'Select pages',
    outcome: 'Done when the page is checked and the WorkPack count rises.',
    title: 'Pick pages for your WorkPack',
    summary:
      'Check the pages you want in Pages on the left. If Pages is collapsed, click the vertical Pages strip on the left edge (tooltip: Expand Pages rail). WorkPack is the combined PDF you export.',
  },
  {
    id: 'export',
    shortTitle: 'Export',
    outcome: 'Done when Download PDF finishes in WorkPack ready.',
    title: 'Export and download',
    summary:
      'Open WorkPack on the right (if collapsed, click the vertical WorkPack strip, tooltip: Expand WorkPack). Click Export WorkPack, then Download PDF. The server builds one PDF from your original pages.',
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

export interface SearchRowCopy {
  goal: string;
  finds: string;
  rule: string;
}

export const SEARCH_MODE_ROWS: Record<SearchModeId, SearchRowCopy> = {
  word: {
    goal: 'Word or symbol',
    finds: 'SUCTION, BYPASS, FLANGED',
    rule: 'Matches whole words and keeps symbols.',
  },
  tag: {
    goal: 'Equipment tag',
    finds: 'PT-001A, PT 001A, PT_001A',
    rule: 'Ignores separator differences and skips sub-tags like PT-001AB.',
  },
  phrase: {
    goal: 'Exact phrase',
    finds: 'FEEDWATER CONTROL',
    rule: 'Matches words next to each other, including line breaks.',
  },
  spec_range: {
    goal: 'Range or unit',
    finds: '>=20 BAR, 10..30, 25 BAR ±5%',
    rule: 'Converts compatible units before comparing.',
  },
  wildcard: {
    goal: 'Partial code',
    finds: 'PT-001A, PT-001AB',
    rule: '* matches many characters; ? matches one. No spaces.',
  },
  boolean: {
    goal: 'Combine or exclude',
    finds: 'Same-page terms',
    rule: 'Checks per page. Supports AND, OR, NOT, and parentheses.',
  },
  proximity: {
    goal: 'Nearby words',
    finds: 'Within N pt (72 pt = 1 in)',
    rule: 'Works across lines and in either order.',
  },
  fuzzy: {
    goal: 'Scan typo',
    finds: 'SUCTON → SUCTION',
    rule: 'Catches missing, extra, or swapped letters.',
  },
  regex: {
    goal: 'Pattern (regex)',
    finds: 'PID-4001, PID-4002',
    rule: 'Pattern rules for strict codes. Up to 128 chars, 1.5s limit.',
  },
};

export interface TierLegendItem {
  tier: number;
  label: string;
  shortLabel: string;
  colorVar: string;
  glowVar: string;
  sampleQuery: string;
  sampleHit: string;
  description: string;
}

export const MATCH_TIERS: TierLegendItem[] = [
  {
    tier: 1,
    label: 'Native',
    shortLabel: 'Native',
    colorVar: 'var(--tier-1-native)',
    glowVar: 'var(--tier-1-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-001A',
    description: 'Up to 100%. Exact match from text already in the PDF.',
  },
  {
    tier: 2,
    label: 'OCR',
    shortLabel: 'OCR',
    colorVar: 'var(--tier-2-ocr)',
    glowVar: 'var(--tier-2-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-001A',
    description: 'Up to 95%. Exact match read from a scan.',
  },
  {
    tier: 3,
    label: 'Variant',
    shortLabel: 'Variant',
    colorVar: 'var(--tier-3-norm)',
    glowVar: 'var(--tier-3-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT 001A',
    description: 'Up to 90%. Same characters, different spaces or hyphens.',
  },
  {
    tier: 4,
    label: 'Lookalike',
    shortLabel: 'Lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-OO1A',
    description: 'Up to 75%. Similar letters swapped (like O and 0). Check closely.',
  },
  {
    tier: 5,
    label: 'Fuzzy',
    shortLabel: 'Fuzzy',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    sampleQuery: 'SUCTION',
    sampleHit: 'SUCTON',
    description: 'Up to 50%. Close spelling guess from a scan. Check closely.',
  },
];

export interface ShortcutItem {
  keys: string[];
  action: string;
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  { keys: ['J', 'K'], action: 'Next or previous match' },
  { keys: ['Space'], action: 'Add or remove current page' },
  { keys: ['H'], action: 'Show or hide highlight boxes' },
  { keys: ['E'], action: 'Export WorkPack' },
  { keys: ['V'], action: 'Open or close Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close dialog or clear search' },
];
