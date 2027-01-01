'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { BookOpen, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { clearTutorialOpener, getTutorialOpener } from '../lib/tutorialStorage';
import { TUTORIAL_STEPS, TUTORIAL_TITLE } from './tutorialContent';

export const TutorialModal: React.FC = () => {
  const {
    tutorialModalOpen,
    tutorialOpenSeq,
    setTutorialModal,
  } = useWorkstationStore(
    useShallow((s) => ({
      tutorialModalOpen: s.tutorialModalOpen,
      tutorialOpenSeq: s.tutorialOpenSeq,
      setTutorialModal: s.setTutorialModal,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(tutorialModalOpen);

  if (!shouldRender) return null;

  return (
    <TutorialModalContent
      key={tutorialOpenSeq}
      tutorialModalOpen={tutorialModalOpen}
      isExiting={isExiting}
      setTutorialModal={setTutorialModal}
    />
  );
};

interface TutorialModalContentProps {
  tutorialModalOpen: boolean;
  isExiting: boolean;
  setTutorialModal: (open: boolean, step?: number) => void;
}

const TutorialModalContent: React.FC<TutorialModalContentProps> = ({
  tutorialModalOpen,
  isExiting,
  setTutorialModal,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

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
    initialFocusRef: doneButtonRef,
    returnFocusRef,
  });

  const handleClose = useCallback(() => {
    setTutorialModal(false);
  }, [setTutorialModal]);

  useEffect(() => {
    if (!tutorialModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [tutorialModalOpen, handleClose]);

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
        className={`modal-surface tut-dialog tut-dialog--compact${isExiting ? ' modal-surface--exiting' : ''}`}
      >
        <header className="tut-header">
          <div className="tut-header-left">
            <div className="tut-header-icon" aria-hidden="true">
              <BookOpen size={17} strokeWidth={1.8} />
            </div>
            <h2 id="tutorial-modal-title" className="tut-header-title">
              {TUTORIAL_TITLE}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="ui-modal-close"
            aria-label="Close guide"
            title="Close"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        <div className="tut-stage tut-stage--compact">
          <ol className="tut-steps-list">
            {TUTORIAL_STEPS.map((step, idx) => (
              <li key={step.id} className="tut-steps-item">
                <span className="tut-steps-num" aria-hidden="true">
                  {idx + 1}
                </span>
                <span className="tut-steps-text">{step.text}</span>
              </li>
            ))}
          </ol>
        </div>

        <footer className="tut-footer tut-footer--compact">
          <button
            ref={doneButtonRef}
            type="button"
            onClick={handleClose}
            className="btn-primary tut-footer-btn tut-done-btn"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
};
