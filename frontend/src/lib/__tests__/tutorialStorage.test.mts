import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_VERSION,
  clearTutorialOpener,
  dismissTutorialVersion,
  getDismissedTutorialVersion,
  getTutorialOpener,
  setTutorialOpener,
  shouldAutoOpenTutorial,
  type StorageLike,
} from '../tutorialStorage.ts';

const SRC = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function createThrowingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error('SecurityError: storage denied');
    },
    setItem: () => {
      throw new Error('QuotaExceededError: storage full');
    },
  };
}

describe('tutorialStorage versioned dismissal helpers', () => {
  it('shows the guide on first visit when no version is stored', () => {
    const storage = createMemoryStorage();
    assert.equal(getDismissedTutorialVersion(storage), null);
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, storage), true);
  });

  it('persists the dismissed version and stays closed on subsequent loads', () => {
    const storage = createMemoryStorage();
    dismissTutorialVersion(TUTORIAL_VERSION, storage);

    assert.equal(storage.getItem(TUTORIAL_STORAGE_KEY), TUTORIAL_VERSION);
    assert.equal(getDismissedTutorialVersion(storage), TUTORIAL_VERSION);
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, storage), false);
    // Repeated checks simulate reloads and navigation back to the workstation
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, storage), false);
  });

  it('reopens when the guide version changes or legacy boolean value is stored', () => {
    const legacy = createMemoryStorage({ [TUTORIAL_STORAGE_KEY]: 'true' });
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, legacy), true);

    const oldVersion = createMemoryStorage({ [TUTORIAL_STORAGE_KEY]: '1' });
    assert.equal(shouldAutoOpenTutorial('1', oldVersion), false);
    assert.equal(shouldAutoOpenTutorial('2', oldVersion), true);

    dismissTutorialVersion('2', oldVersion);
    assert.equal(shouldAutoOpenTutorial('2', oldVersion), false);
    assert.equal(getDismissedTutorialVersion(oldVersion), '2');
  });

  it('degrades safely when window/storage is unavailable or throws', () => {
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, null), false);
    assert.equal(getDismissedTutorialVersion(null), null);
    assert.doesNotThrow(() => dismissTutorialVersion(TUTORIAL_VERSION, null));

    const broken = createThrowingStorage();
    assert.equal(shouldAutoOpenTutorial(TUTORIAL_VERSION, broken), false);
    assert.equal(getDismissedTutorialVersion(broken), null);
    assert.doesNotThrow(() => dismissTutorialVersion(TUTORIAL_VERSION, broken));
  });

  it('stores, returns, and clears the explicit opener element safely', () => {
    clearTutorialOpener();
    assert.equal(getTutorialOpener(), null);

    const fakeButton = { focus: () => undefined } as unknown as HTMLElement;
    setTutorialOpener(fakeButton);
    assert.equal(getTutorialOpener(), fakeButton);

    clearTutorialOpener();
    assert.equal(getTutorialOpener(), null);
  });
});

describe('TutorialModal persistence, motion, and focus-return wiring', () => {
  it('persists dismissal inside setTutorialModal only when closing an open guide', () => {
    const slice = read('store/slices/layoutAndMarkupSlice.ts');
    assert.match(slice, /if \(!open && get\(\)\.tutorialModalOpen\) \{\s*dismissTutorialVersion\(\);\s*\}/);
    assert.match(slice, /tutorialOpenSeq:\s*0/);
    assert.match(slice, /tutorialOpenSeq:\s*unchanged \? state\.tutorialOpenSeq : state\.tutorialOpenSeq \+ 1/);
  });

  it('gates auto-open on shouldAutoOpenTutorial and records opener for Help and hotkey', () => {
    const page = read('app/page.tsx');
    const header = read('components/Header.tsx');
    const matrix = read('components/EvidenceMatrix.tsx');
    const zeroPanel = read('components/evidence-matrix/ZeroResultPanel.tsx');

    assert.match(page, /if \(shouldAutoOpenTutorial\(\)\) \{\s*setTutorialModal\(true, 0\);\s*\}/);
    assert.doesNotMatch(page, /localStorage\.getItem\(TUTORIAL_STORAGE_KEY\)/);
    assert.match(page, /setTutorialOpener\(/);
    assert.match(header, /onClick=\{\(e\) => \{\s*setTutorialOpener\(e\.currentTarget\);\s*setTutorialModal\(true, 0\);\s*\}\}/);
    assert.match(matrix, /setTutorialOpener\(e\.currentTarget\)/);
    assert.match(zeroPanel, /setTutorialOpener\(e\.currentTarget\)/);
  });

  it('keeps content stable on close, handles Escape, restores opener focus, and guards reduced motion', () => {
    const modal = read('components/TutorialModal.tsx');
    const focusTrap = read('components/useModalFocusTrap.ts');
    const tokensCss = read('app/styles/01-base-tokens.css');
    const modalsCss = read('app/styles/05-workflow-modals.css');
    const content = read('components/tutorialContent.ts');

    assert.match(content, /export \{\s*TUTORIAL_STORAGE_KEY,\s*TUTORIAL_VERSION,\s*\} from '\.\.\/lib\/tutorialStorage';/);
    assert.match(modal, /key=\{tutorialOpenSeq\}/);
    assert.doesNotMatch(modal, /key=\{tutorialInitialStep\}/);
    assert.doesNotMatch(modal, /Don't show on startup/);
    assert.match(modal, /if \(e\.key === 'Escape'\)/);
    assert.match(modal, /returnFocusRef,/);
    assert.match(modal, /useModalPresence\(tutorialModalOpen\)/);

    assert.match(focusTrap, /returnFocusRef\?: React\.RefObject<HTMLElement \| null>;/);
    assert.match(focusTrap, /initialExplicitReturn && document\.contains\(initialExplicitReturn\)/);

    assert.match(tokensCss, /@starting-style\s*\{[\s\S]*\.modal-surface/);
    assert.match(tokensCss, /\.modal-surface--exiting/);
    assert.match(tokensCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.modal-surface,/);
    assert.match(modalsCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.tut-panel-enter-next/);
    assert.match(modalsCss, /\.tut-footer-hint/);
  });
});
