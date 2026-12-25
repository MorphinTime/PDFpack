'use client';

import React, { useEffect, useRef } from 'react';
import { getPageThumbnailUrl } from '../lib/api';

export interface SheetFlightPayload {
  documentId: string;
  pageNumber: number;
  sourceEl?: HTMLElement | null;
  sourceRect?: DOMRect | null;
  thumbnailUrl?: string;
  direction?: 'attach' | 'detach';
}

const FLIGHT_EVENT = 'pdfpack:sheet-flight';
const LANDED_EVENT = 'pdfpack:sheet-flight-landed';
const RETURNED_EVENT = 'pdfpack:sheet-flight-returned';
const ATTACH_DURATION_MS = 500; // Matches UI-Effect "Add to Cart" arc timing (500ms)
const DETACH_DURATION_MS = 400; // Matches UI-Effect "Delete — Fly into the bin" timing (400ms)

/**
 * Fires a GPU-composited arc flight animation showing a selected PDF sheet
 * lifting off the Page Rail and attaching into the WorkPack Compiler pane.
 */
export function launchSheetFlight(payload: SheetFlightPayload): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.dispatchEvent(
      new CustomEvent(LANDED_EVENT, {
        detail: { itemId: `${payload.documentId}_p${payload.pageNumber}` },
      })
    );
    return;
  }
  window.dispatchEvent(
    new CustomEvent<SheetFlightPayload>(FLIGHT_EVENT, {
      detail: { ...payload, direction: 'attach' },
    })
  );
}

/**
 * Fires the reverse arc animation when a sheet is deleted from the WorkPack
 * Compiler pane (or unchecked), flying it back to the Page Rail.
 */
export function launchSheetReturnFlight(payload: SheetFlightPayload): void {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.dispatchEvent(
      new CustomEvent(RETURNED_EVENT, {
        detail: { itemId: `${payload.documentId}_p${payload.pageNumber}` },
      })
    );
    return;
  }
  window.dispatchEvent(
    new CustomEvent<SheetFlightPayload>(FLIGHT_EVENT, {
      detail: { ...payload, direction: 'detach' },
    })
  );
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

export function subscribeSheetReturned(
  callback: (itemId: string, target: 'rail' | 'vault') => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ itemId: string; target?: 'rail' | 'vault' }>;
    if (custom.detail?.itemId) {
      callback(custom.detail.itemId, custom.detail.target ?? 'rail');
    }
  };
  window.addEventListener(RETURNED_EVENT, handler);
  return () => window.removeEventListener(RETURNED_EVENT, handler);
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
 * Global zero-rerender overlay layer for flying sheet attachment/detachment animations.
 * Uses the Web Animations API so rapid multi-selects and deletes can fly in parallel at 60fps
 * without React re-render overhead or interrupting each other.
 */
