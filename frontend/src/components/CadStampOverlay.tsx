'use client';

import React, { useEffect, useRef } from 'react';

export interface CadStampFlightPayload {
  style: 'CALLOUT_BOX' | 'HIGHLIGHT';
  action: 'apply' | 'remove';
  hitIndex: number;
  sourceRect: DOMRect;
}

const CAD_STAMP_EVENT = 'pdfpack:cad-stamp-flight';
const STAMP_ARC_MS = 460;
const STAMP_LAND_MS = 380;
const PEEL_RETURN_MS = 340;
const HIGHLIGHT_ARC_MS = 400;
const HIGHLIGHT_SWEEP_MS = 220;

/**
 * Dispatches a GPU-composited drafting stamp / highlight sweep animation
 * from the EvidenceMatrix CAD Box button to the active hit box on the PDF canvas.
 *
 * Grounded in UI-Effect catalog:
 * - Add to Cart ("Show where it went"): curved Bezier arc (~460-500ms)
 * - Map Pin ("Drop, then bounce"): 2 small damped bounces + ripple on landing
 * - Button Press ("Sink, then spring"): tactile squash/spring kick on the button
 * - Interruptible: runs via Web Animations API so rapid toggles never lock or collide
 */
export function launchCadStampFlight(payload: CadStampFlightPayload): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  window.dispatchEvent(
    new CustomEvent<CadStampFlightPayload>(CAD_STAMP_EVENT, { detail: payload })
  );
}

const activeButtonPulseMap = new WeakMap<HTMLElement, Animation>();

/**
 * Gives the clicked CAD Box / Highlight button a crisp, one-shot tactile
 * stamp-kick feedback using WAAPI so it never replays on card expand/collapse.
 * Interruptible: cancels any prior in-flight pulse on rapid clicks.
 */
export function triggerMarkupButtonPulse(
  btn: HTMLElement,
  action: 'apply' | 'remove',
  style: 'CALLOUT_BOX' | 'HIGHLIGHT'
): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  activeButtonPulseMap.get(btn)?.cancel();

  const isCad = style === 'CALLOUT_BOX';
  const glowColor = isCad
    ? 'rgba(220, 38, 38, 0.28)'
    : 'rgba(217, 119, 6, 0.3)';

  let anim: Animation;
  if (action === 'apply') {
    anim = btn.animate(
      [
        {
          scale: '0.94',
          boxShadow: `0 0 0 0px ${glowColor}`,
        },
        {
          scale: '1.05',
          boxShadow: `0 0 0 5px ${glowColor}`,
          offset: 0.45,
        },
        {
          scale: '0.985',
          boxShadow: '0 0 0 8px rgba(0, 0, 0, 0)',
          offset: 0.78,
        },
        {
          scale: '1',
          boxShadow: '0 0 0 0px rgba(0, 0, 0, 0)',
        },
      ],
      {
        duration: 420,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }
    );
  } else {
    anim = btn.animate(
      [
        { scale: '0.95' },
        { scale: '1.015', offset: 0.55 },
        { scale: '1' },
      ],
      {
        duration: 240,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }
    );
  }

  activeButtonPulseMap.set(btn, anim);
  anim.finished.finally(() => {
    if (activeButtonPulseMap.get(btn) === anim) {
      activeButtonPulseMap.delete(btn);
    }
  });
}

function getQuadraticPoint(
  t: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number
) {
  const inv = 1 - t;
  return {
    x: inv * inv * x0 + 2 * inv * t * cx + t * t * x1,
    y: inv * inv * y0 + 2 * inv * t * cy + t * t * y1,
  };
}

function resolveTargetRect(hitIndex: number): DOMRect | null {
  const el =
    window.document.querySelector<Element>(`[data-hit-idx="${hitIndex}"]`) ||
    window.document.getElementById('active-search-hit');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  // Ensure target is at least partially inside the viewport
  if (
    rect.right < 0 ||
    rect.left > window.innerWidth ||
    rect.bottom < 0 ||
    rect.top > window.innerHeight
  ) {
    return null;
  }
  return rect;
}

