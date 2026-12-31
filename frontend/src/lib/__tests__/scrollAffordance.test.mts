import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INITIAL_SCROLL_AFFORDANCE_STATE,
  computePreviewFitZoom,
  computeScrollAffordance,
  isSameScrollAffordanceState,
} from '../scrollAffordance.ts';

const STUDIO_CSS = path.resolve(import.meta.dirname, '../../app/styles/04-cover-page-studio.css');
const BASE_TOKENS_CSS = path.resolve(import.meta.dirname, '../../app/styles/01-base-tokens.css');
const AUDIT_TSX = path.resolve(import.meta.dirname, '../../components/cover-page/CoverPageAuditTab.tsx');
const SCROLL_HOOK = path.resolve(import.meta.dirname, '../../components/cover-page/useScrollAffordance.ts');

describe('computeScrollAffordance', () => {
  it('returns non-scrollable when content fits inside viewport', () => {
    const state = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 124,
      clientHeight: 280,
      scrollLeft: 0,
      scrollWidth: 520,
      clientWidth: 520,
    });
    assert.deepEqual(state, INITIAL_SCROLL_AFFORDANCE_STATE);
  });

  it('respects sub-pixel rounding threshold for exact fit', () => {
    const state = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 302,
      clientHeight: 300,
      scrollLeft: 0,
      scrollWidth: 502,
      clientWidth: 500,
    });
    assert.equal(state.canScrollY, false);
    assert.equal(state.canScrollX, false);
  });

  it('detects top, middle, and bottom vertical scroll states accurately', () => {
    const top = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 594,
      clientHeight: 320,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
    });
    assert.equal(top.canScrollY, true);
    assert.equal(top.atTop, true);
    assert.equal(top.atBottom, false);
    assert.equal(top.canScrollUp, false);
    assert.equal(top.canScrollDown, true);

    const middle = computeScrollAffordance({
      scrollTop: 120,
      scrollHeight: 594,
      clientHeight: 320,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
    });
    assert.equal(middle.canScrollY, true);
    assert.equal(middle.atTop, false);
    assert.equal(middle.atBottom, false);
    assert.equal(middle.canScrollUp, true);
    assert.equal(middle.canScrollDown, true);

    // Fractional scrollTop near the end (Retina / zoomed browser) counts as bottom.
    const bottom = computeScrollAffordance({
      scrollTop: 272.5,
      scrollHeight: 594,
      clientHeight: 320,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
    });
    assert.equal(bottom.canScrollY, true);
    assert.equal(bottom.atTop, false);
    assert.equal(bottom.atBottom, true);
    assert.equal(bottom.canScrollUp, true);
    assert.equal(bottom.canScrollDown, false);
  });

  it('handles rubber-band overscroll at top and bottom cleanly', () => {
    const overTop = computeScrollAffordance({
      scrollTop: -8,
      scrollHeight: 594,
      clientHeight: 320,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
    });
    assert.equal(overTop.canScrollUp, false);
    assert.equal(overTop.canScrollDown, true);

    const overBottom = computeScrollAffordance({
      scrollTop: 282,
      scrollHeight: 594,
      clientHeight: 320,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
    });
    assert.equal(overBottom.canScrollUp, true);
    assert.equal(overBottom.canScrollDown, false);
  });

  it('prevents cue-bar hide/show oscillation at the fit boundary', () => {
    // Natural height = 300px, cue bar = 34px.
    // Content 310px > 300px -> cue bar shows and shrinks clientHeight to 266px.
    const withOverflow = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 310,
      clientHeight: 300,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
      wasShowingCueBar: false,
      cueBarHeight: 34,
    });
    assert.equal(withOverflow.canScrollY, true);

    // Re-measured after cue bar mounts: natural height = 266 + 34 = 300 < 310 -> stays true.
    const stillOverflow = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 310,
      clientHeight: 266,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
      wasShowingCueBar: true,
      cueBarHeight: 34,
    });
    assert.equal(stillOverflow.canScrollY, true);

    // Deleting a row drops scrollHeight to 285 <= 300 -> cue bar hides cleanly.
    const nowFits = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 285,
      clientHeight: 266,
      scrollLeft: 0,
      scrollWidth: 560,
      clientWidth: 560,
      wasShowingCueBar: true,
      cueBarHeight: 34,
    });
    assert.equal(nowFits.canScrollY, false);
    assert.equal(nowFits.canScrollDown, false);
  });

  it('tracks horizontal overflow independently of vertical overflow', () => {
    const midX = computeScrollAffordance({
      scrollTop: 0,
      scrollHeight: 150,
      clientHeight: 300,
      scrollLeft: 40,
      scrollWidth: 520,
      clientWidth: 420,
    });
    assert.equal(midX.canScrollY, false);
    assert.equal(midX.canScrollX, true);
    assert.equal(midX.canScrollLeft, true);
    assert.equal(midX.canScrollRight, true);
  });

  it('compares states without false positives', () => {
    assert.equal(
      isSameScrollAffordanceState(INITIAL_SCROLL_AFFORDANCE_STATE, {
        ...INITIAL_SCROLL_AFFORDANCE_STATE,
      }),
      true
    );
    assert.equal(
      isSameScrollAffordanceState(INITIAL_SCROLL_AFFORDANCE_STATE, {
        ...INITIAL_SCROLL_AFFORDANCE_STATE,
        canScrollY: true,
      }),
      false
    );
  });
});

