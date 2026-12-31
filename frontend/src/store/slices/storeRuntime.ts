export const SEARCH_PAGE_SIZE = 200;

export const storeRuntime = {
  activeDocumentPollTimer: null as ReturnType<typeof setInterval> | null,
  activeDocumentLoadRequestId: 0,
  activeVaultLoadRequestId: 0,
  activeSearchRequestId: 0,
};

export function clearActiveDocumentPoll() {
  if (storeRuntime.activeDocumentPollTimer) {
    clearInterval(storeRuntime.activeDocumentPollTimer);
    storeRuntime.activeDocumentPollTimer = null;
  }
}
