'use client';

import React, { useEffect, useState, useRef } from 'react';
import {
  Upload,
  Search,
  SquareSlash,
  Layers,
  FileText,
  Check,
  Pause,
  Play,
  AlertCircle,
} from 'lucide-react';
import styles from './theatre.module.css';

export type TheatreStepId = 'upload' | 'search' | 'markup' | 'workpack';

interface TagTarget {
  id: string;
  label: string;
  lookalike: string;
  box: { x: number; y: number; w: number; h: number };
  coords: string;
  sheets: [string, string, string];
  pages: [string, string, string];
}

const TAG_TARGETS: TagTarget[] = [
  {
    id: 'FCV-104B',
    label: 'FCV-104B',
    lookalike: 'FCV-1O4B',
    box: { x: 84, y: 92, w: 74, h: 60 },
    coords: 'X 122 · Y 126',
    sheets: ['P&ID-042', 'GA-118', 'LOOP-09'],
    pages: ['p. 1', 'p. 4', 'p. 2'],
  },
  {
    id: 'HX-201',
    label: 'HX-201',
    lookalike: 'HX-2O1',
    box: { x: 192, y: 94, w: 58, h: 58 },
    coords: 'X 221 · Y 123',
    sheets: ['P&ID-042', 'DS-204', 'GA-118'],
    pages: ['p. 1', 'p. 7', 'p. 4'],
  },
  {
    id: 'P-302A',
    label: 'P-302A',
    lookalike: 'P-3O2A',
    box: { x: 304, y: 142, w: 58, h: 56 },
    coords: 'X 333 · Y 170',
    sheets: ['P&ID-042', 'BOM-012', 'LOOP-14'],
    pages: ['p. 1', 'p. 3', 'p. 9'],
  },
];

const STEPS: {
  id: TheatreStepId;
  label: string;
  caption: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
}[] = [
  {
    id: 'upload',
    label: 'Upload',
    caption: 'Drop in P&IDs, manuals, and scans locally',
    Icon: Upload,
  },
  {
    id: 'search',
    label: 'Search',
    caption: 'Catch exact tags and OCR lookalikes across sheets',
    Icon: Search,
  },
  {
    id: 'markup',
    label: 'Markup',
    caption: 'Snap a red CAD callout box to exact coordinates',
    Icon: SquareSlash,
  },
  {
    id: 'workpack',
    label: 'WorkPack',
    caption: 'Bundle matched sheets with a Cover Page',
    Icon: Layers,
  },
];

const STEP_DURATION_MS = 3200;

interface WorkstationTheatreProps {
  pausedByTransition?: boolean;
}

/**
 * Interactive 4-act live product showcase replacing the static hero JPEG.
 * Built strictly with PDFpack light-theme tokens, lucide icons, crisp inline SVG P&ID
 * linework, and GPU-composited motion (zero external deps, zero network requests).
 */
