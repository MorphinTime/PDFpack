export type SelectAllState = 'unchecked' | 'checked' | 'indeterminate';

/** Compute Select-All checkbox visual & ARIA state from selected/total counts. */
export function getSelectAllState(selectedCount: number, totalCount: number): SelectAllState {
  if (totalCount <= 0 || selectedCount <= 0) return 'unchecked';
  if (selectedCount >= totalCount) return 'checked';
  return 'indeterminate';
}

/** Wrap focus index across enabled items for WAI-ARIA roving tabindex widgets. */
export function getNextRovingIndex(
  currentIndex: number,
  key: string,
  total: number,
  orientation: 'horizontal' | 'vertical' | 'both' = 'horizontal'
): number | null {
  if (total <= 0) return null;
  const allowH = orientation === 'horizontal' || orientation === 'both';
  const allowV = orientation === 'vertical' || orientation === 'both';

  if ((allowH && key === 'ArrowRight') || (allowV && key === 'ArrowDown')) {
    return currentIndex >= 0 ? (currentIndex + 1) % total : 0;
  }
  if ((allowH && key === 'ArrowLeft') || (allowV && key === 'ArrowUp')) {
    return currentIndex >= 0 ? (currentIndex - 1 + total) % total : total - 1;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  return null;
}

export type SortDirection = 'none' | 'ascending' | 'descending';

export function cycleSortDirection(current: SortDirection): SortDirection {
  if (current === 'none') return 'ascending';
  if (current === 'ascending') return 'descending';
  return 'none';
}
