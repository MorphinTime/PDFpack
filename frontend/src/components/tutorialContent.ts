export {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_VERSION,
} from '../lib/tutorialStorage';

export type TutorialStepId =
  | 'upload'
  | 'index'
  | 'search'
  | 'pages'
  | 'strip'
  | 'export';

export interface TutorialStepMeta {
  id: TutorialStepId;
  text: string;
}

export const TUTORIAL_STEPS: TutorialStepMeta[] = [
  { id: 'upload', text: 'Use Upload PDF for one file, or Batch Upload for many.' },
  { id: 'index', text: 'Open the Vault on the left and check each file status: Indexed means ready to search.' },
  { id: 'search', text: 'Click a PDF, type in the search box at the top, and select Search.' },
  { id: 'pages', text: 'Open Pages on the left or Matches on the right to add pages to your WorkPack.' },
  { id: 'strip', text: 'Before Export WorkPack, click the PDF scope strip to reopen it and pick Active PDF or All vault.' },
  { id: 'export', text: 'Check the indexed status beside each file, keep Cover page on if needed, then click Export WorkPack and Download PDF.' },
];
