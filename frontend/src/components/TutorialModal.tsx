'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Database,
  Download,
  FileSearch,
  Layers,
  ScanSearch,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { clearTutorialOpener, getTutorialOpener } from '../lib/tutorialStorage';
import { getNextRovingIndex } from './ui/helpers';
import { RollingNumber } from './RollingNumber';
import {
  ADMIN_APPROVAL_COPY,
  TUTORIAL_STEPS,
  type TutorialStepId,
} from './tutorialContent';
import {
  ExportStep,
  IndexStep,
  SearchStep,
  UploadStep,
  VerifyStep,
  WorkPackStep,
} from './tutorial/TutorialSteps';

const STEP_ICONS: Record<TutorialStepId, React.ReactNode> = {
  upload: <Upload size={14} strokeWidth={1.8} aria-hidden="true" />,
  index: <ScanSearch size={14} strokeWidth={1.8} aria-hidden="true" />,
  search: <FileSearch size={14} strokeWidth={1.8} aria-hidden="true" />,
  verify: <ShieldCheck size={14} strokeWidth={1.8} aria-hidden="true" />,
  workpack: <Layers size={14} strokeWidth={1.8} aria-hidden="true" />,
  export: <Download size={14} strokeWidth={1.8} aria-hidden="true" />,
};

export const TutorialModal: React.FC = () => {
  const {
    tutorialModalOpen,
    tutorialInitialStep,
    tutorialOpenSeq,
    setTutorialModal,
    setVaultModal,
  } = useWorkstationStore(
    useShallow((s) => ({
      tutorialModalOpen: s.tutorialModalOpen,
      tutorialInitialStep: s.tutorialInitialStep,
      tutorialOpenSeq: s.tutorialOpenSeq,
      setTutorialModal: s.setTutorialModal,
      setVaultModal: s.setVaultModal,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(tutorialModalOpen);

  if (!shouldRender) return null;

  return (
    <TutorialModalContent
      key={tutorialOpenSeq}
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
  const [copiedQuery, setCopiedQuery] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const stepperRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!tutorialModalOpen) return;
    const explicitOpener = getTutorialOpener();
    if (explicitOpener) {
      returnFocusRef.current = explicitOpener;
      clearTutorialOpener();
    } else if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
  }, [tutorialModalOpen]);

  useModalFocusTrap(tutorialModalOpen, dialogRef, {
    initialFocusRef: activeTabRef,
    returnFocusRef,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const scrollActiveStepIntoView = useCallback((idx: number) => {
    const step = TUTORIAL_STEPS[idx];
    if (!step) return;
    const btn = stepperRef.current?.querySelector<HTMLButtonElement>(
      `#tutorial-tab-${step.id}`
    );
    btn?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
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
      scrollActiveStepIntoView(clamped);
    },
    [stepIndex, scrollActiveStepIntoView]
  );

  const handleClose = useCallback(() => {
    setTutorialModal(false);
  }, [setTutorialModal]);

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
  const connectorProgress = TUTORIAL_STEPS.length > 1 ? stepIndex / (TUTORIAL_STEPS.length - 1) : 1;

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
              <BookOpen size={17} strokeWidth={1.8} />
            </div>
            <div className="tut-header-copy">
              <h2 id="tutorial-modal-title" className="tut-header-title">
                How PDFpack works
              </h2>
              <p className="tut-header-subtitle">
                From uploading a PDF to exporting a verified WorkPack
              </p>
            </div>
          </div>

          <div className="tut-header-right">
            <span className="tut-step-pill" aria-label={`Step ${stepIndex + 1} of ${TUTORIAL_STEPS.length}`}>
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

        {/* Connected 6-Step Journey Stepper */}
        <nav className="tut-stepper-wrap" aria-label="PDFpack workflow steps">
          <div
            ref={stepperRef}
            role="tablist"
            aria-label="Workflow steps"
            aria-orientation="horizontal"
            className="tut-stepper"
            onKeyDown={(e) => {
              const nextIdx = getNextRovingIndex(
                stepIndex,
                e.key,
                TUTORIAL_STEPS.length,
                'horizontal'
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
            {/* Connecting track behind the 6 step nodes (GPU-composited scaleX fill) */}
            <div className="tut-stepper-track" aria-hidden="true">
              <div
                className="tut-stepper-track-fill"
                style={{ transform: `scaleX(${connectorProgress})` }}
              />
            </div>

            {TUTORIAL_STEPS.map((step, idx) => {
              const isActive = idx === stepIndex;
              const isComplete = idx < stepIndex;
              const isSeen = visited.has(idx) && !isActive && !isComplete;

              return (
                <button
                  key={step.id}
                  ref={isActive ? activeTabRef : undefined}
                  id={`tutorial-tab-${step.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`tutorial-panel-${step.id}`}
                  data-state={isActive ? 'current' : isComplete ? 'done' : isSeen ? 'seen' : 'pending'}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => goToStep(idx)}
                  className="tut-step-tab"
                >
                  <span className="tut-step-node" aria-hidden="true">
                    {isComplete ? (
                      <Check size={14} strokeWidth={2.4} />
                    ) : (
                      STEP_ICONS[step.id]
                    )}
                  </span>
                  <span className="tut-step-label">
                    <span className="tut-step-num-inline">{idx + 1}.</span> {step.shortTitle}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Scrollable Stage */}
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
              <div className="tut-stage-title-row">
                <span className="tut-stage-step-badge">Step {stepIndex + 1}</span>
                <h3 className="tut-stage-title">{currentStep.title}</h3>
              </div>
              <p className="tut-stage-summary">{currentStep.summary}</p>
              <p className="tut-stage-outcome">
                <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                <span>{currentStep.outcome}</span>
              </p>
            </div>

            {currentStep.id === 'upload' && <UploadStep />}
            {currentStep.id === 'index' && <IndexStep />}
            {currentStep.id === 'search' && (
              <SearchStep copiedQuery={copiedQuery} onCopyQuery={handleCopyQuery} />
            )}
            {currentStep.id === 'verify' && <VerifyStep />}
            {currentStep.id === 'workpack' && <WorkPackStep />}
            {currentStep.id === 'export' && <ExportStep />}

            {/* Separate Admin Approval callout — visually distinct, never numbered as a step */}
            <aside className="tut-admin-note" aria-label="About admin approval">
              <div className="tut-admin-note-icon" aria-hidden="true">
                <ShieldCheck size={16} strokeWidth={1.75} />
              </div>
              <div className="tut-admin-note-copy">
                <div className="tut-admin-note-title">{ADMIN_APPROVAL_COPY.heading}</div>
                <p className="tut-admin-note-body">
                  {ADMIN_APPROVAL_COPY.body} {ADMIN_APPROVAL_COPY.exportNote}
                </p>
              </div>
            </aside>
          </div>
        </div>

        {/* Footer */}
        <footer className="tut-footer">
          <div className="tut-footer-left">
            <span className="tut-footer-hint">
              Reopen anytime from Help (<kbd className="tut-kbd tut-kbd--xs">?</kbd>)
            </span>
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
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={handleOpenVault}
                className="btn-primary tut-footer-btn"
              >
                <Database size={16} aria-hidden="true" />
                <span>Open Vault</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => goToStep(stepIndex + 1)}
                className="btn-primary tut-footer-btn"
              >
                <span>Next</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
