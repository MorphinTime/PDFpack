'use client';

import React, { useEffect, useState, useRef } from 'react';
import {
  Search,
  ArrowRight,
  Plus,
  SquareSlash,
  FileText,
  Check,
  MousePointer2,
  Hand,
  Square,
  Highlighter,
  Layers,
  Eye,
  Database,
  Download,
} from 'lucide-react';
import styles from './theatre.module.css';

export type TheatreStepId = 'upload' | 'search' | 'markup' | 'workpack';

interface TagTarget {
  id: string;
  label: string;
  lookalike: string;
  box: { x: number; y: number; w: number; h: number };
  coords: string;
  sheetNum: number;
  sourceDoc: string;
}

const TAG_TARGETS: TagTarget[] = [
  {
    id: 'FCV-104B',
    label: 'FCV-104B',
    lookalike: 'FCV-1O4B',
    box: { x: 84, y: 92, w: 74, h: 60 },
    coords: 'X 122 · Y 126',
    sheetNum: 9,
    sourceDoc: 'P&ID-042.pdf',
  },
  {
    id: 'HX-201',
    label: 'HX-201',
    lookalike: 'HX-2O1',
    box: { x: 192, y: 94, w: 58, h: 58 },
    coords: 'X 221 · Y 123',
    sheetNum: 4,
    sourceDoc: 'GA-118.pdf',
  },
  {
    id: 'P-302A',
    label: 'P-302A',
    lookalike: 'P-3O2A',
    box: { x: 304, y: 142, w: 58, h: 56 },
    coords: 'X 333 · Y 170',
    sheetNum: 2,
    sourceDoc: 'LOOP-09.pdf',
  },
];

const ACT_DURATIONS: Record<TheatreStepId, number> = {
  upload: 1550,
  search: 1850,
  markup: 2150,
  workpack: 2200,
};

const ACT_ORDER: TheatreStepId[] = ['upload', 'search', 'markup', 'workpack'];

interface WorkstationTheatreProps {
  pausedByTransition?: boolean;
}

/**
 * High-speed, cursor-interactive miniature replica of the real PDFpack workstation
 * and WorkPack Cover Sheet. Zero bottom step bar, zero play/pause button, crisp real labels.
 */
