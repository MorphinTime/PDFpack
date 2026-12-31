'use client';

import React from 'react';
import { Check, FileText, Plus } from 'lucide-react';
import { getPageThumbnailUrl } from '../../lib/api';
import {
  formatHitOriginLabel,
  formatHitSourceLabel,
  getMatchTierExplanation,
} from '../../lib/searchOptions';
import type { SearchHit, SearchResponse, SearchScope } from '../../types';
import { launchCadStampFlight, triggerMarkupButtonPulse } from '../CadStampOverlay';
import { RollingNumber } from '../RollingNumber';
import { launchSheetFlight, launchSheetReturnFlight } from '../SheetFlightOverlay';
import { getTierBadge } from './matchHelpers';

interface MatchHitCardProps {
  hit: SearchHit;
  idx: number;
  activeHitIndex: number;
  searchResponse: SearchResponse;
  searchScope: SearchScope;
  activeDocumentId: string | undefined;
  activeDocumentFilename: string | undefined;
  exportMarkupStyle: 'CALLOUT_BOX' | 'HIGHLIGHT' | 'NONE';
  isExcluded: boolean;
  isInWorkPack: boolean;
  cardIdx: number;
  revIdx: number;
  setCardRef: (idx: number, el: HTMLDivElement | null) => void;
  setActiveHit: (idx: number) => void;
  toggleWorkpackSheetForDoc: (
    docId: string,
    pageNumber: number,
    fallback?: { filename?: string; totalPages?: number; sha256?: string }
  ) => Promise<'added' | 'removed' | null>;
  toggleHitExclusionForExport: (hitIndex: number) => void;
}

