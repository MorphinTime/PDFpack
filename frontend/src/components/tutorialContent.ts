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
  { id: 'upload', text: 'Upload your PDF.' },
  { id: 'index', text: 'Wait until it shows Indexed.' },
  { id: 'search', text: 'Type what you want to search for.' },
  { id: 'match', text: 'Click the checkbox next to a match.' },
  { id: 'pages', text: 'Tick the pages you want to keep.' },
  { id: 'export', text: 'Click Export, then Download.' },
];
