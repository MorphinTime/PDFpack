'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, Trash2, X } from 'lucide-react';
import { GooeyOrbitLoader } from './ui/CreativeLoaders';
import { ButtonProgressFill } from './ui/InteractiveEffects';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { HoldToConfirmButton } from './HoldToConfirmButton';
import { WipeAbortedError, type WipeStage } from '../lib/api';
import { prefersReducedMotion } from '../lib/motion';

interface WipeDataModalProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
}

type WipePhase = 'idle' | 'wiping' | 'done' | 'error';

const REQUIRED_PHRASE = 'WIPE';
const SUCCESS_REDIRECT_DELAY_MS = 470;

const STAGE_LABEL: Record<WipeStage, string> = {
  cancelling: 'Stopping active jobs…',
  requesting: 'Removing server data…',
  cleaning_browser: 'Clearing browser data…',
};

export const WipeDataModal: React.FC<WipeDataModalProps> = ({ isOpen, onClose }) => {
  const { vaultDocuments, workpackSheets, wipeAllWorkstationData } = useWorkstationStore(
    useShallow((s) => ({
      vaultDocuments: s.vaultDocuments,
    workpackSheets: s.workpackSheets,
    wipeAllWorkstationData: s.wipeAllWorkstationData,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(isOpen);

  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const errorId = useId();

  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });
  const redirectTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [phrase, setPhrase] = useState('');
  const [phase, setPhase] = useState<WipePhase>('idle');
  const [wipeStage, setWipeStage] = useState<WipeStage>('cancelling');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [shakeCount, setShakeCount] = useState(0);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setPhrase('');
      setPhase('idle');
      setWipeStage('cancelling');
      setElapsedSeconds(0);
      setErrorMessage(null);
      setShakeCount(0);
    }
  }

  const isPhraseValid = phrase.trim().toUpperCase() === REQUIRED_PHRASE;
  const isBusy = phase === 'wiping' || phase === 'done';

  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (phase !== 'wiping') return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [phase]);

  const cancelInFlightWipe = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (phase === 'wiping') {
          cancelInFlightWipe();
          return;
        }
        if (phase !== 'done') {
          onClose(true);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose, phase]);

  useEffect(() => {
    return () => {
      cancelInFlightWipe();
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  if (!shouldRender) return null;

  const vaultCount = vaultDocuments.length;
  const packCount = workpackSheets.length;

  const executeWipe = async () => {
    if (isBusy) return;

    if (!isPhraseValid) {
      setErrorMessage('Type WIPE to confirm.');
      setShakeCount((c) => c + 1);
      inputRef.current?.focus();
      return;
    }

    cancelInFlightWipe();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setErrorMessage(null);
    setElapsedSeconds(0);
    setWipeStage('cancelling');
    setPhase('wiping');

    try {
      await wipeAllWorkstationData(phrase.trim(), {
        signal: controller.signal,
        onStage: (stage) => setWipeStage(stage),
      });
      if (abortControllerRef.current !== controller) return;
      abortControllerRef.current = null;
      setPhase('done');

      const delay = prefersReducedMotion() ? 0 : SUCCESS_REDIRECT_DELAY_MS;

      redirectTimerRef.current = window.setTimeout(() => {
        window.location.replace('/login');
      }, delay);
    } catch (err) {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (err instanceof WipeAbortedError) {
        setErrorMessage('Wipe cancelled. Nothing was confirmed complete, so you can retry if needed.');
        setPhase('error');
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Could not wipe data. Please try again.';
      setErrorMessage(msg);
      setPhase('error');
      setShakeCount((c) => c + 1);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!isPhraseValid) {
      setErrorMessage('Type WIPE to confirm.');
      setShakeCount((c) => c + 1);
      inputRef.current?.focus();
    }
  };

  const activeStageLabel =
    elapsedSeconds >= 2
      ? `${STAGE_LABEL[wipeStage]} (${elapsedSeconds}s)`
      : STAGE_LABEL[wipeStage];

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)' }}
      onClick={() => {
        if (!isBusy) onClose(true);
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '440px',
          maxWidth: '94vw',
          fontFamily: 'var(--font-sans)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="wipe-modal-header">
          <div className="wipe-modal-title-group">
            <div
              className={`wipe-modal-icon${phase === 'done' ? ' wipe-modal-icon--done motion-pop-check' : ''}`}
            >
              {phase === 'done' ? (
                <CheckCircle2 size={17} aria-hidden="true" />
              ) : (
                <Trash2 size={17} aria-hidden="true" />
              )}
            </div>
            <h3 id={titleId} className="wipe-modal-title">
              {phase === 'done' ? 'All data wiped' : 'Wipe all data?'}
            </h3>
          </div>

          <button
            type="button"
            onClick={() => {
              if (phase === 'wiping') {
                cancelInFlightWipe();
                return;
              }
              onClose(true);
            }}
            disabled={phase === 'done'}
            className="ui-modal-close"
            title={phase === 'wiping' ? 'Cancel wipe (Esc)' : 'Close (Esc)'}
            aria-label={phase === 'wiping' ? 'Cancel wipe' : 'Close dialog'}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit}>
          <div id={descId} className="wipe-modal-body">
            {phase === 'done' ? (
              <p className="wipe-modal-desc">
                Your files, indexes, logs, and saved browser data are gone. Taking you back to sign in.
              </p>
            ) : (
              <>
                <p className="wipe-modal-desc">
                  This permanently deletes everything in this session: uploaded PDFs, exports, search indexes, previews, WorkPack sheets, markups, and saved browser data. Session logs are removed too.
                </p>

                <div className="wipe-modal-callout">
                  <span>You cannot undo this. You will be signed out right after.</span>
                  {(vaultCount > 0 || packCount > 0) && (
                    <span className="wipe-modal-counts">
                      {vaultCount} {vaultCount === 1 ? 'PDF' : 'PDFs'}
                      {packCount > 0 ? ` · ${packCount} in pack` : ''}
                    </span>
                  )}
                </div>

                <div className="wipe-modal-field">
                  <label htmlFor={inputId} className="wipe-modal-label">
                    Type <strong>{REQUIRED_PHRASE}</strong> to confirm
                  </label>
                  <input
                    key={shakeCount}
                    ref={inputRef}
                    id={inputId}
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={phrase}
                    onChange={(e) => {
                      setPhrase(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                      if (phase === 'error') setPhase('idle');
                    }}
                    placeholder={REQUIRED_PHRASE}
                    disabled={isBusy}
                    aria-invalid={errorMessage ? true : undefined}
                    aria-describedby={errorMessage ? errorId : undefined}
                    className={`wipe-modal-input${shakeCount > 0 && errorMessage ? ' motion-shake' : ''}`}
                  />
                  {errorMessage && (
                    <div id={errorId} role="alert" className="wipe-modal-error">
                      <AlertCircle size={13} aria-hidden="true" />
                      <span>{errorMessage}</span>
                    </div>
                  )}
                </div>

                {phase === 'wiping' && (
                  <div className="wipe-progress-block" role="status" aria-live="polite">
                    <div className="wipe-progress-track" aria-hidden="true">
                      <div className="wipe-progress-bar" />
                    </div>
                    <span className="wipe-progress-label">{activeStageLabel}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          {phase !== 'done' && (
            <div className="wipe-modal-footer">
              <button
                type="button"
                onClick={() => {
                  if (phase === 'wiping') {
                    cancelInFlightWipe();
                    return;
                  }
                  onClose(true);
                }}
                className="btn-ghost wipe-modal-btn"
              >
                Cancel
              </button>
              {phase === 'error' && isPhraseValid ? (
                <button
                  type="button"
                  onClick={executeWipe}
                  className="btn-primary wipe-modal-submit"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Retry wipe</span>
                </button>
              ) : (
                <HoldToConfirmButton
                  onConfirm={executeWipe}
                  disabled={!isPhraseValid || isBusy}
                  holdMs={900}
                  ariaBusy={phase === 'wiping'}
                  ariaLabel="Hold to wipe all session data"
                  title={isPhraseValid ? 'Hold to confirm wipe' : 'Type WIPE first'}
                  className="btn-primary wipe-modal-submit"
                  overlay={<ButtonProgressFill active={phase === 'wiping'} />}
                >
                  {phase === 'wiping' ? (
                    <>
                      <GooeyOrbitLoader size="xs" />
                      <span>Wiping…</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Hold to wipe</span>
                    </>
                  )}
                </HoldToConfirmButton>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