export const SheetFlightOverlay: React.FC = () => {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeFlights = new Map<string, () => void>();

    const handleFlight = (e: Event) => {
      const layer = layerRef.current;
      if (!layer) return;

      const {
        documentId,
        pageNumber,
        sourceEl,
        sourceRect: passedSourceRect,
        thumbnailUrl,
        direction = 'attach',
      } = (e as CustomEvent<SheetFlightPayload>).detail;

      const isDetach = direction === 'detach';
      const durationMs = isDetach ? DETACH_DURATION_MS : ATTACH_DURATION_MS;
      const itemId = `${documentId}_p${pageNumber}`;

      // Interruptible (Rule #19): cancel any prior in-flight animation for the same sheet
      activeFlights.get(itemId)?.();

      let cancelled = false;
      const anims: Animation[] = [];
      const nodes: Element[] = [];
      let rafId = 0;
      const cancelFlight = () => {
        cancelled = true;
        if (rafId) cancelAnimationFrame(rafId);
        for (const a of anims) {
          try {
            a.cancel();
          } catch {
            // already settled
          }
        }
        for (const n of nodes) n.remove();
        if (activeFlights.get(itemId) === cancelFlight) {
          activeFlights.delete(itemId);
        }
      };
      activeFlights.set(itemId, cancelFlight);

      // Wait one animation frame so state changes (new WorkPack row or removed row) settle in DOM.
      // For detach, passedSourceRect preserves the deleted row's coordinates before unmount.
      rafId = requestAnimationFrame(() => {
        if (cancelled) return;
        let originRect: DOMRect | null = passedSourceRect ?? null;

        if (!originRect) {
          const originEl =
            sourceEl && sourceEl.isConnected
              ? sourceEl
              : document.querySelector<HTMLElement>(
                  isDetach
                    ? `[data-workpack-sheet-thumb="${itemId}"]`
                    : `[data-sheet-thumb="${itemId}"]`
                );
          if (originEl) {
            originRect = originEl.getBoundingClientRect();
          } else if (isDetach) {
            // Fallback when detached via Page Rail checkbox / Space after WorkPack row unmounted
            const workpackStrip = document.querySelector<HTMLElement>(
              '[data-workpack-drop="strip-badge"], [data-workpack-drop="strip"]'
            );
            const isWpCollapsed =
              workpackStrip &&
              workpackStrip.offsetParent !== null &&
              !workpackStrip.closest('.side-pane-strip[aria-hidden="true"]');
            const fallbackOrigin = isWpCollapsed
              ? workpackStrip
              : document.querySelector<HTMLElement>(
                  '[data-workpack-drop="header-count"], [data-workpack-drop="list"]'
                );
            if (fallbackOrigin) {
              originRect = fallbackOrigin.getBoundingClientRect();
            }
          }
        }

        if (!originRect || originRect.width === 0 || originRect.height === 0) {
          if (activeFlights.get(itemId) === cancelFlight) activeFlights.delete(itemId);
          return;
        }

        let targetRect: DOMRect | null = null;
        let landingOnBadge = false;
        let returnTarget: 'rail' | 'vault' = 'rail';

        if (isDetach) {
          // Reverse target:
          // - If this exact sheet exists in the Page Rail (same active doc), fly back to its card (or collapsed rail strip)
          // - Otherwise (document is NOT open in the Page Rail), fly back to the Vault button in the Header
          const railThumb = document.querySelector<HTMLElement>(`[data-sheet-thumb="${itemId}"]`);
          const pagesStrip = document.querySelector<HTMLElement>(
            '[data-pages-drop="strip-badge"], [data-pages-drop="strip"]'
          );
          const isPagesCollapsed =
            pagesStrip &&
            pagesStrip.offsetParent !== null &&
            !pagesStrip.closest('.side-pane-strip[aria-hidden="true"]');

          if (railThumb && isPagesCollapsed && pagesStrip) {
            targetRect = pagesStrip.getBoundingClientRect();
            landingOnBadge = true;
            returnTarget = 'rail';
          } else if (railThumb) {
            const railList = document.querySelector<HTMLElement>('[data-pages-drop="list"]');
            if (railList) {
              const listRect = railList.getBoundingClientRect();
              const thumbRect = railThumb.getBoundingClientRect();
              if (thumbRect.bottom > listRect.bottom || thumbRect.top < listRect.top) {
                railThumb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                const clampedY = Math.min(
                  Math.max(thumbRect.top, listRect.top + 8),
                  listRect.bottom - Math.min(84, thumbRect.height)
                );
                targetRect = new DOMRect(
                  thumbRect.left,
                  clampedY,
                  thumbRect.width,
                  thumbRect.height
                );
              } else {
                targetRect = thumbRect;
              }
              returnTarget = 'rail';
            }
          } else {
            const vaultBtn = document.querySelector<HTMLElement>('[data-vault-drop="header-btn"]');
            if (vaultBtn) {
              targetRect = vaultBtn.getBoundingClientRect();
              landingOnBadge = true;
              returnTarget = 'vault';
            } else {
              const railHeader = document.querySelector<HTMLElement>(
                '[data-pages-drop="rail-header"]'
              );
              if (railHeader) {
                targetRect = railHeader.getBoundingClientRect();
                landingOnBadge = true;
                returnTarget = 'rail';
              }
            }
          }
        } else {
          // Attach target: WorkPack collapsed strip badge -> specific sheet thumbnail -> list bottom -> header count
          const collapsedStrip = document.querySelector<HTMLElement>(
            '[data-workpack-drop="strip-badge"], [data-workpack-drop="strip"]'
          );
          const listEl = document.querySelector<HTMLElement>('[data-workpack-drop="list"]');
          const isCollapsed =
            collapsedStrip &&
            collapsedStrip.offsetParent !== null &&
            !collapsedStrip.closest('.side-pane-strip[aria-hidden="true"]');

          if (isCollapsed && collapsedStrip) {
            targetRect = collapsedStrip.getBoundingClientRect();
            landingOnBadge = true;
          } else {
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
                const clampedY = Math.min(
                  Math.max(thumbRect.top, listRect.top + 8),
                  listRect.bottom - 52
                );
                targetRect = new DOMRect(
                  thumbRect.left,
                  clampedY,
                  thumbRect.width,
                  thumbRect.height
                );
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
        }

        if (!targetRect) {
          if (activeFlights.get(itemId) === cancelFlight) activeFlights.delete(itemId);
          return;
        }

        // Compute start, end, and curved control point.
        // Attach arcs cleanly upward; detach arcs gently downward for instant directional clarity.
        const startX = originRect.left + originRect.width / 2;
        const startY = originRect.top + originRect.height / 2;
        const endX = targetRect.left + targetRect.width / 2;
        const endY = targetRect.top + targetRect.height / 2;

        const dx = endX - startX;
        const dy = endY - startY;
        const dist = Math.hypot(dx, dy);
        const arcOffset = Math.min(180, Math.max(70, dist * 0.24));
        const ctrlX = startX + dx * (isDetach ? 0.52 : 0.48);
        const ctrlY =
          isDetach && returnTarget === 'vault'
            ? startY + dy * 0.35 - Math.min(90, Math.max(40, dist * 0.16))
            : isDetach
              ? Math.max(startY, endY) + Math.min(140, arcOffset * 0.72)
              : Math.min(startY, endY) - arcOffset;

        // 1. Subtle SVG trajectory trail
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
        path.setAttribute(
          'stroke',
          isDetach ? 'rgba(71, 71, 79, 0.38)' : 'rgba(229, 50, 45, 0.42)'
        );
        path.setAttribute('stroke-width', '2');
        path.setAttribute('stroke-linecap', 'round');
        svg.appendChild(path);
        layer.appendChild(svg);
        nodes.push(svg);

        const pathLength = path.getTotalLength();
        path.style.strokeDasharray = `${pathLength}`;
        path.style.strokeDashoffset = `${pathLength}`;

        const trailAnim = path.animate(
          [
            { strokeDashoffset: pathLength, opacity: 0 },
            { strokeDashoffset: pathLength * 0.35, opacity: 0.85, offset: 0.35 },
            { strokeDashoffset: 0, opacity: 0.55, offset: 0.72 },
            { strokeDashoffset: -pathLength * 0.25, opacity: 0, offset: 1 },
          ],
          {
            duration: durationMs + 120,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          }
        );
        anims.push(trailAnim);
        trailAnim.onfinish = () => svg.remove();

        // 2. Flying miniature sheet card
        const cardW = isDetach
          ? Math.min(72, Math.max(46, originRect.width * 1.15))
          : Math.min(92, Math.max(58, originRect.width * 0.55));
        const cardH = isDetach
          ? Math.min(88, Math.max(56, originRect.height * 1.15))
          : Math.min(112, Math.max(70, originRect.height * 0.85));

        const endScaleX = landingOnBadge
          ? Math.max(0.28, 22 / cardW)
          : Math.max(0.38, Math.min(1.25, targetRect.width / cardW));
        const endScaleY = landingOnBadge
          ? Math.max(0.28, 22 / cardH)
          : Math.max(0.38, Math.min(1.25, targetRect.height / cardH));
        const endScale = Math.min(endScaleX, endScaleY);

        const flyer = document.createElement('div');
        flyer.className = isDetach
          ? 'sheet-flight-card sheet-flight-card--return'
          : 'sheet-flight-card';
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
        badge.className = isDetach
          ? 'sheet-flight-badge sheet-flight-badge--return'
          : 'sheet-flight-badge';
        badge.textContent = `S${pageNumber}`;
        flyer.appendChild(badge);

        layer.appendChild(flyer);
        nodes.push(flyer);

        // Sample quadratic arc into smooth keyframes with anticipation lift & dynamic tilt
        const STEPS = 18;
        const keyframes: Keyframe[] = [];

        for (let i = 0; i <= STEPS; i++) {
          const rawT = i / STEPS;
          const t =
            rawT < 0.5
              ? 2 * rawT * rawT
              : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
          const pt = getQuadraticPoint(t, startX, startY, ctrlX, ctrlY, endX, endY);

          let scaleVal: number;
          if (rawT < 0.16) {
            scaleVal = 0.96 + (rawT / 0.16) * 0.14;
          } else {
            const p = (rawT - 0.16) / 0.84;
            scaleVal = 1.1 + (endScale - 1.1) * p;
          }

          // Mirror tilt when flying right -> left on detach
          const tiltSign = isDetach ? -1 : 1;
          const tilt =
            tiltSign *
            (rawT < 0.5
              ? -7 * Math.sin(rawT * Math.PI)
              : 6 * Math.sin((rawT - 0.5) * Math.PI));

          const opacity = rawT > 0.88 ? 1 - (rawT - 0.88) / 0.12 : 1;

          keyframes.push({
            offset: rawT,
            transform: `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) rotate(${tilt.toFixed(1)}deg) scale(${scaleVal.toFixed(3)})`,
            opacity,
          });
        }

        const flightAnim = flyer.animate(keyframes, {
          duration: durationMs,
          easing: 'linear',
          fill: 'forwards',
        });
        anims.push(flightAnim);

        flightAnim.onfinish = () => {
          if (cancelled) return;
          flyer.remove();

          // 3. Landing ripple ring + "+1" / "−1" micro-burst at destination
          const ripple = document.createElement('div');
          ripple.className = isDetach
            ? 'sheet-flight-ripple sheet-flight-ripple--return'
            : 'sheet-flight-ripple';
          ripple.style.left = `${endX}px`;
          ripple.style.top = `${endY}px`;
          layer.appendChild(ripple);
          nodes.push(ripple);
          const rippleAnim = ripple.animate(
            [
              { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0.85 },
              { transform: 'translate(-50%, -50%) scale(1.85)', opacity: 0 },
            ],
            {
              duration: 360,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            }
          );
          anims.push(rippleAnim);
          rippleAnim.onfinish = () => ripple.remove();

          const deltaBadge = document.createElement('div');
          deltaBadge.className = isDetach
            ? 'sheet-flight-plus-one sheet-flight-minus-one'
            : 'sheet-flight-plus-one';
          deltaBadge.textContent = isDetach ? '−1' : '+1';
          deltaBadge.style.left = `${endX}px`;
          deltaBadge.style.top = `${endY}px`;
          layer.appendChild(deltaBadge);
          nodes.push(deltaBadge);
          const badgeAnim = deltaBadge.animate(
            [
              { transform: 'translate(-50%, -30%) scale(0.6)', opacity: 0 },
              { transform: 'translate(-50%, -115%) scale(1.06)', opacity: 1, offset: 0.32 },
              { transform: 'translate(-50%, -160%) scale(0.95)', opacity: 0 },
            ],
            {
              duration: 440,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            }
          );
          anims.push(badgeAnim);
          badgeAnim.onfinish = () => {
            deltaBadge.remove();
            if (activeFlights.get(itemId) === cancelFlight) {
              activeFlights.delete(itemId);
            }
          };

          window.dispatchEvent(
            new CustomEvent(isDetach ? RETURNED_EVENT : LANDED_EVENT, {
              detail: { itemId, target: isDetach ? returnTarget : undefined },
            })
          );
        };
      });
    };

    window.addEventListener(FLIGHT_EVENT, handleFlight);
    return () => {
      window.removeEventListener(FLIGHT_EVENT, handleFlight);
      for (const cancel of Array.from(activeFlights.values())) cancel();
      activeFlights.clear();
    };
  }, []);

  return <div ref={layerRef} className="sheet-flight-overlay" aria-hidden="true" />;
};
