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
  { id: 'upload', text: 'Click Upload PDF at the top (one file).' },
  { id: 'index', text: 'Wait for Indexed = ready, then search Vault on the left.' },
  { id: 'search', text: 'Click the PDF in Vault, search at the top, and press Enter.' },
  { id: 'match', text: 'Click a match on the right.' },
  { id: 'pages', text: 'Tick the pages you want in Pages on the left.' },
  { id: 'export', text: 'Export WorkPack on the right and Download PDF — cover is already on.' },
];
