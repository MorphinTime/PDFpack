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
  { id: 'upload', text: 'Use Upload PDF for one file, or Batch Upload for many.' },
  { id: 'index', text: 'Wait for Indexed — that means ready. Find the PDF in the Vault on the left.' },
  { id: 'search', text: 'Click the PDF, type in the top search box, then click Search.' },
  { id: 'match', text: 'Open the Matches strip on the right.' },
  { id: 'pages', text: 'Open the Pages strip on the left; tick pages to add them to the WorkPack.' },
  { id: 'export', text: 'Open the WorkPack strip on the right if collapsed, keep Cover page on, click Export WorkPack, then click Download PDF in the popup.' },
];
