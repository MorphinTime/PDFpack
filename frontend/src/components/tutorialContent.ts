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
    outcome: 'The status pill shows Index status.',
    title: 'Confirm and index',
    summary:
      'Rotate page 1 upright if needed, then click Confirm & index. New PDFs index in the background, so search may not find text right away. Check the status pill at the bottom left (Indexing… or Index status) and click it for details.',
  },
  {
    id: 'search',
    shortTitle: 'Search',
    outcome: 'Matches lists results with page numbers.',
    title: 'Search the PDF',
    summary:
      'Type a word or tag in the search box and press Enter. Active PDF searches the open PDF; All vault searches every PDF in the vault.',
  },
  {
    id: 'verify',
    shortTitle: 'Check',
    outcome: 'The page jumps to the boxed text.',
    title: 'Check a match',
    summary:
      'Click a card in Matches to jump to that page and read the boxed text.',
  },
  {
    id: 'workpack',
    shortTitle: 'Pages',
    outcome: 'The page is checked and the WorkPack count goes up.',
    title: 'Pick pages',
    summary:
      'Check the pages you want in Pages on the left. WorkPack is the combined PDF you export.',
  },
  {
    id: 'export',
    shortTitle: 'Export',
    outcome: 'Download PDF finishes in WorkPack ready.',
    title: 'Export and download',
    summary:
      'Open WorkPack on the right. Click Export WorkPack, then Download PDF.',
  },
];

export interface GuideSearchExample {
  id: 'word' | 'tag' | 'wildcard' | 'fuzzy';
  label: string;
  example: string;
  rule: string;
}

export const GUIDE_SEARCH_EXAMPLES: GuideSearchExample[] = [
  {
    id: 'word',
    label: 'Word',
    example: 'sample',
    rule: 'Matches whole words.',
  },
  {
    id: 'tag',
    label: 'Tag',
    example: 'AB-123',
    rule: 'Matches different spaces, hyphens, or underscores.',
  },
  {
    id: 'wildcard',
    label: 'Partial',
    example: 'AB-*',
    rule: '* matches many characters; ? matches one.',
  },
  {
    id: 'fuzzy',
    label: 'Typo',
    example: 'sampl',
    rule: 'Catches missing, extra, or swapped letters.',
  },
];

export interface ShortcutItem {
  keys: string[];
  action: string;
}

export const SHORTCUT_ITEMS: ShortcutItem[] = [
  { keys: ['J', 'K'], action: 'Next or previous match' },
  { keys: ['Space'], action: 'In the viewer: add or remove the current page. In Pages: open the focused page.' },
  { keys: ['H'], action: 'Show or hide highlight boxes' },
  { keys: ['E'], action: 'Export WorkPack' },
  { keys: ['V'], action: 'Open or close Vault' },
  { keys: ['?'], action: 'Open this guide' },
  { keys: ['Esc'], action: 'Close dialog or clear search' },
];
