'use client';

import React from 'react';
import type { SearchHit } from '../../types';
import { RollingNumber } from '../RollingNumber';
import { getTierColor, getTierLabel, type ExportMarkupStyle } from './hitHelpers';

interface HitMetadataPillProps {
  hitBadgeRef: React.RefObject<HTMLDivElement | null>;
  badgeHit: SearchHit;
  badgeGlobalIdx: number;
  activePageNumber: number;
  pos: { top: number; left: number; placeBelow: boolean };
  isExcluded: boolean;
  exportMarkupStyle: ExportMarkupStyle;
}

export const HitMetadataPill: React.FC<HitMetadataPillProps> = ({
  hitBadgeRef,
  badgeHit,
  badgeGlobalIdx,
  activePageNumber,
  pos,
  isExcluded,
  exportMarkupStyle,
}) => {
  const badgeColor = getTierColor(badgeHit.match_tier);
  const confidencePct = Math.round(badgeHit.confidence * 100);
  const markupLabel = isExcluded
    ? null
    : exportMarkupStyle === 'CALLOUT_BOX'
      ? 'BOX'
      : exportMarkupStyle === 'HIGHLIGHT'
        ? 'HL'
        : null;

  return (
    <div
      key={`badge-${badgeGlobalIdx}-${activePageNumber}`}
      ref={hitBadgeRef}
      className="hit-focus-badge-anchor"
      style={{
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        transform: pos.placeBelow ? 'none' : 'translateY(-100%)',
      }}
    >
      <div
        role="status"
        aria-live="polite"
        data-placement={pos.placeBelow ? 'below' : 'above'}
        className="hit-focus-badge"
      >
        <span
          aria-hidden="true"
          className="hit-focus-badge-dot"
          style={{ backgroundColor: badgeColor }}
        />
        <span className="hit-focus-badge-text">{badgeHit.matched_text}</span>
        <span className="hit-focus-badge-meta">
          <RollingNumber value={confidencePct} suffix="%" ariaLive="off" />
        </span>
        <span aria-hidden="true" className="hit-focus-badge-divider" />
        <span className="hit-focus-badge-tier">{getTierLabel(badgeHit.match_tier)}</span>
        {markupLabel && (
          <span
            className={`hit-focus-badge-chip ${
              isExcluded
                ? 'hit-focus-badge-chip--excluded'
                : exportMarkupStyle === 'CALLOUT_BOX'
                  ? 'hit-focus-badge-chip--box'
                  : 'hit-focus-badge-chip--hl'
            }`}
          >
            {markupLabel}
          </span>
        )}
      </div>
    </div>
  );
};
