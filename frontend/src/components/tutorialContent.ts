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
    outcome: 'Files stay local in your vault',
    title: 'Upload your engineering PDFs',
    summary:
      'Add one drawing or a batch to your local vault. Large files upload in resumable 5 MB chunks, and you can rotate Page 1 upright before indexing starts.',
  },
  {
    id: 'index',
    shortTitle: 'Index',
    outcome: 'Every tag and scan becomes searchable',
    title: 'Index text and scanned regions',
    summary:
      'Browse right away in Quick Mode, or run Full OCR in the background so digital vector text and scanned callouts are ready for search.',
  },
  {
    id: 'search',
    shortTitle: 'Search by tag',
    outcome: `${SEARCH_MODES.length} auto-detected query modes`,
    title: 'Search by tag, phrase, or spec',
    summary:
      'Type naturally and PDFpack picks the right search mode for you. Click any row below to test it and copy the syntax.',
  },
  {
    id: 'verify',
    shortTitle: 'Verify the page',
    outcome: 'See exact coordinates and match confidence',
    title: 'Verify each hit on the drawing',
    summary:
      'Every match is grouped into five confidence tiers so exact vector and OCR hits stay separate from normalized variants, lookalikes, and fuzzy guesses.',
  },
  {
    id: 'workpack',
    shortTitle: 'Select sheets',
    outcome: 'One ordered packet across multiple PDFs',
    title: 'Select sheets and build a WorkPack',
    summary:
      'Check the pages you need from one or more PDFs, drag to set the order, and add a reusable cover page in Cover Page Studio.',
  },
  {
    id: 'export',
    shortTitle: 'Export WorkPack',
    outcome: 'Lossless bytes with SHA-256 checks',
    title: 'Export a verified WorkPack',
    summary:
      'PDFpack copies original PDF bytes without re-encoding, verifies source SHA-256 hashes, and warns before exporting unindexed pages.',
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
    label: 'Exact native',
    shortLabel: 'Native',
    colorVar: 'var(--tier-1-native)',
    glowVar: 'var(--tier-1-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-001A',
    sampleCoord: 'x 142 · y 388',
    description: 'Exact match found in digital vector text.',
  },
  {
    tier: 2,
    label: 'Exact OCR',
    shortLabel: 'OCR',
    colorVar: 'var(--tier-2-ocr)',
    glowVar: 'var(--tier-2-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-001A',
    sampleCoord: 'x 218 · y 164',
    description: 'Exact match read from a scanned drawing by local OCR.',
  },
  {
    tier: 3,
    label: 'Normalized',
    shortLabel: 'Variant',
    colorVar: 'var(--tier-3-norm)',
    glowVar: 'var(--tier-3-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT 001 A',
    sampleCoord: 'x 404 · y 292',
    description: 'Matched after ignoring case, spacing, or delimiter differences.',
  },
  {
    tier: 4,
    label: 'OCR lookalike',
    shortLabel: 'Lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    sampleQuery: 'PT-001A',
    sampleHit: 'PT-OO1A',
    sampleCoord: 'x 512 · y 410',
    description: 'Swapped similar characters such as O/0, I/1/L, S/5, or B/8.',
  },
  {
    tier: 5,
    label: 'Fuzzy match',
    shortLabel: 'Fuzzy',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    sampleQuery: 'VALVE',
    sampleHit: 'VAVLE',
    sampleCoord: 'x 336 · y 520',
    description: 'Within one or two character edits on noisy or low-quality scans.',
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

export const ADMIN_APPROVAL_COPY = {
  heading: 'About admin approval',
  body: 'When account approval is turned on, new sign-ups wait in pending status until an admin approves them in the Admin Console. Once approved, you get your own workspace and can upload PDFs.',
  exportNote: 'Admins can also override unindexed-page export warnings with a logged reason.',
};
