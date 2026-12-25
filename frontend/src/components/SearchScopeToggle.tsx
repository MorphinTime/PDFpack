'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Database, FileText } from 'lucide-react';
import type { SearchScope } from '../types';

interface SearchScopeToggleProps {
  value: SearchScope;
  onChange: (scope: SearchScope) => void;
  vaultCount: number;
}

interface ThumbGeometry {
  left: number;
  right: number;
  top: number;
  height: number;
  ready: boolean;
}

type GlideDirection = 'left' | 'right' | 'none';

/**
 * High-contrast header search scope segmented toggle (`Active PDF` vs `All vault`).
 *
 * Effects (aligned with ui-effect-skill):
 * - Tap Pill Glide: leading edge moves fast, trailing edge catches up with a subtle squash settle.
 * - Toggle Sheen & Icon Pop: directional specular sweep and active icon follow-through on click.
 * - Press Feedback: tactile sink-then-spring on press, fully interruptible on rapid clicks.
 */
export const SearchScopeToggle: React.FC<SearchScopeToggleProps> = ({
  value,
  onChange,
  vaultCount,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const activeBtnRef = useRef<HTMLButtonElement>(null);
  const vaultBtnRef = useRef<HTMLButtonElement>(null);
  const prevLeftRef = useRef<number | null>(null);
  const prevValueRef = useRef<SearchScope>(value);

  const [thumb, setThumb] = useState<ThumbGeometry>({
    left: 0,
    right: 0,
    top: 0,
    height: 0,
    ready: false,
  });
  const [enableTransition, setEnableTransition] = useState(false);
  const [isGliding, setIsGliding] = useState(false);
  const [direction, setDirection] = useState<GlideDirection>('none');
  const [switchSeq, setSwitchSeq] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);

  const measure = useCallback(
    (isSelectionChange: boolean) => {
      const track = trackRef.current;
      const target = value === 'ACTIVE_DOC' ? activeBtnRef.current : vaultBtnRef.current;
      if (!track || !target) return;

      const left = target.offsetLeft;
      const right = Math.max(0, track.clientWidth - (target.offsetLeft + target.offsetWidth));
      const top = target.offsetTop;
      const height = target.offsetHeight;

      if (isSelectionChange && prevLeftRef.current !== null && prevLeftRef.current !== left) {
        setDirection(left > prevLeftRef.current ? 'right' : 'left');
        setIsGliding(true);
      } else if (!isSelectionChange) {
        // Resize / font-load reflow: snap cleanly without triggering elastic stretch
        setIsGliding(false);
      }

      prevLeftRef.current = left;
      setThumb({ left, right, top, height, ready: true });
    },
    [value],
  );

  useLayoutEffect(() => {
    const changed = prevValueRef.current !== value;
    prevValueRef.current = value;
    measure(changed);
    if (changed) {
      setSwitchSeq((seq) => seq + 1);
    }
  }, [value, measure]);

  // Enable transitions after the first painted geometry so mount never flies in from (0, 0)
  useEffect(() => {
    if (!thumb.ready) return;
    const id = requestAnimationFrame(() => setEnableTransition(true));
    return () => cancelAnimationFrame(id);
  }, [thumb.ready]);

  // Re-measure cleanly on container resize (fonts loading, breakpoint shifts, window resize)
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(track);
    return () => ro.disconnect();
  }, [measure]);

  const handleSelect = (next: SearchScope) => {
    if (next === value) return;
    setHasInteracted(true);
    onChange(next);
  };

  const isDocActive = value === 'ACTIVE_DOC';
  const isVaultActive = value === 'ALL_VAULT';

  const thumbClasses = [
    'header-search-scope-pill',
    isVaultActive ? 'header-search-scope-pill--vault' : 'header-search-scope-pill--doc',
    enableTransition && isGliding ? 'header-search-scope-pill--animate' : '',
    direction === 'right'
      ? 'header-search-scope-pill--dir-right'
      : direction === 'left'
        ? 'header-search-scope-pill--dir-left'
        : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={trackRef}
      className={`header-search-scope ${isVaultActive ? 'header-search-scope--vault' : ''}`}
      role="group"
      aria-label="Search scope"
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          className={thumbClasses}
          style={{
            left: `${thumb.left}px`,
            right: `${thumb.right}px`,
            top: `${thumb.top}px`,
            height: `${thumb.height}px`,
          }}
        >
          {hasInteracted && switchSeq > 0 && (
            <span
              key={switchSeq}
              className={`header-search-scope-sheen ${
                direction === 'left' ? 'header-search-scope-sheen--left' : 'header-search-scope-sheen--right'
              }`}
            />
          )}
        </span>
      )}

      <button
        ref={activeBtnRef}
        type="button"
        aria-pressed={isDocActive}
        className={`header-search-scope-btn ${
          isDocActive ? 'header-search-scope-btn--active' : 'header-search-scope-btn--inactive'
        }`}
        onClick={() => handleSelect('ACTIVE_DOC')}
        title="Search only the open PDF"
      >
        <FileText
          size={13}
          strokeWidth={isDocActive ? 2.2 : 1.9}
          className={`header-search-scope-icon ${
            isDocActive && hasInteracted ? 'header-search-scope-icon--pop-doc' : ''
          }`}
          aria-hidden="true"
        />
        <span>Active PDF</span>
      </button>

      <button
        ref={vaultBtnRef}
        type="button"
        aria-pressed={isVaultActive}
        className={`header-search-scope-btn ${
          isVaultActive ? 'header-search-scope-btn--vault-active' : 'header-search-scope-btn--inactive'
        }`}
        onClick={() => handleSelect('ALL_VAULT')}
        title={
          vaultCount > 0
            ? `Search all ${vaultCount} ${vaultCount === 1 ? 'PDF' : 'PDFs'} in the vault`
            : 'Search all PDFs in the vault'
        }
      >
        <Database
          size={13}
          strokeWidth={isVaultActive ? 2.2 : 1.9}
          className={`header-search-scope-icon ${
            isVaultActive && hasInteracted ? 'header-search-scope-icon--pop-vault' : ''
          }`}
          aria-hidden="true"
        />
        <span>All vault</span>
      </button>
    </div>
  );
};
