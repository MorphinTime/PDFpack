'use client';

import React, { useId } from 'react';

export type CreativeLoaderVariant =
  | 'gooey-orbit'
  | 'sliding-puzzle'
  | 'origami-fold'
  | 'liquid-pill'
  | 'block-hop'
  | 'sand-timer'
  | 'pixel-snake'
  | 'soft-dial'
  | 'seed-sprout'
  | 'paper-plane';

export type CreativeLoaderSize = 'xs' | 'sm' | 'md' | 'lg';

export interface CreativeLoaderMeta {
  label: string;
  defaultStatus: string;
}

export const CREATIVE_LOADER_CATALOG: Record<CreativeLoaderVariant, CreativeLoaderMeta> = {
  'gooey-orbit': { label: 'Gooey Orbit', defaultStatus: 'Merging data...' },
  'sliding-puzzle': { label: 'Sliding Puzzle', defaultStatus: 'Shuffling ideas...' },
  'origami-fold': { label: 'Origami Fold', defaultStatus: 'Folding pixels...' },
  'liquid-pill': { label: 'Liquid Pill', defaultStatus: 'Almost there...' },
  'block-hop': { label: 'Block Hop', defaultStatus: 'Hopping along...' },
  'sand-timer': { label: 'Sand Timer', defaultStatus: 'Passing time...' },
  'pixel-snake': { label: 'Pixel Snake', defaultStatus: 'Finding a path...' },
  'soft-dial': { label: 'Soft Dial', defaultStatus: 'Tuning in...' },
  'seed-sprout': { label: 'Seed Sprout', defaultStatus: 'Growing ideas...' },
  'paper-plane': { label: 'Paper Plane', defaultStatus: 'Sending love...' },
};

const SIZE_PX: Record<CreativeLoaderSize, number> = {
  xs: 13,
  sm: 16,
  md: 28,
  lg: 44,
};

