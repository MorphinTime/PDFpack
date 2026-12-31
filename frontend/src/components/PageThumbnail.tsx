'use client';

import React, { useEffect, useState } from 'react';
import { FileImage, RotateCw } from 'lucide-react';
import { useCachedThumbnail } from '../hooks/useCachedThumbnail';
import { MOTION_DUR, MOTION_EASE, prefersReducedMotion } from '../lib/motion';

export interface PageThumbnailProps {
  docId: string;
  version: string;
  pageNumber: number;
  src: string;
  isSideways: boolean;
  effectiveRotation: number;
  priority?: 'high' | 'prefetch';
  enabled?: boolean;
}

export const PageThumbnail: React.FC<PageThumbnailProps> = ({
  docId,
  version,
  pageNumber,
  src,
  isSideways,
  effectiveRotation,
  priority = 'high',
  enabled = true,
}) => {
  const { status, blobUrl, fromCache, error, retry } = useCachedThumbnail({
    docId,
    version,
    pageNumber,
    url: src,
    priority,
    enabled,
  });

  const [revealedUrl, setRevealedUrl] = useState<string | null>(null);
  const currentBlobUrl = status === 'ready' ? blobUrl : null;
  const shouldAnimateReveal = Boolean(currentBlobUrl) && !fromCache;
  const isRevealDone =
    !currentBlobUrl || fromCache || revealedUrl === currentBlobUrl;

  // Fallback timer so the skeleton layer unmounts cleanly when CSS animation events
  // do not fire (e.g., prefers-reduced-motion: reduce or background tab).
  useEffect(() => {
    if (!currentBlobUrl || isRevealDone) return;
    const waitMs = prefersReducedMotion() ? 0 : MOTION_DUR.normal + 60;
    const timer = window.setTimeout(() => {
      setRevealedUrl(currentBlobUrl);
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [currentBlobUrl, isRevealDone]);

  const showSkeleton =
    status === 'idle' || status === 'loading' || (status === 'ready' && !isRevealDone);

  if (status === 'error') {
    return (
      <div
        className="thumb-error"
        role="group"
        aria-label={`Sheet ${pageNumber} preview unavailable`}
        title={error || 'Preview unavailable'}
      >
        <FileImage size={16} strokeWidth={1.5} aria-hidden="true" />
        <span className="thumb-error-label">Preview unavailable</span>
        <button
          type="button"
          className="thumb-retry-btn ui-hit-expand"
          aria-label={`Retry Sheet ${pageNumber} preview`}
          onClick={(e) => {
            e.stopPropagation();
            retry();
          }}
        >
          <RotateCw size={11} strokeWidth={2} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <>
      {showSkeleton && (
        <span
          className="ui-skeleton thumb-skeleton"
          aria-hidden="true"
          data-thumb-skeleton={pageNumber}
        />
      )}
      {currentBlobUrl && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={currentBlobUrl}
          alt=""
          decoding="sync"
          draggable={false}
          className={`thumb-img${shouldAnimateReveal ? ' thumb-img--reveal' : ''}`}
          data-thumb-ready="true"
          data-thumb-cached={fromCache ? 'true' : 'false'}
          onAnimationEnd={() => setRevealedUrl(currentBlobUrl)}
          style={{
            maxWidth: isSideways ? '74px' : '100%',
            maxHeight: isSideways ? '190px' : '100%',
            objectFit: 'contain',
            transform: effectiveRotation !== 0 ? `rotate(${effectiveRotation}deg)` : undefined,
            transition: `transform var(--dur-normal) ${MOTION_EASE.standard}`,
          }}
        />
      )}
    </>
  );
};
