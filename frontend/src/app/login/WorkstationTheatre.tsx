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
  Database,
  Download,
  Layers,
} from 'lucide-react';
import styles from './theatre.module.css';

export type PipelinePhase = 'ingest' | 'search' | 'markup' | 'fly' | 'export';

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

// Snappy ~7.2s continuous left -> center -> right production film
const PHASE_DURATIONS: Record<PipelinePhase, number> = {
  ingest: 1350,
  search: 1300,
  markup: 1300,
  fly: 1150,
  export: 2100,
};

const PHASE_ORDER: PipelinePhase[] = ['ingest', 'search', 'markup', 'fly', 'export'];

interface WorkstationTheatreProps {
  pausedByTransition?: boolean;
}

/**
 * Continuous left -> center -> right animated PDFpack pipeline:
 * 1. ingest: Multi-PDFs fly in from 3 outer directions and stack into the left Pages rail
 * 2. search: Query types + fast scan line sweeps P&ID -> Evidence Matrix cards cascade in
 * 3. markup: Virtual cursor clicks card -> CAD Box + .hit-focus-badge stamp on PdfViewport
 * 4. fly:    Marked sheet arcs out of PdfViewport into the right WorkPack compiler pane
 * 5. export: Compiled navy-header WorkPack Cover Sheet glides straight linearly out the right side
 */
