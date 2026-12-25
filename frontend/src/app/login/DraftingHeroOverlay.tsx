'use client';

import React, { useEffect, useRef } from 'react';
import { FileText, Search, SquareSlash, Layers, Check } from 'lucide-react';
import type { WorkflowStepId } from './WorkflowDock';
import styles from './login.module.css';

// Measured directly from frontend/public/login-hero.jpg (864 × 1152)
const HERO_NATURAL_WIDTH = 864;
const HERO_NATURAL_HEIGHT = 1152;
const HERO_POS_X = 0.5;
const HERO_POS_Y = 0.46;

// Perspective corners of the red-pencil valve callout box (normalized 0..1)
const VALVE_CORNERS = {
  tl: { x: 350 / HERO_NATURAL_WIDTH, y: 624 / HERO_NATURAL_HEIGHT },
  tr: { x: 438 / HERO_NATURAL_WIDTH, y: 610 / HERO_NATURAL_HEIGHT },
  br: { x: 449 / HERO_NATURAL_WIDTH, y: 675 / HERO_NATURAL_HEIGHT },
  bl: { x: 358 / HERO_NATURAL_WIDTH, y: 690 / HERO_NATURAL_HEIGHT },
};

const TARGET_TAG = 'FCV-104B';
const SCRAMBLE_GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789-';

interface ProjectedPoint {
  x: number;
  y: number;
}

function projectCoverPoint(
  nx: number,
  ny: number,
  cw: number,
  ch: number
): ProjectedPoint {
  const scale = Math.max(cw / HERO_NATURAL_WIDTH, ch / HERO_NATURAL_HEIGHT);
  const drawnW = HERO_NATURAL_WIDTH * scale;
  const drawnH = HERO_NATURAL_HEIGHT * scale;
  const offsetX = (cw - drawnW) * HERO_POS_X;
  const offsetY = (ch - drawnH) * HERO_POS_Y;
  return {
    x: offsetX + nx * drawnW,
    y: offsetY + ny * drawnH,
  };
}

interface DraftingHeroOverlayProps {
  activeStep: WorkflowStepId;
  cycleKey: number;
}

const STEP_STATUS: Record<
  WorkflowStepId,
  { label: string; meta: string; badgeTone: 'neutral' | 'primary' | 'success' }
> = {
  upload: {
    label: 'P&ID-042.pdf',
    meta: '24 pages indexed locally',
    badgeTone: 'neutral',
  },
  search: {
    label: 'Search "FCV-104B"',
    meta: '1 exact match',
    badgeTone: 'primary',
  },
  markup: {
    label: 'CAD box applied',
    meta: 'X 438 · Y 0610',
    badgeTone: 'primary',
  },
  workpack: {
    label: 'WorkPack ready',
    meta: '1 sheet + cover',
    badgeTone: 'success',
  },
};

function renderStepIcon(step: WorkflowStepId) {
  switch (step) {
    case 'upload':
      return <FileText size={14} strokeWidth={1.5} aria-hidden="true" />;
    case 'search':
      return <Search size={14} strokeWidth={1.5} aria-hidden="true" />;
    case 'markup':
      return <SquareSlash size={14} strokeWidth={1.5} aria-hidden="true" />;
    case 'workpack':
      return <Layers size={14} strokeWidth={1.5} aria-hidden="true" />;
  }
}

/**
 * Animated drafting-table overlay synced with WorkflowDock.
 * Runs like a crisp vector looping GIF on top of the studio P&ID photo:
 * - upload:   PDFpack status card shows sheet indexing progress bar
 * - search:   subtle horizontal scan line sweeps down & decodes FCV-104B
 * - markup:   exact red-pencil polygon + PDFpack-native .hit-focus-badge lock in
 * - workpack: sheet marked ready with emerald check state
 */
