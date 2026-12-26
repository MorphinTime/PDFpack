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
  navSubtitle: string;
  title: string;
  summary: string;
}

export const TUTORIAL_STORAGE_KEY = 'pdfpack_tutorial_dismissed';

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
    navSubtitle: `${SEARCH_MODES.length} query types`,
    title: `${SEARCH_MODES.length} ways to search`,
    summary:
      'Pick a mode based on what you know. Case is ignored and OCR lookalikes are checked by default. Adjust rules anytime from the filter menu in the search bar.',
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
