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
    shortTitle: 'Upload',
    outcome: 'Your PDF appears in Vault.',
    title: 'Upload a PDF',
    summary:
      'Click Upload PDF in the top bar and pick a file. Files are saved on this PDFpack server in Vault. If Vault is hidden, click the Vault strip on the left edge.',
  },
  {
    id: 'index',
    shortTitle: 'Index',
    outcome: 'The search box says Search active PDF.',
    title: 'Confirm and index',
    summary:
      'Rotate page 1 upright if needed, then click Confirm & index. Digital text is indexed directly, and OCR reads text inside scanned images so you can search them. Blurry, skewed, or sideways scans can be misread or missed, so always check the boxed text on the page.',
  },
  {
    id: 'search',
    shortTitle: 'Search',
    outcome: 'Matches lists results with page numbers.',
    title: 'Search the PDF',
    summary:
      'Type a tag, word, or phrase in the top search box and press Enter. If Matches is hidden, click the Matches strip on the right edge.',
  },
  {
    id: 'verify',
    shortTitle: 'Check',
    outcome: 'The page jumps to the boxed text.',
    title: 'Check a match',
    summary:
      'Click any card in Matches to jump to that page. Each match has a score from 40% to 100% showing how close it is to what you typed. Read the boxed text on the page before using it.',
  },
  {
    id: 'workpack',
    shortTitle: 'Pages',
    outcome: 'The page is checked and the WorkPack count goes up.',
    title: 'Pick pages for your WorkPack',
    summary:
      'Check the pages you want in the Pages list on the left. If Pages is hidden, click the Pages strip on the left edge. WorkPack is the combined PDF you export.',
  },
  {
    id: 'export',
    shortTitle: 'Export',
    outcome: 'Download PDF finishes in WorkPack ready.',
    title: 'Export and download',
    summary:
      'Open WorkPack on the right. Click Export WorkPack, then Download PDF. The server combines your original pages into one file.',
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
    finds: 'VALVE, BYPASS, FLANGED',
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
    finds: 'VALV → VALVE',
    rule: 'Catches missing, extra, or swapped letters.',
  },
  regex: {
    goal: 'Pattern (regex)',
    finds: 'PID-4001, PID-4002',
    rule: 'Pattern rules for strict codes. Up to 128 chars, 1.5s limit.',
  },
};

export interface ScoreBandItem {
  range: string;
  label: string;
  tone: 'strong' | 'medium' | 'weak';
  action: string;
}

export const SCORE_BANDS: ScoreBandItem[] = [
  {
    range: '90–100%',
    label: 'Strong',
    tone: 'strong',
    action: 'Exact text or minor spacing/hyphen change. Read the box on the page to confirm context.',
  },
  {
    range: '75%',
    label: 'Medium',
    tone: 'medium',
    action: 'Lookalike letters swapped in a scan (like O/0 or I/1). Check every character on the page.',
  },
  {
    range: '40–50%',
    label: 'Weak',
    tone: 'weak',
    action: 'Close spelling guess from a typo or rough scan. Verify closely before adding the page.',
  },
];

export interface TierLegendItem {
  tier: number;
  label: string;
  shortLabel: string;
  colorVar: string;
  glowVar: string;
  score: string;
  description: string;
}

export const MATCH_TIERS: TierLegendItem[] = [
  {
    tier: 1,
    label: 'Native',
    shortLabel: 'Native',
    colorVar: 'var(--tier-1-native)',
    glowVar: 'var(--tier-1-glow)',
    score: '100%',
    description: 'Exact match in digital text already inside the PDF.',
  },
  {
    tier: 2,
    label: 'OCR',
    shortLabel: 'OCR',
    colorVar: 'var(--tier-2-ocr)',
    glowVar: 'var(--tier-2-glow)',
    score: '95%',
    description: 'Exact match read from a scanned image.',
  },
  {
    tier: 3,
    label: 'Variant',
    shortLabel: 'Variant',
    colorVar: 'var(--tier-3-norm)',
    glowVar: 'var(--tier-3-glow)',
    score: '90%',
    description: 'Same characters with different spaces, hyphens, or case.',
  },
  {
    tier: 4,
    label: 'Lookalike',
    shortLabel: 'Lookalike',
    colorVar: 'var(--tier-4-conf)',
    glowVar: 'var(--tier-4-glow)',
    score: '75%',
    description: 'Similar scan characters swapped (like O and 0).',
  },
  {
    tier: 5,
    label: 'Fuzzy',
    shortLabel: 'Fuzzy',
    colorVar: 'var(--tier-5-fuzzy)',
    glowVar: 'var(--tier-5-glow)',
    score: '40–50%',
    description: 'Close spelling guess: 50% for 1 letter off, 40% for 2.',
  },
];

export interface ShortcutItem {
  keys: string[];
  action: string;
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  { keys: ['J', 'K'], action: 'Next or previous match' },
  { keys: ['Space'], action: 'In the viewer: add or remove the current page. In Pages: jump to the focused page.' },
  { keys: ['H'], action: 'Show or hide highlight boxes' },
  { keys: ['E'], action: 'Export WorkPack' },
  { keys: ['V'], action: 'Open or close Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close dialog or clear search' },
];
