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

export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  { id: 'upload', text: 'Upload PDF for one file, or Batch for many.' },
  { id: 'index', text: 'Wait until it shows Indexed in the Vault on the left.' },
  { id: 'search', text: 'Click the PDF, then in Active PDF search at the top type your search and press Enter.' },
  { id: 'match', text: 'Open Matches from the strip on the right and click a match.' },
  { id: 'pages', text: 'Open Pages from the strip on the left and tick the pages you want.' },
  { id: 'export', text: 'Click Export WorkPack on the right, then Download PDF in the popup.' },
];
