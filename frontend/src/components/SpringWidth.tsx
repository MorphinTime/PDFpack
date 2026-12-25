'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';

interface SpringWidthProps {
  children: React.ReactNode;
  /** Optional className applied to the outer animated wrapper */
  className?: string;
  /** Optional key that replays a subtle content fade/pop when state label swaps */
  contentKey?: string | number;
  /** Additional inline styles for the outer wrapper */
  style?: React.CSSProperties;
}

/**
 * Smoothly animates width changes on intrinsic/auto-width pills and buttons
 * using a crisp spring curve, without clipping borders, focus rings, or shadows.
 */
export const SpringWidth: React.FC<SpringWidthProps> = ({
  children,
  className,
  contentKey,
  style,
}) => {
  const innerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;

    const measure = () => {
      // Use unscaled layout width (offsetWidth/scrollWidth) instead of getBoundingClientRect().
      // Ancestor popIn scale(0.92) or spring-width-swap scale(0.96) shrinks bounding rects on mount
      // and ResizeObserver does not fire when transform animations finish, clipping borders/outlines.
      const next = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth));
      if (next > 0) {
        setWidth((prev) => (prev === next ? prev : next));
      }
    };

    measure();

    const rafId = window.requestAnimationFrame(() => {
      setReady(true);
    });

    const observer = new ResizeObserver(measure);
    observer.observe(inner);

    // Re-measure once custom webfonts finish loading so intrinsic button widths stay accurate
    let cancelled = false;
    if (typeof window.document !== 'undefined' && window.document.fonts?.ready) {
      window.document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  return (
    <div
      className={[
        'spring-width',
        ready ? 'spring-width--ready' : '',
        className || '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: width !== null ? `${width}px` : undefined,
        ...style,
      }}
    >
      <div ref={innerRef} className="spring-width-inner">
        {contentKey !== undefined ? (
          <div key={contentKey} className="spring-width-content">
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
};
