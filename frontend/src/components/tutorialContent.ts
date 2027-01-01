export {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_VERSION,
} from '../lib/tutorialStorage';

export type TutorialStepId =
  | 'upload'
  | 'index'
  | 'search'
  | 'match'
  | 'pages'
  | 'export';

export interface TutorialStepMeta {
  id: TutorialStepId;
  text: string;
}

export const TUTORIAL_TITLE =
  'Vault = your uploaded PDFs (left library); WorkPack = the pages you pick to export as one PDF.';

export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  { id: 'upload', text: 'Click Upload PDF at the top.' },
  { id: 'index', text: 'Wait until it says Indexed in the Vault on the left.' },
  { id: 'search', text: 'Open the PDF, type in the search box at the top, and press Enter.' },
  { id: 'match', text: 'Click a match on the right to check it.' },
  { id: 'pages', text: 'Tick the pages you want on the left.' },
  { id: 'export', text: 'Click Export WorkPack on the right, then Download PDF.' },
];
