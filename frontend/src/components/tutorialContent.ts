import { SEARCH_MODES, type SearchModeId } from './searchGuide';
export {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_VERSION,
} from '../lib/tutorialStorage';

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
  navSubtitle: string;
  title: string;
  summary: string;
}

export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  {
    id: 'overview',
    shortTitle: 'Overview',
    navSubtitle: 'Four-pane workstation',
    title: 'How PDFpack works',
    summary:
      'Search engineering drawings and scanned PDFs locally, inspect each hit at its exact page coordinates, and export selected pages as lossless WorkPacks.',
  },
  {
    id: 'vault',
    shortTitle: 'Upload & vault',
    navSubtitle: 'Files, orientation & OCR',
    title: 'Add and open PDFs',
    summary:
      'Store drawings in your local vault, check Page 1 rotation before OCR starts, and switch between files without losing your place.',
  },
  {
    id: 'search',
    shortTitle: 'Search modes',
    navSubtitle: `${SEARCH_MODES.length} auto modes`,
    title: 'Just type. PDFpack auto-detects.',
    summary: 'Click any row to test a query and copy its syntax.',
  },
  {
    id: 'tiers',
    shortTitle: 'Match tiers',
    navSubtitle: 'Five confidence levels',
    title: 'Read match confidence',
    summary:
      'Every match is labeled by how it was found. Exact digital and OCR hits stay separate from normalized variants, lookalikes, and fuzzy matches.',
  },
  {
    id: 'workpack',
    shortTitle: 'WorkPack',
    navSubtitle: 'Sheets & cover page',
    title: 'Build WorkPacks and cover pages',
    summary:
      'Combine pages from one or more PDFs, arrange the sheet order, and edit the cover page before exporting.',
  },
  {
    id: 'export',
    shortTitle: 'Export & keys',
    navSubtitle: 'Checks & shortcuts',
    title: 'Verify, export, and move faster',
    summary:
      'Exports slice original PDF bytes without re-encoding and verify SHA-256 hashes before and after slicing.',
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

export interface OverviewPaneInfo {
  id: 'header' | 'pages' | 'viewport' | 'matches' | 'workpack';
  label: string;
  tag: string;
  summary: string;
  detail: string;
  shortcut?: string;
}

export const OVERVIEW_PANES: OverviewPaneInfo[] = [
  {
    id: 'header',
    label: 'Header bar',
    tag: 'Top',
    summary: 'Switch active PDF, run searches, toggle Active PDF vs All vault scope, and open the Vault.',
    detail: 'Use the filter button in the search bar for case sensitivity, fuzzy edits, source filters, and sort order.',
    shortcut: 'V',
  },
  {
    id: 'pages',
    label: 'Pages',
    tag: 'Pane 1',
    summary: 'Browse thumbnails and check the sheets you want to include in your WorkPack.',
    detail: 'Collapse this rail whenever you need more room to inspect wide engineering drawings.',
    shortcut: 'Space',
  },
  {
    id: 'viewport',
    label: 'Viewport',
    tag: 'Pane 2',
    summary: 'High-DPI PDF view with tier-coded callout boxes and the markup tool rail.',
    detail: 'Zoom to inspect fine tag bubbles or press H to hide highlight boxes temporarily.',
    shortcut: 'H',
  },
  {
    id: 'matches',
    label: 'Matches',
    tag: 'Pane 3',
    summary: 'Ranked list of every hit with its confidence tier, source, and page number.',
    detail: 'Uncheck any hit to exclude its markup box from export without removing the page.',
    shortcut: 'J / K',
  },
  {
    id: 'workpack',
    label: 'WorkPack',
    tag: 'Pane 4',
    summary: 'Order sheets across multiple PDFs, open Cover Page Studio, and run lossless export.',
    detail: 'Drag rows to reorder, sort quickly, or add a reusable cover template before exporting.',
    shortcut: 'E',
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