export function WorkstationTheatre({ pausedByTransition = false }: WorkstationTheatreProps) {
  const [step, setStep] = useState<TheatreStepId>('markup');
  const [selectedTagId, setSelectedTagId] = useState<string>('FCV-104B');
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const [isHoveringStage, setIsHoveringStage] = useState(false);
  const [cycleKey, setCycleKey] = useState(0);
  const [searchPhase, setSearchPhase] = useState<'typing' | 'found'>('found');
  const [typedLen, setTypedLen] = useState<number>(8);
  const typedTimersRef = useRef<number[]>([]);

  const tag = TAG_TARGETS.find((t) => t.id === selectedTagId) ?? TAG_TARGETS[0];
  const stepIdx = STEPS.findIndex((s) => s.id === step);
  const isPlaying = isAutoPlaying && !isHoveringStage && !pausedByTransition;

  // Auto-advance the 4-act choreography (skipped cleanly under prefers-reduced-motion)
  useEffect(() => {
    if (!isPlaying) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const timer = window.setTimeout(() => {
      setStep((prev) => {
        const idx = STEPS.findIndex((s) => s.id === prev);
        const next = STEPS[(idx + 1) % STEPS.length].id;
        return next;
      });
      setCycleKey((k) => k + 1);
    }, STEP_DURATION_MS);

    return () => window.clearTimeout(timer);
  }, [step, isPlaying]);

  // Choreograph Act 2 ("Search"): type query char-by-char -> Ctrl+F: 0 flash -> PDFpack 3 hits
  useEffect(() => {
    typedTimersRef.current.forEach((id) => window.clearTimeout(id));
    typedTimersRef.current = [];

    if (step !== 'search') {
      return;
    }

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      const t = window.setTimeout(() => {
        setTypedLen(tag.label.length);
        setSearchPhase('found');
      }, 0);
      typedTimersRef.current.push(t);
      return;
    }

    const startReset = window.setTimeout(() => {
      setTypedLen(0);
      setSearchPhase('typing');
    }, 0);
    typedTimersRef.current.push(startReset);

    for (let i = 1; i <= tag.label.length; i += 1) {
      const id = window.setTimeout(() => {
        setTypedLen(i);
      }, 80 + i * 70);
      typedTimersRef.current.push(id);
    }

    const revealFound = window.setTimeout(() => {
      setSearchPhase('found');
    }, 80 + tag.label.length * 70 + 360);
    typedTimersRef.current.push(revealFound);

    return () => {
      typedTimersRef.current.forEach((id) => window.clearTimeout(id));
      typedTimersRef.current = [];
    };
  }, [step, tag.label, cycleKey]);

  const handleSelectStep = (nextStep: TheatreStepId) => {
    setStep(nextStep);
    setCycleKey((k) => k + 1);
    setIsAutoPlaying(false);
  };

  const handleSelectTag = (nextTagId: string) => {
    const nextTag = TAG_TARGETS.find((t) => t.id === nextTagId);
    setSelectedTagId(nextTagId);
    if (nextTag) setTypedLen(nextTag.label.length);
    setSearchPhase('found');
    setStep('markup');
    setCycleKey((k) => k + 1);
    setIsAutoPlaying(false);
  };

  const handleTogglePlay = () => {
    setIsAutoPlaying((prev) => {
      const next = !prev;
      if (next) setCycleKey((k) => k + 1);
      return next;
    });
  };

  const displayedQuery =
    step === 'search' ? tag.label.slice(0, typedLen) : tag.label;
  const showFoundMatches = step !== 'upload' && (step !== 'search' || searchPhase === 'found');
  const showMarkup = step === 'markup' || step === 'workpack';

  return (
    <section
      className={styles.stage}
      aria-label="PDFpack workflow preview"
      onMouseEnter={() => setIsHoveringStage(true)}
      onMouseLeave={() => setIsHoveringStage(false)}
    >
      {/* Top Editorial Hook with TrueFocus corner brackets */}
      <header className={styles.header}>
        <div className={styles.eyebrow}>
          <span className={styles.eyebrowDot} aria-hidden="true" />
          <span>Local PDF search &amp; WorkPack builder</span>
        </div>

        <h1 className={styles.headline}>
          Still missing text in{' '}
          <span className={styles.focusWord}>
            <span className={`${styles.focusCorner} ${styles.fcTL}`} aria-hidden="true" />
            <span className={`${styles.focusCorner} ${styles.fcTR}`} aria-hidden="true" />
            <span className={`${styles.focusCorner} ${styles.fcBL}`} aria-hidden="true" />
            <span className={`${styles.focusCorner} ${styles.fcBR}`} aria-hidden="true" />
            engineering drawings
          </span>
          ?
        </h1>

        <p className={styles.subline}>
          Upload scanned P&amp;IDs, catch OCR lookalikes, stamp exact CAD boxes, and export lossless WorkPacks — all locally.
        </p>
      </header>

      {/* Center Live Mini-Workstation Window */}
      <div className={styles.theatreWindow}>
        {/* Mini Top Toolbar */}
        <div className={styles.miniBar}>
          <div className={styles.miniTagGroup} role="group" aria-label="Try sample engineering tags">
            <span className={styles.miniTryLabel}>Try:</span>
            {TAG_TARGETS.map((item) => {
              const active = item.id === selectedTagId;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={[
                    styles.miniTagBtn,
                    active ? styles.miniTagBtnActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-pressed={active}
                  onClick={() => handleSelectTag(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Live Simulated Search Bar */}
          <div className={styles.miniSearch}>
            <Search size={13} strokeWidth={1.5} className={styles.miniSearchIcon} aria-hidden="true" />
            <span className={styles.miniSearchText}>
              {displayedQuery || '\u00A0'}
              {step === 'search' && searchPhase === 'typing' && (
                <span className={styles.miniCaret} aria-hidden="true" />
              )}
            </span>
            <span
              className={[
                styles.miniSearchPill,
                step === 'upload' ? styles.pillNeutral : '',
                step === 'search' && searchPhase === 'typing' ? styles.pillWarn : '',
                step === 'search' && searchPhase === 'found' ? styles.pillSuccess : '',
                step === 'markup' ? styles.pillPrimary : '',
                step === 'workpack' ? styles.pillSuccess : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {step === 'upload' && 'Indexing'}
              {step === 'search' && searchPhase === 'typing' && 'Ctrl+F: 0'}
              {step === 'search' && searchPhase === 'found' && '3 hits'}
              {step === 'markup' && '1 boxed'}
              {step === 'workpack' && 'Ready'}
            </span>
          </div>
        </div>

        {/* Mini Workstation Split Body */}
        <div className={styles.miniBody}>
          {/* Left Canvas Viewport */}
          <div className={styles.miniCanvas} data-step={step}>
            {/* ACT 1: UPLOAD — Fanning Drawing Sheet Stack */}
            <div
              className={[
                styles.uploadStage,
                step === 'upload' ? styles.stageVisible : styles.stageHidden,
              ].join(' ')}
              aria-hidden={step !== 'upload'}
            >
              <div className={styles.sheetStack}>
                <div className={`${styles.stackSheet} ${styles.stackSheet3}`}>
                  <div className={styles.sheetMiniHeader}>
                    <FileText size={12} strokeWidth={1.5} />
                    <span>LOOP-09.pdf</span>
                  </div>
                  <div className={styles.sheetWireframe}>
                    <span className={styles.wfLineLong} />
                    <span className={styles.wfLineShort} />
                    <span className={styles.wfBox} />
                  </div>
                  <span className={styles.sheetMeta}>42 pages · Scan</span>
                </div>

                <div className={`${styles.stackSheet} ${styles.stackSheet2}`}>
                  <div className={styles.sheetMiniHeader}>
                    <FileText size={12} strokeWidth={1.5} />
                    <span>GA-118.pdf</span>
                  </div>
                  <div className={styles.sheetWireframe}>
                    <span className={styles.wfBoxWide} />
                    <span className={styles.wfLineMid} />
                  </div>
                  <span className={styles.sheetMeta}>64 pages · OCR</span>
                </div>

                <div className={`${styles.stackSheet} ${styles.stackSheet1}`}>
                  <div className={styles.sheetMiniHeader}>
                    <FileText size={12} strokeWidth={1.5} />
                    <span>P&amp;ID-042.pdf</span>
                    <span className={styles.sheetNewDot} />
                  </div>
                  <div className={styles.sheetWireframe}>
                    <span className={styles.wfLineLong} />
                    <span className={styles.wfBoxWide} />
                    <span className={styles.wfLineShort} />
                  </div>
                  <div className={styles.sheetProgressTrack}>
                    <span
                      key={`prog-${cycleKey}`}
                      className={styles.sheetProgressFill}
                    />
                  </div>
                  <span className={styles.sheetMeta}>42 pages · Indexed locally</span>
                </div>
              </div>

              <div className={styles.uploadCaptionPill}>
                <Upload size={13} strokeWidth={1.5} className={styles.uploadIconAccent} />
                <span>3 PDFs · 148 pages ready in local vault</span>
              </div>
            </div>

            {/* ACT 2 & 3: SEARCH + MARKUP — Live Original Vector P&ID Viewport */}
            <div
              className={[
                styles.pidStage,
                step === 'search' || step === 'markup'
                  ? styles.stageVisible
                  : styles.stageHidden,
              ].join(' ')}
              aria-hidden={step !== 'search' && step !== 'markup'}
            >
              <div className={styles.pidSheet}>
                <svg
                  viewBox="0 0 420 248"
                  className={styles.pidSvg}
                  role="img"
                  aria-label="Sample P&ID engineering drawing"
                >
                  {/* Drawing Border & Miniature Title Block */}
                  <rect x="8" y="8" width="404" height="232" fill="#FDFCFA" stroke="#161616" strokeWidth="1.2" />
                  <rect x="13" y="13" width="394" height="222" fill="none" stroke="#161616" strokeWidth="0.6" />
                  <rect x="306" y="206" width="101" height="29" fill="#FFFFFF" stroke="#161616" strokeWidth="0.8" />
                  <line x1="306" y1="219" x2="407" y2="219" stroke="#161616" strokeWidth="0.6" />
                  <text x="312" y="215.5" fontSize="6.5" fontFamily="Geist Mono, monospace" fill="#47474F">DWG: P&amp;ID-042</text>
                  <text x="312" y="229.5" fontSize="6.5" fontFamily="Geist Mono, monospace" fill="#161616" fontWeight="600">REV B · SHEET 01</text>

                  {/* Main Process Piping */}
                  <line x1="28" y1="126" x2="108" y2="126" stroke="#161616" strokeWidth="1.4" />
                  <line x1="138" y1="126" x2="202" y2="126" stroke="#161616" strokeWidth="1.4" />
                  <line x1="240" y1="126" x2="282" y2="126" stroke="#161616" strokeWidth="1.4" />
                  <polyline points="282,126 282,172 316,172" fill="none" stroke="#161616" strokeWidth="1.4" />
                  <line x1="348" y1="172" x2="394" y2="172" stroke="#161616" strokeWidth="1.4" />

                  {/* Secondary Lines & Bypass */}
                  <polyline points="62,126 62,64 221,64 221,106" fill="none" stroke="#161616" strokeWidth="1" />
                  <polyline points="221,146 221,196 118,196" fill="none" stroke="#161616" strokeWidth="1" />
                  <polyline points="122,196 122,172 282,172" fill="none" stroke="#707078" strokeWidth="0.9" strokeDasharray="3 2.5" />
                  <polyline points="123,108 123,80 184,80 184,126" fill="none" stroke="#707078" strokeWidth="0.85" strokeDasharray="3 2.5" />

                  {/* Inlet / Outlet Flags */}
                  <polygon points="28,118 46,118 53,126 46,134 28,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />
                  <polygon points="376,164 394,164 399,172 394,180 376,180" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />

                  {/* Upper Vessel / Tank */}
                  <rect x="274" y="34" width="38" height="58" rx="14" fill="#FFFFFF" stroke="#161616" strokeWidth="1.15" />
                  <line x1="274" y1="50" x2="312" y2="50" stroke="#707078" strokeWidth="0.7" strokeDasharray="2.5 2" />
                  <polyline points="221,64 274,64" fill="none" stroke="#161616" strokeWidth="1" />
                  <polyline points="312,64 360,64 360,118 394,118" fill="none" stroke="#161616" strokeWidth="1" />

                  {/* Small Gate Valve on Bypass */}
                  <polygon points="148,58 158,64 148,70" fill="#FFFFFF" stroke="#161616" strokeWidth="0.9" />
                  <polygon points="168,58 158,64 168,70" fill="#FFFFFF" stroke="#161616" strokeWidth="0.9" />

                  {/* Symbol 1: Control Valve FCV-104B */}
                  <polygon points="108,118 123,126 108,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                  <polygon points="138,118 123,126 138,134" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                  <line x1="123" y1="126" x2="123" y2="112" stroke="#161616" strokeWidth="1.1" />
                  <path d="M113,112 A10,8 0 0,1 133,112 Z" fill="#FFFFFF" stroke="#161616" strokeWidth="1.1" />
                  <circle cx="98" cy="108" r="8" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />
                  <text x="98" y="110.5" fontSize="5.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#161616">FC</text>
                  <text x="123" y="145" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#33333B" fontWeight="600">FCV-104B</text>

                  {/* Symbol 2: Heat Exchanger HX-201 */}
                  <circle cx="221" cy="126" r="19" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                  <polyline points="204,132 213,118 221,132 229,118 238,132" fill="none" stroke="#161616" strokeWidth="1.1" />
                  <text x="221" y="154" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#33333B" fontWeight="600">HX-201</text>

                  {/* Symbol 3: Centrifugal Pump P-302A */}
                  <circle cx="332" cy="172" r="15" fill="#FFFFFF" stroke="#161616" strokeWidth="1.25" />
                  <polygon points="323,164 344,172 323,180" fill="#FFFFFF" stroke="#161616" strokeWidth="1.05" />
                  <line x1="316" y1="187" x2="348" y2="187" stroke="#161616" strokeWidth="1.2" />
                  <text x="332" y="198" fontSize="6.5" textAnchor="middle" fontFamily="Geist Mono, monospace" fill="#33333B" fontWeight="600">P-302A</text>

                  {/* Lower Tank Detail */}
                  <rect x="78" y="182" width="40" height="28" rx="4" fill="#FFFFFF" stroke="#161616" strokeWidth="1" />
                  <line x1="78" y1="192" x2="118" y2="192" stroke="#707078" strokeWidth="0.65" strokeDasharray="2 2" />

                  {/* TargetCursor 4-corner reticle + CAD Red-Pencil Callout Box */}
                  <g
                    className={[
                      styles.calloutGroup,
                      showMarkup ? styles.calloutGroupActive : '',
                      step === 'search' && searchPhase === 'found' ? styles.calloutGroupHint : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      transform: `translate(${tag.box.x}px, ${tag.box.y}px)`,
                    }}
                  >
                    {/* Subtle ripple halo on stamp */}
                    {step === 'markup' && (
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
                    {/* Filled CAD callout box */}
                    <rect
                      x="0"
                      y="0"
                      width={tag.box.w}
                      height={tag.box.h}
                      rx="2"
                      className={styles.cadBox}
                    />
                    {/* TargetCursor precision L-brackets */}
                    <path d="M-5,8 L-5,-5 L8,-5" className={styles.reticleBracket} />
                    <path
                      d={`M${tag.box.w - 8},-5 L${tag.box.w + 5},-5 L${tag.box.w + 5},8`}
                      className={styles.reticleBracket}
                    />
                    <path
                      d={`M-5,${tag.box.h - 8} L-5,${tag.box.h + 5} L8,${tag.box.h + 5}`}
                      className={styles.reticleBracket}
                    />
                    <path
                      d={`M${tag.box.w - 8},${tag.box.h + 5} L${tag.box.w + 5},${tag.box.h + 5} L${tag.box.w + 5},${tag.box.h - 8}`}
                      className={styles.reticleBracket}
                    />
                  </g>
                </svg>

                {/* Crisp horizontal scan bar sweeping during Act 2 ("Search") */}
                {step === 'search' && (
                  <div key={`scan-${cycleKey}-${tag.id}`} className={styles.scanBar} />
                )}

                {/* Real PDFpack .hit-focus-badge style locked below active symbol */}
                <div
                  className={[
                    styles.miniHitBadge,
                    showFoundMatches ? styles.miniHitBadgeVisible : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{
                    left: `${((tag.box.x + tag.box.w / 2) / 420) * 100}%`,
                    top: `${((tag.box.y + tag.box.h + 8) / 248) * 100}%`,
                  }}
                >
                  <span className={styles.miniHitDot} />
                  <span className={styles.miniHitTag}>{tag.label}</span>
                  <span className={styles.miniHitDivider} />
                  <span className={styles.miniHitTier}>
                    {step === 'markup' ? 'BOXED' : 'EXACT'}
                  </span>
                </div>
              </div>
            </div>

            {/* ACT 4: WORKPACK — Neat Stacked Bundle + A4 Cover Page */}
            <div
              className={[
                styles.workpackStage,
                step === 'workpack' ? styles.stageVisible : styles.stageHidden,
              ].join(' ')}
              aria-hidden={step !== 'workpack'}
            >
              <div className={styles.bundleWrap}>
                <div className={`${styles.bundleCard} ${styles.bundleSheetBack2}`}>
                  <span>{tag.sheets[2]}</span>
                </div>
                <div className={`${styles.bundleCard} ${styles.bundleSheetBack1}`}>
                  <span>{tag.sheets[1]}</span>
                </div>
                <div className={`${styles.bundleCard} ${styles.bundleCover}`}>
                  <div className={styles.coverTopRule} />
                  <div className={styles.coverBrandRow}>
                    <span className={styles.coverMiniLogo}>P</span>
                    <span className={styles.coverBrandLabel}>WORKPACK</span>
                  </div>
                  <div className={styles.coverTitle}>{tag.label} Package</div>
                  <div className={styles.coverRows}>
                    <div className={styles.coverRow}>
                      <span>Drawings</span>
                      <strong>3 sheets</strong>
                    </div>
                    <div className={styles.coverRow}>
                      <span>Markups</span>
                      <strong>1 CAD box</strong>
                    </div>
                    <div className={styles.coverRow}>
                      <span>Export</span>
                      <strong>Lossless PDF</strong>
                    </div>
                  </div>
                  <div className={styles.coverReadyBadge}>
                    <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                    <span>Ready to share</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Mini Side Panel (Matches / WorkPack Manifest) */}
          <aside className={styles.miniSide}>
            <div className={styles.miniSideHeader}>
              <span>{step === 'workpack' ? 'WorkPack' : 'Matches'}</span>
              <span className={styles.miniCountBadge}>
                {step === 'upload'
                  ? '0'
                  : step === 'search' && searchPhase === 'typing'
                  ? '0'
                  : step === 'workpack'
                  ? '3+1'
                  : '3'}
              </span>
            </div>

            {step === 'upload' ? (
              <div className={styles.miniSideEmpty}>
                <Upload size={16} strokeWidth={1.5} className={styles.miniEmptyIcon} />
                <span>Indexing drawings locally…</span>
              </div>
            ) : step === 'search' && searchPhase === 'typing' ? (
              <div className={styles.miniSideEmpty}>
                <AlertCircle size={16} strokeWidth={1.5} className={styles.miniWarnIcon} />
                <span>Standard PDF viewer: 0 results on scanned tags</span>
              </div>
            ) : step === 'workpack' ? (
              <div className={styles.miniMatchList}>
                <div className={`${styles.miniRow} ${styles.miniRowCover}`}>
                  <span className={styles.tierDot} style={{ backgroundColor: 'var(--primary)' }} />
                  <div className={styles.miniRowBody}>
                    <span className={styles.miniRowTitle}>Cover Page (A4)</span>
                    <span className={styles.miniRowMeta}>Audit index &amp; sign-off</span>
                  </div>
                </div>
                {tag.sheets.map((sheet, i) => (
                  <div
                    key={sheet}
                    className={styles.miniRow}
                    style={{ animationDelay: `${(i + 1) * 60}ms` }}
                  >
                    <Check size={12} strokeWidth={2} className={styles.miniRowCheck} />
                    <div className={styles.miniRowBody}>
                      <span className={styles.miniRowTitle}>{sheet}.pdf</span>
                      <span className={styles.miniRowMeta}>
                        {tag.pages[i]} {i === 0 ? '· Red CAD box' : '· Clean sheet'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.miniMatchList}>
                <div
                  className={[
                    styles.miniRow,
                    styles.miniRowActive,
                  ].join(' ')}
                >
                  <span className={styles.tierDot} style={{ backgroundColor: 'var(--tier-1-native)' }} />
                  <div className={styles.miniRowBody}>
                    <span className={styles.miniRowTitle}>{tag.label}</span>
                    <span className={styles.miniRowMeta}>
                      {tag.sheets[0]} · {tag.pages[0]} · Exact native
                    </span>
                  </div>
                </div>
                <div className={styles.miniRow} style={{ animationDelay: '60ms' }}>
                  <span className={styles.tierDot} style={{ backgroundColor: 'var(--tier-2-ocr)' }} />
                  <div className={styles.miniRowBody}>
                    <span className={styles.miniRowTitle}>{tag.label}</span>
                    <span className={styles.miniRowMeta}>
                      {tag.sheets[1]} · {tag.pages[1]} · Exact OCR
                    </span>
                  </div>
                </div>
                <div className={styles.miniRow} style={{ animationDelay: '120ms' }}>
                  <span className={styles.tierDot} style={{ backgroundColor: 'var(--tier-4-conf)' }} />
                  <div className={styles.miniRowBody}>
                    <span className={styles.miniRowTitle}>{tag.lookalike}</span>
                    <span className={styles.miniRowMeta}>
                      {tag.sheets[2]} · {tag.pages[2]} · OCR lookalike
                    </span>
                  </div>
                </div>

                {step === 'markup' && (
                  <div className={styles.miniMarkupStamp}>
                    <SquareSlash size={12} strokeWidth={1.5} />
                    <span>{tag.coords}</span>
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Bottom Interactive 4-Step Control Rail */}
      <div className={styles.dockWrap}>
        <div className={styles.dockMetaRow}>
          <span key={step} className={styles.dockCaption} aria-live="polite">
            {STEPS[stepIdx]?.caption}
          </span>
          <button
            type="button"
            className={styles.playToggle}
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            aria-pressed={!isPlaying}
            title={isPlaying ? 'Pause preview' : 'Play preview'}
          >
            {isPlaying ? (
              <Pause size={12} strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <Play size={12} strokeWidth={1.6} aria-hidden="true" />
            )}
          </button>
        </div>

        <ol className={styles.stepRail} aria-label="PDFpack 4-step workflow">
          {STEPS.map((item, idx) => {
            const { Icon } = item;
            const isActive = idx === stepIdx;
            const isDone = idx < stepIdx;

            return (
              <li
                key={item.id}
                className={[
                  styles.stepItem,
                  idx === STEPS.length - 1 ? styles.stepItemLast : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <button
                  type="button"
                  className={[
                    styles.stepBtn,
                    isActive ? styles.stepBtnActive : '',
                    isDone ? styles.stepBtnDone : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => handleSelectStep(item.id)}
                >
                  <Icon size={14} strokeWidth={1.5} className={styles.stepIcon} />
                  <span>{item.label}</span>
                </button>

                {idx < STEPS.length - 1 && (
                  <span className={styles.connector} aria-hidden="true">
                    {isDone ? (
                      <span className={`${styles.connectorFill} ${styles.connectorFillDone}`} />
                    ) : isActive && isPlaying ? (
                      <span
                        key={`${item.id}-${cycleKey}`}
                        className={`${styles.connectorFill} ${styles.connectorFillRun}`}
                        style={{ animationDuration: `${STEP_DURATION_MS}ms` }}
                      />
                    ) : null}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
