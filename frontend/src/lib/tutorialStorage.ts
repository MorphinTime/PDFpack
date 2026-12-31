export const TUTORIAL_STORAGE_KEY = 'pdfpack_tutorial_dismissed';
export const TUTORIAL_VERSION = '1';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getDismissedTutorialVersion(
  storage?: StorageLike | null
): string | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    return target.getItem(TUTORIAL_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Returns true when the current guide version has not yet been dismissed.
 * Fails closed (false) if storage is unavailable or throws so users are not
 * trapped in a guide that cannot remember dismissal across reloads.
 */
export function shouldAutoOpenTutorial(
  version: string = TUTORIAL_VERSION,
  storage?: StorageLike | null
): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    return target.getItem(TUTORIAL_STORAGE_KEY) !== version;
  } catch {
    return false;
  }
}

export function dismissTutorialVersion(
  version: string = TUTORIAL_VERSION,
  storage?: StorageLike | null
): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(TUTORIAL_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

let lastTutorialOpener: HTMLElement | null = null;

export function setTutorialOpener(el: HTMLElement | null): void {
  lastTutorialOpener = el;
}

export function getTutorialOpener(): HTMLElement | null {
  return lastTutorialOpener;
}

export function clearTutorialOpener(): void {
  lastTutorialOpener = null;
}
