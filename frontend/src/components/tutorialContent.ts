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
    outcome: 'You know it worked when your file appears in the Vault list on the left.',
    title: 'Upload your PDF',
    summary:
      'Your Vault is the saved library of PDFs you upload to this PDFpack server. Look on the left side of the top bar and click Upload PDF for one file, or Batch Upload for several files at once.',
  },
  {
    id: 'index',
    shortTitle: 'Index',
    outcome: 'You know it worked when the search box says Search active PDF instead of Not indexed yet.',
    title: 'Pick Quick open or Confirm & index',
    summary:
      'After you pick a PDF, the Check page orientation window opens. Look at the bottom-right corner to choose whether PDFpack reads the text now or opens the file right away.',
  },
  {
    id: 'search',
    shortTitle: 'Search',
    outcome: 'You know it worked when the Matches panel opens on the right with hits and sheet numbers.',
    title: 'Search for a tag, word, or phrase',
    summary:
      'A tag is a short equipment code printed on a drawing, like PT-001A. Click the search box in the center of the top bar, type what you need, and press Enter or click Search.',
  },
  {
    id: 'verify',
    shortTitle: 'Verify',
    outcome: 'You know it worked when the hit card expands and the viewer jumps to its boxed location.',
    title: 'Check each hit on the page',
    summary:
      'Click any card in the Matches panel on the right to jump straight to that spot on the drawing. Always check the highlighted text and its confidence score before you rely on a match.',
  },
  {
    id: 'workpack',
    shortTitle: 'Select pages',
    outcome: 'You know it worked when the checkbox fills in and the sheet count in WorkPack goes up.',
    title: 'Select pages and build a WorkPack',
    summary:
      'A WorkPack is the single PDF packet you build from the pages you pick. Use the Pages rail on the left to choose which sheets go into it, and add a cover page only if you need one.',
  },
  {
    id: 'export',
    shortTitle: 'Export',
    outcome: 'You know it worked when WorkPack ready opens, and Download PDF briefly says Downloaded.',
    title: 'Export your WorkPack PDF',
    summary:
      'Click Export WorkPack at the bottom of the WorkPack panel on the right. PDFpack copies your selected pages into one PDF without re-encoding them.',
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
    goal: 'Exact word or symbol',
    finds: 'VALVE, 3/4", +24V',
    rule: 'Matches whole words and keeps symbols intact.',
  },
  tag: {
    goal: 'Equipment tag',
    finds: 'PT-001A, PT 001A, PT_001A',
    rule: 'Ignores separators and skips sub-tags like PT-001AB.',
  },
  phrase: {
    goal: 'Words together',
    finds: 'FEEDWATER CONTROL',
    rule: 'Matches adjacent words and line-break hyphens.',
  },
  spec_range: {
    goal: 'Pressure, size, or unit',
    finds: '150 PSI, 10 bar, DN50 ≈ 2"',
    rule: 'Converts compatible units before comparing.',
  },
  wildcard: {
    goal: 'Partial tag or code',
    finds: 'PT-001A, PT-002B',
    rule: '* matches many chars; ? matches one. No spaces.',
  },
  boolean: {
    goal: 'Combine or exclude',
    finds: 'Same page matches',
    rule: 'Evaluates per page; supports ( ) grouping.',
  },
  proximity: {
    goal: 'Two nearby words',
    finds: 'Within N pt (72 pt = 1 in)',
    rule: 'Works across lines and in either order.',
  },
  fuzzy: {
    goal: 'Scan typo or swap',
    finds: 'VAVLE → VALVE',
    rule: 'Catches missing, extra, or swapped letters.',
  },
  regex: {
    goal: 'Strict pattern',
    finds: 'PID-101, PID-204',
    rule: 'Up to 128 chars, 1.5s limit.',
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
  sampleCoord: string;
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
    sampleCoord: 'x 142 · y 388',
    description: 'Up to 100%. Exact match in digital PDF text. Usually safe to trust after a quick glance.',
  },
  {
    tier: 2,
    label: 'OCR',
    shortLabel: 'OCR',
    colorVar: 'var(--tier-2-ocr)',
    glowVar: 'var(--tier-2-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-001A',
    sampleCoord: 'x 218 · y 164',
    description: 'Up to 95%. Exact match read from a scan. Usually safe to trust after a quick glance.',
  },
  {
    tier: 3,
    label: 'Variant',
    shortLabel: 'Variant',
    colorVar: 'var(--tier-3-norm)',
    glowVar: 'var(--tier-3-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT 001 A',
    sampleCoord: 'x 404 · y 292',
    description: 'Up to 90%. Same characters with different spacing, case, or hyphens. Check carefully.',
  },
  {
    tier: 4,
    label: 'Lookalike',
    shortLabel: 'Lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-OO1A',
    sampleCoord: 'x 512 · y 410',
    description: 'Up to 75%. Similar letters swapped (like O/0 or I/1). Do not rely on it alone.',
  },
  {
    tier: 5,
    label: 'Fuzzy',
    shortLabel: 'Fuzzy',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    sampleQuery: 'VALVE',
    sampleHit: 'VAVLE',
    sampleCoord: 'x 336 · y 520',
    description: 'Up to 50%. Near spelling guess from a noisy scan. Do not rely on it alone.',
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
  { keys: ['V'], action: 'Open or close the Vault panel' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close the open dialog or clear search' },
];
