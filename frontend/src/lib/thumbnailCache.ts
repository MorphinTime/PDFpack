import { apiFetch } from './apiClient.ts';

export type ThumbnailStatus = 'idle' | 'loading' | 'ready' | 'error';
export type ThumbnailPriority = 'high' | 'prefetch';

export interface ThumbnailDocLike {
  document_id?: string | null;
  sha256?: string | null;
  file_size_bytes?: number | null;
}

export interface ThumbnailSnapshot {
  key: string;
  status: ThumbnailStatus;
  blobUrl: string | null;
  error: string | null;
  retryCount: number;
  width: number;
  height: number;
}

export interface DecodedThumbnailResult {
  width: number;
  height: number;
  image?: HTMLImageElement;
}

export interface ThumbnailCacheDeps {
  fetcher: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  decodeImage: (blobUrl: string, signal: AbortSignal) => Promise<DecodedThumbnailResult>;
  setTimer: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer: (id: ReturnType<typeof setTimeout>) => void;
  maxCached?: number;
  maxConcurrent?: number;
  maxAutoRetries?: number;
  retryBackoffMs?: readonly number[];
}

interface HttpError extends Error {
  status?: number;
}

interface ThumbnailEntry {
  key: string;
  docId: string;
  version: string;
  pageNumber: number;
  url: string;
  status: ThumbnailStatus;
  priority: ThumbnailPriority;
  blobUrl: string | null;
  decodedImage: HTMLImageElement | null;
  width: number;
  height: number;
  error: string | null;
  retryCount: number;
  refCount: number;
  generation: number;
  controller: AbortController | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  promise: Promise<string | null> | null;
  resolvePromise: ((url: string | null) => void) | null;
  ownerSignals: Set<AbortSignal>;
  cleanupSignalListeners: Map<AbortSignal, () => void>;
  snapshot: ThumbnailSnapshot;
}

const DEFAULT_MAX_CACHED = 80;
const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_MAX_AUTO_RETRIES = 2;
const DEFAULT_RETRY_BACKOFF_MS = [350, 900] as const;
const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 410, 422]);
const IDLE_FALLBACK_SNAPSHOT: ThumbnailSnapshot = {
  key: '',
  status: 'idle',
  blobUrl: null,
  error: null,
  retryCount: 0,
  width: 0,
  height: 0,
};

export function buildPrefetchPlan(params: {
  pageNumbers: readonly number[];
  activePageNumber: number;
  lookaheadEndIndex?: number;
  maxPrefetch?: number;
}): number[] {
  const { pageNumbers, activePageNumber, lookaheadEndIndex, maxPrefetch = 6 } = params;
  if (pageNumbers.length === 0 || maxPrefetch <= 0) return [];
  const validSet = new Set(pageNumbers);
  const candidates: number[] = [];

  // Always warm Sheets 2-4 ahead of need first (excluding the active sheet, loaded at high priority).
  for (const p of [2, 3, 4]) {
    if (p !== activePageNumber && validSet.has(p)) candidates.push(p);
  }
  // Then warm adjacent sheets around the active page (+1, +2, +3, -1).
  for (const delta of [1, 2, 3, -1]) {
    const p = activePageNumber + delta;
    if (p !== activePageNumber && validSet.has(p)) candidates.push(p);
  }
  // For virtualized rails, warm the next few rows just past the rendered window.
  if (typeof lookaheadEndIndex === 'number' && lookaheadEndIndex >= 0) {
    for (let i = lookaheadEndIndex; i < Math.min(pageNumbers.length, lookaheadEndIndex + 3); i++) {
      const p = pageNumbers[i];
      if (p !== undefined && p !== activePageNumber) candidates.push(p);
    }
  }

  const seen = new Set<number>();
  const result: number[] = [];
  for (const p of candidates) {
    if (seen.has(p)) continue;
    seen.add(p);
    result.push(p);
    if (result.length >= maxPrefetch) break;
  }
  return result;
}

