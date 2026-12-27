'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Database,
  Download,
  FileText,
  Layers,
  ScanSearch,
  X,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { Checkbox } from './ui/Checkbox';
import { getNextRovingIndex } from './ui/helpers';
import { RollingNumber } from './RollingNumber';
import { SlidingPill } from './SlidingIndicator';
import {
  TUTORIAL_STEPS,
  TUTORIAL_STORAGE_KEY,
  type TutorialStepId,
} from './tutorialContent';
import {
  ExportStep,
  OverviewStep,
  SearchStep,
  TiersStep,
  VaultStep,
  WorkPackStep,
} from './tutorial/TutorialSteps';

const STEP_ICONS: Record<TutorialStepId, React.ReactNode> = {
  overview: <BookOpen size={14} strokeWidth={1.65} aria-hidden="true" />,
  vault: <Database size={14} strokeWidth={1.65} aria-hidden="true" />,
  search: <ScanSearch size={14} strokeWidth={1.65} aria-hidden="true" />,
  tiers: <Layers size={14} strokeWidth={1.65} aria-hidden="true" />,
  workpack: <FileText size={14} strokeWidth={1.65} aria-hidden="true" />,
  export: <Download size={14} strokeWidth={1.65} aria-hidden="true" />,
};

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
  const [stepDirection, setStepDirection] = useState<'next' | 'prev'>('next');
  const [visited, setVisited] = useState<Set<number>>(() => new Set([stepIndex]));
  const [dontShowAgain, setDontShowAgain] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem(TUTORIAL_STORAGE_KEY) === 'true'
  );
  const [copiedQuery, setCopiedQuery] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useModalFocusTrap(tutorialModalOpen, dialogRef, {
    initialFocusRef: activeTabRef,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const goToStep = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, nextIdx));
      if (clamped === stepIndex) return;
      setStepDirection(clamped > stepIndex ? 'next' : 'prev');
      setStepIndex(clamped);
      setVisited((prev) => {
        const next = new Set(prev);
        next.add(clamped);
        return next;
      });
      if (stageRef.current) {
        stageRef.current.scrollTop = 0;
      }
    },
    [stepIndex]
  );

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

  const handleCopyQuery = useCallback((query: string) => {
    navigator.clipboard?.writeText(query);
    setCopiedQuery(query);
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedQuery(null);
    }, 1800);
  }, []);

  // Escape + ArrowLeft/ArrowRight navigation (Tab trapping lives in useModalFocusTrap)
  useEffect(() => {
    if (!tutorialModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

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
  const progressRatio = Math.max(0, Math.min(1, (stepIndex + 1) / TUTORIAL_STEPS.length));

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
        className={`modal-surface tut-dialog${isExiting ? ' modal-surface--exiting' : ''}`}
      >
        {/* Header */}
        <header className="tut-header">
          <div className="tut-header-left">
            <div className="tut-header-icon" aria-hidden="true">
              <BookOpen size={17} strokeWidth={1.75} />
            </div>
            <div className="tut-header-copy">
              <h2 id="tutorial-modal-title" className="tut-header-title">
                PDFpack guide
              </h2>
              <p className="tut-header-subtitle">
                Walkthrough of the 4-pane workstation, search modes, and lossless exports
              </p>
            </div>
          </div>

          <div className="tut-header-right">
            <span className="tut-step-pill">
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
        </header>

        {/* GPU-composited progress rail */}
        <div className="tut-progress-track" aria-hidden="true">
          <div
            className="tut-progress-fill"
            style={{ transform: `scaleX(${progressRatio})` }}
          />
        </div>

        {/* Body: Left chapter rail + Wide stage */}
        <div className="tut-body">
          <aside className="tut-rail" aria-label="Guide chapters">
            <div className="tut-rail-meta">
              <span>Chapters</span>
              <span className="tut-rail-viewed">
                {visited.size}/{TUTORIAL_STEPS.length} viewed
              </span>
            </div>

            <div
              ref={railRef}
              role="tablist"
              aria-label="Guide steps"
              aria-orientation="vertical"
              className="tut-rail-list"
              onKeyDown={(e) => {
                const nextIdx = getNextRovingIndex(
                  stepIndex,
                  e.key,
                  TUTORIAL_STEPS.length,
                  'vertical'
                );
                if (nextIdx === null) return;
                e.preventDefault();
                goToStep(nextIdx);
                const target = e.currentTarget.querySelector<HTMLButtonElement>(
                  `#tutorial-tab-${TUTORIAL_STEPS[nextIdx].id}`
                );
                target?.focus();
              }}
            >
              <SlidingPill
                containerRef={railRef}
                activeKey={currentStep.id}
                variant="fast"
                borderRadius="var(--radius-sm)"
                className="tut-rail-pill"
              />

              {TUTORIAL_STEPS.map((step, idx) => {
                const isActive = idx === stepIndex;
                const isSeen = visited.has(idx) && !isActive;

                return (
                  <button
                    key={step.id}
                    ref={isActive ? activeTabRef : undefined}
                    id={`tutorial-tab-${step.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`tutorial-panel-${step.id}`}
                    data-sliding-active={isActive ? 'true' : undefined}
                    data-seen={isSeen ? 'true' : undefined}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => goToStep(idx)}
                    className="tut-rail-item"
                  >
                    <span className="tut-rail-icon">
                      {isSeen ? <Check size={12} strokeWidth={2.4} aria-hidden="true" /> : STEP_ICONS[step.id]}
                    </span>
                    <span className="tut-rail-text">
                      <span className="tut-rail-title">
                        {idx + 1}. {step.shortTitle}
                      </span>
                      <span className="tut-rail-desc">{step.navSubtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="tut-rail-foot" aria-hidden="true">
              <span>
                <kbd className="tut-kbd tut-kbd--xs">&larr;</kbd>{' '}
                <kbd className="tut-kbd tut-kbd--xs">&rarr;</kbd> Switch
              </span>
              <span>
                <kbd className="tut-kbd tut-kbd--xs">Esc</kbd> Close
              </span>
            </div>
          </aside>

          {/* Active Stage */}
          <div
            ref={stageRef}
            id={`tutorial-panel-${currentStep.id}`}
            role="tabpanel"
            aria-labelledby={`tutorial-tab-${currentStep.id}`}
            className="tut-stage"
          >
            <div
              key={currentStep.id}
              className={`tut-stage-inner ${
                stepDirection === 'next' ? 'tut-panel-enter-next' : 'tut-panel-enter-prev'
              }`}
            >
              <div className="tut-stage-header">
                <h3 className="tut-stage-title">{currentStep.title}</h3>
                <p className="tut-stage-summary">{currentStep.summary}</p>
              </div>

              {currentStep.id === 'overview' && <OverviewStep />}
              {currentStep.id === 'vault' && <VaultStep />}
              {currentStep.id === 'search' && (
                <SearchStep copiedQuery={copiedQuery} onCopyQuery={handleCopyQuery} />
              )}
              {currentStep.id === 'tiers' && <TiersStep />}
              {currentStep.id === 'workpack' && <WorkPackStep />}
              {currentStep.id === 'export' && <ExportStep />}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="tut-footer">
          <div className="tut-footer-left">
            <Checkbox
              checked={dontShowAgain}
              onChange={handleDontShowChange}
              label="Don't show on startup"
              compact
            />
          </div>

          <div className="tut-footer-dots" role="group" aria-label="Jump to step">
            {TUTORIAL_STEPS.map((step, idx) => (
              <button
                key={step.id}
                type="button"
                className="tut-footer-dot"
                data-active={idx === stepIndex ? 'true' : undefined}
                data-seen={visited.has(idx) && idx !== stepIndex ? 'true' : undefined}
                aria-label={`Go to step ${idx + 1}: ${step.shortTitle}`}
                aria-current={idx === stepIndex ? 'step' : undefined}
                onClick={() => goToStep(idx)}
              />
            ))}
          </div>

          <div className="tut-footer-actions">
            {!isLast && (
              <button
                type="button"
                onClick={handleClose}
                className="btn-muted tut-footer-btn"
              >
                Skip
              </button>
            )}

            <button
              type="button"
              onClick={() => goToStep(stepIndex - 1)}
              disabled={isFirst}
              className="btn-ghost tut-footer-btn"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={handleOpenVault}
                className="btn-primary tut-footer-btn"
              >
                <Database size={14} aria-hidden="true" />
                <span>Open Vault</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToStep(stepIndex + 1)}
                className="btn-primary tut-footer-btn"
              >
                <span>Next</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