function createCornerBracketsSvg(color: string, dashed = false): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = window.document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.overflow = 'visible';
  svg.style.display = 'block';

  if (!dashed) {
    // Full precision frame fill + crisp drafting corner ticks
    const rect = window.document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', '100');
    rect.setAttribute('height', '100');
    rect.setAttribute('rx', '4');
    rect.setAttribute('fill', 'rgba(220, 38, 38, 0.08)');
    rect.setAttribute('stroke', color);
    rect.setAttribute('stroke-width', '2');
    rect.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(rect);
  } else {
    const rect = window.document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', '100');
    rect.setAttribute('height', '100');
    rect.setAttribute('rx', '4');
    rect.setAttribute('fill', 'none');
    rect.setAttribute('stroke', color);
    rect.setAttribute('stroke-width', '1.75');
    rect.setAttribute('stroke-dasharray', '5,4');
    rect.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(rect);
  }

  // Four engineering L-brackets
  const paths = [
    'M 0 20 L 0 0 L 20 0',
    'M 80 0 L 100 0 L 100 20',
    'M 100 80 L 100 100 L 80 100',
    'M 20 100 L 0 100 L 0 80',
  ];
  for (const d of paths) {
    const p = window.document.createElementNS(svgNS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', color);
    p.setAttribute('stroke-width', '2.75');
    p.setAttribute('stroke-linecap', 'square');
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(p);
  }

  return svg;
}

