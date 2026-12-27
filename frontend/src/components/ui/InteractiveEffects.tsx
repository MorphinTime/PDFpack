'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../lib/motion';

function canUseFinePointer(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return (
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    !prefersReducedMotion()
  );
}

/* ==========================================================================
   1. MAGNETIC BUTTON (Direct ref transform writes — zero React re-renders)
   ========================================================================== */

export interface MagneticButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Max outer lean distance in px (keep subtle 3–6px for workspace polish). */
  strength?: number;
  /** Optional inner label shift factor (fraction of outer lean). */
  innerFactor?: number;
  children: React.ReactNode;
}

export const MagneticButton = React.forwardRef<HTMLButtonElement, MagneticButtonProps>(
  function MagneticButton(
    { strength = 6, innerFactor = 0.6, className, children, disabled, onPointerMove, onPointerLeave, ...rest },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLButtonElement | null>(null);
    const labelRef = useRef<HTMLSpanElement | null>(null);

    const setRefs = useCallback(
      (node: HTMLButtonElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef]
    );

    const reset = useCallback(() => {
      if (innerRef.current) {
        innerRef.current.style.translate = '';
      }
      if (labelRef.current) {
        labelRef.current.style.translate = '';
      }
    }, []);

    useEffect(() => {
      if (disabled) reset();
    }, [disabled, reset]);

    const handleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
      onPointerMove?.(e);
      if (disabled || !canUseFinePointer()) return;
      const el = innerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = ((e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2));
      const ny = ((e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2));
      const tx = Math.max(-1, Math.min(1, nx)) * strength;
      const ty = Math.max(-1, Math.min(1, ny)) * (strength * 0.75);
      el.style.translate = `${tx.toFixed(2)}px ${ty.toFixed(2)}px`;
      if (labelRef.current) {
        labelRef.current.style.translate = `${(tx * innerFactor).toFixed(2)}px ${(ty * innerFactor).toFixed(2)}px`;
      }
    };

    const handleLeave = (e: React.PointerEvent<HTMLButtonElement>) => {
      onPointerLeave?.(e);
      reset();
    };

    return (
      <button
        ref={setRefs}
        disabled={disabled}
        className={`ui-magnetic${className ? ` ${className}` : ''}`}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        {...rest}
      >
        <span ref={labelRef} className="ui-magnetic-inner">
          {children}
        </span>
      </button>
    );
  }
);

/* ==========================================================================
   2. VELOCITY TILT HOOK (Direct ref rotate writes — zero React re-renders)
   ========================================================================== */

export function useVelocityTilt<T extends HTMLElement>(maxDeg = 6, sensitivity = 12) {
  const ref = useRef<T | null>(null);
  const lastXRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const onMove = useCallback(
    (clientX: number) => {
      const el = ref.current;
      if (!el || prefersReducedMotion()) return;
      const now = performance.now();
      if (lastXRef.current !== null) {
        const dt = Math.max(8, now - lastTimeRef.current);
        const vx = (clientX - lastXRef.current) / dt; // px/ms
        const deg = Math.max(-maxDeg, Math.min(maxDeg, vx * sensitivity));
        el.style.rotate = `${deg.toFixed(2)}deg`;
      }
      lastXRef.current = clientX;
      lastTimeRef.current = now;
    },
    [maxDeg, sensitivity]
  );

  const onReset = useCallback(() => {
    lastXRef.current = null;
    if (ref.current) {
      ref.current.style.rotate = '';
    }
  }, []);

  return { ref, onMove, onReset };
}

/* ==========================================================================
   3. LIQUID HEART / FAVORITE BUTTON (Sloshing liquid fill + pop + count)
   ========================================================================== */

export interface LiquidHeartButtonProps {
  active: boolean;
  onToggle: () => void;
  count?: number;
  ariaLabel: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  size?: number;
}

export const LiquidHeartButton: React.FC<LiquidHeartButtonProps> = ({
  active,
  onToggle,
  count,
  ariaLabel,
  title,
  disabled = false,
  className,
  size = 16,
}) => {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      data-active={active ? 'true' : 'false'}
      className={`ui-liquid-heart${className ? ` ${className}` : ''}`}
      onClick={onToggle}
    >
      <span className="ui-liquid-heart-icon" aria-hidden="true" style={{ width: size, height: size }}>
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" className="ui-liquid-heart-outline">
          <path
            d="M12 20.5s-7.4-4.5-9.2-8.7C1.4 8.5 3.6 5 7 5c2 0 3.7 1.1 5 2.7C13.3 6.1 15 5 17 5c3.4 0 5.6 3.5 4.2 6.8-1.8 4.2-9.2 8.7-9.2 8.7Z"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
        </svg>
        <span className="ui-liquid-heart-fill-mask">
          <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className="ui-liquid-heart-fill-svg">
            <path d="M12 20.5s-7.4-4.5-9.2-8.7C1.4 8.5 3.6 5 7 5c2 0 3.7 1.1 5 2.7C13.3 6.1 15 5 17 5c3.4 0 5.6 3.5 4.2 6.8-1.8 4.2-9.2 8.7-9.2 8.7Z" />
          </svg>
        </span>
      </span>
      {typeof count === 'number' && <span className="ui-liquid-heart-count">{count}</span>}
    </button>
  );
};

/* ==========================================================================
   4. BUTTON TO PROGRESS (GPU scaleX fill overlay inside any action button)
   ========================================================================== */

export interface ButtonProgressFillProps {
  active: boolean;
  /** Optional determinate progress 0..100; omits for indeterminate sweep. */
  progress?: number;
}

export const ButtonProgressFill: React.FC<ButtonProgressFillProps> = ({ active, progress }) => {
  if (!active) return null;
  const hasDeterminate = typeof progress === 'number';
  const ratio = hasDeterminate ? Math.max(0.04, Math.min(1, progress / 100)) : 1;

  return (
    <span
      className={`ui-btn-progress${hasDeterminate ? ' ui-btn-progress--determinate' : ' ui-btn-progress--indeterminate'}`}
      aria-hidden="true"
    >
      <span
        className="ui-btn-progress-bar"
        style={hasDeterminate ? { transform: `scaleX(${ratio})` } : undefined}
      />
    </span>
  );
};