describe('computePreviewFitZoom', () => {
  it('computes larger zoom at standard desktop viewports while clamping cleanly', () => {
    const z1280 = computePreviewFitZoom({
      containerWidth: 640,
      containerHeight: 540,
      paddingX: 36,
      paddingY: 22,
      captionHeight: 16,
      stageGap: 8,
    });
    const z1440 = computePreviewFitZoom({
      containerWidth: 800,
      containerHeight: 720,
      paddingX: 36,
      paddingY: 22,
      captionHeight: 16,
      stageGap: 8,
    });
    const z1920 = computePreviewFitZoom({
      containerWidth: 1100,
      containerHeight: 900,
      paddingX: 36,
      paddingY: 22,
      captionHeight: 16,
      stageGap: 8,
    });
    assert.ok(z1280 >= 57, `expected >= 57% at 1280x720, got ${z1280}%`);
    assert.ok(z1440 >= 78, `expected >= 78% at 1440x900, got ${z1440}%`);
    assert.ok(z1920 >= 100, `expected >= 100% at 1920x1080, got ${z1920}%`);
    assert.ok(z1440 > z1280 && z1920 > z1440);
  });

  it('clamps zoom to safe bounds on extreme sizes', () => {
    assert.equal(
      computePreviewFitZoom({
        containerWidth: 120,
        containerHeight: 180,
        paddingX: 36,
        paddingY: 22,
        captionHeight: 16,
        stageGap: 8,
      }),
      40
    );
    assert.equal(
      computePreviewFitZoom({
        containerWidth: 2000,
        containerHeight: 2000,
        paddingX: 36,
        paddingY: 22,
        captionHeight: 16,
        stageGap: 8,
      }),
      140
    );
  });
});

describe('Cover Studio scroll affordance & preview CSS/JSX contracts', () => {
  const css = fs.readFileSync(STUDIO_CSS, 'utf8');
  const baseTokensCss = fs.readFileSync(BASE_TOKENS_CSS, 'utf8');
  const tsx = fs.readFileSync(AUDIT_TSX, 'utf8');
  const hook = fs.readFileSync(SCROLL_HOOK, 'utf8');

  it('uses container queries, semantic tokens, and reduced-motion guards', () => {
    assert.match(css, /container-type:\s*inline-size;/);
    assert.match(css, /container-name:\s*cp-pv;/);
    assert.match(css, /@container cp-pv \(max-width:\s*520px\)/);
    assert.match(css, /\.cp-table-scroll--fill[\s\S]*max-height:\s*none;/);
    assert.match(css, /\.cp-table-scroll-wrap::before[\s\S]*top:\s*var\(--cp-head-offset/);
    assert.match(css, /\.cp-scroll-nav-btn:focus-visible/);
    assert.match(css, /\.cp-scroll-nav-btn:active:not\(:disabled\)\s*\{\s*scale:\s*none !important;/);
    assert.doesNotMatch(css, /transition:\s*all\b/);
    const dialogMatch = css.match(/\.cp-studio-dialog\s*\{([^}]+)\}/);
    assert.ok(dialogMatch, 'Missing .cp-studio-dialog rule');
    assert.doesNotMatch(dialogMatch[1], /100vw|100vh/);
  });

  it('keeps preview sheet zoom transform intact under prefers-reduced-motion', () => {
    const transformNoneBlocks = baseTokensCss.match(/\{[^}]*transform:\s*none\s*!important[^}]*\}/g) ?? [];
    assert.ok(transformNoneBlocks.length > 0, 'Expected global reduced-motion transform reset block');
    // Match selector list immediately preceding each transform:none block
    const blockRegex = /([^{}]+)\{[^}]*transform:\s*none\s*!important[^}]*\}/g;
    for (const match of baseTokensCss.matchAll(blockRegex)) {
      assert.doesNotMatch(match[1], /\.cp-pv-sheet\b/);
    }
  });

  it('gates scroll cue bar on canScrollY with accessible labels and reduced motion', () => {
    assert.match(tsx, /scrollState\.canScrollY && \(/);
    assert.match(tsx, /aria-label="Scroll summary rows up"/);
    assert.match(tsx, /aria-label="Scroll summary rows down"/);
    assert.match(tsx, /disabled=\{!scrollState\.canScrollUp\}/);
    assert.match(tsx, /disabled=\{!scrollState\.canScrollDown\}/);
    assert.match(hook, /prefersReducedMotion\(\)\s*\?\s*'auto'\s*:\s*'smooth'/);
    assert.match(hook, /ResizeObserver/);
  });
});
