'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Database,
  Download,
  FileCheck2,
  FileText,
  FolderOpen,
  Keyboard,
  Layers,
  PanelLeftClose,
  ScanSearch,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { Checkbox } from './ui/Checkbox';
import { getNextRovingIndex } from './ui/helpers';
import { SpringWidth } from './SpringWidth';
import { RollingNumber } from './RollingNumber';
import {
  MATCH_TIERS,
  SHORTCUT_ITEMS,
  TUTORIAL_STEPS,
  TUTORIAL_STORAGE_KEY,
  type TutorialStepId,
} from './tutorialContent';
import {
  SEARCH_DEFAULT_NOTES,
  SEARCH_MODES,
  SEARCH_MODE_GROUPS,
  type SearchModeGroup,
} from './searchGuide';

const STEP_ICONS: Record<TutorialStepId, React.ReactNode> = {
  overview: <BookOpen size={14} aria-hidden="true" />,
  vault: <Database size={14} aria-hidden="true" />,
  search: <ScanSearch size={14} aria-hidden="true" />,
  tiers: <Layers size={14} aria-hidden="true" />,
  workpack: <FileText size={14} aria-hidden="true" />,
  export: <Download size={14} aria-hidden="true" />,
};

const kbdStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '0 7px',
  minWidth: '24px',
  height: '24px',
  fontSize: '11px',
  fontFamily: 'var(--font-mono)',
  fontWeight: 600,
  lineHeight: 1,
  borderRadius: 'var(--radius-xs)',
  backgroundColor: 'var(--surface-alt)',
  border: '1px solid var(--neutral-1)',
  color: 'var(--ink)',
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const TutorialModal: React.FC = () => {
  const {
    tutorialModalOpen,
    tutorialInitialStep,
    setTutorialModal,
    setVaultModal,
  } = useWorkstationStore(
    useShallow((s) => ({
      tutorialModalOpen: s.tutorialModalOpen,
    tutorialInitialStep: s.tutorialInitialStep,
    setTutorialModal: s.setTutorialModal,
    setVaultModal: s.setVaultModal,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(tutorialModalOpen);

  if (!shouldRender) return null;

  return (
    <TutorialModalContent
      key={tutorialInitialStep}
      tutorialModalOpen={tutorialModalOpen}
      initialStep={tutorialInitialStep}
      isExiting={isExiting}
      setTutorialModal={setTutorialModal}
      setVaultModal={setVaultModal}
    />
  );
};

interface TutorialModalContentProps {
  tutorialModalOpen: boolean;
  initialStep: number;
  isExiting: boolean;
  setTutorialModal: (open: boolean, step?: number) => void;
  setVaultModal: (open: boolean) => void;
}

const TutorialModalContent: React.FC<TutorialModalContentProps> = ({
  tutorialModalOpen,
  initialStep,
  isExiting,
  setTutorialModal,
  setVaultModal,
}) => {
  const [stepIndex, setStepIndex] = useState(() =>
    Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, initialStep))
  );
  const [visited, setVisited] = useState<Set<number>>(() => new Set([stepIndex]));
  const [dontShowAgain, setDontShowAgain] = useState(() =>
    typeof window !== 'undefined' && localStorage.getItem(TUTORIAL_STORAGE_KEY) === 'true'
  );
  const [copiedQuery, setCopiedQuery] = useState<string | null>(null);
  const [searchGroupFilter, setSearchGroupFilter] = useState<'all' | SearchModeGroup>('all');

  const dialogRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  useModalFocusTrap(tutorialModalOpen, dialogRef, { autoFocus: false });

  // Focus management when modal opens/closes (no synchronous setState in effect)
  useEffect(() => {
    if (tutorialModalOpen && !wasOpenRef.current) {
      lastFocusedRef.current = document.activeElement as HTMLElement | null;
      const focusTimer = window.setTimeout(() => {
        const firstBtn = dialogRef.current?.querySelector<HTMLElement>(
          '[role="tab"][aria-selected="true"]'
        );
        firstBtn?.focus();
      }, 40);
      wasOpenRef.current = true;
      return () => window.clearTimeout(focusTimer);
    }
    if (!tutorialModalOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = lastFocusedRef.current;
      lastFocusedRef.current = null;
      if (target) {
        window.setTimeout(() => target.focus(), 0);
      }
    }
  }, [tutorialModalOpen]);

  // Clean up copy timer
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const goToStep = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, nextIdx));
    setStepIndex(clamped);
    setVisited((prev) => {
      const next = new Set(prev);
      next.add(clamped);
      return next;
    });
  }, []);

  const handleClose = useCallback(() => {
    setTutorialModal(false);
  }, [setTutorialModal]);

  const handleDontShowChange = (checked: boolean) => {
    setDontShowAgain(checked);
    if (typeof window !== 'undefined') {
      if (checked) {
        localStorage.setItem(TUTORIAL_STORAGE_KEY, 'true');
      } else {
        localStorage.removeItem(TUTORIAL_STORAGE_KEY);
      }
    }
  };

  const handleOpenVault = () => {
    setTutorialModal(false);
    setVaultModal(true);
  };

  const handleCopyQuery = (query: string) => {
    navigator.clipboard?.writeText(query);
    setCopiedQuery(query);
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedQuery(null);
    }, 1800);
  };

  // Keyboard navigation + focus trap inside dialog
  useEffect(() => {
    if (!tutorialModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      if (e.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToStep(stepIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToStep(stepIndex - 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [tutorialModalOpen, stepIndex, goToStep, handleClose]);

  const currentStep = TUTORIAL_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TUTORIAL_STEPS.length - 1;
  const progressPercent = ((stepIndex + 1) / TUTORIAL_STEPS.length) * 100;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tutorial-modal-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '840px',
          maxWidth: '96vw',
          height: '580px',
          maxHeight: '90vh',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--primary)',
                color: 'var(--on-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <BookOpen size={16} aria-hidden="true" />
            </div>
            <div>
              <h2
                id="tutorial-modal-title"
                style={{ fontSize: '16px', fontWeight: 600, color: 'var(--ink)', margin: 0 }}
              >
                PDFpack Guide
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: 0, marginTop: '2px' }}>
                Quick walkthrough of the 4-pane workstation
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span
              style={{
                fontSize: '12px',
                fontWeight: 500,
                fontFamily: 'var(--font-mono)',
                color: 'var(--muted)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                borderRadius: 'var(--radius-full)',
                padding: '4px 10px',
              }}
            >
              Step <RollingNumber value={stepIndex + 1} ariaLive="polite" /> of{' '}
              <RollingNumber value={TUTORIAL_STEPS.length} ariaLive="off" />
            </span>

            <button
              type="button"
              onClick={handleClose}
              className="ui-modal-close"
              aria-label="Close guide"
              title="Close (Esc)"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Thin Progress Bar */}
        <div
          aria-hidden="true"
          style={{
            height: '3px',
            backgroundColor: 'var(--canvas)',
            width: '100%',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              height: '100%',
              width: '100%',
              transform: `scaleX(${Math.max(0, Math.min(1, progressPercent / 100))})`,
              transformOrigin: 'left center',
              backgroundColor: 'var(--primary)',
              transition: 'transform var(--dur-normal) var(--ease-standard)',
            }}
          />
        </div>

        {/* Body: Left Chapter Rail + Active Panel */}
        <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
          {/* Left Chapter Rail */}
          <nav
            role="tablist"
            aria-label="Guide steps"
            aria-orientation="vertical"
            onKeyDown={(e) => {
              const nextIdx = getNextRovingIndex(stepIndex, e.key, TUTORIAL_STEPS.length, 'vertical');
              if (nextIdx === null) return;
              e.preventDefault();
              goToStep(nextIdx);
              const target = e.currentTarget.querySelector<HTMLButtonElement>(
                `#tutorial-tab-${TUTORIAL_STEPS[nextIdx].id}`
              );
              target?.focus();
            }}
            style={{
              width: '214px',
              minWidth: '214px',
              backgroundColor: 'var(--canvas)',
              borderRight: '1px solid var(--neutral-1)',
              padding: '14px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              overflowY: 'auto',
            }}
          >
            {TUTORIAL_STEPS.map((step, idx) => {
              const isActive = idx === stepIndex;
              const isSeen = visited.has(idx) && !isActive;

              return (
                <button
                  key={step.id}
                  id={`tutorial-tab-${step.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`tutorial-panel-${step.id}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => goToStep(idx)}
                  className="btn-press-soft"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    width: '100%',
                    padding: '9px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: isActive ? '1px solid var(--danger-border)' : '1px solid transparent',
                    backgroundColor: isActive ? 'var(--surface-alt)' : 'transparent',
                    color: isActive ? 'var(--ink)' : 'var(--muted)',
                    fontSize: '13px',
                    fontWeight: isActive ? 600 : 500,
                    textAlign: 'left',
                    cursor: 'pointer',
                    boxShadow: isActive ? 'var(--shadow-sm)' : 'none',
                  }}
                >
                  <span
                    style={{
                      width: '24px',
                      height: '24px',
                      borderRadius: 'var(--radius-xs)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      backgroundColor: isActive
                        ? 'var(--danger-surface)'
                        : isSeen
                          ? 'var(--success-surface)'
                          : 'var(--surface-alt)',
                      color: isActive
                        ? 'var(--primary)'
                        : isSeen
                          ? 'var(--success-text)'
                          : 'var(--faint)',
                      border: `1px solid ${
                        isActive
                          ? 'var(--danger-border)'
                          : isSeen
                            ? 'var(--success-border)'
                            : 'var(--neutral-1)'
                      }`,
                    }}
                  >
                    {isSeen ? <Check size={12} aria-hidden="true" /> : STEP_ICONS[step.id]}
                  </span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {idx + 1}. {step.shortTitle}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Right Step Content */}
          <div
            id={`tutorial-panel-${currentStep.id}`}
            role="tabpanel"
            aria-labelledby={`tutorial-tab-${currentStep.id}`}
            style={{
              flex: 1,
              padding: '24px 28px',
              overflowY: 'auto',
              backgroundColor: 'var(--surface-alt)',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
            }}
          >
            <div>
              <h3
                style={{
                  fontSize: '20px',
                  fontWeight: 600,
                  color: 'var(--ink)',
                  margin: 0,
                  lineHeight: 1.25,
                }}
              >
                {currentStep.title}
              </h3>
              <p
                style={{
                  fontSize: '14px',
                  color: 'var(--body)',
                  lineHeight: 1.55,
                  margin: 0,
                  marginTop: '6px',
                  maxWidth: '58ch',
                }}
              >
                {currentStep.summary}
              </p>
            </div>

            {currentStep.id === 'overview' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Mini 4-pane schematic */}
                <div
                  aria-label="Four-pane workstation layout"
                  style={{
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    overflow: 'hidden',
                    backgroundColor: 'var(--canvas)',
                  }}
                >
                  <div
                    style={{
                      padding: '7px 12px',
                      borderBottom: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--surface-alt)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'var(--muted)',
                    }}
                  >
                    <span>Header: Active PDF switcher, Search bar &amp; Vault</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--primary)' }}>V</span>
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 2fr 1.25fr 1.25fr',
                      gap: '8px',
                      padding: '10px',
                      minHeight: '116px',
                    }}
                  >
                    {[
                      { num: '1', label: 'Pages', desc: 'Thumbnails & page picks' },
                      { num: '2', label: 'Viewport', desc: 'Zoom & highlight boxes' },
                      { num: '3', label: 'Matches', desc: 'Ranked match list' },
                      { num: '4', label: 'WorkPack', desc: 'Order, cover & export' },
                    ].map((pane) => (
                      <div
                        key={pane.num}
                        style={{
                          backgroundColor: 'var(--surface-alt)',
                          border: '1px solid var(--neutral-1)',
                          borderRadius: 'var(--radius-xs)',
                          padding: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '11px',
                            fontFamily: 'var(--font-mono)',
                            fontWeight: 700,
                            color: 'var(--primary)',
                          }}
                        >
                          Pane {pane.num}
                        </span>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                            {pane.label}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px', lineHeight: 1.35 }}>
                            {pane.desc}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, 1fr)',
                    gap: '10px',
                  }}
                >
                  <InfoCard
                    icon={<ShieldCheck size={15} color="var(--success-text)" aria-hidden="true" />}
                    title="Runs fully local"
                    body="PDFs, OCR, and exports stay inside your environment with no cloud calls."
                  />
                  <InfoCard
                    icon={<PanelLeftClose size={16} strokeWidth={1.5} color="var(--muted)" aria-hidden="true" />}
                    title="Collapsible side panes"
                    body="Collapse Pages, Matches, or WorkPack when you need more room to inspect a large drawing."
                  />
                </div>
              </div>
            )}

            {currentStep.id === 'vault' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <StepRow
                  badge="1"
                  icon={<FolderOpen size={15} color="var(--primary)" aria-hidden="true" />}
                  title="Upload single or batch PDFs"
                  body="Open the Vault (shortcut V) to drop one drawing or queue several at once. Large files upload in resumable 5 MB chunks."
                />
                <StepRow
                  badge="2"
                  icon={<ScanSearch size={15} color="var(--tier-2-ocr)" aria-hidden="true" />}
                  title="Check Page 1 orientation"
                  body="Before indexing starts, rotate Page 1 in the preview dialog so scanned drawings read upright."
                />
                <StepRow
                  badge="3"
                  icon={<Zap size={15} color="var(--status-warning)" aria-hidden="true" />}
                  title="Quick Mode vs Full OCR"
                  body="Need to view a file right away? Open it in Quick Mode and click Index now in the search bar or footer whenever you want search."
                />
                <StepRow
                  badge="4"
                  icon={<Database size={15} color="var(--muted)" aria-hidden="true" />}
                  title="Offload vs Delete"
                  body="Offload clears the PDF from active memory while keeping it in your vault. Delete removes the file from disk."
                />
              </div>
            )}

            {currentStep.id === 'search' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* Scope & group filter row */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 9px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--canvas)',
                      border: '1px solid var(--neutral-1)',
                      fontSize: '12px',
                      color: 'var(--muted)',
                    }}
                  >
                    <span
                      style={{
                        padding: '1px 7px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'var(--accent-1)',
                        fontWeight: 600,
                        color: 'var(--on-primary)',
                        fontSize: '11px',
                      }}
                    >
                      Active PDF
                    </span>
                    <span style={{ color: 'var(--faint)' }}>/</span>
                    <span
                      style={{
                        padding: '1px 7px',
                        borderRadius: 'var(--radius-xs)',
                        backgroundColor: 'var(--danger-text)',
                        fontWeight: 600,
                        color: 'var(--on-primary)',
                        fontSize: '11px',
                      }}
                    >
                      All vault
                    </span>
                    <span>toggle scope in header</span>
                  </div>

                  <div
                    role="group"
                    aria-label="Filter search modes"
                    style={{ display: 'inline-flex', gap: '4px' }}
                  >
                    {(
                      [
                        { id: 'all', label: `All (${SEARCH_MODES.length})` },
                        { id: 'basic', label: 'Basic (3)' },
                        { id: 'advanced', label: 'Advanced (4)' },
                      ] as const
                    ).map((tab) => {
                      const active = searchGroupFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSearchGroupFilter(tab.id)}
                          className="header-search-opt-pill"
                          data-active={active ? 'true' : 'false'}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Grouped mode cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {SEARCH_MODE_GROUPS.filter(
                    (g) => searchGroupFilter === 'all' || searchGroupFilter === g.id
                  ).map((group) => {
                    const modes = SEARCH_MODES.filter((m) => m.group === group.id);
                    return (
                      <div key={group.id} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <div
                          style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            color: 'var(--muted)',
                            paddingLeft: '2px',
                          }}
                        >
                          {group.label}
                        </div>
                        {modes.map((mode) => {
                          const isCopied = copiedQuery === mode.example;
                          return (
                            <div
                              key={mode.id}
                              style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr auto',
                                alignItems: 'start',
                                gap: '12px',
                                padding: '10px 12px',
                                borderRadius: 'var(--radius-sm)',
                                border: '1px solid var(--neutral-1)',
                                backgroundColor: 'var(--surface-subtle)',
                              }}
                            >
                              <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
                                    {mode.title}
                                  </span>
                                  <span className="header-search-suggest-kind">{mode.syntax}</span>
                                </div>
                                <div style={{ fontSize: '12px', color: 'var(--body)', lineHeight: 1.4 }}>
                                  {mode.whenToUse}
                                </div>
                                <div style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: 1.4 }}>
                                  {mode.howItWorks}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', marginTop: '2px' }}>
                                  {mode.extraExamples.map((ex) => {
                                    const exCopied = copiedQuery === ex;
                                    return (
                                      <button
                                        key={ex}
                                        type="button"
                                        onClick={() => handleCopyQuery(ex)}
                                        className="tutorial-example-chip"
                                        data-copied={exCopied ? 'true' : 'false'}
                                        aria-label={exCopied ? `Copied ${ex}` : `Copy example ${ex}`}
                                        title={`Copy ${ex}`}
                                      >
                                        {exCopied && (
                                          <Check size={10} className="motion-pop-check" aria-hidden="true" />
                                        )}
                                        <span>{ex}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <SpringWidth>
                                <button
                                  type="button"
                                  onClick={() => handleCopyQuery(mode.example)}
                                  className="btn-ghost"
                                  aria-label={
                                    isCopied
                                      ? `Copied ${mode.example}`
                                      : `Copy ${mode.title} example`
                                  }
                                  style={{
                                    height: '28px',
                                    padding: '0 10px',
                                    fontSize: '12px',
                                    color: isCopied ? 'var(--success-text)' : 'var(--ink)',
                                    borderColor: isCopied ? 'var(--success-border)' : 'var(--neutral-1)',
                                    backgroundColor: isCopied ? 'var(--success-surface)' : 'var(--surface-alt)',
                                  }}
                                >
                                  {isCopied ? (
                                    <Check
                                      size={12}
                                      className="motion-pop-check"
                                      color="var(--success-text)"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Copy size={12} aria-hidden="true" />
                                  )}
                                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                                </button>
                              </SpringWidth>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>

                {/* Defaults & options note */}
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    fontSize: '12px',
                    color: 'var(--muted)',
                    lineHeight: 1.5,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  {SEARCH_DEFAULT_NOTES.map((note) => (
                    <div key={note}>• {note}</div>
                  ))}
                </div>
              </div>
            )}

            {currentStep.id === 'tiers' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {MATCH_TIERS.map((item) => (
                  <div
                    key={item.tier}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '11px 14px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--neutral-1)',
                      backgroundColor: 'var(--surface-subtle)',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        minWidth: '132px',
                        padding: '4px 10px',
                        borderRadius: 'var(--radius-full)',
                        backgroundColor: item.glowVar,
                        color: item.colorVar,
                        fontSize: '12px',
                        fontWeight: 700,
                        border: `1px solid ${item.colorVar}`,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          backgroundColor: item.colorVar,
                        }}
                      />
                      Tier {item.tier}: {item.label}
                    </span>
                    <span style={{ fontSize: '13px', color: 'var(--body)', lineHeight: 1.4 }}>
                      {item.description}
                    </span>
                  </div>
                ))}

                <div
                  style={{
                    marginTop: '6px',
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--canvas)',
                    border: '1px solid var(--neutral-1)',
                    fontSize: '12px',
                    color: 'var(--muted)',
                    lineHeight: 1.45,
                  }}
                >
                  Tip: In the Matches pane, uncheck any hit you want to leave out of exported markup boxes. Press <kbd style={{ ...kbdStyle, height: '20px', minWidth: '20px', fontSize: '11px' }}>H</kbd> to hide or show boxes while inspecting the drawing.
                </div>
              </div>
            )}

            {currentStep.id === 'workpack' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <StepRow
                  badge="1"
                  icon={<Layers size={15} color="var(--primary)" aria-hidden="true" />}
                  title="Select pages across PDFs"
                  body="Use the Pages rail checkboxes or press Space on the active page. You can switch PDFs in the vault and keep adding sheets into one combined WorkPack."
                />
                <StepRow
                  badge="2"
                  icon={<FileText size={16} strokeWidth={1.5} color="var(--muted)" aria-hidden="true" />}
                  title="Reorder and sort sheets"
                  body="Drag rows inside the WorkPack pane to set your export order, or use the quick sort and reverse buttons."
                />
                <StepRow
                  badge="3"
                  icon={<FileCheck2 size={16} strokeWidth={1.5} color="var(--muted)" aria-hidden="true" />}
                  title="Design a cover page"
                  body="Open Cover Page Studio from the WorkPack pane to edit headers, sign-off boxes, and audit tables. Save layouts as reusable templates."
                />
              </div>
            )}

            {currentStep.id === 'export' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <InfoCard
                  icon={<ShieldCheck size={16} color="var(--success-text)" aria-hidden="true" />}
                  title="Safety gate before export"
                  body="If any selected page is unindexed, export pauses with a warning so nothing gets missed. Admins and safety officers can override with a logged reason."
                />

                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      marginBottom: '8px',
                    }}
                  >
                    <Keyboard size={14} color="var(--primary)" aria-hidden="true" />
                    <span>Keyboard shortcuts</span>
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, 1fr)',
                      gap: '6px',
                    }}
                  >
                    {SHORTCUT_ITEMS.map((item) => (
                      <div
                        key={item.action}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--neutral-1)',
                          backgroundColor: 'var(--surface-subtle)',
                        }}
                      >
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                          {item.keys.map((k) => (
                            <kbd key={k} style={kbdStyle}>
                              {k}
                            </kbd>
                          ))}
                        </div>
                        <span style={{ fontSize: '12px', color: 'var(--body)', lineHeight: 1.3 }}>
                          {item.action}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexShrink: 0,
          }}
        >
          <Checkbox
            checked={dontShowAgain}
            onChange={handleDontShowChange}
            label="Don't show on startup"
            compact
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {!isLast && (
              <button
                type="button"
                onClick={handleClose}
                className="btn-muted"
                style={{ height: '34px' }}
              >
                Skip
              </button>
            )}

            <button
              type="button"
              onClick={() => goToStep(stepIndex - 1)}
              disabled={isFirst}
              className="btn-ghost"
              style={{ height: '34px', padding: '0 14px', fontSize: '13px' }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={handleOpenVault}
                className="btn-primary"
                style={{ height: '34px', padding: '0 16px', fontSize: '13px' }}
              >
                <Database size={14} aria-hidden="true" />
                <span>Open Vault</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToStep(stepIndex + 1)}
                className="btn-primary"
                style={{ height: '34px', padding: '0 16px', fontSize: '13px' }}
              >
                <span>Next</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const InfoCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  body: string;
}> = ({ icon, title, body }) => (
  <div
    style={{
      padding: '12px 14px',
      borderRadius: 'var(--radius-sm)',
      border: '1px solid var(--neutral-1)',
      backgroundColor: 'var(--surface-subtle)',
      display: 'flex',
      alignItems: 'flex-start',
      gap: '10px',
    }}
  >
    <div style={{ marginTop: '2px', flexShrink: 0 }}>{icon}</div>
    <div>
      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>{title}</div>
      <div style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: 1.45, marginTop: '2px' }}>
        {body}
      </div>
    </div>
  </div>
);

const StepRow: React.FC<{
  badge: string;
  icon: React.ReactNode;
  title: string;
  body: string;
}> = ({ badge, icon, title, body }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: '12px',
      padding: '12px 14px',
      borderRadius: 'var(--radius-sm)',
      border: '1px solid var(--neutral-1)',
      backgroundColor: 'var(--surface-subtle)',
    }}
  >
    <div
      style={{
        width: '28px',
        height: '28px',
        borderRadius: 'var(--radius-xs)',
        backgroundColor: 'var(--surface-alt)',
        border: '1px solid var(--neutral-1)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      title={`Step ${badge}`}
    >
      {icon}
    </div>
    <div>
      <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>{title}</div>
      <div style={{ fontSize: '13px', color: 'var(--muted)', lineHeight: 1.45, marginTop: '2px' }}>
        {body}
      </div>
    </div>
  </div>
);
