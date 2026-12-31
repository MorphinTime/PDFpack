'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  buildThumbnailCacheKey,
  getDefaultIdleSnapshot,
  thumbnailCache,
  type ThumbnailPriority,
  type ThumbnailSnapshot,
} from '../lib/thumbnailCache';

const SERVER_IDLE_SNAPSHOT: ThumbnailSnapshot = getDefaultIdleSnapshot('');

export interface UseCachedThumbnailOptions {
  docId: string | null | undefined;
  version: string;
  pageNumber: number;
  url: string;
  priority?: ThumbnailPriority;
  enabled?: boolean;
}

export interface CachedThumbnailState extends ThumbnailSnapshot {
  /** True when the thumbnail was already decoded in cache when this hook mounted/switched to it. */
  fromCache: boolean;
  retry: () => void;
}

export function useCachedThumbnail({
  docId,
  version,
  pageNumber,
  url,
  priority = 'high',
  enabled = true,
}: UseCachedThumbnailOptions): CachedThumbnailState {
  const key = useMemo(() => {
    if (!docId || pageNumber < 1 || !url) return '';
    return buildThumbnailCacheKey(docId, version, pageNumber);
  }, [docId, version, pageNumber, url]);

  // Capture whether this key was already decoded before this mount so revisits skip fade/skeleton.
  const [cachedAtMount] = useState<string>(() => {
    if (!key) return '';
    const snap = thumbnailCache.getSnapshot(key);
    return snap.status === 'ready' && snap.blobUrl ? key : '';
  });

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!key) return () => {};
      return thumbnailCache.subscribe(key, onStoreChange);
    },
    [key]
  );

  const getSnap = useCallback(() => {
    if (!key) return SERVER_IDLE_SNAPSHOT;
    return thumbnailCache.getSnapshot(key);
  }, [key]);

  const snapshot = useSyncExternalStore(
    subscribe,
    getSnap,
    () => SERVER_IDLE_SNAPSHOT
  );

  useEffect(() => {
    if (!enabled || !docId || !key || !url) return;

    const current = thumbnailCache.getSnapshot(key);
    if (current.status !== 'ready' && current.status !== 'error') {
      void thumbnailCache.ensureLoaded({
        docId,
        version,
        pageNumber,
        url,
        priority,
      });
    }
    thumbnailCache.retain(key);

    return () => {
      thumbnailCache.release(key);
    };
  }, [enabled, docId, version, pageNumber, url, key, priority]);

  const retry = useCallback(() => {
    if (!docId || !url || pageNumber < 1) return;
    void thumbnailCache.retry({ docId, version, pageNumber, url });
  }, [docId, version, pageNumber, url]);

  const fromCache =
    key !== '' &&
    cachedAtMount === key &&
    snapshot.status === 'ready' &&
    Boolean(snapshot.blobUrl);

  return {
    ...snapshot,
    key,
    fromCache,
    retry,
  };
}
