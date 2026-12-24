'use client';

import React, { useEffect, useRef } from 'react';
import { getPageThumbnailUrl } from '../lib/api';

export interface SheetFlightPayload {
  documentId: string;
  pageNumber: number;
  sourceEl?: HTMLElement | null;
  thumbnailUrl?: string;
}

const FLIGHT_EVENT = 'pdfpack:sheet-flight';
const LANDED_EVENT = 'pdfpack:sheet-flight-landed';
const FLIGHT_DURATION_MS = 500; // Matches UI-Effect "Add to Cart" arc timing (500ms)

/**
 * Fires a GPU-composited arc flight animation showing a selected PDF sheet
 * lifting off the Page Rail and attaching into the WorkPack Compiler pane.
 */
export function launchSheetFlight(payload: SheetFlightPayload): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Still emit landed immediately so non-motion feedback (like scroll) stays consistent
    window.dispatchEvent(
      new CustomEvent(LANDED_EVENT, {
        detail: { itemId: `${payload.documentId}_p${payload.pageNumber}` },
      })
    );
    return;
  }
  window.dispatchEvent(new CustomEvent<SheetFlightPayload>(FLIGHT_EVENT, { detail: payload }));
}

export function subscribeSheetLanded(callback: (itemId: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ itemId: string }>;
    if (custom.detail?.itemId) {
      callback(custom.detail.itemId);
    }
  };
  window.addEventListener(LANDED_EVENT, handler);
  return () => window.removeEventListener(LANDED_EVENT, handler);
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

/**
 * Global zero-rerender overlay layer for flying sheet attachment animations.
 * Uses the Web Animations API so rapid multi-selects can fly in parallel at 60fps
 * without React re-render overhead or interrupting each other.
 */