export const MatchHitCard: React.FC<MatchHitCardProps> = ({
  hit,
  idx,
  activeHitIndex,
  searchResponse,
  searchScope,
  activeDocumentId,
  activeDocumentFilename,
  exportMarkupStyle,
  isExcluded,
  isInWorkPack,
  cardIdx,
  revIdx,
  setCardRef,
  setActiveHit,
  toggleWorkpackSheetForDoc,
  toggleHitExclusionForExport,
}) => {
  const isTarget = activeHitIndex === idx;
  const badge = getTierBadge(hit.match_tier);
  const isVaultMode = searchScope === 'ALL_VAULT' || Boolean(hit.filename);
  const docName = hit.filename || activeDocumentFilename || 'Document';
  const targetDocId = hit.document_id || activeDocumentId;

  const isSyntheticSnippet =
    !hit.context_snippet ||
    /^(MATCH|PHRASE|BUBBLE TAG|FUZZY)\s*\[.*\]\s*(FOUND|RECORDED)\s*ON\s*PAGE/i.test(hit.context_snippet.trim()) ||
    hit.context_snippet.trim().toLowerCase() === hit.matched_text.trim().toLowerCase();
  const hasRealContext = !isSyntheticSnippet && hit.context_snippet.trim().length > 0;

  const confidencePct = Math.round(hit.confidence * 100);
  const isNotableTier = hit.match_tier !== 'EXACT_NATIVE';
  const isMarkedForExport = !isExcluded && exportMarkupStyle !== 'NONE';
  const exportLabel = exportMarkupStyle === 'CALLOUT_BOX' ? 'CAD Box' : 'Highlight';

  const sheetCount = (() => {
    const byPage = searchResponse?.facets?.by_page;
    const pageEntry = byPage?.find(
      (p) =>
        p.page_number === hit.page_number &&
        (!hit.document_id || p.document_id.toLowerCase() === hit.document_id.toLowerCase())
    );
    return (
      pageEntry?.count ??
      searchResponse.hits.filter(
        (h) =>
          h.page_number === hit.page_number &&
          (!hit.document_id ||
            !h.document_id ||
            h.document_id.toLowerCase() === hit.document_id.toLowerCase())
      ).length
    );
  })();

  return (
    <div
      ref={(el) => setCardRef(idx, el)}
      className="pane-card-slot"
      style={
        {
          '--card-i': cardIdx,
          '--card-rev-i': revIdx,
        } as React.CSSProperties
      }
    >
      <div
        className={`pane-card-item ui-card${isTarget ? ' pane-card-item--active' : ''}`}
        tabIndex={0}
        data-selected={isTarget ? 'true' : undefined}
        onClick={() => setActiveHit(idx)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setActiveHit(idx);
          }
        }}
        style={{
          borderRadius: 'var(--radius-sm)',
          padding: '9px 10px 9px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          cursor: 'pointer',
          position: 'relative',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            minWidth: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
            <span
              style={{
                fontSize: '14px',
                fontWeight: 600,
                color: 'var(--ink)',
                textDecoration: 'none',
                lineHeight: 1.25,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
              }}
            >
              {hit.matched_text}
            </span>
            {isNotableTier && (
              <span
                title={`${badge.label} ${confidencePct}%`}
                aria-label={`${badge.label} match, ${confidencePct}% confidence`}
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: badge.dotColor,
                  flexShrink: 0,
                }}
              />
            )}
          </div>

          {!isTarget && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <span
                className={`hit-status-chip${isInWorkPack ? ' hit-status-chip--pack' : ' hit-status-chip--neutral'}`}
              >
                {isInWorkPack && <Check size={10} strokeWidth={2.8} aria-hidden="true" />}
                <span>{isInWorkPack ? 'In pack' : 'Not in pack'}</span>
              </span>
              {isMarkedForExport && (
                <span
                  className={`hit-status-chip${
                    exportMarkupStyle === 'CALLOUT_BOX'
                      ? ' hit-status-chip--cad'
                      : ' hit-status-chip--highlight'
                  }`}
                >
                  <span>{exportLabel}</span>
                </span>
              )}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '11px',
            lineHeight: 1.3,
            color: 'var(--muted)',
            minWidth: 0,
          }}
        >
          {isVaultMode && (
            <>
              <FileText
                size={11}
                color={isTarget ? 'var(--ink)' : 'var(--faint)'}
                style={{ flexShrink: 0 }}
                aria-hidden="true"
              />
              <span
                title={docName}
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                  flex: '0 1 auto',
                }}
              >
                {docName}
              </span>
              <span style={{ color: 'var(--faint)', flexShrink: 0 }} aria-hidden="true">
                ·
              </span>
            </>
          )}
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
              fontWeight: 500,
              color: isTarget ? 'var(--ink)' : 'var(--muted)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            Sheet <RollingNumber value={hit.page_number} ariaLive="off" />
            {sheetCount > 1 && (
              <span style={{ color: 'var(--faint)', marginLeft: '5px' }}>
                · {sheetCount} on sheet
              </span>
            )}
          </span>
        </div>

        <div
          className="hit-card-expand"
          data-open={isTarget ? 'true' : 'false'}
          aria-hidden={!isTarget}
        >
          <div className="hit-card-expand-clip">
            <div className="hit-card-expand-inner">
              <div className="hit-card-meta-grid">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--faint)', lineHeight: 1.2 }}>
                    Match
                  </span>
                  <span
                    title={getMatchTierExplanation(hit.match_tier, confidencePct)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: badge.color,
                      lineHeight: 1.3,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span
                      style={{
                        width: '6px',
                        height: '6px',
                        borderRadius: '50%',
                        backgroundColor: badge.dotColor,
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span>{badge.label}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                      <RollingNumber value={confidencePct} suffix="%" ariaLive="off" />
                    </span>
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--faint)', lineHeight: 1.2 }}>
                    Found in
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      lineHeight: 1.3,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {formatHitOriginLabel(hit)}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '2px',
                    minWidth: 0,
                    textAlign: 'right',
                  }}
                >
                  <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--faint)', lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                    Source
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      lineHeight: 1.3,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {formatHitSourceLabel(hit)}
                  </span>
                </div>
              </div>

              <div className="hit-card-actions-row">
                <button
                  type="button"
                  className="workpack-toggle-btn"
                  tabIndex={isTarget ? 0 : -1}
                  aria-pressed={isInWorkPack}
                  aria-label={
                    isInWorkPack
                      ? `Sheet ${hit.page_number} is in WorkPack. Remove from WorkPack`
                      : `Add Sheet ${hit.page_number} to WorkPack`
                  }
                  title={
                    isInWorkPack
                      ? 'In WorkPack — click to remove this sheet'
                      : 'Add this sheet to WorkPack'
                  }
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!targetDocId) return;
                    const btnEl = e.currentTarget;
                    const btnRect = btnEl.getBoundingClientRect();
                    const thumbUrl = getPageThumbnailUrl(targetDocId, hit.page_number);
                    const wpThumbRect = isInWorkPack
                      ? window.document
                          .querySelector<HTMLElement>(
                            `[data-workpack-sheet-thumb="${targetDocId}_p${hit.page_number}"], [data-workpack-sheet-thumb="${targetDocId}_pg${hit.page_number}"]`
                          )
                          ?.getBoundingClientRect() ?? null
                      : null;
                    const outcome = await toggleWorkpackSheetForDoc(
                      targetDocId,
                      hit.page_number,
                      { filename: docName }
                    );
                    if (outcome === 'added') {
                      triggerMarkupButtonPulse(btnEl, 'apply', 'WORKPACK');
                      launchSheetFlight({
                        documentId: targetDocId,
                        pageNumber: hit.page_number,
                        sourceRect: btnRect,
                        thumbnailUrl: thumbUrl,
                      });
                    } else if (outcome === 'removed') {
                      triggerMarkupButtonPulse(btnEl, 'remove', 'WORKPACK');
                      launchSheetReturnFlight({
                        documentId: targetDocId,
                        pageNumber: hit.page_number,
                        sourceRect: wpThumbRect || btnRect,
                        thumbnailUrl: thumbUrl,
                      });
                    }
                  }}
                >
                  {isInWorkPack ? (
                    <Check size={12} strokeWidth={2.6} aria-hidden="true" />
                  ) : (
                    <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
                  )}
                  <span>{isInWorkPack ? 'In WorkPack' : 'Add to WorkPack'}</span>
                </button>

                {exportMarkupStyle !== 'NONE' && (
                  <button
                    type="button"
                    className={`hit-card-markup-btn${exportMarkupStyle !== 'CALLOUT_BOX' ? ' hit-card-markup-btn--highlight' : ''}`}
                    tabIndex={isTarget ? 0 : -1}
                    onClick={(e) => {
                      e.stopPropagation();
                      const btnEl = e.currentTarget;
                      const btnRect = btnEl.getBoundingClientRect();
                      const stampStyle: 'CALLOUT_BOX' | 'HIGHLIGHT' =
                        exportMarkupStyle === 'CALLOUT_BOX' ? 'CALLOUT_BOX' : 'HIGHLIGHT';
                      const action: 'apply' | 'remove' = isExcluded ? 'apply' : 'remove';

                      toggleHitExclusionForExport(idx);
                      triggerMarkupButtonPulse(btnEl, action, stampStyle);
                      launchCadStampFlight({
                        style: stampStyle,
                        action,
                        hitIndex: idx,
                        sourceRect: btnRect,
                      });
                    }}
                    aria-label={
                      isExcluded
                        ? `Apply ${exportLabel} to this match`
                        : `Remove ${exportLabel} from this match`
                    }
                    aria-pressed={!isExcluded}
                    title={
                      isExcluded
                        ? `Click to apply ${exportLabel} for export`
                        : `${exportLabel} applied — click to remove`
                    }
                  >
                    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <rect
                        className="export-check-box"
                        x="1.75"
                        y="1.75"
                        width="16.5"
                        height="16.5"
                        rx="4.25"
                        strokeWidth="1.9"
                      />
                      <path
                        className="export-check-tick"
                        d="M5.75 10.25L8.75 13.25L14.25 7"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>{exportLabel}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {(hit.matched_spec?.equivalence || (typeof hit.edit_distance === 'number' && hit.edit_distance > 0)) && (
          <div className="hit-card-extra-badges">
            {hit.matched_spec?.equivalence && (
              <span className="hit-card-mini-badge" title="Equivalent nominal pipe size">
                {hit.matched_spec.equivalence}
              </span>
            )}
            {typeof hit.edit_distance === 'number' && hit.edit_distance > 0 && (
              <span className="hit-card-mini-badge" title="Character edits from your query">
                {hit.edit_distance} {hit.edit_distance === 1 ? 'edit' : 'edits'}
              </span>
            )}
          </div>
        )}

        {hasRealContext && (
          <div className="hit-card-context">
            {(() => {
              const offs = hit.highlight_offsets;
              if (!offs || offs.length === 0) return hit.context_snippet;
              const [h0, h1] = offs[0];
              if (h0 < 0 || h1 <= h0 || h1 > hit.context_snippet.length) {
                return hit.context_snippet;
              }
              return (
                <>
                  {hit.context_snippet.slice(0, h0)}
                  <mark className="hit-card-context-mark">
                    {hit.context_snippet.slice(h0, h1)}
                  </mark>
                  {hit.context_snippet.slice(h1)}
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
};