export function WorkstationTheatre({ pausedByTransition = false }: WorkstationTheatreProps) {
  const [phase, setPhase] = useState<PipelinePhase>('markup');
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

  // Auto-advance the seamless pipeline loop (respects reduced motion)
  useEffect(() => {
    if (pausedByTransition) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const t = window.setTimeout(() => {
      setPhase((prev) => PHASE_ORDER[(PHASE_ORDER.indexOf(prev) + 1) % PHASE_ORDER.length]);
      setCycleKey((k) => k + 1);
    }, PHASE_DURATIONS[phase]);

    return () => window.clearTimeout(t);
  }, [phase, pausedByTransition]);

  // Crisp sub-beats inside Search & Markup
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

    if (phase === 'ingest') {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(0);
          setMatchesShown(false);
          setCadStamped(false);
        }, 0)
      );
    } else if (phase === 'search') {
      timersRef.current.push(
        window.setTimeout(() => {
          setTypedLen(0);
          setMatchesShown(false);
          setCadStamped(false);
        }, 0)
      );
      for (let i = 1; i <= tag.label.length; i += 1) {
        timersRef.current.push(
          window.setTimeout(() => setTypedLen(i), 30 + i * 42)
        );
      }
      timersRef.current.push(
        window.setTimeout(() => setMatchesShown(true), 460)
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

  // Smooth GPU-only 3D cursor tilt + spotlight (zero React re-renders)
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
        rx: -ny * 4.2,
        ry: nx * 4.2,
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

  const queryDisplay =
    phase === 'ingest'
      ? ''
      : phase === 'search'
      ? tag.label.slice(0, typedLen)
      : tag.label;
  const pagesStacked = phase !== 'ingest';
  const showBox = (phase === 'markup' && cadStamped) || phase === 'fly' || phase === 'export';
  const showHint = phase === 'search' && matchesShown;
  const workpackHasSheets = phase === 'fly' || phase === 'export';

  return (
    <section
      ref={stageRef}
      className={styles.stage}
      aria-label="PDFpack live pipeline preview"
    >
      {/* Crisp, minimal headline */}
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

      {/* Outer Stage Rig — allows flying PDFs in from left & WorkPack straight out right */}
      <div className={styles.pipelineTrack}>
        {/* Subtle linear flow guide line behind the app (left -> app -> right) */}
        <div className={styles.flowLineLeft} aria-hidden="true" />
        <div className={styles.flowLineRight} aria-hidden="true" />

        {/* 3D-tilting container wrapping the centered 4-pane app + flight overlays */}
        <div ref={rigRef} className={styles.rig}>
          {/* === BEAT 1: Multi-PDF files flying in from 3 directions -> left Pages rail === */}
          {phase === 'ingest' && (
            <div key={`in-${cycleKey}`} className={styles.incomingLayer} aria-hidden="true">
              <div className={`${styles.flyInPdf} ${styles.flyInTop}`}>
                <FileText size={13} strokeWidth={1.6} className={styles.redIcon} />
                <span>P&amp;ID-042.pdf</span>
              </div>
              <div className={`${styles.flyInPdf} ${styles.flyInMid}`}>
                <FileText size={13} strokeWidth={1.6} className={styles.redIcon} />
                <span>GA-118.pdf</span>
              </div>
              <div className={`${styles.flyInPdf} ${styles.flyInBot}`}>
                <FileText size={13} strokeWidth={1.6} className={styles.redIcon} />
                <span>LOOP-09.pdf</span>
              </div>
            </div>
          )}

          {/* === CENTERED REAL 4-PANE PDFPACK APP === */}
          <div className={styles.windowShell}>
            <div ref={spotlightRef} className={styles.cursorSpotlight} aria-hidden="true" />

            {/* Header Bar */}
            <div className={styles.appHeader}>
              <div className={styles.appBrand}>
                <span className={styles.appLogo}>P</span>
                <span className={styles.appBrandName}>PDFpack</span>
              </div>

              <div className={styles.appSearchBox}>
                <Search size={11} strokeWidth={1.6} className={styles.mutedIcon} />
                <span className={styles.appQueryText}>
                  {queryDisplay || 'Search tag'}
                  {phase === 'search' && !matchesShown && <span className={styles.caret} />}
                </span>
              </div>

              <div className={styles.scopePill} aria-hidden="true">
                <Database size={10} strokeWidth={1.6} />
                <span>All vault</span>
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
                <ArrowRight size={10} strokeWidth={2} />
              </span>
            </div>

            {/* 4 Real Panes: Pages | PdfViewport | Evidence Matrix | WorkPack Compiler */}
            <div className={styles.fourPanes}>
              {/* PANE 1: Pages Rail */}
              <aside className={styles.pagesPane} aria-hidden="true">
                <div className={styles.paneHead}>Pages</div>
                <div className={styles.pagesStack}>
                  {[
                    { name: 'Sheet 8', active: false },
                    { name: `Sheet ${tag.sheetNum}`, active: matchesShown },
                    { name: 'Sheet 14', active: false },
                  ].map((s, i) => (
                    <div
                      key={s.name}
                      className={[
                        styles.pageThumb,
                        pagesStacked ? styles.pageThumbIn : styles.pageThumbWaiting,
                        s.active ? styles.pageThumbHit : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{ transitionDelay: `${i * 55}ms` }}
                    >
                      <div className={styles.thumbTop}>
                        <span>{s.name}</span>
                        {s.active && <i>1</i>}
                      </div>
                      <div className={styles.thumbBody}>
                        <span />
                        <span />
                        {s.active && <em />}
                      </div>
                    </div>
                  ))}
                </div>
              </aside>

              {/* PANE 2: PdfViewport */}
              <div className={styles.viewportPane}>
                <div className={styles.vpTopBar} aria-hidden="true">
                  <span>100%</span>
                  <span>150DPI</span>
                  <span className={showBox ? styles.vpTagOn : ''}>
                    <SquareSlash size={10} strokeWidth={1.6} />
                    CAD Box
                  </span>
                </div>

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

                      {/* Target Reticle & Red CAD Callout */}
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

                    {/* Search scan bar */}
                    {phase === 'search' && (
                      <div key={`sc-${cycleKey}`} className={styles.scanBar} />
                    )}

                    {/* Real PDFpack .hit-focus-badge */}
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
              </div>

              {/* PANE 3: Evidence Matrix (Matches) */}
              <aside className={styles.matchesPane} aria-hidden="true">
                <div className={styles.paneHead}>
                  <span>Matches</span>
                  <span className={styles.paneCount}>{matchesShown ? '3' : '0'}</span>
                </div>

                <div className={styles.matchList}>
                  <div
                    className={[
                      styles.matchCard,
                      matchesShown ? styles.matchIn : styles.matchWait,
                    ].join(' ')}
                  >
                    <div className={styles.matchTop}>
                      <strong>{tag.label}</strong>
                      <i style={{ backgroundColor: 'var(--tier-1-native)' }} />
                    </div>
                    <span>{tag.sourceDoc} · p.{tag.sheetNum}</span>
                  </div>

                  <div
                    className={[
                      styles.matchCard,
                      styles.matchCardActive,
                      matchesShown ? styles.matchIn : styles.matchWait,
                    ].join(' ')}
                    style={{ transitionDelay: '60ms' }}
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
                        Box
                      </span>
                    </div>
                  </div>

                  <div
                    className={[
                      styles.matchCard,
                      matchesShown ? styles.matchIn : styles.matchWait,
                    ].join(' ')}
                    style={{ transitionDelay: '120ms' }}
                  >
                    <div className={styles.matchTop}>
                      <strong>{tag.label}</strong>
                      <i style={{ backgroundColor: 'var(--tier-2-ocr)' }} />
                    </div>
                    <span>GA-118.pdf · p.4</span>
                  </div>
                </div>

                {/* Virtual cursor clicks the red match card during Markup */}
                {phase === 'markup' && (
                  <div key={`cur-${cycleKey}`} className={styles.virtualCursor}>
                    <MousePointer2 size={14} strokeWidth={2} fill="#FFFFFF" color="#161616" />
                  </div>
                )}
              </aside>

              {/* PANE 4: WorkPack Compiler */}
              <aside className={styles.workpackPane} aria-hidden="true">
                <div className={styles.paneHead}>
                  <span className={styles.wpTitle}>
                    <Layers size={11} strokeWidth={1.6} />
                    WorkPack
                  </span>
                </div>

                <div className={styles.wpSlotList}>
                  {['Sheet 9', 'Sheet 4', 'Sheet 2'].map((label, i) => (
                    <div
                      key={label}
                      className={[
                        styles.wpSlot,
                        workpackHasSheets ? styles.wpSlotFilled : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{ transitionDelay: `${i * 110 + 180}ms` }}
                    >
                      <Check size={10} strokeWidth={2.4} className={styles.wpCheck} />
                      <span>#{i + 1} {label}</span>
                    </div>
                  ))}
                </div>

                <div
                  className={[
                    styles.wpExportBtn,
                    workpackHasSheets ? styles.wpExportBtnReady : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <Download size={10} strokeWidth={2} />
                  <span>Export</span>
                </div>
              </aside>
            </div>

            {/* Bottom real status strip */}
            <div className={styles.statusBar} aria-hidden="true">
              <span className={styles.indexedPill}>
                <Check size={10} strokeWidth={2.4} />
                Indexed
              </span>
              <span className={styles.statusMeta}>
                {tag.sourceDoc} · 150DPI · {tag.coords}
              </span>
            </div>

            {/* === BEAT 4: Curved Sheet Flight from PdfViewport -> WorkPack Compiler === */}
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

          {/* === BEAT 5: Compiled WorkPack Cover Sheet glides straight linearly out the right === */}
          {phase === 'export' && (
            <div key={`ex-${cycleKey}`} className={styles.exportExitLayer} aria-hidden="true">
              <div className={styles.exportPack}>
                <div className={styles.exportBackSheet2} />
                <div className={styles.exportBackSheet1} />
                <div className={styles.realCoverCard}>
                  <div className={styles.coverNavy}>
                    <strong>WorkPack Cover Sheet</strong>
                    <span>Source document index</span>
                  </div>
                  <div className={styles.coverVerified}>
                    VERIFIED · 3 sheets
                  </div>
                  <div className={styles.coverTable}>
                    <div><span>#1</span><strong>P&amp;ID-042</strong></div>
                    <div><span>#2</span><strong>GA-118</strong></div>
                    <div><span>#3</span><strong>LOOP-09</strong></div>
                  </div>
                  <div className={styles.coverSigs}>
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
