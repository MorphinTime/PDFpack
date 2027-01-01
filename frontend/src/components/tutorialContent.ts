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
    outcome: 'Done when your file appears in the Vault list on the left.',
    title: 'Upload a PDF',
    summary:
      'Click Upload PDF on the left side of the top bar and pick a file. Uploads are stored on the PDFpack server.',
  },
  {
    id: 'index',
    shortTitle: 'Index',
    outcome: 'Done when the search box says Search active PDF.',
    title: 'Click Confirm & index',
    summary:
      'In Check page orientation, turn page 1 upright if needed, then click Confirm & index. Indexing runs on the PDFpack server.',
  },
  {
    id: 'search',
    shortTitle: 'Search',
    outcome: 'Done when the Matches panel opens with hits and page numbers.',
    title: 'Search for a tag, word, or phrase',
    summary:
      'Type in the search box at the top and press Enter. Search runs on the PDFpack server.',
  },
  {
    id: 'verify',
    shortTitle: 'Verify',
    outcome: 'Done when the card expands and the page jumps to the boxed text.',
    title: 'Check a match on the page',
    summary:
      'Click any card in Matches on the right. Read the boxed text on the drawing before you use it.',
  },
  {
    id: 'workpack',
    shortTitle: 'Select pages',
    outcome: 'Done when the page checkbox is checked and the WorkPack count goes up.',
    title: 'Pick pages for your WorkPack',
    summary:
      'Check pages in the Pages list on the left. Cover page is ON by default; your page list is saved locally in this browser.',
  },
  {
    id: 'export',
    shortTitle: 'Export',
    outcome: 'Done when WorkPack ready opens and Download PDF shows Downloaded.',
    title: 'Export and download',
    summary:
      'Click Export WorkPack on the right, then click Download PDF. The server builds one PDF from your original pages.',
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
    finds: 'VALVE, 3/4", +24V',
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
    rule: 'Matches words next to each other, including across line-break hyphens.',
  },
  spec_range: {
    goal: 'Pressure, size, or unit',
    finds: '150 PSI, 10 bar, DN50',
    rule: 'Converts compatible units before comparing.',
  },
  wildcard: {
    goal: 'Partial code',
    finds: 'PT-001A, PT-002B',
    rule: '* matches many characters; ? matches one. No spaces.',
  },
  boolean: {
    goal: 'Combine or exclude',
    finds: 'Matches on the same page',
    rule: 'Evaluates per page; supports parentheses.',
  },
  proximity: {
    goal: 'Nearby words',
    finds: 'Within N pt (72 pt = 1 in)',
    rule: 'Works across lines and in either order.',
  },
  fuzzy: {
    goal: 'Scan typo',
    finds: 'VAVLE -> VALVE',
    rule: 'Catches missing, extra, or swapped letters.',
  },
  regex: {
    goal: 'Regex pattern',
    finds: 'PID-101, PID-204',
    rule: 'Up to 128 characters, 1.5s limit.',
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
    description: 'Up to 100%. Exact match from digital PDF text.',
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
    sampleHit: 'PT 001 A',
    description: 'Up to 90%. Same characters with different spacing or hyphens. Check closely.',
  },
  {
    tier: 4,
    label: 'Lookalike',
    shortLabel: 'Lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-OO1A',
    description: 'Up to 75%. Similar letters swapped, like O and 0. Check before using.',
  },
  {
    tier: 5,
    label: 'Fuzzy',
    shortLabel: 'Fuzzy',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    sampleQuery: 'VALVE',
    sampleHit: 'VAVLE',
    description: 'Up to 50%. Spelling guess from a noisy scan. Check before using.',
  },
];

export interface ShortcutItem {
  keys: string[];
  action: string;
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  { keys: ['J', 'K'], action: 'Next or previous match' },
  { keys: ['Space'], action: 'Add or remove current page in WorkPack' },
  { keys: ['H'], action: 'Show or hide highlight boxes' },
  { keys: ['E'], action: 'Export WorkPack' },
  { keys: ['V'], action: 'Open or close Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close dialog or clear search' },
];
