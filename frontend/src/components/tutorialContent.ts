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
  { id: 'upload', text: 'Click “Upload PDF” and choose your PDF.' },
  { id: 'index', text: 'Wait until it shows “Indexed in Vault”.' },
  { id: 'search', text: 'Open the PDF, type what you are looking for, and press Enter.' },
  { id: 'match', text: 'Click a match to check that page.' },
  { id: 'pages', text: 'Tick the pages you want to keep.' },
  { id: 'export', text: 'Click “Export WorkPack”, then “Download PDF”.' },
];