export function buildDocumentVersion(doc: ThumbnailDocLike | null | undefined): string {
  if (!doc) return 'v1';
  const hash = doc.sha256?.trim();
  if (hash) return hash;
  if (typeof doc.file_size_bytes === 'number' && Number.isFinite(doc.file_size_bytes)) {
    return `sz_${doc.file_size_bytes}`;
  }
  return 'v1';
}

export function buildThumbnailCacheKey(
  docId: string,
  version: string,
  pageNumber: number
): string {
  return `${docId.toLowerCase()}::${version}::${pageNumber}`;
}

export function getDefaultIdleSnapshot(key: string): ThumbnailSnapshot {
  return {
    key,
    status: 'idle',
    blobUrl: null,
    error: null,
    retryCount: 0,
    width: 0,
    height: 0,
  };
}

function defaultDecodeImage(
  blobUrl: string,
  signal: AbortSignal
): Promise<DecodedThumbnailResult> {
  if (typeof Image === 'undefined') {
    return Promise.resolve({ width: 0, height: 0 });
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Thumbnail decode aborted', 'AbortError'));
      return;
    }

    const img = new Image();
    img.decoding = 'async';
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      img.onload = null;
      img.onerror = null;
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error('Failed to decode thumbnail'));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        width: img.naturalWidth || 0,
        height: img.naturalHeight || 0,
        image: img,
      });
    };

    const onAbort = () => {
      fail(new DOMException('Thumbnail decode aborted', 'AbortError'));
    };

    signal.addEventListener('abort', onAbort, { once: true });
    img.src = blobUrl;

    if (typeof img.decode === 'function') {
      img
        .decode()
        .then(() => {
          if (signal.aborted) {
            onAbort();
            return;
          }
          if (img.naturalWidth > 0) {
            succeed();
          } else {
            fail(new Error('Decoded thumbnail has zero width'));
          }
        })
        .catch((err) => {
          if (signal.aborted) {
            onAbort();
            return;
          }
          if (img.complete && img.naturalWidth > 0) {
            succeed();
          } else {
            fail(err);
          }
        });
    } else {
      img.onload = () => {
        if (img.naturalWidth > 0) succeed();
        else fail(new Error('Loaded thumbnail has zero width'));
      };
      img.onerror = () => fail(new Error('Failed to load thumbnail image'));
    }
  });
}

function isRetryableError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as HttpError).status;
    if (typeof status === 'number') {
      return !NON_RETRYABLE_STATUSES.has(status);
    }
  }
  return true;
}

function toSnapshot(entry: ThumbnailEntry): ThumbnailSnapshot {
  return {
    key: entry.key,
    status: entry.status,
    blobUrl: entry.blobUrl,
    error: entry.error,
    retryCount: entry.retryCount,
    width: entry.width,
    height: entry.height,
  };
}