export function WorkstationTheatre({ pausedByTransition = false }: WorkstationTheatreProps) {
  const [step, setStep] = useState<TheatreStepId>('markup');
  const [selectedTagId, setSelectedTagId] = useState<string>('FCV-104B');
  const [cycleKey, setCycleKey] = useState(0);
  const [typedLen, setTypedLen] = useState(8);
  const [searchFound, setSearchFound] = useState(true);
  const [cadClicked, setCadClicked] = useState(true);

  const stageRef = useRef<HTMLElement | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTiltRef = useRef<{ rx: number; ry: number; mx: number; my: number } | null>(null);
  const timersRef = useRef<number[]>([]);

  const tag = TAG_TARGETS.find((t) => t.id === selectedTagId) ?? TAG_TARGETS[0];

  // Fast auto-looping 4-act sequence (no pause button; respects reduced motion)
  useEffect(() => {
    if (pausedByTransition) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const timer = window.setTimeout(() => {
      setStep((prev) => {
        const nextIdx = (ACT_ORDER.indexOf(prev) + 1) % ACT_ORDER.length;
        return ACT_ORDER[nextIdx];
      });
      setCycleKey((k) => k + 1);
    }, ACT_DURATIONS[step]);

    return () => window.clearTimeout(timer);
  }, [step, pausedByTransition]);

  // Fast choreographed sub-beats for Search typing & Markup virtual cursor click
  useEffect(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      const t = window.setTimeout(() => {
        setTypedLen(tag.label.length);
        setSearchFound(true);
        setCadClicked(true);
      }, 0);
      timersRef.current.push(t);
      return;
    }

    if (step === 'search') {
      const t0 = window.setTimeout(() => {
        setTypedLen(0);
        setSearchFound(false);
        setCadClicked(false);
      }, 0);
      timersRef.current.push(t0);

      for (let i = 1; i <= tag.label.length; i += 1) {
        timersRef.current.push(
          window.setTimeout(() => setTypedLen(i), 40 + i * 48)
        );
      }
      timersRef.current.push(
        window.setTimeout(() => setSearchFound(true), 40 + tag.label.length * 48 + 260)
      );
    } else if (step === 'markup') {
      const t0 = window.setTimeout(() => {
        setTypedLen(tag.label.length);
        setSearchFound(true);
        setCadClicked(false);
      }, 0);
      const t1 = window.setTimeout(() => {
        setCadClicked(true);
      }, 680);
      timersRef.current.push(t0, t1);
    } else if (step === 'workpack') {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(tag.label.length);
          setSearchFound(true);
          setCadClicked(true);
        }, 0)
      );
    }

    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, [step, tag.label, cycleKey]);

  // Smooth GPU-composited 3D tilt + pointer spotlight on desktop hover (zero re-renders)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const hoverFine = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!hoverFine || reduced) return;

    const flush = () => {
      rafRef.current = null;
      const p = pendingTiltRef.current;
      if (!p) return;
      if (windowRef.current) {
        windowRef.current.style.transform = `perspective(1200px) rotateX(${p.rx.toFixed(2)}deg) rotateY(${p.ry.toFixed(2)}deg)`;
      }
      if (spotlightRef.current) {
        spotlightRef.current.style.opacity = '1';
        spotlightRef.current.style.transform = `translate3d(${p.mx.toFixed(0)}px, ${p.my.toFixed(0)}px, 0) translate(-50%, -50%)`;
      }
    };

    const onMove = (e: PointerEvent) => {
      const rect = stage.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      const winRect = windowRef.current?.getBoundingClientRect();
      const mx = winRect ? e.clientX - winRect.left : 0;
      const my = winRect ? e.clientY - winRect.top : 0;
      pendingTiltRef.current = {
        rx: -ny * 4.5,
        ry: nx * 4.5,
        mx,
        my,
      };
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flush);
      }
    };

    const onLeave = () => {
      pendingTiltRef.current = null;
      if (windowRef.current) {
        windowRef.current.style.transform = 'perspective(1200px) rotateX(0deg) rotateY(0deg)';
      }
      if (spotlightRef.current) {
        spotlightRef.current.style.opacity = '0';
      }
    };

    stage.addEventListener('pointermove', onMove, { passive: true });
    stage.addEventListener('pointerleave', onLeave, { passive: true });

    return () => {
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleSymbolHover = (id: string) => {
    setSelectedTagId(id);
    setTypedLen(id.length);
    setSearchFound(true);
    setCadClicked(true);
    if (step !== 'markup') {
      setStep('markup');
      setCycleKey((k) => k + 1);
    }
  };

  const queryText = step === 'search' ? tag.label.slice(0, typedLen) : tag.label;
  const showBox = (step === 'markup' && cadClicked) || step === 'workpack';
  const showHint = step === 'search' && searchFound;
  const showCover = step === 'workpack';
  const showUpload = step === 'upload';

  return (
    <section
      ref={stageRef}
      className={styles.stage}
      aria-label="PDFpack live preview"
    >
      {/* Crisp, zero-filler editorial headline */}
      <header className={styles.header}>
        <h1 className={styles.headline}>
          Find text in{' '}
          <span className={styles.focusWord}>
            <span className={`${styles.fc} ${styles.fcTL}`} aria-hidden="true" />
            <span className={`${styles.fc} ${styles.fcTR}`} aria-hidden="true" />
            <span className={`${styles.fc} ${styles.fcBL}`} aria-hidden="true" />
            <span className={`${styles.fc} ${styles.fcBR}`} aria-hidden="true" />
            engineering drawings
          </span>
        </h1>
        <p className={styles.subline}>
          Upload. Search OCR. Mark up. Export WorkPack.
        </p>
      </header>

      {/* Real-scale Miniature PDFpack Workstation Window with 3D Cursor Tilt */}
      <div ref={windowRef} className={styles.windowShell}>
        <div ref={spotlightRef} className={styles.cursorSpotlight} aria-hidden="true" />

        {/* 1. REAL APP HEADER (matches uploaded screenshot) */}
        <div className={styles.appHeader}>
          <div className={styles.appBrand}>
            <span className={styles.appLogo}>P</span>
            <span className={styles.appBrandName}>PDFpack</span>
          </div>

          <div className={styles.appDocChip}>
            <FileText size={11} strokeWidth={1.6} className={styles.appDocIcon} />
            <span>{tag.sourceDoc}</span>
          </div>

          <div className={styles.appSearchBox}>
            <Search size={11} strokeWidth={1.6} className={styles.appSearchIcon} />
            <span className={styles.appQueryText}>
              {step === 'upload' ? 'Search drawings' : queryText}
              {step === 'search' && !searchFound && <span className={styles.caret} />}
            </span>
          </div>

          <div className={styles.appScopeToggle} aria-hidden="true">
            <span className={styles.scopeItem}>Active PDF</span>
            <span className={styles.scopeItemActive}>
              <Database size={10} strokeWidth={1.6} />
              All vault
            </span>
          </div>

          <span className={styles.appSearchBtn} aria-hidden="true">
            Search
            <ArrowRight size={10} strokeWidth={2} />
          </span>
        </div>

        {/* 2. REAL 4-PANE WORKSTATION BODY */}
        <div className={styles.appBody}>
          {/* Pane 1: Pages Thumbnail Rail */}
          <aside className={styles.pagesRail} aria-hidden="true">
            <div className={styles.railTitle}>Pages (30)</div>
            {[
              { num: 8, hit: false },
              { num: tag.sheetNum, hit: step !== 'upload' && (step !== 'search' || searchFound) },
              { num: 14, hit: false },
            ].map((p) => (
              <div
                key={p.num}
                className={[
                  styles.thumbCard,
                  p.hit ? styles.thumbCardActive : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className={styles.thumbTop}>
                  <span className={styles.thumbLabel}>Sheet {p.num}</span>
                  {p.hit && <span className={styles.thumbHitPill}>1 hit</span>}
                </div>
                <div className={styles.thumbPreview}>
                  <span className={styles.thumbLine} />
                  <span className={styles.thumbLineShort} />
                  {p.hit && <span className={styles.thumbHitDot} />}
                </div>
              </div>
            ))}
          </aside>

          {/* Pane 2: Center PDF Viewport + Markup Tool Rail */}
          <div className={styles.viewportPane}>
            {/* Real mini viewport toolbar */}
            <div className={styles.vpToolbar} aria-hidden="true">
              <span className={styles.vpChip}>100%</span>
              <span className={styles.vpChip}>150DPI</span>
              <span
                className={[
                  styles.vpChip,
                  showBox ? styles.vpChipActive : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <SquareSlash size={10} strokeWidth={1.6} />
                CAD Box
              </span>
            </div>

            <div className={styles.vpCanvas}>
              {/* ACT 1: Fast sheet upload stack */}
              <div
                className={[
                  styles.overlayScene,
                  showUpload ? styles.sceneOn : styles.sceneOff,
                ].join(' ')}
                aria-hidden={!showUpload}
              >
                <div className={styles.uploadStack}>
                  <div className={`${styles.uSheet} ${styles.uSheet3}`}>LOOP-09.pdf</div>
                  <div className={`${styles.uSheet} ${styles.uSheet2}`}>GA-118.pdf</div>
                  <div className={`${styles.uSheet} ${styles.uSheet1}`}>
                    <div className={styles.uSheetHead}>
                      <FileText size={12} strokeWidth={1.6} className={styles.appDocIcon} />
                      <span>P&amp;ID-042.pdf</span>
                    </div>
                    <div className={styles.uBarTrack}>
                      <span key={`ub-${cycleKey}`} className={styles.uBarFill} />
                    </div>
                    <span className={styles.uSheetMeta}>148 pages · OCR ready</span>
                  </div>
                </div>
              </div>

              {/* ACT 2 & 3: Interactive Vector P&ID Sheet */}
              <div
                className={[
                  styles.overlayScene,
                  !showUpload && !showCover ? styles.sceneOn : styles.sceneOff,
                ].join(' ')}
              >
                <div className={styles.pidCard}>
                  <svg
                    viewBox="0 0 420 248"
                    className={styles.pidSvg}
                    role="img"
                    aria-label="Interactive P&ID drawing — hover a symbol to inspect"
                  >
                    <rect x="8" y="8" width="404" height="232" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                    <rect x="13" y="13" width="394" height="222" fill="none" stroke="#161616" strokeWidth="0.55" />
                    <rect x="304" y="206" width="103" height="29" fill="#FFFFFF" stroke="#161616" strokeWidth="0.75" />
                    <line x1="304" y1="219" x2="407" y2="219" stroke="#161616" strokeWidth="0.55" />
                    <text x="310" y="215.5" fontSize="6.5" fontFamily="Geist Mono, monospace" fill="#47474F">{tag.sourceDoc}</text>
                    <text x="310" y="229.5" fontSize="6.5" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">SHEET {String(tag.sheetNum).padStart(2, '0')} · REV B</text>

                    {/* Process Piping */}
                    <line x1="28" y1="126" x2="108" y2="126" stroke="#161616" strokeWidth="1.35" />
                    <line x1="138" y1="126" x2="202" y2="126" stroke="#161616" strokeWidth="1.35" />
                    <line x1="240" y1="126" x2="282" y2="126" stroke="#161616" strokeWidth="1.35" />
                    <polyline points="282,126 282,172 316,172" fill="none" stroke="#161616" strokeWidth="1.35" />
                    <line x1="348" y1="172" x2="394" y2="172" stroke="#161616" strokeWidth="1.35" />
                    <polyline points="62,126 62,64 221,64 221,106" fill="none" stroke="#161616" strokeWidth="0.95" />
                    <polyline points="221,146 221,196 118,196" fill="none" stroke="#161616" strokeWidth="0.95" />
                    <polyline points="122,196 122,172 282,172" fill="none" stroke="#707078" strokeWidth="0.85" strokeDasharray="3 2.5" />
                    <polyline points="123,108 123,80 184,80 184,126" fill="none" stroke="#707078" strokeWidth="0.8" strokeDasharray="3 2.5" />

                    {/* Vessel & Flags */}
                    <polygon points="28,118 46,118 53,126 46,134 28,134" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />
                    <polygon points="376,164 394,164 399,172 394,180 376,180" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />
                    <rect x="274" y="34" width="38" height="58" rx="14" fill="#FFFFFF" stroke="#161616" strokeWidth="1.1" />
                    <polyline points="221,64 274,64" fill="none" stroke="#161616" strokeWidth="0.95" />
                    <polyline points="312,64 360,64 360,118 394,118" fill="none" stroke="#161616" strokeWidth="0.95" />
                    <rect x="78" y="182" width="40" height="28" rx="4" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />

                    {/* Hoverable Symbol 1: FCV-104B */}
                    <g
                      className={styles.pidHotspot}
                      onMouseEnter={() => handleSymbolHover('FCV-104B')}
                    >
                      <rect x="82" y="90" width="78" height="64" fill="transparent" />
                      <polygon points="108,118 123,126 108,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                      <polygon points="138,118 123,126 138,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                      <line x1="123" y1="126" x2="123" y2="112" stroke="#161616" strokeWidth="1.1" />
                      <path d="M113,112 A10,8 0 0,1 133,112 Z" fill="#FFFFFF" stroke="#161616" strokeWidth="1.1" />
                      <circle cx="98" cy="108" r="8" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />
                      <text x="98" y="110.5" fontSize="5.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616">FC</text>
                      <text x="123" y="146" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">FCV-104B</text>
                    </g>

                    {/* Hoverable Symbol 2: HX-201 */}
                    <g
                      className={styles.pidHotspot}
                      onMouseEnter={() => handleSymbolHover('HX-201')}
                    >
                      <rect x="190" y="92" width="62" height="64" fill="transparent" />
                      <circle cx="221" cy="126" r="19" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                      <polyline points="204,132 213,118 221,132 229,118 238,132" fill="none" stroke="#161616" strokeWidth="1.1" />
                      <text x="221" y="154" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">HX-201</text>
                    </g>

                    {/* Hoverable Symbol 3: P-302A */}
                    <g
                      className={styles.pidHotspot}
                      onMouseEnter={() => handleSymbolHover('P-302A')}
                    >
                      <rect x="302" y="140" width="62" height="62" fill="transparent" />
                      <circle cx="332" cy="172" r="15" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                      <polygon points="323,164 344,172 323,180" fill="#FFFFFF" stroke="#161616" strokeWidth="1.05" />
                      <line x1="316" y1="187" x2="348" y2="187" stroke="#161616" strokeWidth="1.2" />
                      <text x="332" y="198" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">P-302A</text>
                    </g>

                    {/* Animated Reticle & Red CAD Callout Box */}
                    <g
                      className={[
                        styles.calloutGroup,
                        showBox ? styles.calloutBoxOn : '',
                        showHint && !showBox ? styles.calloutHint : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{
                        transform: `translate(${tag.box.x}px, ${tag.box.y}px)`,
                      }}
                    >
                      {showBox && (
                        <rect
                          key={`halo-${tag.id}-${cycleKey}`}
                          x="-2"
                          y="-2"
                          width={tag.box.w + 4}
                          height={tag.box.h + 4}
                          rx="3"
                          className={styles.stampHalo}
                        />
                      )}
                      <rect
                        x="0"
                        y="0"
                        width={tag.box.w}
                        height={tag.box.h}
                        rx="2"
                        className={styles.cadRect}
                      />
                      <path d="M-4,8 L-4,-4 L8,-4" className={styles.bracket} />
                      <path d={`M${tag.box.w - 8},-4 L${tag.box.w + 4},-4 L${tag.box.w + 4},8`} className={styles.bracket} />
                      <path d={`M-4,${tag.box.h - 8} L-4,${tag.box.h + 4} L8,${tag.box.h + 4}`} className={styles.bracket} />
                      <path d={`M${tag.box.w - 8},${tag.box.h + 4} L${tag.box.w + 4},${tag.box.h + 4} L${tag.box.w + 4},${tag.box.h - 8}`} className={styles.bracket} />
                    </g>
                  </svg>

                  {/* Fast red scan line during Search */}
                  {step === 'search' && (
                    <div key={`sc-${cycleKey}-${tag.id}`} className={styles.scanBar} />
                  )}

                  {/* Real PDFpack .hit-focus-badge matching uploaded screenshot */}
                  <div
                    className={[
                      styles.hitBadge,
                      showBox || showHint ? styles.hitBadgeOn : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      left: `${((tag.box.x + tag.box.w / 2) / 420) * 100}%`,
                      top: `${((tag.box.y + tag.box.h + 8) / 248) * 100}%`,
                    }}
                  >
                    <span
                      className={styles.hitBadgeDot}
                      style={{
                        backgroundColor: showBox
                          ? 'var(--tier-1-native)'
                          : 'var(--tier-4-conf)',
                      }}
                    />
                    <span className={styles.hitBadgeText}>
                      {showBox ? `${tag.label}` : `${tag.lookalike} 90%`}
                    </span>
                    <span className={styles.hitBadgeDiv} />
                    <span className={styles.hitBadgeTier}>
                      {showBox ? 'CAD Box' : 'OCR Alt'}
                    </span>
                  </div>
                </div>
              </div>

              {/* ACT 4: REAL WORKPACK COVER SHEET (exact replica of user's uploaded PNG) */}
              <div
                className={[
                  styles.overlayScene,
                  showCover ? styles.sceneOn : styles.sceneOff,
                ].join(' ')}
                aria-hidden={!showCover}
              >
                <div className={styles.realCoverSheet}>
                  <div className={styles.coverNavyHeader}>
                    <div className={styles.coverNavyTitle}>WorkPack Cover Sheet</div>
                    <div className={styles.coverNavySub}>
                      Selected sheets and source document index
                    </div>
                  </div>

                  <div className={styles.coverVerified}>
                    VERIFIED: 3 sheets compiled from source documents
                  </div>

                  <div className={styles.coverMetaGrid}>
                    <span>WorkPack ID</span>
                    <strong>EXP-AD040C81</strong>
                    <span>Source File</span>
                    <strong>{tag.sourceDoc}</strong>
                    <span>Sheets</span>
                    <strong>3 pages compiled losslessly</strong>
                  </div>

                  <div className={styles.coverTableLabel}>INCLUDED DOCUMENTS &amp; PAGES</div>
                  <div className={styles.coverTable}>
                    <div className={`${styles.coverRow} ${styles.coverRowHead}`}>
                      <span>Idx</span>
                      <span>Document</span>
                      <span>Page</span>
                    </div>
                    <div className={styles.coverRow}>
                      <span>#1</span>
                      <span>P&amp;ID-042.pdf</span>
                      <strong>[1]</strong>
                    </div>
                    <div className={styles.coverRow}>
                      <span>#2</span>
                      <span>GA-118.pdf</span>
                      <strong>[4]</strong>
                    </div>
                    <div className={styles.coverRow}>
                      <span>#3</span>
                      <span>LOOP-09.pdf</span>
                      <strong>[2]</strong>
                    </div>
                  </div>

                  <div className={styles.coverSignRow}>
                    <div className={styles.coverSignBox}>
                      <span>Prepared By</span>
                      <i />
                    </div>
                    <div className={styles.coverSignBox}>
                      <span>Reviewer (PE)</span>
                      <i />
                    </div>
                    <div className={styles.coverSignBox}>
                      <span>Safety Officer</span>
                      <i />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Real Vertical Markup Tool Rail (4 color dots + icons from Screenshot 1) */}
            <div className={styles.toolRail} aria-hidden="true">
              <MousePointer2 size={11} strokeWidth={1.6} />
              <Hand size={11} strokeWidth={1.6} />
              <span className={styles.toolDivider} />
              <span className={`${styles.colorDot} ${styles.colorDotActive}`} style={{ backgroundColor: 'var(--primary)' }} />
              <span className={styles.colorDot} style={{ backgroundColor: '#F59E0B' }} />
              <span className={styles.colorDot} style={{ backgroundColor: 'var(--tier-2-ocr)' }} />
              <span className={styles.colorDot} style={{ backgroundColor: 'var(--tier-1-native)' }} />
              <span className={styles.toolDivider} />
              <Square size={11} strokeWidth={1.6} />
              <Highlighter size={11} strokeWidth={1.6} />
              <Layers size={11} strokeWidth={1.6} />
              <Eye size={11} strokeWidth={1.6} />
            </div>
          </div>

          {/* Pane 3: Real Matches Pane (with red-bordered active card + real action buttons) */}
          <aside className={styles.matchesPane} aria-hidden="true">
            <div className={styles.matchesHeader}>
              <span>{showCover ? 'WorkPack' : '3 matches'}</span>
              <span className={styles.matchesCount}>
                {showCover ? '3 sheets' : showUpload ? '0' : '0/3'}
              </span>
            </div>

            {showCover ? (
              <div className={styles.manifestList}>
                {['P&ID-042.pdf', 'GA-118.pdf', 'LOOP-09.pdf'].map((name, i) => (
                  <div key={name} className={styles.manifestItem}>
                    <span className={styles.manifestIdx}>#{i + 1}</span>
                    <div className={styles.manifestText}>
                      <strong>{name}</strong>
                      <span>Sheet {[1, 4, 2][i]}</span>
                    </div>
                  </div>
                ))}
                <div className={styles.exportMiniBtn}>
                  <Download size={11} strokeWidth={1.8} />
                  <span>Export WorkPack</span>
                </div>
              </div>
            ) : (
              <div className={styles.matchesList}>
                {/* Inactive exact card */}
                <div className={styles.matchCard}>
                  <div className={styles.matchTop}>
                    <span className={styles.matchTerm}>{tag.label}</span>
                    <span className={styles.tierDot} style={{ backgroundColor: 'var(--tier-1-native)' }} />
                    <span className={styles.matchChip}>Not in pack</span>
                  </div>
                  <div className={styles.matchSrc}>{tag.sourceDoc} · Sheet {tag.sheetNum}</div>
                </div>

                {/* Expanded Active Card — exact replica of Screenshot 1's red-bordered card */}
                <div
                  className={[
                    styles.matchCard,
                    styles.matchCardExpanded,
                    showUpload ? styles.matchCardDim : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className={styles.matchTop}>
                    <span className={styles.matchTerm}>{tag.lookalike}</span>
                    <span className={styles.tierDot} style={{ backgroundColor: 'var(--tier-4-conf)' }} />
                    <span className={styles.lookalikeBadge}>Lookalike 90%</span>
                  </div>
                  <div className={styles.matchSrc}>{tag.sourceDoc} · Sheet {tag.sheetNum}</div>

                  <div className={styles.matchActions}>
                    <span className={styles.actAddBtn}>
                      <Plus size={10} strokeWidth={2} />
                      Add to WorkPack
                    </span>
                    <span
                      className={[
                        styles.actCadBtn,
                        cadClicked ? styles.actCadBtnOn : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {cadClicked ? <Check size={10} strokeWidth={2.2} /> : <SquareSlash size={10} strokeWidth={1.8} />}
                      CAD Box
                    </span>
                  </div>
                </div>

                {/* Animated virtual pointer gliding onto CAD Box button during Markup */}
                {step === 'markup' && (
                  <div key={`ptr-${cycleKey}`} className={styles.virtualCursor}>
                    <MousePointer2 size={14} strokeWidth={2} fill="#FFFFFF" color="#161616" />
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>

        {/* 3. REAL BOTTOM STATUS BAR (matches Screenshot 1) */}
        <div className={styles.statusBar} aria-hidden="true">
          <div className={styles.statusLeft}>
            <span className={styles.indexedPill}>
              <Check size={10} strokeWidth={2.4} />
              Indexed
            </span>
            <span className={styles.statusMeta}>
              {tag.sourceDoc} · Text layer · 150DPI · {tag.coords}
            </span>
          </div>
          <div className={styles.statusKeys}>
            <kbd className={styles.kbd}>J</kbd>
            <kbd className={styles.kbd}>K</kbd>
            <span className={styles.keyLabel}>Match</span>
            <kbd className={styles.kbd}>E</kbd>
            <span className={styles.keyLabel}>Export</span>
          </div>
        </div>
      </div>
    </section>
  );
}
