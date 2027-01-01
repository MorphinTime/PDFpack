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
  { id: 'index', text: 'Wait for Indexed in Vault on the left. That means the PDF is ready.' },
  { id: 'search', text: 'Open a PDF first, type the search term, choose "Active PDF" or "All vault", then click Search.' },
  { id: 'match', text: 'Open Matches on the right, next to WorkPack, and click a match.' },
  { id: 'pages', text: 'Open Pages on the left, next to Vault, and tick pages to add them to WorkPack.' },
  { id: 'export', text: 'Open WorkPack on the right. The cover switch is already on by default, and Edit cover is optional: only use it if you want to change the cover. Click Export WorkPack, then click Download PDF.' },
];