function playButtonRipple(layer: HTMLDivElement, rect: DOMRect, color: string) {
  const ring = window.document.createElement('div');
  ring.className = 'cad-stamp-ripple';
  ring.style.left = `${rect.left}px`;
  ring.style.top = `${rect.top}px`;
  ring.style.width = `${rect.width}px`;
  ring.style.height = `${rect.height}px`;
  ring.style.borderColor = color;
  ring.style.borderRadius = '6px';
  layer.appendChild(ring);

  ring
    .animate(
      [
        { opacity: 0.75, scale: '1', filter: 'blur(0px)' },
        { opacity: 0, scale: '1.16 1.38', filter: 'blur(0.5px)' },
      ],
      {
        duration: 380,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    )
    .finished.finally(() => ring.remove());
}

/**
 * Global zero-rerender overlay layer for CAD Box drafting-stamp and
 * Highlight marker-sweep animations.
 */
export const CadStampOverlay: React.FC = () => {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeFlights = new Map<number, () => void>();

    const registerCleanup = (hitIndex: number, elements: HTMLElement[], anims: Animation[]) => {
      const cleanup = () => {
        for (const a of anims) {
          try {
            a.cancel();
          } catch {
            // already finished
          }
        }
        for (const el of elements) el.remove();
        if (activeFlights.get(hitIndex) === cleanup) {
          activeFlights.delete(hitIndex);
        }
      };
      activeFlights.set(hitIndex, cleanup);
      return cleanup;
    };

    const handleStamp = (e: Event) => {
      const layer = layerRef.current;
      if (!layer) return;

      const { style, action, hitIndex, sourceRect } =
        (e as CustomEvent<CadStampFlightPayload>).detail;

      // Interruptible (Rule #19): cancel any prior in-flight animation for this hit
      activeFlights.get(hitIndex)?.();

      const isCad = style === 'CALLOUT_BOX';
      const accent = isCad ? '#DC2626' : '#D97706';
      const targetRect = resolveTargetRect(hitIndex);

      // If the hit box is scrolled out of view, play a crisp in-place ripple on the button
      if (!targetRect) {
        if (action === 'apply') {
          playButtonRipple(layer, sourceRect, accent);
        }
        return;
      }

      const startX = sourceRect.left + sourceRect.width / 2;
      const startY = sourceRect.top + sourceRect.height / 2;
      const endX = targetRect.left + targetRect.width / 2;
      const endY = targetRect.top + targetRect.height / 2;

      const dx = endX - startX;
      const dy = endY - startY;
      const dist = Math.hypot(dx, dy);
      const arcLift = Math.min(130, Math.max(48, dist * 0.24));
      const ctrlX = (startX + endX) / 2;
      const ctrlY = Math.min(startY, endY) - arcLift;

      // Padding around target hit box matching PdfViewport (-1.5px / +3px)
      const pad = 4;
      const endW = Math.max(24, targetRect.width + pad * 2);
      const endH = Math.max(18, targetRect.height + pad * 2);

      if (action === 'apply') {
        if (isCad) {
          // 1. Flying CAD drafting reticle (arc from button -> exact PDF hit box)
          const startW = 30;
          const startH = 22;
          const flyer = window.document.createElement('div');
          flyer.className = 'cad-stamp-flyer';
          flyer.style.width = `${endW}px`;
          flyer.style.height = `${endH}px`;
          flyer.style.left = `${-endW / 2}px`;
          flyer.style.top = `${-endH / 2}px`;
          flyer.appendChild(createCornerBracketsSvg(accent, false));
          layer.appendChild(flyer);

          const steps = 16;
          const keyframes: Keyframe[] = [];
          const initScaleX = startW / endW;
          const initScaleY = startH / endH;

          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const eased = 1 - Math.pow(1 - t, 3); // fast launch, soft approach
            const pt = getQuadraticPoint(eased, startX, startY, ctrlX, ctrlY, endX, endY);
            const sx = initScaleX + (1 - initScaleX) * Math.min(1, eased * 1.05);
            const sy = initScaleY + (1 - initScaleY) * Math.min(1, eased * 1.05);
            // Gentle lift tilt mid-arc, straightening to 0deg as it aligns over the drawing
            const tilt = Math.sin(t * Math.PI) * -9;
            keyframes.push({
              transform: `translate3d(${pt.x}px, ${pt.y}px, 0) rotate(${tilt}deg) scale(${sx}, ${sy})`,
              opacity: t < 0.08 ? t / 0.08 : 1,
            });
          }

          const arcAnim = flyer.animate(keyframes, {
            duration: STAMP_ARC_MS,
            easing: 'linear',
            fill: 'forwards',
          });
          let cancelled = false;
          const baseAnims: Animation[] = [arcAnim];
          const baseEls: HTMLElement[] = [flyer];
          const cleanup = registerCleanup(hitIndex, baseEls, baseAnims);
          const wrapCancel = () => {
            cancelled = true;
            cleanup();
          };
          activeFlights.set(hitIndex, wrapCancel);

          arcAnim.finished
            .then(() => {
              if (cancelled) return;
              // 2. Impact & 2 damped bounces ("Drop, then bounce") + ripple wave
              const ripple = window.document.createElement('div');
              ripple.className = 'cad-stamp-ripple';
              ripple.style.left = `${targetRect.left - pad}px`;
              ripple.style.top = `${targetRect.top - pad}px`;
              ripple.style.width = `${endW}px`;
              ripple.style.height = `${endH}px`;
              ripple.style.borderColor = accent;
              ripple.style.borderRadius = '3px';
              layer.appendChild(ripple);
              baseEls.push(ripple);

              const rippleAnim = ripple.animate(
                [
                  { opacity: 0.85, scale: '1', boxShadow: '0 0 0 0 rgba(220,38,38,0.22)' },
                  { opacity: 0, scale: '1.22 1.32', boxShadow: '0 0 0 8px rgba(220,38,38,0)' },
                ],
                {
                  duration: 440,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                }
              );
              baseAnims.push(rippleAnim);
              rippleAnim.finished.finally(() => ripple.remove());

              // Damped stamp settle on the landed reticle before dissolving into the real SVG box
              const landAnim = flyer.animate(
                [
                  {
                    transform: `translate3d(${endX}px, ${endY}px, 0) rotate(0deg) scale(1.12)`,
                    opacity: 1,
                  },
                  {
                    transform: `translate3d(${endX}px, ${endY}px, 0) rotate(0deg) scale(0.97)`,
                    opacity: 1,
                    offset: 0.32,
                  },
                  {
                    transform: `translate3d(${endX}px, ${endY}px, 0) rotate(0deg) scale(1.03)`,
                    opacity: 0.88,
                    offset: 0.62,
                  },
                  {
                    transform: `translate3d(${endX}px, ${endY}px, 0) rotate(0deg) scale(1)`,
                    opacity: 0,
                  },
                ],
                {
                  duration: STAMP_LAND_MS,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                }
              );
              baseAnims.push(landAnim);
              return landAnim.finished;
            })
            .catch(() => {
              // cancelled mid-flight
            })
            .finally(() => {
              flyer.remove();
              if (activeFlights.get(hitIndex) === wrapCancel) {
                activeFlights.delete(hitIndex);
              }
            });
        } else {
          // Highlight mode: Amber highlighter swatch arcs to left edge, then sweeps across
          const leftX = targetRect.left;
          const midY = targetRect.top + targetRect.height / 2;
          const nibW = 10;
          const nibH = Math.max(14, targetRect.height + 2);

          const nib = window.document.createElement('div');
          nib.className = 'cad-stamp-flyer cad-stamp-nib';
          nib.style.width = `${nibW}px`;
          nib.style.height = `${nibH}px`;
          nib.style.left = `${-nibW / 2}px`;
          nib.style.top = `${-nibH / 2}px`;
          layer.appendChild(nib);

          const hCtrlX = (startX + leftX) / 2;
          const hCtrlY = Math.min(startY, midY) - Math.min(100, Math.max(40, dist * 0.2));
          const steps = 14;
          const keyframes: Keyframe[] = [];
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const eased = 1 - Math.pow(1 - t, 3);
            const pt = getQuadraticPoint(eased, startX, startY, hCtrlX, hCtrlY, leftX, midY);
            const tilt = Math.sin(t * Math.PI) * -14;
            keyframes.push({
              transform: `translate3d(${pt.x}px, ${pt.y}px, 0) rotate(${tilt}deg) scale(${0.8 + 0.2 * eased})`,
              opacity: t < 0.1 ? t / 0.1 : 1,
            });
          }

          nib
            .animate(keyframes, {
              duration: HIGHLIGHT_ARC_MS,
              easing: 'linear',
              fill: 'forwards',
            })
            .finished.then(() => {
              const bar = window.document.createElement('div');
              bar.className = 'cad-stamp-highlight-sweep';
              bar.style.left = `${targetRect.left}px`;
              bar.style.top = `${targetRect.top}px`;
              bar.style.width = `${targetRect.width}px`;
              bar.style.height = `${targetRect.height}px`;
              layer.appendChild(bar);

              // Slide nib along with the highlight sweep
              const nibSweep = nib.animate(
                [
                  { transform: `translate3d(${leftX}px, ${midY}px, 0) rotate(-6deg)`, opacity: 1 },
                  {
                    transform: `translate3d(${targetRect.right}px, ${midY}px, 0) rotate(-6deg)`,
                    opacity: 0.9,
                    offset: 0.78,
                  },
                  {
                    transform: `translate3d(${targetRect.right + 6}px, ${midY - 4}px, 0) rotate(0deg) scale(0.7)`,
                    opacity: 0,
                  },
                ],
                {
                  duration: HIGHLIGHT_SWEEP_MS + 90,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                }
              );

              const barSweep = bar.animate(
                [
                  { transform: 'scaleX(0)', opacity: 0.8 },
                  { transform: 'scaleX(1)', opacity: 0.55, offset: 0.75 },
                  { transform: 'scaleX(1)', opacity: 0 },
                ],
                {
                  duration: HIGHLIGHT_SWEEP_MS + 160,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  fill: 'forwards',
                }
              );

              return Promise.all([nibSweep.finished, barSweep.finished]).then(() => {
                bar.remove();
              });
            })
            .finally(() => nib.remove());
        }
      } else {
        // Remove / Exclude: crisp peel-off returning smoothly toward the button
        if (isCad) {
          const flyer = window.document.createElement('div');
          flyer.className = 'cad-stamp-flyer';
          flyer.style.width = `${endW}px`;
          flyer.style.height = `${endH}px`;
          flyer.style.left = `${-endW / 2}px`;
          flyer.style.top = `${-endH / 2}px`;
          flyer.appendChild(createCornerBracketsSvg('#94A3B8', true));
          layer.appendChild(flyer);

          const steps = 12;
          const keyframes: Keyframe[] = [];
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const eased = t * t * (2.6 - 1.6 * t); // smooth ease-in detach
            const pt = getQuadraticPoint(eased, endX, endY, ctrlX, ctrlY + 24, startX, startY);
            const sx = 1 + (24 / endW - 1) * eased;
            const sy = 1 + (18 / endH - 1) * eased;
            const tilt = eased * 12;
            keyframes.push({
              transform: `translate3d(${pt.x}px, ${pt.y}px, 0) rotate(${tilt}deg) scale(${sx}, ${sy})`,
              opacity: 1 - Math.pow(t, 1.8),
            });
          }

          flyer
            .animate(keyframes, {
              duration: PEEL_RETURN_MS,
              easing: 'linear',
              fill: 'forwards',
            })
            .finished.finally(() => flyer.remove());
        } else {
          // Highlight remove: quick retract sweep right-to-left
          const bar = window.document.createElement('div');
          bar.className = 'cad-stamp-highlight-sweep';
          bar.style.left = `${targetRect.left}px`;
          bar.style.top = `${targetRect.top}px`;
          bar.style.width = `${targetRect.width}px`;
          bar.style.height = `${targetRect.height}px`;
          bar.style.transformOrigin = 'left center';
          layer.appendChild(bar);

          bar
            .animate(
              [
                { transform: 'scaleX(1)', opacity: 0.45 },
                { transform: 'scaleX(0)', opacity: 0 },
              ],
              {
                duration: 240,
                easing: 'cubic-bezier(0.4, 0, 1, 1)',
                fill: 'forwards',
              }
            )
            .finished.finally(() => bar.remove());
        }
      }
    };

    window.addEventListener(CAD_STAMP_EVENT, handleStamp);
    return () => {
      window.removeEventListener(CAD_STAMP_EVENT, handleStamp);
      for (const cleanup of Array.from(activeFlights.values())) cleanup();
      activeFlights.clear();
    };
  }, []);

  return <div ref={layerRef} className="cad-stamp-overlay" aria-hidden="true" />;
};
