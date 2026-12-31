import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDocumentVersion,
  buildPrefetchPlan,
  buildThumbnailCacheKey,
  createThumbnailCache,
} from '../thumbnailCache.ts';

const SRC = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeResponse(status = 200, body = 'png'): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'image/png' },
  });
}

function flushMicrotasks() {
  return new Promise((r) => setImmediate(r));
}

describe('thumbnailCache pipeline', () => {
  it('buildPrefetchPlan prioritizes Sheets 2-4 ahead of need without duplicating active sheet', () => {
    const plan = buildPrefetchPlan({
      pageNumbers: [1, 2, 3, 4, 5, 6, 7, 8],
      activePageNumber: 1,
      maxPrefetch: 6,
    });
    assert.deepEqual(plan, [2, 3, 4]);

    const midPlan = buildPrefetchPlan({
      pageNumbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      activePageNumber: 7,
      lookaheadEndIndex: 8,
      maxPrefetch: 6,
    });
    assert.deepEqual(midPlan, [2, 3, 4, 8, 9, 10]);
  });

  it('deduplicates concurrent requests for Sheets 2-4 across prefetch and visible consumers', async () => {
    let blobSeq = 0;
    const fetchCalls: string[] = [];
    const decodeCalls: string[] = [];

    const cache = createThumbnailCache({
      fetcher: async (url) => {
        fetchCalls.push(url);
        return makeResponse(200, url);
      },
      createObjectURL: () => `blob:thumb-${++blobSeq}`,
      revokeObjectURL: () => {},
      decodeImage: async (blobUrl) => {
        decodeCalls.push(blobUrl);
        return { width: 400, height: 280 };
      },
    });

    cache.prefetch({
      docId: 'doc-1',
      version: 'hash-a',
      pageNumbers: [2, 3, 4],
      getUrl: (d, p) => `/api/${d}/pages/${p}/thumbnail`,
    });

    const p2A = cache.ensureLoaded({
      docId: 'doc-1',
      version: 'hash-a',
      pageNumber: 2,
      url: '/api/doc-1/pages/2/thumbnail',
      priority: 'high',
    });
    const p2B = cache.ensureLoaded({
      docId: 'doc-1',
      version: 'hash-a',
      pageNumber: 2,
      url: '/api/doc-1/pages/2/thumbnail',
      priority: 'high',
    });

    const [urlA, urlB] = await Promise.all([p2A, p2B]);
    assert.equal(urlA, urlB);
    assert.equal(fetchCalls.filter((u) => u.includes('/pages/2/')).length, 1);
    assert.equal(decodeCalls.length, 3);
  });

  it('holds status as loading until image decode resolves (decode-before-swap)', async () => {
    const decodeGate = deferred<{ width: number; height: number }>();
    const revoked: string[] = [];
    const statuses: string[] = [];

    const cache = createThumbnailCache({
      fetcher: async () => makeResponse(200, 'img'),
      createObjectURL: () => 'blob:sheet-2',
      revokeObjectURL: (u) => revoked.push(u),
      decodeImage: () => decodeGate.promise,
    });

    const key = buildThumbnailCacheKey('doc-1', 'hash-a', 2);
    cache.subscribe(key, () => statuses.push(cache.getSnapshot(key).status));

    const loadPromise = cache.ensureLoaded({
      docId: 'doc-1',
      version: 'hash-a',
      pageNumber: 2,
      url: '/api/doc-1/pages/2/thumbnail',
    });

    await flushMicrotasks();
    // Fetch has resolved, decode has NOT resolved yet -> must still be loading with no blobUrl
    const midSnap = cache.getSnapshot(key);
    assert.equal(midSnap.status, 'loading');
    assert.equal(midSnap.blobUrl, null);

    // Complete decode -> now swaps to ready with blobUrl
    decodeGate.resolve({ width: 420, height: 300 });
    const finalUrl = await loadPromise;
    assert.equal(finalUrl, 'blob:sheet-2');
    assert.equal(cache.getSnapshot(key).status, 'ready');
    assert.equal(cache.getSnapshot(key).blobUrl, 'blob:sheet-2');
    assert.deepEqual(statuses, ['loading', 'ready']);
    assert.deepEqual(revoked, []);
  });

  it('enforces bounded concurrency and promotes high-priority requests ahead of prefetch', async () => {
    let active = 0;
    let maxActive = 0;
    const started: string[] = [];
    const gates = new Map<string, ReturnType<typeof deferred<Response>>>();

    const cache = createThumbnailCache({
      maxConcurrent: 2,
      fetcher: (url) => {
        started.push(url);
        active += 1;
        maxActive = Math.max(maxActive, active);
        const gate = deferred<Response>();
        gates.set(url, gate);
        return gate.promise.finally(() => {
          active -= 1;
        });
      },
      createObjectURL: (() => {
        let i = 0;
        return () => `blob:${++i}`;
      })(),
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 100, height: 80 }),
    });

    cache.prefetch({
      docId: 'doc-1',
      version: 'v1',
      pageNumbers: [2, 3, 4, 5],
      getUrl: (_, p) => `/p${p}`,
    });
    // High-priority request for page 1 while 4 & 5 are still queued
    void cache.ensureLoaded({
      docId: 'doc-1',
      version: 'v1',
      pageNumber: 1,
      url: '/p1',
      priority: 'high',
    });

    await flushMicrotasks();
    assert.equal(maxActive, 2);
    assert.deepEqual(started, ['/p2', '/p3']);

    // Finish /p2 -> /p1 (high priority) must run before /p4 and /p5
    gates.get('/p2')!.resolve(makeResponse());
    await flushMicrotasks();
    assert.deepEqual(started, ['/p2', '/p3', '/p1']);

    gates.get('/p3')!.resolve(makeResponse());
    gates.get('/p1')!.resolve(makeResponse());
    await flushMicrotasks();
    gates.get('/p4')!.resolve(makeResponse());
    gates.get('/p5')!.resolve(makeResponse());
    await flushMicrotasks();

    assert.equal(maxActive, 2);
    assert.deepEqual(started, ['/p2', '/p3', '/p1', '/p4', '/p5']);
  });

  it('cancels unretained prefetch requests on abort without killing mounted subscribers', async () => {
    const abortedUrls: string[] = [];
    const gates = new Map<string, ReturnType<typeof deferred<Response>>>();

    const cache = createThumbnailCache({
      maxConcurrent: 3,
      fetcher: (url, init) => {
        const gate = deferred<Response>();
        gates.set(url, gate);
        init.signal.addEventListener('abort', () => {
          abortedUrls.push(url);
          gate.reject(new DOMException('aborted', 'AbortError'));
        });
        return gate.promise;
      },
      createObjectURL: (() => {
        let i = 0;
        return () => `blob:${++i}`;
      })(),
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 100, height: 80 }),
    });

    const controller = new AbortController();
    cache.prefetch({
      docId: 'doc-1',
      version: 'v1',
      pageNumbers: [2, 3, 4],
      getUrl: (_, p) => `/p${p}`,
      signal: controller.signal,
    });

    // Simulate a mounted card subscribing to Sheet 2
    const key2 = buildThumbnailCacheKey('doc-1', 'v1', 2);
    cache.retain(key2);

    controller.abort();
    await flushMicrotasks();

    // Sheets 3 and 4 (unretained prefetch-only) were aborted; Sheet 2 stayed alive
    assert.deepEqual(abortedUrls.sort(), ['/p3', '/p4']);
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('doc-1', 'v1', 3)).status, 'idle');
    assert.equal(cache.getSnapshot(key2).status, 'loading');

    gates.get('/p2')!.resolve(makeResponse());
    await flushMicrotasks();
    assert.equal(cache.getSnapshot(key2).status, 'ready');
  });

  it('serves cached decoded thumbnails immediately without refetch and preserves referential stability', async () => {
    let fetches = 0;
    const cache = createThumbnailCache({
      fetcher: async () => {
        fetches += 1;
        return makeResponse();
      },
      createObjectURL: () => 'blob:cached-3',
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 300, height: 210 }),
    });

    const key = buildThumbnailCacheKey('doc-1', 'sha-1', 3);
    const first = await cache.ensureLoaded({
      docId: 'doc-1',
      version: 'sha-1',
      pageNumber: 3,
      url: '/p3',
    });
    const snapA = cache.getSnapshot(key);
    const second = await cache.ensureLoaded({
      docId: 'doc-1',
      version: 'sha-1',
      pageNumber: 3,
      url: '/p3',
    });
    const snapB = cache.getSnapshot(key);

    assert.equal(first, 'blob:cached-3');
    assert.equal(second, 'blob:cached-3');
    assert.equal(fetches, 1);
    assert.strictEqual(snapA, snapB);
  });

  it('invalidates and revokes stale blobs when document version changes or document is deleted', async () => {
    const revoked: string[] = [];
    let blobSeq = 0;

    const cache = createThumbnailCache({
      fetcher: async () => makeResponse(),
      createObjectURL: () => `blob:item-${++blobSeq}`,
      revokeObjectURL: (u) => revoked.push(u),
      decodeImage: async () => ({ width: 200, height: 150 }),
    });

    const v1 = buildDocumentVersion({ document_id: 'doc-1', sha256: 'hash-1', file_size_bytes: 100 });
    const v2 = buildDocumentVersion({ document_id: 'doc-1', sha256: 'hash-2', file_size_bytes: 120 });
    assert.notEqual(v1, v2);
    // Stable across indexing status changes (sha256 unchanged)
    assert.equal(
      buildDocumentVersion({ document_id: 'doc-1', sha256: 'hash-1', file_size_bytes: 100 }),
      v1
    );

    await cache.ensureLoaded({ docId: 'doc-1', version: v1, pageNumber: 2, url: '/d1/p2' });
    await cache.ensureLoaded({ docId: 'doc-2', version: 'other', pageNumber: 2, url: '/d2/p2' });
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('doc-1', v1, 2)).status, 'ready');

    // Version change for doc-1 revokes doc-1 only, leaving doc-2 untouched
    cache.syncDocumentVersion('doc-1', v2);
    assert.deepEqual(revoked, ['blob:item-1']);
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('doc-1', v1, 2)).status, 'idle');
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('doc-2', 'other', 2)).status, 'ready');

    // Pending decode invalidated before completion must revoke its blobUrl and stay idle
    const gate3 = deferred<{ width: number; height: number }>();
    const revoked3: string[] = [];
    const cache3 = createThumbnailCache({
      fetcher: async () => makeResponse(),
      createObjectURL: () => 'blob:stale-decode',
      revokeObjectURL: (u) => revoked3.push(u),
      decodeImage: () => gate3.promise,
    });
    const staleLoad = cache3.ensureLoaded({ docId: 'doc-3', version: 'v1', pageNumber: 4, url: '/d3/p4' });
    await flushMicrotasks();
    cache3.invalidateDocument('doc-3');
    gate3.resolve({ width: 100, height: 100 });
    assert.equal(await staleLoad, null);
    assert.deepEqual(revoked3, ['blob:stale-decode']);
    assert.equal(cache3.getSnapshot(buildThumbnailCacheKey('doc-3', 'v1', 4)).status, 'idle');
  });

  it('evicts oldest unretained LRU entries while protecting mounted entries', async () => {
    const revoked: string[] = [];
    let seq = 0;
    const cache = createThumbnailCache({
      maxCached: 2,
      fetcher: async () => makeResponse(),
      createObjectURL: () => `blob:${++seq}`,
      revokeObjectURL: (u) => revoked.push(u),
      decodeImage: async () => ({ width: 100, height: 80 }),
    });

    await cache.ensureLoaded({ docId: 'd', version: 'v', pageNumber: 1, url: '/1' });
    const key1 = buildThumbnailCacheKey('d', 'v', 1);
    cache.retain(key1); // Sheet 1 is mounted -> must not be evicted

    await cache.ensureLoaded({ docId: 'd', version: 'v', pageNumber: 2, url: '/2' });
    await cache.ensureLoaded({ docId: 'd', version: 'v', pageNumber: 3, url: '/3' });

    assert.deepEqual(revoked, ['blob:2']);
    assert.equal(cache.getSnapshot(key1).status, 'ready');
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('d', 'v', 2)).status, 'idle');
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('d', 'v', 3)).status, 'ready');

    cache.release(key1);
  });

  it('auto-retries transient errors while keeping loading state, then recovers or supports manual retry', async () => {
    let attempts = 0;
    const timerCbs: Array<() => void> = [];
    const observedStatuses: string[] = [];

    const cache = createThumbnailCache({
      maxAutoRetries: 2,
      retryBackoffMs: [10, 20],
      fetcher: async () => {
        attempts += 1;
        if (attempts <= 2) return makeResponse(503, 'busy');
        return makeResponse(200, 'ok');
      },
      createObjectURL: () => 'blob:recovered',
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 250, height: 180 }),
      setTimer: (cb) => {
        timerCbs.push(cb);
        return timerCbs.length as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
    });

    const key = buildThumbnailCacheKey('doc-r', 'v1', 2);
    cache.subscribe(key, () => observedStatuses.push(cache.getSnapshot(key).status));

    const p = cache.ensureLoaded({ docId: 'doc-r', version: 'v1', pageNumber: 2, url: '/p2' });
    await flushMicrotasks();
    assert.equal(cache.getSnapshot(key).status, 'loading');
    assert.equal(cache.getSnapshot(key).retryCount, 1);
    timerCbs.shift()!();
    await flushMicrotasks();
    assert.equal(cache.getSnapshot(key).status, 'loading');
    assert.equal(cache.getSnapshot(key).retryCount, 2);
    timerCbs.shift()!();
    await p;

    assert.equal(attempts, 3);
    assert.equal(cache.getSnapshot(key).status, 'ready');
    // Never flashed 'error' during transient retries
    assert.equal(observedStatuses.includes('error'), false);

    // Exhausted retries -> error state -> manual retry succeeds
    let failCount = 0;
    const failTimers: Array<() => void> = [];
    const cache2 = createThumbnailCache({
      maxAutoRetries: 1,
      retryBackoffMs: [10],
      fetcher: async () => {
        failCount += 1;
        if (failCount <= 2) return makeResponse(500, 'err');
        return makeResponse(200, 'ok');
      },
      createObjectURL: () => 'blob:manual-ok',
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 200, height: 150 }),
      setTimer: (cb) => {
        failTimers.push(cb);
        return failTimers.length as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
    });
    const k2 = buildThumbnailCacheKey('doc-e', 'v1', 4);
    const p2 = cache2.ensureLoaded({ docId: 'doc-e', version: 'v1', pageNumber: 4, url: '/p4' });
    await flushMicrotasks();
    failTimers.shift()!();
    await p2;
    assert.equal(cache2.getSnapshot(k2).status, 'error');

    const recovered = await cache2.retry({ docId: 'doc-e', version: 'v1', pageNumber: 4, url: '/p4' });
    assert.equal(recovered, 'blob:manual-ok');
    assert.equal(cache2.getSnapshot(k2).status, 'ready');
  });

  it('does not auto-retry non-retryable HTTP 404 or 401 errors', async () => {
    let calls404 = 0;
    let calls401 = 0;
    const cache = createThumbnailCache({
      maxAutoRetries: 2,
      fetcher: async (url) => {
        if (url === '/404') {
          calls404 += 1;
          return makeResponse(404, 'missing');
        }
        calls401 += 1;
        return makeResponse(401, 'unauth');
      },
      createObjectURL: () => 'blob:never',
      revokeObjectURL: () => {},
      decodeImage: async () => ({ width: 100, height: 100 }),
    });

    await cache.ensureLoaded({ docId: 'd', version: 'v', pageNumber: 2, url: '/404' });
    await cache.ensureLoaded({ docId: 'd', version: 'v', pageNumber: 3, url: '/401' });
    assert.equal(calls404, 1);
    assert.equal(calls401, 1);
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('d', 'v', 2)).status, 'error');
    assert.equal(cache.getSnapshot(buildThumbnailCacheKey('d', 'v', 3)).status, 'error');
  });

  it('wires skeleton shimmer, decode-before-swap fade, reduced motion, prefetch, and invalidation in UI', () => {
    const thumbComp = read('components/PageThumbnail.tsx');
    const rail = read('components/ThumbnailRail.tsx');
    const viewport = read('components/PdfViewport.tsx');
    const css = read('app/styles/03-panes-and-overlays.css');
    const tokens = read('app/styles/01-base-tokens.css');
    const docSlice = read('store/slices/documentAndUploadSlice.ts');
    const vaultSlice = read('store/slices/vaultAndBatchSlice.ts');

    // Skeleton shimmer until revealed, instant on cache hit, accessible retry button
    assert.match(thumbComp, /ui-skeleton thumb-skeleton/);
    assert.match(thumbComp, /decoding="sync"/);
    assert.match(thumbComp, /shouldAnimateReveal = Boolean\(currentBlobUrl\) && !fromCache/);
    assert.match(thumbComp, /e\.stopPropagation\(\)/);
    assert.match(thumbComp, /Retry Sheet \$\{pageNumber\} preview/);

    // Rail prefetches Sheets 2-4, syncs version, and avoids mounting hidden thumbs while collapsed
    assert.match(rail, /buildPrefetchPlan\(/);
    assert.match(rail, /thumbnailCache\.prefetch\(/);
    assert.match(rail, /thumbnailCache\.syncDocumentVersion\(/);
    assert.match(rail, /isThumbnailRailCollapsed \?/);
    assert.doesNotMatch(rail, /loading="lazy"/);

    // Viewport shares Sheet 1 thumbnail via cache instead of issuing a duplicate hidden <img>
    assert.match(viewport, /useCachedThumbnail\(/);
    assert.doesNotMatch(viewport, /setThumbLoaded/);

    // CSS uses tokens, fixed height (no CLS), full-frame skeleton overriding .ui-skeleton, opacity fade, and reduced-motion guard
    assert.match(css, /\.thumb-frame\s*\{[\s\S]*?height:\s*84px;/);
    assert.match(css, /\.thumb-frame\s+\.thumb-skeleton\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?width:\s*100%;[\s\S]*?height:\s*100%;/);
    assert.match(css, /@keyframes thumb-fade-in/);
    assert.match(css, /\.thumb-img--reveal\s*\{[\s\S]*?animation:\s*thumb-fade-in var\(--dur-normal\)/);
    assert.match(tokens, /\.thumb-img--reveal\s*\{[\s\S]*?animation:\s*none\s*!important;/);

    // Store slices invalidate thumbnails on purge/delete/empty/wipe
    assert.match(docSlice, /invalidateDocumentThumbnails\(doc\.document_id\)/);
    assert.match(vaultSlice, /invalidateDocumentThumbnails\(docId\)/);
    assert.match(vaultSlice, /clearAllThumbnails\(\)/);
  });
});
