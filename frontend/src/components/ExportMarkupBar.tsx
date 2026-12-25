'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SquareSlash } from 'lucide-react';
import type { MarkupStyle } from '../types';

type SelectionState = 'all' | 'none' | 'partial';

const DIGIT_REEL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

interface RollingCountProps {
  value: number;
  total: number;
  isOff: boolean;
  label: string;
}

const RollingCount: React.FC<RollingCountProps> = ({ value, total, isOff, label }) => {
  const digits = String(value).split('');

  return (
    <span
      className={`export-batch-count${isOff ? ' export-batch-count--off' : ''}`}
      role="status"
      aria-live="polite"
      aria-label={`${value} of ${total} matches included in ${label} export`}
    >
      <span className="export-batch-count-num" aria-hidden="true">
        {digits.map((char, idx) => {
          const digit = Number(char);
          return (
            <span key={`pos-${digits.length - idx}`} className="export-batch-digit-slot">
              <span
                className="export-batch-digit-reel"
                style={{
                  transform: `translate3d(0, ${-digit * 1.25}em, 0)`,
                  transitionDelay: `${idx * 100}ms`,
                }}
              >
                {DIGIT_REEL.map((n) => (
                  <span key={n} className="export-batch-digit">
                    {n}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
      <span className="export-batch-count-total" aria-hidden="true">
        /{total}
      </span>
    </span>
  );
};

interface ExportMarkupBarProps {
  markupStyle: Exclude<MarkupStyle, 'NONE'>;
  includedCount: number;
  totalCount: number;
  onSelectAll: () => void;
  onSelectNone: () => void;
}

/**
 * Batch export markup toolbar below the Matches header.
 *
 * Clearly distinguishes active selection state across all three states:
 * - all: solid semantic pill behind All + animated tick draw
 * - partial: pill retracted, indeterminate dash on All, both buttons clickable
 * - none: solid dark ink pill behind None, unchecked box on All
 *
 * Effects (ui-effect-skill):
 * - Tap Pill Glide (leading edge first, trailing edge spring follow-through)
 * - Origin Awareness (pops directly at target when entering from partial)
 * - Success Tick (box fill + stroke-dashoffset checkmark draw, 470ms total)
 * - Rolling Number (sequential 100ms digit stagger)
 * - Button Press ("Sink, then spring")
 */
export const ExportMarkupBar: React.FC<ExportMarkupBarProps> = ({
  markupStyle,
  includedCount,
  totalCount,
  onSelectAll,
  onSelectNone,
}) => {
  const isCadBox = markupStyle === 'CALLOUT_BOX';
  const modeLabel = isCadBox ? 'CAD Box' : 'Highlight';
  const selectionState: SelectionState =
    includedCount >= totalCount ? 'all' : includedCount === 0 ? 'none' : 'partial';
  const isAll = selectionState === 'all';
  const isNone = selectionState === 'none';
  const ratio = totalCount > 0 ? Math.min(1, Math.max(0, includedCount / totalCount)) : 0;

  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const sheenRef = useRef<HTMLSpanElement>(null);
  const allBtnRef = useRef<HTMLButtonElement>(null);
  const noneBtnRef = useRef<HTMLButtonElement>(null);
  const prevStateRef = useRef<SelectionState | null>(null);
  const interactedRef = useRef(false);
  const [nonePopSeq, setNonePopSeq] = useState(0);

  const applyTargetRect = useCallback((targetState: 'all' | 'none') => {
    const track = trackRef.current;
    const pillEl = pillRef.current;
    const target = targetState === 'all' ? allBtnRef.current : noneBtnRef.current;
    if (!track || !pillEl || !target) return false;

    const left = target.offsetLeft;
    const right = Math.max(0, track.clientWidth - (target.offsetLeft + target.offsetWidth));
    const top = target.offsetTop;
    const height = target.offsetHeight;

    pillEl.style.left = `${left}px`;
    pillEl.style.right = `${right}px`;
    pillEl.style.top = `${top}px`;
    pillEl.style.height = `${height}px`;
    return true;
  }, []);

  useLayoutEffect(() => {
    const pillEl = pillRef.current;
    const sheenEl = sheenRef.current;
    if (!pillEl) return;

    const prev = prevStateRef.current;
    prevStateRef.current = selectionState;

    if (selectionState === 'partial') {
      pillEl.dataset.motion = 'snap';
      pillEl.dataset.dir = 'none';
      if (prev === null) {
        pillEl.dataset.ready = 'false';
      }
      return;
    }

    if (prev === null) {
      // Initial mount: position immediately before paint with zero slide-in
      pillEl.dataset.motion = 'snap';
      pillEl.dataset.dir = 'none';
      if (applyTargetRect(selectionState)) {
        pillEl.dataset.ready = 'true';
      }
      return;
    }

    if (prev === selectionState) {
      applyTargetRect(selectionState);
      return;
    }

    if ((prev === 'all' && selectionState === 'none') || (prev === 'none' && selectionState === 'all')) {
      const dir = selectionState === 'none' ? 'right' : 'left';
      pillEl.dataset.dir = dir;
      pillEl.dataset.motion = 'glide';
      pillEl.dataset.ready = 'true';
      applyTargetRect(selectionState);

      if (interactedRef.current && sheenEl) {
        sheenEl.dataset.sheen = 'none';
        void sheenEl.offsetWidth;
        sheenEl.dataset.sheen = dir;
      }
      return;
    }

    // Coming from partial: snap straight to clicked button and pop in place (Origin Awareness)
    pillEl.dataset.dir = 'none';
    pillEl.dataset.motion = 'snap';
    pillEl.dataset.ready = 'true';
    applyTargetRect(selectionState);
    void pillEl.offsetWidth;
    pillEl.dataset.motion = 'pop';
  }, [selectionState, applyTargetRect]);

  // Keep pill aligned cleanly on container resize / font load without elastic stretch
  useEffect(() => {
    const track = trackRef.current;
    const pillEl = pillRef.current;
    if (!track || !pillEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const current = prevStateRef.current;
      if (!current || current === 'partial') return;
      pillEl.dataset.motion = 'snap';
      pillEl.dataset.dir = 'none';
      if (applyTargetRect(current)) {
        pillEl.dataset.ready = 'true';
      }
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [applyTargetRect]);

  const handleSelectAll = () => {
    if (isAll) return;
    interactedRef.current = true;
    onSelectAll();
  };

  const handleSelectNone = () => {
    if (isNone) return;
    interactedRef.current = true;
    setNonePopSeq((seq) => seq + 1);
    onSelectNone();
  };

  const trackClasses = [
    'export-batch-seg',
    isAll
      ? isCadBox
        ? 'export-batch-seg--all-cad'
        : 'export-batch-seg--all-highlight'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const pillTone = isNone ? 'none' : isCadBox ? 'cad' : 'highlight';

  const modeClasses = [
    'export-batch-mode',
    isNone
      ? 'export-batch-mode--off'
      : isCadBox
        ? 'export-batch-mode--cad'
        : 'export-batch-mode--highlight',
  ].join(' ');

  return (
    <div
      className="export-batch-bar"
      data-selection={selectionState}
      data-markup-mode={isCadBox ? 'cad' : 'highlight'}
    >
      {/* Left: label, mode token chip, and rolling inclusion counter */}
      <div className="export-batch-meta">
        <span className="export-batch-label">Export</span>
        <span className={modeClasses}>{modeLabel}</span>
        <RollingCount
          value={includedCount}
          total={totalCount}
          isOff={isNone}
          label={modeLabel}
        />
      </div>

      {/* Right: segmented All / None control with Tap Pill Glide */}
      <div
        ref={trackRef}
        className={trackClasses}
        role="group"
        aria-label="Export markup selection"
      >
        <span
          ref={pillRef}
          aria-hidden="true"
          className="export-batch-pill"
          data-tone={pillTone}
          data-visible={selectionState === 'partial' ? 'false' : 'true'}
          data-ready="false"
          data-motion="snap"
          data-dir="none"
        >
          <span
            ref={sheenRef}
            className="export-batch-sheen"
            data-sheen="none"
          />
        </span>

        <button
          ref={allBtnRef}
          type="button"
          aria-pressed={isAll}
          className={[
            'export-batch-btn',
            isAll
              ? 'export-batch-btn--active'
              : 'export-batch-btn--inactive',
            !isCadBox ? 'export-batch-btn--highlight-mode' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={handleSelectAll}
          title={isAll ? 'All matches are included in PDF export' : 'Include all matches in PDF export'}
        >
          <svg
            className="export-batch-check"
            data-state={selectionState}
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              className="export-batch-check-box"
              x="1.5"
              y="1.5"
              width="13"
              height="13"
              rx="3"
              strokeWidth="1.75"
            />
            <path
              className="export-batch-check-dash"
              d="M4.75 8H11.25"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
            <path
              className="export-batch-check-tick"
              d="M4.5 8.2L7 10.7L11.6 5.6"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>All</span>
        </button>

        <button
          ref={noneBtnRef}
          type="button"
          aria-pressed={isNone}
          className={[
            'export-batch-btn',
            isNone
              ? 'export-batch-btn--active export-batch-btn--none-active'
              : 'export-batch-btn--inactive',
          ].join(' ')}
          onClick={handleSelectNone}
          title={isNone ? 'No matches are included in PDF export' : 'Exclude all matches from PDF export'}
        >
          <SquareSlash
            key={nonePopSeq}
            size={11.5}
            strokeWidth={isNone ? 2.25 : 1.9}
            className={`export-batch-none-icon${
              isNone && nonePopSeq > 0 ? ' export-batch-icon-pop' : ''
            }`}
            aria-hidden="true"
          />
          <span>None</span>
        </button>
      </div>

      {/* Flush hairline ratio indicator along bottom divider */}
      <span
        aria-hidden="true"
        className={`export-batch-progress${
          isCadBox ? ' export-batch-progress--cad' : ' export-batch-progress--highlight'
        }`}
        style={{ transform: `scaleX(${ratio})` }}
      />
    </div>
  );
};