export function createThumbnailCache(partialDeps?: Partial<ThumbnailCacheDeps>) {
  const deps: ThumbnailCacheDeps = {
    fetcher: (url, init) => apiFetch(url, { method: 'GET', signal: init.signal }),
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    decodeImage: defaultDecodeImage,
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: (id) => clearTimeout(id),
    maxCached: DEFAULT_MAX_CACHED,
    maxConcurrent: DEFAULT_MAX_CONCURRENT,
    maxAutoRetries: DEFAULT_MAX_AUTO_RETRIES,
    retryBackoffMs: DEFAULT_RETRY_BACKOFF_MS,
    ...partialDeps,
  };

  const maxCached = Math.max(1, deps.maxCached ?? DEFAULT_MAX_CACHED);
  const maxConcurrent = Math.max(1, deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
  const maxAutoRetries = Math.max(0, deps.maxAutoRetries ?? DEFAULT_MAX_AUTO_RETRIES);
  const retryBackoffMs = deps.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS;

  const entries = new Map<string, ThumbnailEntry>();
  const docVersions = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const highQueue: string[] = [];
  const prefetchQueue: string[] = [];
  const inFlightKeys = new Set<string>();
  const readyLru: string[] = [];

  let nextGeneration = 1;

  function syncSnapshot(entry: ThumbnailEntry) {
    const prev = entry.snapshot;
    if (
      prev.status === entry.status &&
      prev.blobUrl === entry.blobUrl &&
      prev.error === entry.error &&
      prev.retryCount === entry.retryCount &&
      prev.width === entry.width &&
      prev.height === entry.height
    ) {
      return;
    }
    entry.snapshot = toSnapshot(entry);
  }

  function notify(key: string) {
    const entry = entries.get(key);
    if (entry) syncSnapshot(entry);
    const subs = listeners.get(key);
    if (!subs || subs.size === 0) return;
    subs.forEach((cb) => cb());
  }

  function removeFromQueue(queue: string[], key: string) {
    const idx = queue.indexOf(key);
    if (idx !== -1) queue.splice(idx, 1);
  }

  function touchReadyLru(key: string) {
    removeFromQueue(readyLru, key);
    readyLru.push(key);
  }

  function clearSignalListeners(entry: ThumbnailEntry) {
    entry.cleanupSignalListeners.forEach((cleanup) => cleanup());
    entry.cleanupSignalListeners.clear();
    entry.ownerSignals.clear();
  }

  function settlePromise(entry: ThumbnailEntry, value: string | null) {
    const resolve = entry.resolvePromise;
    entry.resolvePromise = null;
    entry.promise = null;
    if (resolve) resolve(value);
  }

  function disposeEntryMedia(entry: ThumbnailEntry) {
    if (entry.blobUrl) {
      deps.revokeObjectURL(entry.blobUrl);
      entry.blobUrl = null;
    }
    entry.decodedImage = null;
    entry.width = 0;
    entry.height = 0;
  }

  function cancelEntryWork(entry: ThumbnailEntry) {
    entry.generation = nextGeneration++;
    if (entry.retryTimer !== null) {
      deps.clearTimer(entry.retryTimer);
      entry.retryTimer = null;
    }
    if (entry.controller) {
      const ctrl = entry.controller;
      entry.controller = null;
      ctrl.abort();
    }
    inFlightKeys.delete(entry.key);
    removeFromQueue(highQueue, entry.key);
    removeFromQueue(prefetchQueue, entry.key);
    clearSignalListeners(entry);
    settlePromise(entry, null);
  }

  function evictIfNeeded() {
    while (readyLru.length > maxCached) {
      const candidateIdx = readyLru.findIndex((k) => {
        const e = entries.get(k);
        return !e || e.refCount === 0;
      });
      if (candidateIdx === -1) break;
      const [evictKey] = readyLru.splice(candidateIdx, 1);
      const entry = entries.get(evictKey);
      if (entry) {
        cancelEntryWork(entry);
        disposeEntryMedia(entry);
        entries.delete(evictKey);
        notify(evictKey);
      }
    }
  }

  function enqueue(entry: ThumbnailEntry, priority: ThumbnailPriority) {
    if (inFlightKeys.has(entry.key) || entry.retryTimer !== null) {
      if (priority === 'high') entry.priority = 'high';
      return;
    }
    if (priority === 'high') {
      entry.priority = 'high';
      removeFromQueue(prefetchQueue, entry.key);
      if (!highQueue.includes(entry.key)) {
        highQueue.push(entry.key);
      }
    } else if (!highQueue.includes(entry.key) && !prefetchQueue.includes(entry.key)) {
      prefetchQueue.push(entry.key);
    }
  }

  function handleOwnerSignalAbort(entry: ThumbnailEntry, signal: AbortSignal) {
    const cleanup = entry.cleanupSignalListeners.get(signal);
    if (cleanup) {
      cleanup();
      entry.cleanupSignalListeners.delete(signal);
    }
    entry.ownerSignals.delete(signal);

    if (entry.status !== 'loading' || entry.refCount > 0 || entry.priority === 'high') {
      return;
    }
    if (entry.ownerSignals.size > 0) {
      return;
    }

    cancelEntryWork(entry);
    entry.status = 'idle';
    entry.error = null;
    entry.retryCount = 0;
    entries.delete(entry.key);
    notify(entry.key);
    drainQueue();
  }

  function attachOwnerSignal(entry: ThumbnailEntry, signal?: AbortSignal) {
    if (!signal || entry.ownerSignals.has(signal)) return;
    if (signal.aborted) return;
    entry.ownerSignals.add(signal);
    const onAbort = () => handleOwnerSignalAbort(entry, signal);
    signal.addEventListener('abort', onAbort, { once: true });
    entry.cleanupSignalListeners.set(signal, () => {
      signal.removeEventListener('abort', onAbort);
    });
  }

  function getOrCreateEntry(
    docId: string,
    version: string,
    pageNumber: number,
    url: string
  ): ThumbnailEntry {
    const normDocId = docId.toLowerCase();
    const key = buildThumbnailCacheKey(normDocId, version, pageNumber);
    let entry = entries.get(key);
    if (!entry) {
      const snapshot = getDefaultIdleSnapshot(key);
      entry = {
        key,
        docId: normDocId,
        version,
        pageNumber,
        url,
        status: 'idle',
        priority: 'prefetch',
        blobUrl: null,
        decodedImage: null,
        width: 0,
        height: 0,
        error: null,
        retryCount: 0,
        refCount: 0,
        generation: nextGeneration++,
        controller: null,
        retryTimer: null,
        promise: null,
        resolvePromise: null,
        ownerSignals: new Set(),
        cleanupSignalListeners: new Map(),
        snapshot,
      };
      entries.set(key, entry);
    } else if (entry.url !== url && entry.status !== 'ready') {
      entry.url = url;
    }
    return entry;
  }

  function startLoad(entry: ThumbnailEntry) {
    const runGen = ++nextGeneration;
    entry.generation = runGen;
    const controller = new AbortController();
    entry.controller = controller;
    inFlightKeys.add(entry.key);

    const isStale = () =>
      entries.get(entry.key) !== entry || entry.generation !== runGen || controller.signal.aborted;

    (async () => {
      let pendingBlobUrl: string | null = null;
      try {
        const res = await deps.fetcher(entry.url, { signal: controller.signal });
        if (isStale()) return;

        if (!res.ok) {
          const err: HttpError = new Error(
            res.status === 404
              ? 'Preview unavailable'
              : `Could not load preview (${res.status})`
          );
          err.status = res.status;
          throw err;
        }

        const blob = await res.blob();
        if (isStale()) return;

        pendingBlobUrl = deps.createObjectURL(blob);
        const decoded = await deps.decodeImage(pendingBlobUrl, controller.signal);

        if (isStale()) {
          deps.revokeObjectURL(pendingBlobUrl);
          pendingBlobUrl = null;
          return;
        }

        disposeEntryMedia(entry);
        entry.blobUrl = pendingBlobUrl;
        pendingBlobUrl = null;
        entry.decodedImage = decoded.image ?? null;
        entry.width = decoded.width;
        entry.height = decoded.height;
        entry.status = 'ready';
        entry.error = null;
        entry.controller = null;
        inFlightKeys.delete(entry.key);
        clearSignalListeners(entry);
        touchReadyLru(entry.key);
        settlePromise(entry, entry.blobUrl);
        notify(entry.key);
        evictIfNeeded();
      } catch (err) {
        if (pendingBlobUrl) {
          deps.revokeObjectURL(pendingBlobUrl);
          pendingBlobUrl = null;
        }
        if (isStale()) {
          if (entries.get(entry.key) === entry && entry.generation === runGen) {
            entry.controller = null;
            inFlightKeys.delete(entry.key);
          }
          return;
        }

        entry.controller = null;
        inFlightKeys.delete(entry.key);

        if (isRetryableError(err) && entry.retryCount < maxAutoRetries) {
          const delayIdx = Math.min(entry.retryCount, Math.max(0, retryBackoffMs.length - 1));
          const delayMs = retryBackoffMs[delayIdx] ?? 0;
          entry.retryCount += 1;
          entry.status = 'loading';
          entry.error = null;
          notify(entry.key);
          entry.retryTimer = deps.setTimer(() => {
            entry.retryTimer = null;
            if (entries.get(entry.key) !== entry || entry.generation !== runGen) return;
            enqueue(entry, entry.priority);
            drainQueue();
          }, delayMs);
          return;
        }

        entry.status = 'error';
        entry.error = err instanceof Error && err.message ? err.message : 'Preview unavailable';
        clearSignalListeners(entry);
        settlePromise(entry, null);
        notify(entry.key);
      } finally {
        drainQueue();
      }
    })();
  }

  function drainQueue() {
    while (inFlightKeys.size < maxConcurrent) {
      const nextKey = highQueue.shift() ?? prefetchQueue.shift();
      if (!nextKey) break;
      const entry = entries.get(nextKey);
      if (!entry || entry.status !== 'loading' || inFlightKeys.has(nextKey)) continue;
      startLoad(entry);
    }
  }

  function invalidateDocument(docId: string) {
    const normDocId = docId.toLowerCase();
    docVersions.delete(normDocId);
    const keysToRemove: string[] = [];
    entries.forEach((entry, key) => {
      if (entry.docId === normDocId) {
        keysToRemove.push(key);
      }
    });
    for (const key of keysToRemove) {
      const entry = entries.get(key);
      if (!entry) continue;
      cancelEntryWork(entry);
      disposeEntryMedia(entry);
      removeFromQueue(readyLru, key);
      entries.delete(key);
      notify(key);
    }
  }

  function syncDocumentVersion(docId: string, version: string) {
    const normDocId = docId.toLowerCase();
    const prevVersion = docVersions.get(normDocId);
    if (prevVersion && prevVersion !== version) {
      invalidateDocument(normDocId);
    }
    docVersions.set(normDocId, version);
  }

  function ensureLoaded(params: {
    docId: string;
    version: string;
    pageNumber: number;
    url: string;
    priority?: ThumbnailPriority;
    signal?: AbortSignal;
  }): Promise<string | null> {
    const { docId, version, pageNumber, url, priority = 'high', signal } = params;
    if (!docId || pageNumber < 1 || !url) return Promise.resolve(null);
    if (signal?.aborted) return Promise.resolve(null);

    syncDocumentVersion(docId, version);
    const entry = getOrCreateEntry(docId, version, pageNumber, url);

    if (entry.status === 'ready' && entry.blobUrl) {
      touchReadyLru(entry.key);
      return Promise.resolve(entry.blobUrl);
    }

    if (entry.status === 'error') {
      return Promise.resolve(null);
    }

    if (priority === 'high') {
      entry.priority = 'high';
      clearSignalListeners(entry);
    } else {
      attachOwnerSignal(entry, signal);
    }

    if (entry.status === 'loading' && entry.promise) {
      enqueue(entry, priority);
      drainQueue();
      return entry.promise;
    }

    entry.status = 'loading';
    entry.error = null;
    entry.priority = priority;
    entry.promise = new Promise<string | null>((resolve) => {
      entry.resolvePromise = resolve;
    });
    notify(entry.key);
    enqueue(entry, priority);
    drainQueue();
    return entry.promise;
  }

  function retry(params: {
    docId: string;
    version: string;
    pageNumber: number;
    url: string;
  }): Promise<string | null> {
    const { docId, version, pageNumber, url } = params;
    if (!docId || pageNumber < 1 || !url) return Promise.resolve(null);

    syncDocumentVersion(docId, version);
    const entry = getOrCreateEntry(docId, version, pageNumber, url);
    cancelEntryWork(entry);
    disposeEntryMedia(entry);
    removeFromQueue(readyLru, entry.key);
    entry.url = url;
    entry.retryCount = 0;
    entry.error = null;
    entry.status = 'loading';
    entry.priority = 'high';
    entry.promise = new Promise<string | null>((resolve) => {
      entry.resolvePromise = resolve;
    });
    notify(entry.key);
    enqueue(entry, 'high');
    drainQueue();
    return entry.promise;
  }

  function prefetch(params: {
    docId: string;
    version: string;
    pageNumbers: number[];
    getUrl: (docId: string, pageNumber: number) => string;
    signal?: AbortSignal;
  }) {
    const { docId, version, pageNumbers, getUrl, signal } = params;
    if (!docId || pageNumbers.length === 0 || signal?.aborted) return;

    syncDocumentVersion(docId, version);
    const seen = new Set<number>();
    for (const pageNumber of pageNumbers) {
      if (!Number.isFinite(pageNumber) || pageNumber < 1 || seen.has(pageNumber)) continue;
      seen.add(pageNumber);
      const key = buildThumbnailCacheKey(docId, version, pageNumber);
      const existing = entries.get(key);
      if (existing && (existing.status === 'ready' || existing.status === 'error')) {
        continue;
      }
      if (existing && existing.status === 'loading') {
        attachOwnerSignal(existing, signal);
        continue;
      }
      void ensureLoaded({
        docId,
        version,
        pageNumber,
        url: getUrl(docId, pageNumber),
        priority: 'prefetch',
        signal,
      });
    }
  }

  function getSnapshot(key: string): ThumbnailSnapshot {
    const entry = entries.get(key);
    if (!entry) return IDLE_FALLBACK_SNAPSHOT;
    return entry.snapshot;
  }

  function subscribe(key: string, listener: () => void): () => void {
    let subs = listeners.get(key);
    if (!subs) {
      subs = new Set();
      listeners.set(key, subs);
    }
    subs.add(listener);
    return () => {
      const current = listeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        listeners.delete(key);
      }
    };
  }

  function retain(key: string) {
    const entry = entries.get(key);
    if (entry) entry.refCount += 1;
  }

  function release(key: string) {
    const entry = entries.get(key);
    if (entry && entry.refCount > 0) {
      entry.refCount -= 1;
      if (entry.refCount === 0 && readyLru.length > maxCached) {
        evictIfNeeded();
      }
    }
  }

  function clearAll() {
    docVersions.clear();
    const allKeys = Array.from(entries.keys());
    for (const key of allKeys) {
      const entry = entries.get(key);
      if (!entry) continue;
      cancelEntryWork(entry);
      disposeEntryMedia(entry);
      entries.delete(key);
      notify(key);
    }
    readyLru.length = 0;
    highQueue.length = 0;
    prefetchQueue.length = 0;
    inFlightKeys.clear();
  }

  function getStats() {
    return {
      cachedCount: readyLru.length,
      inFlightCount: inFlightKeys.size,
      highQueuedCount: highQueue.length,
      prefetchQueuedCount: prefetchQueue.length,
      totalEntries: entries.size,
    };
  }

  return {
    syncDocumentVersion,
    ensureLoaded,
    retry,
    prefetch,
    getSnapshot,
    subscribe,
    retain,
    release,
    invalidateDocument,
    clearAll,
    getStats,
  };
}

export const thumbnailCache = createThumbnailCache();

export function invalidateDocumentThumbnails(docId: string) {
  thumbnailCache.invalidateDocument(docId);
}

export function clearAllThumbnails() {
  thumbnailCache.clearAll();
}
