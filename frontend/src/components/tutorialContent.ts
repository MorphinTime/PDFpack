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
      'PDFpack searches engineering drawings and scanned PDFs on your machine, marks each match with its exact page coordinates, and exports selected pages as clean work packs.',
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
    title: 'Find tags and patterns',
    summary:
      'Search either the open PDF or every indexed file in your vault. Pick any syntax below and copy it into the search bar.',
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
    shortTitle: 'Work pack',
    title: 'Build packs and cover pages',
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

export const SEARCH_EXAMPLES: SearchExample[] = [
  {
    mode: 'TAG',
    query: 'PT-001A',
    description: 'Matches tags across hyphens, spaces, slashes, dots, or underscores.',
  },
  {
    mode: 'PHRASE',
    query: '"FEEDWATER CONTROL"',
    description: 'Matches exact words sitting next to each other on the page.',
  },
  {
    mode: 'BOOLEAN',
    query: 'PT-001A AND VALVE NOT SPARE',
    description: 'Combine terms per page with AND, OR, NOT, and parentheses.',
  },
  {
    mode: 'PROXIMITY',
    query: 'SUCTION NEAR/100 TRANSMITTER',
    description: 'Finds two words within N PDF points of each other.',
  },
  {
    mode: 'WILDCARD',
    query: 'PID-*',
    description: 'Use * for any ending or prefix and ? for a single character.',
  },
  {
    mode: 'REGEX',
    query: '/PID-\\d+/',
    description: 'Run a pattern match inside forward slashes.',
  },
];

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
  { keys: ['Space'], action: 'Add or remove the current page in your work pack' },
  { keys: ['H'], action: 'Show or hide match highlight boxes' },
  { keys: ['E'], action: 'Export the current work pack' },
  { keys: ['V'], action: 'Open or close the Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close the active modal or clear search' },
];
