import type { MatchTier, SearchHit } from '../../types';

export interface TierBadgeStyle {
  label: string;
  bg: string;
  color: string;
  dotColor: string;
  border: string;
}

export function getTierBadge(tier: MatchTier): TierBadgeStyle {
  switch (tier) {
    case 'EXACT_NATIVE':
      return {
        label: 'Native',
        bg: 'var(--tier-1-surface)',
        color: 'var(--tier-1-text)',
        dotColor: 'var(--tier-1-native)',
        border: '1px solid var(--tier-1-border)',
      };
    case 'EXACT_OCR':
      return {
        label: 'OCR',
        bg: 'var(--tier-2-surface)',
        color: 'var(--tier-2-text)',
        dotColor: 'var(--tier-2-ocr)',
        border: '1px solid var(--tier-2-border)',
      };
    case 'NORMALIZED_VARIANT':
      return {
        label: 'Variant',
        bg: 'var(--tier-3-surface)',
        color: 'var(--tier-3-text)',
        dotColor: 'var(--tier-3-norm)',
        border: '1px solid var(--tier-3-border)',
      };
    case 'OCR_CONFUSION':
      return {
        label: 'Lookalike',
        bg: 'var(--tier-4-surface)',
        color: 'var(--tier-4-text)',
        dotColor: 'var(--tier-4-conf)',
        border: '1px solid var(--tier-4-border)',
      };
    case 'FUZZY_CANDIDATE':
      return {
        label: 'Fuzzy',
        bg: 'var(--tier-5-surface)',
        color: 'var(--tier-5-text)',
        dotColor: 'var(--tier-5-fuzzy)',
        border: '1px solid var(--tier-5-border)',
      };
  }
}

export function isLookalikeTier(tier: MatchTier): boolean {
  return tier === 'OCR_CONFUSION' || tier === 'FUZZY_CANDIDATE';
}

export function countExactAndLookalike(hits: SearchHit[], totalHits: number) {
  const lookalike = hits.filter((h) => isLookalikeTier(h.match_tier)).length;
  const exact = Math.max(0, totalHits - lookalike);
  return { exact, lookalike };
}