export interface CreativeLoaderProps {
  variant: CreativeLoaderVariant;
  size?: CreativeLoaderSize;
  /** Optional status text rendered beside/below the loader. */
  statusText?: string;
  /** Render the catalog default status text when `statusText` is not provided. */
  showDefaultStatus?: boolean;
  /** Optional determinate progress (0..100) for `liquid-pill`. */
  progress?: number;
  /** Stretch `liquid-pill` track to 100% of its parent container. */
  fullWidth?: boolean;
  /** Color CSS variable or `currentColor` (default inherits currentColor). */
  color?: string;
  /** Layout direction when showing status text. */
  layout?: 'inline' | 'stack';
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

const SNAKE_CELLS = [0, 1, 2, 5, 8, 7, 6, 3];
const DIAL_TICKS = [0, 1, 2, 3, 4, 5, 6, 7];

function renderMark(variant: CreativeLoaderVariant, px: number, filterId: string, progress?: number, fullWidth?: boolean) {
  switch (variant) {
    case 'gooey-orbit':
      return (
        <svg
          className="cl-mark cl-gooey-orbit"
          width={px}
          height={px}
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <filter id={filterId}>
              <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="blur" />
              <feColorMatrix
                in="blur"
                mode="matrix"
                values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
                result="goo"
              />
            </filter>
          </defs>
          <g filter={`url(#${filterId})`}>
            <circle cx="16" cy="16" r="5" fill="currentColor" className="cl-gooey-core" />
            <circle cx="16" cy="7" r="3.4" fill="currentColor" className="cl-gooey-sat" />
          </g>
        </svg>
      );

    case 'sliding-puzzle':
      return (
        <span
          className="cl-mark cl-puzzle"
          style={{ width: px, height: px }}
          aria-hidden="true"
        >
          <span className="cl-puzzle-tile cl-puzzle-tile--a" />
          <span className="cl-puzzle-tile cl-puzzle-tile--b" />
          <span className="cl-puzzle-tile cl-puzzle-tile--c" />
          <span className="cl-puzzle-tile cl-puzzle-tile--d" />
          <span className="cl-puzzle-tile cl-puzzle-tile--e" />
          <span className="cl-puzzle-tile cl-puzzle-tile--f" />
          <span className="cl-puzzle-tile cl-puzzle-tile--g" />
          <span className="cl-puzzle-tile cl-puzzle-tile--h" />
        </span>
      );

    case 'origami-fold':
      return (
        <span
          className="cl-mark cl-origami"
          style={{ width: px, height: px }}
          aria-hidden="true"
        >
          <span className="cl-origami-sheet cl-origami-sheet--base" />
          <span className="cl-origami-sheet cl-origami-sheet--fold" />
        </span>
      );

    case 'liquid-pill': {
      const hasProgress = typeof progress === 'number';
      const ratio = hasProgress ? Math.max(0.08, Math.min(1, progress / 100)) : 0.65;
      return (
        <span
          className={`cl-mark cl-liquid-pill${hasProgress ? ' cl-liquid-pill--determinate' : ''}`}
          style={{
            width: fullWidth ? '100%' : Math.max(px * 2.2, 34),
            height: fullWidth ? '100%' : Math.max(Math.round(px * 0.42), 7),
          }}
          aria-hidden="true"
        >
          <span
            className="cl-liquid-pill-fill"
            style={hasProgress ? { transform: `scaleX(${ratio})` } : undefined}
          >
            <span className="cl-liquid-pill-wave" />
          </span>
        </span>
      );
    }

    case 'block-hop':
      return (
        <span
          className="cl-mark cl-block-hop"
          style={{ height: px, gap: Math.max(2, Math.round(px * 0.16)) }}
          aria-hidden="true"
        >
          <span
            className="cl-block-hop-item"
            style={{ width: Math.max(3, Math.round(px * 0.24)), height: Math.max(3, Math.round(px * 0.24)) }}
          />
          <span
            className="cl-block-hop-item"
            style={{ width: Math.max(3, Math.round(px * 0.24)), height: Math.max(3, Math.round(px * 0.24)) }}
          />
          <span
            className="cl-block-hop-item"
            style={{ width: Math.max(3, Math.round(px * 0.24)), height: Math.max(3, Math.round(px * 0.24)) }}
          />
        </span>
      );

    case 'sand-timer':
      return (
        <svg
          className="cl-mark cl-sand-timer"
          width={px}
          height={px}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M6 3h12M6 21h12M7.5 3.5c0 4.2 3.2 6.8 4.5 8.5 1.3-1.7 4.5-4.3 4.5-8.5M7.5 20.5c0-4.2 3.2-6.8 4.5-8.5 1.3 1.7 4.5 4.3 4.5 8.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path className="cl-sand-top" d="M9.4 6.2h5.2L12 10.6z" fill="currentColor" />
          <line className="cl-sand-stream" x1="12" y1="11.2" x2="12" y2="18.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path className="cl-sand-bottom" d="M8.8 19.6h6.4L12 15.6z" fill="currentColor" />
        </svg>
      );

    case 'pixel-snake':
      return (
        <span
          className="cl-mark cl-snake"
          style={{ width: px, height: px }}
          aria-hidden="true"
        >
          {Array.from({ length: 9 }).map((_, idx) => {
            const pathIndex = SNAKE_CELLS.indexOf(idx);
            const delay = pathIndex >= 0 ? pathIndex * -110 : 0;
            return (
              <span
                key={idx}
                className={`cl-snake-cell${pathIndex >= 0 ? ' cl-snake-cell--path' : ''}`}
                style={pathIndex >= 0 ? { animationDelay: `${delay}ms` } : undefined}
              />
            );
          })}
        </span>
      );

    case 'soft-dial':
      return (
        <svg
          className="cl-mark cl-dial"
          width={px}
          height={px}
          viewBox="0 0 28 28"
          fill="none"
          aria-hidden="true"
        >
          {DIAL_TICKS.map((idx) => (
            <line
              key={idx}
              x1="14"
              y1="2.5"
              x2="14"
              y2="5.5"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              transform={`rotate(${idx * 45} 14 14)`}
              className="cl-dial-tick"
              style={{ animationDelay: `${idx * 100}ms` }}
            />
          ))}
          <g className="cl-dial-knob">
            <circle cx="14" cy="14" r="5.5" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="14" cy="10.8" r="1.4" fill="currentColor" />
          </g>
        </svg>
      );

    case 'seed-sprout':
      return (
        <svg
          className="cl-mark cl-sprout"
          width={px}
          height={px}
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 21h12l-1.5 7h-9z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
            className="cl-sprout-pot"
          />
          <line
            x1="16"
            y1="21"
            x2="16"
            y2="11"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="cl-sprout-stem"
          />
          <path
            d="M16 15.5c-4.5 0-6-3-6-5.5 2.5 0 6 1 6 5.5z"
            fill="currentColor"
            className="cl-sprout-leaf cl-sprout-leaf--left"
          />
          <path
            d="M16 13.5c4.5 0 6-3 6-5.5-2.5 0-6 1-6 5.5z"
            fill="currentColor"
            className="cl-sprout-leaf cl-sprout-leaf--right"
          />
          <circle cx="16" cy="8.5" r="2.6" fill="currentColor" className="cl-sprout-bloom" />
        </svg>
      );

    case 'paper-plane':
      return (
        <svg
          className="cl-mark cl-paper-plane"
          width={Math.round(px * 1.4)}
          height={px}
          viewBox="0 0 42 26"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M7 13c0-4.2 3.3-7.5 7.4-7.5 4.4 0 6.6 7.5 13.2 7.5 4.1 0 7.4-3.3 7.4-7.5M35 13c0 4.2-3.3 7.5-7.4 7.5-4.4 0-6.6-7.5-13.2-7.5C10.3 13 7 16.3 7 20.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            opacity="0.28"
          />
          <path
            className="cl-plane-trail"
            d="M7 13c0-4.2 3.3-7.5 7.4-7.5 4.4 0 6.6 7.5 13.2 7.5 4.1 0 7.4-3.3 7.4-7.5s-3.3-7.5-7.4-7.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <g className="cl-plane-craft">
            <path d="M-4.5 -3L5 0L-4.5 3L-2.4 0Z" fill="currentColor" />
          </g>
        </svg>
      );
  }
}

/**
 * Unified Creative Loader component housing all 10 UI-Effect catalog loaders.
 * Pure CSS + semantic SVG using `currentColor` / design tokens and full
 * `prefers-reduced-motion: reduce` fallback.
 */
export const CreativeLoader: React.FC<CreativeLoaderProps> = ({
  variant,
  size = 'sm',
  statusText,
  showDefaultStatus = false,
  progress,
  fullWidth = false,
  color,
  layout = 'inline',
  className,
  style,
  ariaLabel,
}) => {
  const reactId = useId();
  const filterId = `cl-goo-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const px = SIZE_PX[size];
  const resolvedText = statusText ?? (showDefaultStatus ? CREATIVE_LOADER_CATALOG[variant].defaultStatus : undefined);

  const rootClass = [
    'cl-root',
    `cl-root--${layout}`,
    fullWidth ? 'cl-root--full' : '',
    className || '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={rootClass}
      style={{ color, ...style }}
      role={ariaLabel || resolvedText ? 'status' : undefined}
      aria-label={ariaLabel}
      aria-hidden={!ariaLabel && !resolvedText ? true : undefined}
    >
      {renderMark(variant, px, filterId, progress, fullWidth)}
      {resolvedText && <span className="cl-status">{resolvedText}</span>}
    </span>
  );
};

export const GooeyOrbitLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="gooey-orbit" {...props} />
);
export const SlidingPuzzleLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="sliding-puzzle" {...props} />
);
export const OrigamiFoldLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="origami-fold" {...props} />
);
export const LiquidPillLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="liquid-pill" {...props} />
);
export const BlockHopLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="block-hop" {...props} />
);
export const SandTimerLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="sand-timer" {...props} />
);
export const PixelSnakeLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="pixel-snake" {...props} />
);
export const SoftDialLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="soft-dial" {...props} />
);
export const SeedSproutLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="seed-sprout" {...props} />
);
export const PaperPlaneLoader: React.FC<Omit<CreativeLoaderProps, 'variant'>> = (props) => (
  <CreativeLoader variant="paper-plane" {...props} />
);
