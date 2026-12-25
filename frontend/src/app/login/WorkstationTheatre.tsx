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
  Maximize2,
} from 'lucide-react';
import styles from './theatre.module.css';

export type InnerPhase = 'search' | 'markup' | 'fly';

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

// Fast, snappy inner workstation loop (~4.4s) while incoming PDFs & outgoing WorkPacks flow nonstop
const PHASE_DURATIONS: Record<InnerPhase, number> = {
  search: 1450,
  markup: 1550,
  fly: 1350,
};

const PHASE_ORDER: InnerPhase[] = ['search', 'markup', 'fly'];

interface WorkstationTheatreProps {
  pausedByTransition?: boolean;
}

/**
 * High-fidelity miniature replica of the real PDFpack 4-pane workstation:
 * - Left incoming PDFs continuously stream in from 3 directions -> Pages rail
 * - Center app runs a snappy Search -> Markup -> Sheet Flight loop
 * - Right compiled WorkPack Cover Sheets continuously glide straight out in a loop
 */
export function WorkstationTheatre({ pausedByTransition = false }: WorkstationTheatreProps) {
  const [phase, setPhase] = useState<InnerPhase>('markup');
  const [selectedTagId, setSelectedTagId] = useState<string>('FCV-104B');
  const [cycleKey, setCycleKey] = useState(0);
  const [typedLen, setTypedLen] = useState(8);
  const [matchesShown, setMatchesShown] = useState(true);
  const [cadStamped, setCadStamped] = useState(true);

  const stageRef = useRef<HTMLElement | null>(null);
  const rigRef = useRef<HTMLDivElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingTiltRef = useRef<{ rx: number; ry: number; mx: number; my: number } | null>(null);
  const timersRef = useRef<number[]>([]);

  const tag = TAG_TARGETS.find((t) => t.id === selectedTagId) ?? TAG_TARGETS[0];

  useEffect(() => {
    if (pausedByTransition) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const t = window.setTimeout(() => {
      setPhase((prev) => PHASE_ORDER[(PHASE_ORDER.indexOf(prev) + 1) % PHASE_ORDER.length]);
      setCycleKey((k) => k + 1);
    }, PHASE_DURATIONS[phase]);

    return () => window.clearTimeout(t);
  }, [phase, pausedByTransition]);

  useEffect(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(tag.label.length);
          setMatchesShown(true);
          setCadStamped(true);
        }, 0)
      );
      return;
    }

    if (phase === 'search') {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(0);
          setMatchesShown(false);
          setCadStamped(false);
        }, 0)
      );
      for (let i = 1; i <= tag.label.length; i += 1) {
        timersRef.current.push(
          window.setTimeout(() => setTypedLen(i), 30 + i * 44)
        );
      }
      timersRef.current.push(
        window.setTimeout(() => setMatchesShown(true), 490)
      );
    } else if (phase === 'markup') {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(tag.label.length);
          setMatchesShown(true);
          setCadStamped(false);
        }, 0),
        window.setTimeout(() => setCadStamped(true), 520)
      );
    } else {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(tag.label.length);
          setMatchesShown(true);
          setCadStamped(true);
        }, 0)
      );
    }

    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, [phase, tag.label, cycleKey]);

  // Smooth GPU-only 3D tilt + spotlight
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
      if (rigRef.current) {
        rigRef.current.style.transform = `perspective(1200px) rotateX(${p.rx.toFixed(2)}deg) rotateY(${p.ry.toFixed(2)}deg)`;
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
      const rigRect = rigRef.current?.getBoundingClientRect();
      const mx = rigRect ? e.clientX - rigRect.left : 0;
      const my = rigRect ? e.clientY - rigRect.top : 0;
      pendingTiltRef.current = {
        rx: -ny * 3.8,
        ry: nx * 3.8,
        mx,
        my,
      };
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flush);
      }
    };

    const onLeave = () => {
      pendingTiltRef.current = null;
      if (rigRef.current) {
        rigRef.current.style.transform = 'perspective(1200px) rotateX(0deg) rotateY(0deg)';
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
    setMatchesShown(true);
    setCadStamped(true);
    if (phase !== 'markup') {
      setPhase('markup');
      setCycleKey((k) => k + 1);
    }
  };

  const queryDisplay = phase === 'search' ? tag.label.slice(0, typedLen) : tag.label;
  const showBox = (phase === 'markup' && cadStamped) || phase === 'fly';
  const showHint = phase === 'search' && matchesShown;

  return (
    <section
      ref={stageRef}
      className={styles.stage}
      aria-label="PDFpack live pipeline preview"
    >
      {/* Crisp editorial headline */}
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
          Upload PDFs. Search OCR. Mark up. Export WorkPack.
        </p>
      </header>

      {/* Outer Track: Continuous incoming PDFs (left) & continuous outgoing WorkPacks (right) */}
      <div className={styles.pipelineTrack}>
        <div className={styles.flowLineLeft} aria-hidden="true" />
        <div className={styles.flowLineRight} aria-hidden="true" />

        <div ref={rigRef} className={styles.rig}>
          {/* === 1A + 2: BUSY MULTI-PDF RUSH IN FRONT -> SHATTER INTO PAGES RAIL === */}
          <div className={styles.incomingLayer} aria-hidden="true">
            {[
              { key: 'pid', label: 'P&ID', size: styles.bunchLarge, route: styles.routeTop, badge: '' },
              { key: 'ga', label: 'GA', size: styles.bunchMed, route: styles.routeUpperMid, badge: styles.bunchBadgeBlue },
              { key: 'spec', label: 'SPEC', size: styles.bunchSmall, route: styles.routeLowerMid, badge: styles.bunchBadgeAmber },
              { key: 'loop', label: 'LOOP', size: styles.bunchMed, route: styles.routeBot, badge: styles.bunchBadgeGreen },
            ].map((b) => (
              <div key={b.key} className={`${styles.bunchSlot} ${b.route}`}>
                <div className={`${styles.pdfBunch} ${b.size} ${styles.bunchFly}`}>
                  <span className={styles.bunchBack2} />
                  <span className={styles.bunchBack1} />
                  <div className={styles.bunchFront}>
                    <span className={styles.bunchFold} />
                    <span className={`${styles.bunchBadge} ${b.badge}`}>PDF</span>
                    <div className={styles.bunchLines}>
                      <i />
                      <i />
                      <i />
                    </div>
                    <span className={styles.bunchLabel}>{b.label}</span>
                  </div>
                </div>

                {/* Micro-burst on impact inside Pages rail (4 sheet shards + red ring) */}
                <div className={styles.burstOrigin}>
                  <span className={styles.burstRing} />
                  <i className={`${styles.shard} ${styles.shard1}`} />
                  <i className={`${styles.shard} ${styles.shard2}`} />
                  <i className={`${styles.shard} ${styles.shard3}`} />
                  <i className={`${styles.shard} ${styles.shard4}`} />
                </div>
              </div>
            ))}
          </div>

          {/* === 2A: REAL GRAVITY DROP → STACK → CARTOON ENGINEER JUMP, GRAB & CARRY LEFT === */}
          <div className={styles.outgoingLayer} aria-hidden="true">
            <span className={styles.dropShelf} />
            <span className={styles.dropShadow} />

            {[
              { id: 'wp1', cls: styles.dropPack1, count: 3, rows: ['P&ID', 'GA-118', 'LOOP'] },
              { id: 'wp2', cls: styles.dropPack2, count: 2, rows: ['GA-118', 'LOOP'] },
              { id: 'wp3', cls: styles.dropPack3, count: 3, rows: ['P&ID', 'SPEC', 'LOOP'] },
            ].map((pack) => (
              <div key={pack.id} className={`${styles.exportPack} ${pack.cls}`}>
                <div className={styles.exportBackSheet} />
                <div className={styles.realCoverCard}>
                  <div className={styles.coverNavy}>
                    <strong>WorkPack</strong>
                    <span>Cover Sheet</span>
                  </div>
                  <div className={styles.coverVerified}>VERIFIED · {pack.count}</div>
                  <div className={styles.coverTable}>
                    {pack.rows.map((r, idx) => (
                      <div key={r}>
                        <span>#{idx + 1}</span>
                        <strong>{r}</strong>
                      </div>
                    ))}
                  </div>
                  <div className={styles.coverSigs}>
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </div>
            ))}

            {/* Articulated Cartoon Engineer (PDFpack red hard hat + ink linework) */}
            <div className={styles.engineerTrack}>
              <span className={styles.engShadow} />
              <div className={styles.engBody}>
                {/* Overhead carried WorkPack stack (appears exactly on grab apex) */}
                <div className={styles.carriedStack}>
                  <span className={styles.carriedBack} />
                  <div className={styles.carriedFront}>
                    <span className={styles.carriedNavy} />
                    <span className={styles.carriedGreen} />
                    <span className={styles.carriedLines} />
                  </div>
                </div>

                {/* Expressive cartoon character SVG */}
                <svg
                  viewBox="0 0 64 76"
                  className={styles.engSvg}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  {/* Legs (articulated around hip at 32,48) */}
                  <g className={styles.engLegL}>
                    <path d="M32 48 L24 63 L19 68" stroke="#161616" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                  <g className={styles.engLegR}>
                    <path d="M32 48 L40 63 L45 68" stroke="#161616" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                  </g>

                  {/* Torso */}
                  <rect x="24" y="29" width="16" height="21" rx="6" fill="#FFFFFF" stroke="#161616" strokeWidth="2.6" />
                  {/* Small PDFpack red vest stripe */}
                  <path d="M25 39 H39" stroke="#C82823" strokeWidth="2.4" />
                  <path d="M32 30 V48" stroke="#161616" strokeWidth="1.2" opacity="0.22" />

                  {/* Arms (articulated around shoulders at 24,33 and 40,33) */}
                  <g className={styles.engArmL}>
                    <path d="M24 33 L14 23 L18 12" stroke="#161616" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                  <g className={styles.engArmR}>
                    <path d="M40 33 L50 23 L46 12" stroke="#161616" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  </g>

                  {/* Head */}
                  <circle cx="32" cy="19" r="9.5" fill="#FFFFFF" stroke="#161616" strokeWidth="2.6" />
                  {/* Eyes & happy grin */}
                  <circle cx="28.8" cy="19" r="1.4" fill="#161616" />
                  <circle cx="34.8" cy="19" r="1.4" fill="#161616" />
                  <path d="M28.8 23.2 Q32 25.8 35.2 23.2" stroke="#161616" strokeWidth="1.6" strokeLinecap="round" />

                  {/* Red Safety Hard Hat */}
                  <path d="M22.5 16.2 C22.5 9.2 41.5 9.2 41.5 16.2 Z" fill="#C82823" stroke="#161616" strokeWidth="2.1" strokeLinejoin="round" />
                  <path d="M20 16.2 H44" stroke="#161616" strokeWidth="2.4" strokeLinecap="round" />
                  <path d="M32 9.5 V14.2" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
                </svg>
              </div>
            </div>
          </div>

          {/* === CENTERED REAL 4-PANE PDFPACK WORKSTATION === */}
          <div className={styles.windowShell}>
            <div ref={spotlightRef} className={styles.cursorSpotlight} aria-hidden="true" />

            {/* Real Header (matches uploaded screenshot) */}
            <div className={styles.appHeader}>
              <div className={styles.appBrand}>
                <span className={styles.appLogo}>P</span>
                <span className={styles.appBrandName}>PDFpack</span>
              </div>

              <div className={styles.appDocChip}>
                <FileText size={10} strokeWidth={1.6} className={styles.redIcon} />
                <span>{tag.sourceDoc}</span>
              </div>

              <div className={styles.appSearchBox}>
                <Search size={10} strokeWidth={1.6} className={styles.mutedIcon} />
                <span className={styles.appQueryText}>
                  {queryDisplay || '\u00A0'}
                  {phase === 'search' && !matchesShown && <span className={styles.caret} />}
                </span>
              </div>

              <div className={styles.scopeToggle} aria-hidden="true">
                <span className={styles.scopeOff}>Active</span>
                <span className={styles.scopeOn}>
                  <Database size={9} strokeWidth={1.7} />
                  All vault
                </span>
              </div>

              <span
                className={[
                  styles.searchBtn,
                  phase === 'search' ? styles.searchBtnPulse : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-hidden="true"
              >
                Search
                <ArrowRight size={9} strokeWidth={2.2} />
              </span>
            </div>

            {/* 4 Real Panes — properly proportioned, zero text clipping */}
            <div className={styles.fourPanes}>
              {/* PANE 1: Pages Rail */}
              <aside className={styles.pagesPane} aria-hidden="true">
                <div className={styles.paneHead}>
                  <span>Pages (30)</span>
                </div>
                <div className={styles.pagesStack}>
                  {[
                    { num: 8, hit: false },
                    { num: tag.sheetNum, hit: matchesShown },
                    { num: 14, hit: false },
                  ].map((s) => (
                    <div
                      key={s.num}
                      className={[
                        styles.pageThumb,
                        s.hit ? styles.pageThumbHit : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className={styles.thumbTop}>
                        <span>Sheet {s.num}</span>
                        {s.hit && <i>1 hit</i>}
                      </div>
                      <div className={styles.thumbBody}>
                        <span />
                        <span />
                        {s.hit && <em />}
                      </div>
                      <div className={styles.thumbFoot}>Digital</div>
                    </div>
                  ))}
                </div>
              </aside>

              {/* PANE 2: PdfViewport + Vertical 4-Color Markup Tool Rail */}
              <div className={styles.viewportPane}>
                <div className={styles.vpTopBar} aria-hidden="true">
                  <span className={styles.vpChip}>100%</span>
                  <span className={styles.vpChip}>
                    <Maximize2 size={9} strokeWidth={1.6} />
                    Fit
                  </span>
                  <span className={styles.vpChip}>150DPI</span>
                  <span className={showBox ? styles.vpTagOn : styles.vpChip}>
                    <SquareSlash size={9} strokeWidth={1.6} />
                    CAD Box
                  </span>
                </div>

                <div className={styles.vpMainRow}>
                  <div className={styles.vpStage}>
                    <div className={styles.pidSheet}>
                      <svg
                        viewBox="0 0 420 248"
                        className={styles.pidSvg}
                        role="img"
                        aria-label="Interactive P&ID drawing"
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
                        <polygon points="28,118 46,118 53,126 46,134 28,134" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />
                        <polygon points="376,164 394,164 399,172 394,180 376,180" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />
                        <rect x="274" y="34" width="38" height="58" rx="14" fill="#FFFFFF" stroke="#161616" strokeWidth="1.1" />
                        <polyline points="221,64 274,64" fill="none" stroke="#161616" strokeWidth="0.95" />
                        <polyline points="312,64 360,64 360,118 394,118" fill="none" stroke="#161616" strokeWidth="0.95" />
                        <rect x="78" y="182" width="40" height="28" rx="4" fill="#FFFFFF" stroke="#161616" strokeWidth="0.95" />

                        {/* Interactive Symbols */}
                        <g className={styles.pidHotspot} onMouseEnter={() => handleSymbolHover('FCV-104B')}>
                          <rect x="82" y="90" width="78" height="64" fill="transparent" />
                          <polygon points="108,118 123,126 108,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                          <polygon points="138,118 123,126 138,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                          <line x1="123" y1="126" x2="123" y2="112" stroke="#161616" strokeWidth="1.1" />
                          <path d="M113,112 A10,8 0 0,1 133,112 Z" fill="#FFFFFF" stroke="#161616" strokeWidth="1.1" />
                          <circle cx="98" cy="108" r="8" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />
                          <text x="98" y="110.5" fontSize="5.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616">FC</text>
                          <text x="123" y="146" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">FCV-104B</text>
                        </g>

                        <g className={styles.pidHotspot} onMouseEnter={() => handleSymbolHover('HX-201')}>
                          <rect x="190" y="92" width="62" height="64" fill="transparent" />
                          <circle cx="221" cy="126" r="19" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                          <polyline points="204,132 213,118 221,132 229,118 238,132" fill="none" stroke="#161616" strokeWidth="1.1" />
                          <text x="221" y="154" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">HX-201</text>
                        </g>

                        <g className={styles.pidHotspot} onMouseEnter={() => handleSymbolHover('P-302A')}>
                          <rect x="302" y="140" width="62" height="62" fill="transparent" />
                          <circle cx="332" cy="172" r="15" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                          <polygon points="323,164 344,172 323,180" fill="#FFFFFF" stroke="#161616" strokeWidth="1.05" />
                          <line x1="316" y1="187" x2="348" y2="187" stroke="#161616" strokeWidth="1.2" />
                          <text x="332" y="198" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">P-302A</text>
                        </g>

                        {/* Reticle & Red CAD Box */}
                        <g
                          className={[
                            styles.calloutGroup,
                            showBox ? styles.calloutOn : '',
                            showHint && !showBox ? styles.calloutHint : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          style={{ transform: `translate(${tag.box.x}px, ${tag.box.y}px)` }}
                        >
                          {showBox && (
                            <rect
                              key={`hl-${tag.id}-${cycleKey}`}
                              x="-2"
                              y="-2"
                              width={tag.box.w + 4}
                              height={tag.box.h + 4}
                              rx="3"
                              className={styles.stampHalo}
                            />
                          )}
                          <rect x="0" y="0" width={tag.box.w} height={tag.box.h} rx="2" className={styles.cadRect} />
                          <path d="M-4,8 L-4,-4 L8,-4" className={styles.bracket} />
                          <path d={`M${tag.box.w - 8},-4 L${tag.box.w + 4},-4 L${tag.box.w + 4},8`} className={styles.bracket} />
                          <path d={`M-4,${tag.box.h - 8} L-4,${tag.box.h + 4} L8,${tag.box.h + 4}`} className={styles.bracket} />
                          <path d={`M${tag.box.w - 8},${tag.box.h + 4} L${tag.box.w + 4},${tag.box.h + 4} L${tag.box.w + 4},${tag.box.h - 8}`} className={styles.bracket} />
                        </g>
                      </svg>

                      {phase === 'search' && (
                        <div key={`sc-${cycleKey}`} className={styles.scanBar} />
                      )}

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
                          style={{ backgroundColor: showBox ? 'var(--tier-1-native)' : 'var(--tier-4-conf)' }}
                        />
                        <span className={styles.hitBadgeText}>
                          {showBox ? tag.label : `${tag.lookalike} 90%`}
                        </span>
                        <span className={styles.hitBadgeDiv} />
                        <span>{showBox ? 'CAD Box' : 'OCR Alt'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Real Vertical Markup Tool Rail (matching Screenshot 1) */}
                  <div className={styles.toolRail} aria-hidden="true">
                    <MousePointer2 size={10} strokeWidth={1.6} />
                    <Hand size={10} strokeWidth={1.6} />
                    <span className={styles.toolDiv} />
                    <span className={`${styles.colorDot} ${styles.colorDotActive}`} style={{ backgroundColor: 'var(--primary)' }} />
                    <span className={styles.colorDot} style={{ backgroundColor: '#F59E0B' }} />
                    <span className={styles.colorDot} style={{ backgroundColor: 'var(--tier-2-ocr)' }} />
                    <span className={styles.colorDot} style={{ backgroundColor: 'var(--tier-1-native)' }} />
                    <span className={styles.toolDiv} />
                    <Square size={10} strokeWidth={1.6} />
                    <Highlighter size={10} strokeWidth={1.6} />
                    <Layers size={10} strokeWidth={1.6} />
                    <Eye size={10} strokeWidth={1.6} />
                  </div>
                </div>
              </div>

              {/* PANE 3: Matches / Evidence Matrix */}
              <aside className={styles.matchesPane} aria-hidden="true">
                <div className={styles.paneHead}>
                  <span>{matchesShown ? '3 matches' : 'Matches'}</span>
                  <span className={styles.paneCount}>{matchesShown ? '0/3' : '0'}</span>
                </div>

                <div className={styles.matchList}>
                  <div className={[styles.matchCard, matchesShown ? styles.matchIn : styles.matchWait].join(' ')}>
                    <div className={styles.matchTop}>
                      <strong>{tag.label}</strong>
                      <i style={{ backgroundColor: 'var(--tier-1-native)' }} />
                    </div>
                    <span>{tag.sourceDoc} · Sheet {tag.sheetNum}</span>
                  </div>

                  <div
                    className={[
                      styles.matchCard,
                      styles.matchCardActive,
                      matchesShown ? styles.matchIn : styles.matchWait,
                    ].join(' ')}
                    style={{ transitionDelay: '55ms' }}
                  >
                    <div className={styles.matchTop}>
                      <strong>{tag.lookalike}</strong>
                      <i style={{ backgroundColor: 'var(--tier-4-conf)' }} />
                      <em>90%</em>
                    </div>
                    <span>{tag.sourceDoc} · Sheet {tag.sheetNum}</span>
                    <div className={styles.miniActRow}>
                      <span className={styles.miniAdd}>
                        <Plus size={9} strokeWidth={2.2} />
                        Add
                      </span>
                      <span
                        className={[
                          styles.miniCad,
                          cadStamped ? styles.miniCadOn : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <SquareSlash size={9} strokeWidth={2} />
                        CAD Box
                      </span>
                    </div>
                  </div>

                  <div
                    className={[styles.matchCard, matchesShown ? styles.matchIn : styles.matchWait].join(' ')}
                    style={{ transitionDelay: '110ms' }}
                  >
                    <div className={styles.matchTop}>
                      <strong>{tag.label}</strong>
                      <i style={{ backgroundColor: 'var(--tier-2-ocr)' }} />
                    </div>
                    <span>GA-118.pdf · Sheet 4</span>
                  </div>
                </div>

                {phase === 'markup' && (
                  <div key={`cur-${cycleKey}`} className={styles.virtualCursor}>
                    <MousePointer2 size={14} strokeWidth={2} fill="#FFFFFF" color="#161616" />
                  </div>
                )}
              </aside>

              {/* PANE 4: WorkPack Compiler (exact match with Cover toggle + Export CTA) */}
              <aside className={styles.workpackPane} aria-hidden="true">
                <div className={styles.paneHead}>
                  <span className={styles.wpTitle}>
                    <Layers size={10} strokeWidth={1.6} />
                    WorkPack
                  </span>
                </div>

                <div className={styles.wpSlotList}>
                  {[
                    { idx: 1, label: `Sheet ${tag.sheetNum}`, src: tag.sourceDoc },
                    { idx: 2, label: 'Sheet 4', src: 'GA-118.pdf' },
                    { idx: 3, label: 'Sheet 2', src: 'LOOP-09.pdf' },
                  ].map((item, i) => (
                    <div
                      key={item.idx}
                      className={[
                        styles.wpSlot,
                        phase === 'fly' ? styles.wpSlotFilled : styles.wpSlotResting,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{ transitionDelay: `${i * 95}ms` }}
                    >
                      <span className={styles.wpNum}>#{item.idx}</span>
                      <div className={styles.wpSlotText}>
                        <strong>{item.label}</strong>
                        <span>{item.src}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className={styles.wpCoverToggleRow}>
                  <span>Cover sheet</span>
                  <i className={styles.greenSwitch} />
                </div>

                <div className={styles.wpExportBtn}>
                  <Download size={10} strokeWidth={2} />
                  <span>Export (3)</span>
                </div>
              </aside>
            </div>

            {/* Real Bottom Status Bar (with J/K/E keycaps from Screenshot 1) */}
            <div className={styles.statusBar} aria-hidden="true">
              <div className={styles.statusLeft}>
                <span className={styles.indexedPill}>
                  <Check size={9} strokeWidth={2.4} />
                  Indexed
                </span>
                <span className={styles.statusMeta}>
                  {tag.sourceDoc} · 150DPI · {tag.coords}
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

            {/* Curved Sheet Flight from PdfViewport -> WorkPack Compiler */}
            {phase === 'fly' && (
              <div key={`fl-${cycleKey}`} className={styles.sheetFlightLayer} aria-hidden="true">
                <div className={styles.flyingSheet}>
                  <div className={styles.flyingSheetHead}>Sheet {tag.sheetNum}</div>
                  <div className={styles.flyingSheetBox} />
                </div>
                <div className={`${styles.flyingSheet} ${styles.flyingSheet2}`}>
                  <div className={styles.flyingSheetHead}>Sheet 4</div>
                </div>
                <div className={`${styles.flyingSheet} ${styles.flyingSheet3}`}>
                  <div className={styles.flyingSheetHead}>Sheet 2</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
