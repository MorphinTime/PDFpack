'use client';

import React from 'react';

const DIGIT_REEL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export interface RollingNumberProps {
  /** Number or numeric string (e.g. 42, "1,234", "98.5"). Non-digit characters stay static inline. */
  value: number | string;
  /** Optional prefix rendered inline before the rolling digits (e.g. "#"). */
  prefix?: string;
  /** Optional suffix rendered inline after the rolling digits (e.g. "%", "ms", " DPI"). */
  suffix?: string;
  /** Screen-reader announcement override (defaults to `${prefix}${value}${suffix}`). */
  ariaLabel?: string;
  /** Live region politeness. Defaults to "polite"; pass "off" for rapid continuous tickers or nested button labels. */
  ariaLive?: 'polite' | 'off';
  /** Optional ARIA role (e.g. "status" for standalone counters). */
  role?: React.AriaRole;
  /** Stagger delay between sequential digits in ms (ui-effect-skill catalog default: 100ms). */
  staggerMs?: number;
  /** Optional className for the outer wrapper. */
  className?: string;
  /** Optional inline styles for the outer wrapper. */
  style?: React.CSSProperties;
}

/**
 * Shared Rolling Number digit reel (ui-effect-skill: "Roll, don't jump").
 *
 * - Each digit slides vertically on a 0-9 reel with a sequential 100ms stagger.
 * - Pure CSS transform driven directly by `value` (no setState in effects, interruptible mid-roll).
 * - Right-aligned positional keys keep ones aligned with ones when digit length changes.
 * - Honors `prefers-reduced-motion: reduce` via CSS guard.
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({
  value,
  prefix,
  suffix,
  ariaLabel,
  ariaLive = 'polite',
  role,
  staggerMs = 100,
  className,
  style,
}) => {
  const text = String(value);
  const chars = Array.from(text);
  const isPolite = ariaLive === 'polite';
  const accessibleText = ariaLabel ?? `${prefix ?? ''}${text}${suffix ?? ''}`;

  let digitOrdinal = 0;

  return (
    <span
      className={className ? `rolling-number ${className}` : 'rolling-number'}
      style={style}
      role={role}
      aria-live={isPolite ? 'polite' : undefined}
      aria-atomic={isPolite ? true : undefined}
      aria-label={role ? accessibleText : undefined}
    >
      {!role && <span className="sr-only">{accessibleText}</span>}
      <span className="rolling-number-track" aria-hidden="true">
        {prefix && <span className="rolling-number-affix">{prefix}</span>}
        {chars.map((char, idx) => {
          const rightKey = `pos-${chars.length - idx}`;
          if (char >= '0' && char <= '9') {
            const digit = Number(char);
            const delayMs = digitOrdinal * staggerMs;
            digitOrdinal += 1;
            return (
              <span key={rightKey} className="rolling-number-slot">
                <span
                  className="rolling-number-reel"
                  style={{
                    transform: `translate3d(0, ${-digit * 1.25}em, 0)`,
                    transitionDelay: `${delayMs}ms`,
                  }}
                >
                  {DIGIT_REEL.map((n) => (
                    <span key={n} className="rolling-number-digit">
                      {n}
                    </span>
                  ))}
                </span>
              </span>
            );
          }
          return (
            <span key={`${rightKey}-${char}`} className="rolling-number-static">
              {char}
            </span>
          );
        })}
        {suffix && <span className="rolling-number-affix">{suffix}</span>}
      </span>
    </span>
  );
};
