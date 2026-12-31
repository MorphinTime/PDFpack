'use client';

import React, { useRef } from 'react';
import { Check } from 'lucide-react';
import type { CoverPageConfig } from '../../types';
import { getNextRovingIndex } from '../ui/helpers';
import { FRAME_COLOR_OPTIONS, StudioGlidePill } from './StudioControls';

interface CoverPageHeaderTabProps {
  tabSwitchSeq: number;
  tabSlideDir: 'initial' | 'from-right' | 'from-left';
  coverPageConfig: CoverPageConfig;
  patchConfig: (patch: Partial<CoverPageConfig>) => void;
  patchHeader: (key: 'title' | 'subtitle', val: string) => void;
}

export const CoverPageHeaderTab: React.FC<CoverPageHeaderTabProps> = ({
  tabSwitchSeq,
  tabSlideDir,
  coverPageConfig,
  patchConfig,
  patchHeader,
}) => {
  const marginSegRef = useRef<HTMLDivElement | null>(null);

  return (
    <div
      key={`header-${tabSwitchSeq}`}
      id="cp-panel-header"
      role="tabpanel"
      aria-labelledby="cp-tab-header"
      className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
    >
      <div className="cp-card cp-controls-card cp-section-cascade" style={{ animationDelay: '0ms' }}>
        <div className="cp-controls-section" style={{ paddingTop: '14px' }}>
          <label htmlFor="cp-header-title" className="cp-field-label">Cover page title</label>
          <input
            id="cp-header-title"
            type="text"
            value={coverPageConfig.header.title}
            onChange={(e) => patchHeader('title', e.target.value)}
            placeholder="Cover sheet title"
            className="cp-input"
          />
        </div>

        <div className="cp-controls-divider" />

        <div className="cp-controls-section">
          <label htmlFor="cp-header-subtitle" className="cp-field-label">Cover page subtitle</label>
          <input
            id="cp-header-subtitle"
            type="text"
            value={coverPageConfig.header.subtitle}
            onChange={(e) => patchHeader('subtitle', e.target.value)}
            placeholder="Subtitle"
            className="cp-input"
          />
        </div>
      </div>

      <div className="cp-card cp-controls-card cp-section-cascade" style={{ animationDelay: '50ms' }}>
        <div className="cp-controls-section" style={{ paddingTop: '14px' }}>
          <span id="cp-frame-color-label" className="cp-field-label">Outer frame color</span>
          <div
            role="group"
            aria-labelledby="cp-frame-color-label"
            className="cp-swatch-grid"
          >
            {FRAME_COLOR_OPTIONS.map((opt) => {
              const isSelected =
                (opt.rgb === null && coverPageConfig.frame_color === null) ||
                (opt.rgb !== null &&
                  coverPageConfig.frame_color !== null &&
                  JSON.stringify(opt.rgb) === JSON.stringify(coverPageConfig.frame_color));
              return (
                <button
                  key={opt.name}
                  type="button"
                  aria-pressed={isSelected}
                  className="cp-swatch-btn"
                  onClick={() => patchConfig({ frame_color: opt.rgb })}
                >
                  <span
                    aria-hidden="true"
                    className="cp-swatch-chip"
                    style={{ backgroundColor: opt.hex }}
                  >
                    {isSelected && (
                      <Check key="sel" size={11} strokeWidth={3} className="cp-swatch-check" />
                    )}
                  </span>
                  <span style={{ fontSize: '12px', fontWeight: isSelected ? 600 : 500, color: 'var(--ink)', lineHeight: 1.25 }}>
                    {opt.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="cp-controls-divider" />

        <div className="cp-controls-section">
          <span id="cp-margin-label" className="cp-field-label">Page margin</span>
          <div
            ref={marginSegRef}
            className="cp-seg-track"
            role="radiogroup"
            aria-labelledby="cp-margin-label"
          >
            <StudioGlidePill
              containerRef={marginSegRef}
              activeKey={coverPageConfig.margin || 36}
              activeSelector='[aria-checked="true"]'
              variant="seg"
            />
            {(
              [
                { pt: 24, label: 'Compact (24 pt)' },
                { pt: 36, label: 'Standard (36 pt)' },
                { pt: 48, label: 'Spacious (48 pt)' },
              ] as const
            ).map((m, idx, arr) => {
              const isSel = (coverPageConfig.margin || 36) === m.pt;
              return (
                <button
                  key={m.pt}
                  type="button"
                  role="radio"
                  aria-checked={isSel}
                  tabIndex={isSel ? 0 : -1}
                  className="cp-seg-btn"
                  onClick={() => patchConfig({ margin: m.pt })}
                  onKeyDown={(e) => {
                    const next = getNextRovingIndex(idx, e.key, arr.length, 'horizontal');
                    if (next !== null) {
                      e.preventDefault();
                      patchConfig({ margin: arr[next].pt });
                      marginSegRef.current
                        ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]
                        ?.focus();
                    }
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
