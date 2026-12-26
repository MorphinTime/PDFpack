'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { prefersReducedMotion } from '../../lib/motion';
import { useVelocityTilt } from './InteractiveEffects';

export interface CarouselProps {
  ariaLabel: string;
  autoPlayMs?: number;
  className?: string;
  children: React.ReactNode;
}

export const Carousel: React.FC<CarouselProps> = ({
  ariaLabel,
  autoPlayMs,
  className,
  children,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const { ref: tiltRef, onMove: tiltMove, onReset: tiltReset } = useVelocityTilt<HTMLDivElement>(2.2, 6);
  const dragStartRef = useRef<{ x: number; scrollLeft: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);

  const syncBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setAtStart(el.scrollLeft <= 2);
    setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    syncBounds();
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncBounds]);

  useEffect(() => {
    if (!autoPlayMs || userPaused || hoverPaused || dragging || prefersReducedMotion()) return;
    const id = window.setInterval(() => {
      const el = trackRef.current;
      if (!el) return;
      const step = Math.max(160, Math.round(el.clientWidth * 0.8));
      if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 2) {
        el.scrollTo({ left: 0, behavior: 'smooth' });
      } else {
        el.scrollBy({ left: step, behavior: 'smooth' });
      }
    }, autoPlayMs);
    return () => window.clearInterval(id);
  }, [autoPlayMs, userPaused, hoverPaused, dragging]);

  const scrollByPage = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(160, Math.round(el.clientWidth * 0.8));
    el.scrollBy({ left: dir * step, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };

  return (
    <div
      className={`ui-carousel${className ? ` ${className}` : ''}`}
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      onPointerEnter={() => setHoverPaused(true)}
      onPointerLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={() => setHoverPaused(false)}
    >
      <div className="ui-carousel-track-wrap">
        <span className="ui-carousel-fade ui-carousel-fade--left" data-hidden={atStart ? 'true' : undefined} aria-hidden="true" />
        <div
          ref={(node) => {
            trackRef.current = node;
            tiltRef.current = node;
          }}
          className="ui-carousel-track"
          data-dragging={dragging ? 'true' : undefined}
          onScroll={syncBounds}
          onPointerDown={(e) => {
            if (e.button !== 0 || !trackRef.current) return;
            dragStartRef.current = { x: e.clientX, scrollLeft: trackRef.current.scrollLeft };
            setDragging(true);
          }}
          onPointerMove={(e) => {
            if (!dragStartRef.current || !trackRef.current) return;
            trackRef.current.scrollLeft = dragStartRef.current.scrollLeft - (e.clientX - dragStartRef.current.x);
            tiltMove(e.clientX);
          }}
          onPointerUp={() => {
            dragStartRef.current = null;
            tiltReset();
            setDragging(false);
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
            tiltReset();
            setDragging(false);
          }}
        >
          {children}
        </div>
        <span className="ui-carousel-fade ui-carousel-fade--right" data-hidden={atEnd ? 'true' : undefined} aria-hidden="true" />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
        {autoPlayMs && (
          <button
            type="button"
            className="ui-page-item"
            aria-label={userPaused ? 'Play carousel' : 'Pause carousel'}
            onClick={() => setUserPaused((p) => !p)}
          >
            {userPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          className="ui-page-item"
          disabled={atStart}
          aria-label="Previous items"
          onClick={() => scrollByPage(-1)}
        >
          <ChevronLeft size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ui-page-item"
          disabled={atEnd}
          aria-label="Next items"
          onClick={() => scrollByPage(1)}
        >
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