export const SheetFlightOverlay: React.FC = () => {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleFlight = (e: Event) => {
      const layer = layerRef.current;
      if (!layer) return;

      const { documentId, pageNumber, sourceEl, thumbnailUrl } = (
        e as CustomEvent<SheetFlightPayload>
      ).detail;
      const itemId = `${documentId}_p${pageNumber}`;

      // Wait one animation frame so the newly appended WorkPack slot exists in the DOM
      // (and any auto-scroll target is measurable).
      requestAnimationFrame(() => {
        const originEl =
          sourceEl && sourceEl.isConnected
            ? sourceEl
            : document.querySelector<HTMLElement>(`[data-sheet-thumb="${itemId}"]`);

        if (!originEl) return;

        const originRect = originEl.getBoundingClientRect();
        if (originRect.width === 0 || originRect.height === 0) return;

        // Resolve destination: collapsed strip badge -> specific sheet thumbnail -> list bottom -> header count
        const collapsedStrip = document.querySelector<HTMLElement>(
          '[data-workpack-drop="strip-badge"], [data-workpack-drop="strip"]'
        );
        const listEl = document.querySelector<HTMLElement>('[data-workpack-drop="list"]');
        const isCollapsed = collapsedStrip && collapsedStrip.offsetParent !== null && !collapsedStrip.closest('.side-pane-strip[aria-hidden="true"]');

        let targetRect: DOMRect | null = null;
        let landingOnBadge = false;

        if (isCollapsed && collapsedStrip) {
          targetRect = collapsedStrip.getBoundingClientRect();
          landingOnBadge = true;
        } else {
          // Scroll newly mounted row into view cleanly if it's below the fold
          const targetThumb = document.querySelector<HTMLElement>(
            `[data-workpack-sheet-thumb="${itemId}"]`
          );
          if (targetThumb && listEl) {
            const listRect = listEl.getBoundingClientRect();
            const thumbRect = targetThumb.getBoundingClientRect();
            if (thumbRect.bottom > listRect.bottom || thumbRect.top < listRect.top) {
              listEl.scrollTo({
                top: listEl.scrollHeight,
                behavior: 'smooth',
              });
              // Clamp target to visible bottom area of the list so the arc stays inside the pane
              const clampedY = Math.min(Math.max(thumbRect.top, listRect.top + 8), listRect.bottom - 52);
              targetRect = new DOMRect(thumbRect.left, clampedY, thumbRect.width, thumbRect.height);
            } else {
              targetRect = thumbRect;
            }
          } else if (listEl) {
            const listRect = listEl.getBoundingClientRect();
            targetRect = new DOMRect(
              listRect.left + 32,
              Math.min(listRect.top + 16, listRect.bottom - 52),
              36,
              44
            );
          } else {
            const headerBadge = document.querySelector<HTMLElement>(
              '[data-workpack-drop="header-count"]'
            );
            if (headerBadge) {
              targetRect = headerBadge.getBoundingClientRect();
              landingOnBadge = true;
            }
          }
        }

        if (!targetRect) return;

        // Compute start, end, and curved control point (lifts cleanly upward in an arc)
        const startX = originRect.left + originRect.width / 2;
        const startY = originRect.top + originRect.height / 2;
        const endX = targetRect.left + targetRect.width / 2;
        const endY = targetRect.top + targetRect.height / 2;

        const dx = endX - startX;
        const dy = endY - startY;
        const dist = Math.hypot(dx, dy);
        // Lift the arc higher on longer horizontal flights across the center viewport
        const arcLift = Math.min(180, Math.max(70, dist * 0.24));
        const ctrlX = startX + dx * 0.48;
        const ctrlY = Math.min(startY, endY) - arcLift;

        // 1. Subtle SVG trajectory trail showing where the sheet came from
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('class', 'sheet-flight-trail');
        svg.style.position = 'fixed';
        svg.style.inset = '0';
        svg.style.width = '100vw';
        svg.style.height = '100vh';
        svg.style.pointerEvents = 'none';
        svg.style.overflow = 'visible';

        const path = document.createElementNS(svgNS, 'path');
        const d = `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`;
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'rgba(229, 50, 45, 0.42)');
        path.setAttribute('stroke-width', '2');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-dasharray', '5 6');
        svg.appendChild(path);
        layer.appendChild(svg);

        const pathLength = path.getTotalLength();
        path.style.strokeDasharray = `${pathLength}`;
        path.style.strokeDashoffset = `${pathLength}`;

        const trailAnim = path.animate(
          [
            { strokeDashoffset: pathLength, opacity: 0 },
            { strokeDashoffset: pathLength * 0.35, opacity: 0.9, offset: 0.35 },
            { strokeDashoffset: 0, opacity: 0.65, offset: 0.72 },
            { strokeDashoffset: -pathLength * 0.25, opacity: 0, offset: 1 },
          ],
          {
            duration: FLIGHT_DURATION_MS + 140,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          }
        );
        trailAnim.onfinish = () => svg.remove();

        // 2. Flying miniature sheet card
        const cardW = Math.min(92, Math.max(58, originRect.width * 0.55));
        const cardH = Math.min(112, Math.max(70, originRect.height * 0.85));
        const endScaleX = landingOnBadge
          ? Math.max(0.28, 22 / cardW)
          : Math.max(0.38, targetRect.width / cardW);
        const endScaleY = landingOnBadge
          ? Math.max(0.28, 22 / cardH)
          : Math.max(0.38, targetRect.height / cardH);
        const endScale = Math.min(endScaleX, endScaleY);

        const flyer = document.createElement('div');
        flyer.className = 'sheet-flight-card';
        flyer.style.width = `${cardW}px`;
        flyer.style.height = `${cardH}px`;
        flyer.style.left = `${-cardW / 2}px`;
        flyer.style.top = `${-cardH / 2}px`;

        const img = document.createElement('img');
        img.src = thumbnailUrl || getPageThumbnailUrl(documentId, pageNumber);
        img.alt = '';
        img.draggable = false;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.display = 'block';
        flyer.appendChild(img);

        const badge = document.createElement('span');
        badge.className = 'sheet-flight-badge';
        badge.textContent = `S${pageNumber}`;
        flyer.appendChild(badge);

        layer.appendChild(flyer);

        // Sample quadratic arc into smooth keyframes with anticipation lift & dynamic tilt
        const STEPS = 18;
        const keyframes: Keyframe[] = [];

        for (let i = 0; i <= STEPS; i++) {
          const rawT = i / STEPS;
          // Slow-in, slow-out spatial progression
          const t =
            rawT < 0.5
              ? 2 * rawT * rawT
              : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
          const pt = getQuadraticPoint(t, startX, startY, ctrlX, ctrlY, endX, endY);

          // Scale: slight anticipation lift (1.08) at takeoff, shrinking cleanly to slot size
          let scaleVal: number;
          if (rawT < 0.16) {
            scaleVal = 0.96 + (rawT / 0.16) * 0.14; // 0.96 -> 1.10 lift
          } else {
            const p = (rawT - 0.16) / 0.84;
            scaleVal = 1.1 + (endScale - 1.1) * p;
          }

          // Tilt follows momentum across the arc (-8deg takeoff -> +6deg descent -> 0deg settle)
          const tilt =
            rawT < 0.5
              ? -7 * Math.sin(rawT * Math.PI)
              : 6 * Math.sin((rawT - 0.5) * Math.PI);

          const opacity = rawT > 0.9 ? 1 - (rawT - 0.9) / 0.1 : 1;

          keyframes.push({
            offset: rawT,
            transform: `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) rotate(${tilt.toFixed(1)}deg) scale(${scaleVal.toFixed(3)})`,
            opacity,
          });
        }

        const flightAnim = flyer.animate(keyframes, {
          duration: FLIGHT_DURATION_MS,
          easing: 'linear', // Easing already baked into arc parameter t
          fill: 'forwards',
        });

        flightAnim.onfinish = () => {
          flyer.remove();

          // 3. Landing ripple ring + "+1" micro-burst at destination
          const ripple = document.createElement('div');
          ripple.className = 'sheet-flight-ripple';
          ripple.style.left = `${endX}px`;
          ripple.style.top = `${endY}px`;
          layer.appendChild(ripple);
          ripple.animate(
            [
              { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0.9 },
              { transform: 'translate(-50%, -50%) scale(1.9)', opacity: 0 },
            ],
            {
              duration: 380,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            }
          ).onfinish = () => ripple.remove();

          const plusOne = document.createElement('div');
          plusOne.className = 'sheet-flight-plus-one';
          plusOne.textContent = '+1';
          plusOne.style.left = `${endX}px`;
          plusOne.style.top = `${endY}px`;
          layer.appendChild(plusOne);
          plusOne.animate(
            [
              { transform: 'translate(-50%, -30%) scale(0.6)', opacity: 0 },
              { transform: 'translate(-50%, -115%) scale(1.08)', opacity: 1, offset: 0.32 },
              { transform: 'translate(-50%, -165%) scale(0.95)', opacity: 0 },
            ],
            {
              duration: 460,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            }
          ).onfinish = () => plusOne.remove();

          // Notify WorkPackManifest so the attached sheet card & counter bump cleanly
          window.dispatchEvent(new CustomEvent(LANDED_EVENT, { detail: { itemId } }));
        };
      });
    };

    window.addEventListener(FLIGHT_EVENT, handleFlight);
    return () => window.removeEventListener(FLIGHT_EVENT, handleFlight);
  }, []);

  return <div ref={layerRef} className="sheet-flight-overlay" aria-hidden="true" />;
};
