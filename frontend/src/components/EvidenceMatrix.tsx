'use client';

import React, { useState } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { MatchTier, SearchHit } from '../types';
import { Target, ExternalLink, ShieldCheck, HelpCircle } from 'lucide-react';

export const EvidenceMatrix: React.FC = () => {
  const {
    searchResponse,
    activeHitIndex,
    setActiveHit,
    jumpToNextHit,
    jumpToPrevHit,
  } = useWorkstationStore();

  const [activeTab, setActiveTab] = useState<'ALL' | 'EXACT' | 'LOOKALIKE'>('ALL');

  const filteredHits = searchResponse.hits.filter((h) => {
    if (activeTab === 'EXACT') {
      return h.match_tier === 'EXACT_NATIVE' || h.match_tier === 'EXACT_OCR';
    }
    if (activeTab === 'LOOKALIKE') {
      return h.match_tier === 'OCR_CONFUSION' || h.match_tier === 'FUZZY_CANDIDATE';
    }
    return true;
  });

  const getTierBadge = (tier: MatchTier) => {
    switch (tier) {
      case 'EXACT_NATIVE':
        return {
          label: 'EXACT NATIVE',
          bg: 'rgba(16, 185, 129, 0.15)',
          color: 'var(--tier-1-native)',
          border: '1px solid rgba(16, 185, 129, 0.3)',
        };
      case 'EXACT_OCR':
        return {
          label: 'EXACT OCR',
          bg: 'rgba(2, 132, 199, 0.15)',
          color: 'var(--tier-2-ocr)',
          border: '1px solid rgba(2, 132, 199, 0.3)',
        };
      case 'NORMALIZED_VARIANT':
        return {
          label: 'VARIANT',
          bg: 'rgba(245, 158, 11, 0.15)',
          color: 'var(--tier-3-norm)',
          border: '1px solid rgba(245, 158, 11, 0.3)',
        };
      case 'OCR_CONFUSION':
        return {
          label: 'LOOKALIKE CANDIDATE',
          bg: 'rgba(139, 92, 246, 0.15)',
          color: 'var(--tier-4-conf)',
          border: '1px solid rgba(139, 92, 246, 0.3)',
        };
      case 'FUZZY_CANDIDATE':
        return {
          label: 'FUZZY STEM',
          bg: 'rgba(249, 115, 22, 0.15)',
          color: 'var(--tier-5-fuzzy)',
          border: '1px solid rgba(249, 115, 22, 0.3)',
        };
    }
  };

  const exactCount = searchResponse.hits.filter(
    (h) => h.match_tier === 'EXACT_NATIVE' || h.match_tier === 'EXACT_OCR'
  ).length;
  const lookalikeCount = searchResponse.hits.filter(
    (h) => h.match_tier === 'OCR_CONFUSION' || h.match_tier === 'FUZZY_CANDIDATE'
  ).length;

  return (
    <section
      style={{
        width: '320px',
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--bg-panel)',
        borderLeft: '1px solid var(--border-hairline)',
        borderRight: '1px solid var(--border-hairline)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* Pane Header */}
      <div
        style={{
          padding: '12px 14px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-tertiary)' }}>
            Evidence & Match Matrix
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
              {searchResponse.total_hits} Tag Occurrences
            </span>
          </div>
        </div>

        {/* Next / Previous Hit Jump Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <button
            type="button"
            onClick={jumpToPrevHit}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 8px',
              borderRadius: '4px',
              fontSize: '11px',
              cursor: 'pointer',
              fontWeight: 600,
            }}
            title="Hotkey: K"
          >
            Prev [K]
          </button>
          <button
            type="button"
            onClick={jumpToNextHit}
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              padding: '3px 8px',
              borderRadius: '4px',
              fontSize: '11px',
              cursor: 'pointer',
              fontWeight: 600,
            }}
            title="Hotkey: J"
          >
            Next [J]
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div
        style={{
          display: 'flex',
          padding: '6px 10px',
          gap: '6px',
          borderBottom: '1px solid var(--border-hairline)',
          backgroundColor: 'var(--bg-header)',
        }}
      >
        {(['ALL', 'EXACT', 'LOOKALIKE'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            style={{
              flex: 1,
              padding: '4px 6px',
              borderRadius: '4px',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              border: 'none',
              backgroundColor: activeTab === tab ? 'var(--bg-surface-active)' : 'transparent',
              color: activeTab === tab ? '#38bdf8' : 'var(--text-tertiary)',
            }}
          >
            {tab === 'ALL'
              ? `All (${searchResponse.hits.length})`
              : tab === 'EXACT'
              ? `Exact (${exactCount})`
              : `Lookalike (${lookalikeCount})`}
          </button>
        ))}
      </div>

      {/* Hit Cards List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '10px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {filteredHits.map((hit, idx) => {
          const isTarget = activeHitIndex === idx;
          const badge = getTierBadge(hit.match_tier);

          return (
            <div
              key={idx}
              onClick={() => setActiveHit(idx)}
              style={{
                borderRadius: '6px',
                padding: '10px 12px',
                backgroundColor: isTarget ? 'var(--bg-surface-active)' : 'var(--bg-surface)',
                border: isTarget
                  ? `1px solid ${badge.color}`
                  : '1px solid var(--border-hairline)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                transition: 'all 0.15s ease',
              }}
            >
              {/* Card Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: '4px',
                    backgroundColor: badge.bg,
                    color: badge.color,
                    border: badge.border,
                  }}
                >
                  {badge.label}
                </span>

                <span
                  className="font-mono"
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Sheet {hit.page_number}
                </span>
              </div>

              {/* Matched Token & Confidence */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  className="font-mono"
                  style={{
                    fontSize: '14px',
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  "{hit.matched_text}"
                </span>
                <span
                  className="font-mono"
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    color: badge.color,
                  }}
                >
                  {Math.round(hit.confidence * 100)}% Conf
                </span>
              </div>

              {/* Snippet Context */}
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--text-secondary)',
                  backgroundColor: 'var(--bg-app)',
                  padding: '6px 8px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-hairline)',
                  lineHeight: '1.4',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {hit.context_snippet}
              </div>

              {/* Coordinate Metrics Footer */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '10px',
                  color: 'var(--text-muted)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                <span>
                  BBox: [{hit.bbox.x.toFixed(1)}, {hit.bbox.y.toFixed(1)}]
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '3px', color: '#38bdf8' }}>
                  <Target size={11} />
                  Jump to Coord
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
