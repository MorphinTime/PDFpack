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
  { id: 'index', text: 'Click "PDF Vault" on the left and wait until Indexed appears on the file itself, not on a tab. That means the PDF is ready.' },
  { id: 'search', text: 'Open a PDF first, type the search term, choose "Active PDF" or "All vault", then click Search.' },
  { id: 'match', text: 'Open Matches on the right, next to WorkPack, and click a match.' },
  { id: 'pages', text: 'Open Pages on the left, next to "PDF Vault", and tick each thumbnail checkbox ("Add sheet to WorkPack") to add pages to WorkPack.' },
  { id: 'export', text: 'WorkPack is already on the right; if it is closed, reopen it. The cover switch is on by default, and "Edit cover page" is optional: only use it if you want to change the cover. Click Export WorkPack, then click Download PDF.' },
];