export function DraftingHeroOverlay({ activeStep, cycleKey }: DraftingHeroOverlayProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const polygonRef = useRef<SVGPolygonElement | null>(null);
  const anchorDotRef = useRef<SVGCircleElement | null>(null);
  const leaderRef = useRef<SVGPathElement | null>(null);
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const tagTextRef = useRef<HTMLSpanElement | null>(null);
  const crossXRef = useRef<HTMLDivElement | null>(null);
  const crossYRef = useRef<HTMLDivElement | null>(null);
  const coordValueRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const reducedMotionRef = useRef(false);

  // Sync SVG polygon, leader line, and tag badge to exact rendered hero box coordinates
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    reducedMotionRef.current = Boolean(
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );

    const updateGeometry = () => {
      const rect = root.getBoundingClientRect();
      const cw = rect.width;
      const ch = rect.height;
      if (cw < 10 || ch < 10) return;

      const svg = svgRef.current;
      if (svg) {
        svg.setAttribute('viewBox', `0 0 ${cw} ${ch}`);
      }

      const tl = projectCoverPoint(VALVE_CORNERS.tl.x, VALVE_CORNERS.tl.y, cw, ch);
      const tr = projectCoverPoint(VALVE_CORNERS.tr.x, VALVE_CORNERS.tr.y, cw, ch);
      const br = projectCoverPoint(VALVE_CORNERS.br.x, VALVE_CORNERS.br.y, cw, ch);
      const bl = projectCoverPoint(VALVE_CORNERS.bl.x, VALVE_CORNERS.bl.y, cw, ch);

      polygonRef.current?.setAttribute(
        'points',
        `${tl.x.toFixed(1)},${tl.y.toFixed(1)} ${tr.x.toFixed(1)},${tr.y.toFixed(1)} ${br.x.toFixed(1)},${br.y.toFixed(1)} ${bl.x.toFixed(1)},${bl.y.toFixed(1)}`
      );

      // Anchor point sits on the bottom-left corner of the real red-pencil box
      const anchorX = bl.x;
      const anchorY = bl.y;
      if (anchorDotRef.current) {
        anchorDotRef.current.setAttribute('cx', anchorX.toFixed(1));
        anchorDotRef.current.setAttribute('cy', anchorY.toFixed(1));
      }

      // Leader drops cleanly straight down into the open white vellum bay below the red box
      const elbowY = anchorY + 34;
      if (leaderRef.current) {
        leaderRef.current.setAttribute(
          'd',
          `M ${anchorX.toFixed(1)} ${anchorY.toFixed(1)} L ${anchorX.toFixed(1)} ${elbowY.toFixed(1)}`
        );
      }

      if (badgeRef.current) {
        badgeRef.current.style.transform = `translate3d(${Math.round(anchorX + 34)}px, ${Math.round(elbowY)}px, 0) translate(-100%, 0)`;
        badgeRef.current.dataset.ready = 'true';
      }
    };

    updateGeometry();
    const ro = new ResizeObserver(updateGeometry);
    ro.observe(root);

    return () => {
      ro.disconnect();
    };
  }, []);

  // Re-run short Geist Mono decode whenever the loop enters "search"
  useEffect(() => {
    const tagEl = tagTextRef.current;
    if (!tagEl) return;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || activeStep !== 'search') {
      tagEl.textContent = TARGET_TAG;
      return;
    }

    let frameId = 0;
    const durationMs = 420;
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const settledCount = Math.floor(progress * TARGET_TAG.length);
      let out = '';
      for (let i = 0; i < TARGET_TAG.length; i += 1) {
        const ch = TARGET_TAG[i];
        if (i < settledCount || ch === '-') {
          out += ch;
        } else {
          const idx = Math.floor((now * 0.045 + i * 7) % SCRAMBLE_GLYPHS.length);
          out += SCRAMBLE_GLYPHS[idx];
        }
      }
      tagEl.textContent = out;
      if (progress < 1) {
        frameId = window.requestAnimationFrame(step);
      } else {
        tagEl.textContent = TARGET_TAG;
      }
    };
    frameId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [activeStep, cycleKey]);

  // Direct DOM pointer crosshair listener attached to the parent visualPane
  useEffect(() => {
    const root = rootRef.current;
    const host = root?.parentElement;
    if (!root || !host) return;

    const hoverFine = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
    if (!hoverFine) return;

    const flush = () => {
      rafRef.current = null;
      const p = pendingPointerRef.current;
      if (!p) return;

      if (crossXRef.current) {
        crossXRef.current.style.transform = `translate3d(0, ${p.y.toFixed(1)}px, 0)`;
      }
      if (crossYRef.current) {
        crossYRef.current.style.transform = `translate3d(${p.x.toFixed(1)}px, 0, 0)`;
      }
      if (coordValueRef.current) {
        const scale = Math.max(p.w / HERO_NATURAL_WIDTH, p.h / HERO_NATURAL_HEIGHT);
        const drawnW = HERO_NATURAL_WIDTH * scale;
        const drawnH = HERO_NATURAL_HEIGHT * scale;
        const offsetX = (p.w - drawnW) * HERO_POS_X;
        const offsetY = (p.h - drawnH) * HERO_POS_Y;
        const imgX = Math.max(0, Math.min(HERO_NATURAL_WIDTH, Math.round((p.x - offsetX) / scale)));
        const imgY = Math.max(0, Math.min(HERO_NATURAL_HEIGHT, Math.round((p.y - offsetY) / scale)));
        coordValueRef.current.textContent = `X ${String(imgX).padStart(3, '0')}  Y ${String(imgY).padStart(4, '0')}`;
      }
    };

    const handleMove = (e: PointerEvent) => {
      if (reducedMotionRef.current) return;
      if ((e.target as Element | null)?.closest?.('[data-workflow-dock="true"]')) {
        delete root.dataset.inspecting;
        pendingPointerRef.current = null;
        return;
      }
      const rect = host.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      pendingPointerRef.current = { x, y, w: rect.width, h: rect.height };
      root.dataset.inspecting = 'true';
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flush);
      }
    };

    const handleLeave = () => {
      delete root.dataset.inspecting;
      pendingPointerRef.current = null;
    };

    host.addEventListener('pointermove', handleMove, { passive: true });
    host.addEventListener('pointerleave', handleLeave, { passive: true });

    return () => {
      host.removeEventListener('pointermove', handleMove);
      host.removeEventListener('pointerleave', handleLeave);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const status = STEP_STATUS[activeStep];
  const showCallout = activeStep === 'search' || activeStep === 'markup' || activeStep === 'workpack';
  const showBoxHighlight = activeStep === 'markup' || activeStep === 'workpack';

  return (
    <div
      ref={rootRef}
      className={styles.heroOverlay}
      data-active-step={activeStep}
      data-show-callout={showCallout ? 'true' : undefined}
      data-box-highlight={showBoxHighlight ? 'true' : undefined}
      aria-hidden="true"
    >
      {/* Subtle top drafting registration ticks */}
      <span className={`${styles.regTick} ${styles.regTickTL}`} />
      <span className={`${styles.regTick} ${styles.regTickTR}`} />

      {/* Search step: single clean horizontal scan line sweeping down the drawing */}
      {activeStep === 'search' && (
        <div key={`scan-${cycleKey}`} className={styles.scanLine} />
      )}

      {/* Pointer-driven hairline crosshair (desktop hover only) */}
      <div ref={crossXRef} className={styles.crosshairH} />
      <div ref={crossYRef} className={styles.crosshairV} />

      {/* PDFpack-native floating light-surface step status card (top-left) */}
      <div key={`${activeStep}-${cycleKey}`} className={styles.storyCard}>
        <span
          className={[
            styles.storyCardIcon,
            status.badgeTone === 'primary' ? styles.storyCardIconPrimary : '',
            status.badgeTone === 'success' ? styles.storyCardIconSuccess : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {activeStep === 'workpack' ? (
            <Check size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            renderStepIcon(activeStep)
          )}
        </span>
        <div className={styles.storyCardText}>
          <span className={styles.storyCardTitle}>{status.label}</span>
          <span className={styles.storyCardMeta}>{status.meta}</span>
        </div>
        {activeStep === 'upload' && (
          <span className={styles.storyProgressTrack}>
            <span className={styles.storyProgressFill} />
          </span>
        )}
      </div>

      {/* Precision SVG overlay locked to the real red-pencil valve box */}
      <svg ref={svgRef} className={styles.calloutSvg} preserveAspectRatio="none">
        <polygon ref={polygonRef} className={styles.calloutPolygon} />
        <path ref={leaderRef} className={styles.calloutLeader} pathLength={1} />
        <circle ref={anchorDotRef} r="3.5" className={styles.calloutAnchor} />
      </svg>

      {/* Matches PDFpack's real globals.css .hit-focus-badge (primary red + emerald dot) */}
      <div ref={badgeRef} className={styles.calloutBadge}>
        <span className={styles.calloutDot} />
        <span ref={tagTextRef} className={styles.calloutTag}>
          {TARGET_TAG}
        </span>
        <span className={styles.calloutDivider} />
        <span className={styles.calloutTier}>
          {activeStep === 'workpack' ? 'PACKED' : 'EXACT'}
        </span>
      </div>

      {/* Live cursor coordinate readout (light-theme PDFpack pill above the dock) */}
      <div className={styles.coordChip}>
        <span className={styles.coordDot} />
        <span ref={coordValueRef} className={styles.coordValue}>
          X 438  Y 0610
        </span>
      </div>
    </div>
  );
}
