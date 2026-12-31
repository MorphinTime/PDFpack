'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, Trash2, X } from 'lucide-react';
import { GooeyOrbitLoader } from './ui/CreativeLoaders';
import { ButtonProgressFill } from './ui/InteractiveEffects';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { HoldToConfirmButton } from './HoldToConfirmButton';
import {
  abortActivePipeline,
  cancelWipeOperation,
  createWipeIntentKeys,
  getActiveWipeOperation,
  logoutAfterVerifiedWipe,
  monitorWipeOperation,
  purgeBrowserEvidence,
  retryWipeOperation,
  startWipeOperation,
  verifyVaultEmpty,
  WIPE_CANCEL_SETTLE_TIMEOUT_MS,
  WipeAbortedError,
  WipeOperationError,
  WipeTimeoutError,
  type WipeFailureItem,
  type WipeOperationState,
  type WipeStage,
} from '../lib/api';
import { prefersReducedMotion } from '../lib/motion';

interface WipeDataModalProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
}

type WipePhase =
  | 'idle'
  | 'starting'
  | 'wiping'
  | 'cancelling'
  | 'verifying'
  | 'done'
  | 'error';

const REQUIRED_PHRASE = 'WIPE';
const SUCCESS_REDIRECT_DELAY_MS = 470;

const STAGE_LABEL: Record<WipeStage, string> = {
  cancelling: 'Stopping active jobs…',
  requesting: 'Removing server data…',
  cleaning_browser: 'Clearing browser data…',
  queued: 'Starting wipe…',
  cancelling_jobs: 'Stopping active jobs…',
  wiping_db: 'Removing database records…',
  purging_tasks: 'Clearing queued jobs…',
  purging_files: 'Deleting stored files…',
  purging_sessions: 'Clearing previews and temp uploads…',
  sweeping_orphans: 'Cleaning leftover temp files…',
  verifying: 'Checking that nothing remains…',
  done: 'Done.',
};

function formatRemainingNote(remDocs: number, remExports: number, failedCount: number): string | null {
  const parts: string[] = [];
  if (remDocs > 0) parts.push(`${remDocs} ${remDocs === 1 ? 'PDF' : 'PDFs'} left`);
  if (remExports > 0) parts.push(`${remExports} ${remExports === 1 ? 'export' : 'exports'} left`);
  if (failedCount > 0) parts.push(`${failedCount} ${failedCount === 1 ? 'file' : 'files'} could not be removed`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export const WipeDataModal: React.FC<WipeDataModalProps> = ({ isOpen, onClose }) => {
  const {
    vaultDocuments,
    workpackSheets,
    resetWorkstationStateAfterWipe,
    refreshVaultDocuments,
    refreshVaultStats,
  } = useWorkstationStore(
    useShallow((s) => ({
      vaultDocuments: s.vaultDocuments,
      workpackSheets: s.workpackSheets,
      resetWorkstationStateAfterWipe: s.resetWorkstationStateAfterWipe,
      refreshVaultDocuments: s.refreshVaultDocuments,
      refreshVaultStats: s.refreshVaultStats,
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
  const cancelTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const intentKeysRef = useRef<{ idempotencyKey: string; correlationId: string } | null>(null);
  const activeOpIdRef = useRef<string | null>(null);

  const [phrase, setPhrase] = useState('');
  const [phase, setPhase] = useState<WipePhase>('idle');
  const [wipeStage, setWipeStage] = useState<WipeStage>('queued');
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('Starting wipe…');
  const [reconnectNotice, setReconnectNotice] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [failedItems, setFailedItems] = useState<WipeFailureItem[]>([]);
  const [lastOperationId, setLastOperationId] = useState<string | null>(null);
  const [lastCorrelationId, setLastCorrelationId] = useState<string | null>(null);
  const [canRetryWithoutPhrase, setCanRetryWithoutPhrase] = useState(false);
  const [shakeCount, setShakeCount] = useState(0);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setPhrase('');
      setPhase('idle');
      setWipeStage('queued');
      setProgressPercent(null);
      setStatusMessage('Starting wipe…');
      setReconnectNotice(null);
      setElapsedSeconds(0);
      setErrorMessage(null);
      setErrorDetail(null);
      setFailedItems([]);
      setLastOperationId(null);
      setLastCorrelationId(null);
      setCanRetryWithoutPhrase(false);
      setShakeCount(0);
    }
  }

  const isPhraseValid = phrase.trim().toUpperCase() === REQUIRED_PHRASE;
  const isBusy =
    phase === 'starting' ||
    phase === 'wiping' ||
    phase === 'cancelling' ||
    phase === 'verifying' ||
    phase === 'done';
  const canCloseNow = phase === 'idle' || phase === 'error';

  const applyOperationState = useCallback((state: WipeOperationState) => {
    if (!mountedRef.current) return;
    activeOpIdRef.current = state.operation_id;
    setLastOperationId(state.operation_id);
    setLastCorrelationId(state.correlation_id);
    setWipeStage(state.stage);
    setProgressPercent(
      typeof state.progress?.percent === 'number' ? state.progress.percent : null
    );
    setStatusMessage(state.message || STAGE_LABEL[state.stage] || 'Wiping data…');
    if (state.status === 'CANCELLING') {
      setPhase('cancelling');
    }
  }, []);

  const refreshAfterIncompleteWipe = useCallback(() => {
    void refreshVaultDocuments().catch(() => undefined);
    void refreshVaultStats().catch(() => undefined);
  }, [refreshVaultDocuments, refreshVaultStats]);

  const finishWithVerifiedWipe = useCallback(
    async (correlationId: string, controller: AbortController) => {
      if (!mountedRef.current || abortControllerRef.current !== controller) return;
      setPhase('verifying');
      setWipeStage('verifying');
      setProgressPercent(95);
      setStatusMessage('Confirming vault is empty…');

      const isEmpty = await verifyVaultEmpty(correlationId);
      if (!isEmpty) {
        throw new WipeOperationError(
          'WIPE_VERIFICATION_FAILED',
          'Some documents still appear in your vault. You are still signed in. Retry wipe to finish.',
          { correlationId, retryable: true }
        );
      }

      if (!mountedRef.current || abortControllerRef.current !== controller) return;
      setWipeStage('cleaning_browser');
      setProgressPercent(100);
      setStatusMessage('Clearing browser data…');

      await logoutAfterVerifiedWipe(correlationId);
      await purgeBrowserEvidence();
      resetWorkstationStateAfterWipe();

      if (!mountedRef.current) return;
      abortControllerRef.current = null;
      inFlightRef.current = false;
      activeOpIdRef.current = null;
      intentKeysRef.current = null;
      setPhase('done');

      const delay = prefersReducedMotion() ? 0 : SUCCESS_REDIRECT_DELAY_MS;
      redirectTimerRef.current = window.setTimeout(() => {
        window.location.replace('/login');
      }, delay);
    },
    [resetWorkstationStateAfterWipe]
  );

  const settleOperation = useCallback(
    async (finalState: WipeOperationState, controller: AbortController) => {
      if (!mountedRef.current || abortControllerRef.current !== controller) return;
      applyOperationState(finalState);

      if (finalState.status === 'COMPLETED' && finalState.verified) {
        await finishWithVerifiedWipe(finalState.correlation_id, controller);
        return;
      }

      const note = formatRemainingNote(
        finalState.remaining_documents,
        finalState.remaining_exports,
        finalState.failed_items?.length ?? 0
      );
      setFailedItems(finalState.failed_items ?? []);
      setCanRetryWithoutPhrase(Boolean(finalState.retryable));
      setReconnectNotice(null);

      let nextMsg: string;
      if (finalState.status === 'CANCELLED') {
        nextMsg =
          finalState.message ||
          'Wipe cancelled. You are still signed in. Retry when ready.';
      } else if (finalState.status === 'TIMED_OUT') {
        nextMsg =
          finalState.error_message ||
          'Wipe took too long. You are still signed in. Retry to finish.';
      } else {
        nextMsg =
          finalState.error_message ||
          finalState.message ||
          'Wipe did not finish. You are still signed in. Retry to finish.';
      }
      setErrorMessage(nextMsg);
      setErrorDetail(note && !nextMsg.includes(note) ? note : null);

      setPhase('error');
      refreshAfterIncompleteWipe();
    },
    [applyOperationState, finishWithVerifiedWipe, refreshAfterIncompleteWipe]
  );

  const attachToActiveOperation = useCallback(
    async (op: WipeOperationState) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      cancelRequestedRef.current = op.cancel_requested;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setErrorMessage(null);
      setErrorDetail(null);
      setFailedItems([]);
      setReconnectNotice(null);
      setPhase(op.status === 'CANCELLING' ? 'cancelling' : 'wiping');
      applyOperationState(op);

      try {
        const finalState = await monitorWipeOperation(op, {
          signal: controller.signal,
          onStage: (s) => {
            if (mountedRef.current) setWipeStage(s);
          },
          onOperationUpdate: applyOperationState,
          onReconnecting: (attempt) => {
            if (mountedRef.current) {
              setReconnectNotice(`Connection lost. Reconnecting (${attempt}/3)…`);
            }
          },
        });
        await settleOperation(finalState, controller);
      } catch (err) {
        if (!mountedRef.current || abortControllerRef.current !== controller) return;
        setReconnectNotice(null);
        if (err instanceof WipeAbortedError) {
          setErrorMessage('Wipe stopped. You are still signed in. Retry when ready.');
        } else if (err instanceof WipeTimeoutError) {
          setErrorMessage(err.message);
        } else if (err instanceof WipeOperationError) {
          setErrorMessage(err.message);
          setFailedItems(err.failedItems);
          setCanRetryWithoutPhrase(err.retryable);
        } else {
          setErrorMessage(
            err instanceof Error ? err.message : 'Could not wipe data. Please try again.'
          );
        }
        setPhase('error');
        refreshAfterIncompleteWipe();
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        inFlightRef.current = false;
      }
    },
    [applyOperationState, refreshAfterIncompleteWipe, settleOperation]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
      if (cancelTimerRef.current !== null) {
        window.clearTimeout(cancelTimerRef.current);
      }
    };
  }, []);

  // Reset refs, focus input on open, and re-attach seamlessly if a wipe is already active
  useEffect(() => {
    if (!isOpen) return;
    intentKeysRef.current = null;
    activeOpIdRef.current = null;
    cancelRequestedRef.current = false;
    inFlightRef.current = false;
    if (cancelTimerRef.current !== null) {
      window.clearTimeout(cancelTimerRef.current);
      cancelTimerRef.current = null;
    }
    inputRef.current?.focus();

    let cancelled = false;
    void getActiveWipeOperation()
      .then((active) => {
        if (cancelled || !active || !mountedRef.current) return;
        void attachToActiveOperation(active);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isOpen, attachToActiveOperation]);

  useEffect(() => {
    if (phase !== 'starting' && phase !== 'wiping' && phase !== 'cancelling' && phase !== 'verifying') {
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [phase]);

  const cancelInFlightWipe = useCallback(async () => {
    if (phase === 'done' || phase === 'verifying') return;
    const opId = activeOpIdRef.current;
    const corrId =
      lastCorrelationId ?? intentKeysRef.current?.correlationId ?? 'wipe_cancel';

    if (!opId) {
      // Still starting before server returned operation_id: abort local start request
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setPhase('error');
      setErrorMessage('Wipe cancelled before it started. You are still signed in.');
      return;
    }

    if (cancelRequestedRef.current) {
      // Second cancel click lets the user close the modal safely while keeping session
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setPhase('error');
      setErrorMessage(
        'Cancellation was sent. You can close this dialog or retry after checking your vault.'
      );
      refreshAfterIncompleteWipe();
      return;
    }

    cancelRequestedRef.current = true;
    setPhase('cancelling');
    setStatusMessage('Stopping wipe…');

    try {
      const state = await cancelWipeOperation(opId, corrId);
      if (!mountedRef.current) return;
      applyOperationState(state);
      if (
        state.status === 'CANCELLED' ||
        state.status === 'FAILED' ||
        state.status === 'TIMED_OUT' ||
        state.status === 'PARTIAL'
      ) {
        if (abortControllerRef.current) {
          await settleOperation(state, abortControllerRef.current);
        }
        return;
      }

      // Bounded safety timer so cancelling can never spin forever
      if (cancelTimerRef.current !== null) {
        window.clearTimeout(cancelTimerRef.current);
      }
      cancelTimerRef.current = window.setTimeout(() => {
        cancelTimerRef.current = null;
        if (!mountedRef.current || !inFlightRef.current) return;
        if (abortControllerRef.current) {
          abortControllerRef.current.abort();
          abortControllerRef.current = null;
        }
        inFlightRef.current = false;
        setPhase('error');
        setCanRetryWithoutPhrase(true);
        setErrorMessage(
          'Stop requested, but the server is still finishing cleanup. You are still signed in. Close this dialog or retry shortly.'
        );
        refreshAfterIncompleteWipe();
      }, WIPE_CANCEL_SETTLE_TIMEOUT_MS);
    } catch {
      if (!mountedRef.current) return;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setPhase('error');
      setCanRetryWithoutPhrase(true);
      setErrorMessage(
        'Could not reach the server to confirm stop. You are still signed in. Check your vault before retrying.'
      );
      refreshAfterIncompleteWipe();
    }
  }, [
    applyOperationState,
    lastCorrelationId,
    phase,
    refreshAfterIncompleteWipe,
    settleOperation,
  ]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (phase === 'starting' || phase === 'wiping' || phase === 'cancelling') {
          void cancelInFlightWipe();
          return;
        }
        if (canCloseNow) {
          onClose(true);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [cancelInFlightWipe, canCloseNow, isOpen, onClose, phase]);

  if (!shouldRender) return null;

  const vaultCount = vaultDocuments.length;
  const packCount = workpackSheets.length;

  const executeWipe = async (isRetry = false) => {
    if (inFlightRef.current || isBusy) return;

    if (!isRetry && !isPhraseValid) {
      setErrorMessage('Type WIPE to confirm.');
      setShakeCount((c) => c + 1);
      inputRef.current?.focus();
      return;
    }

    inFlightRef.current = true;
    cancelRequestedRef.current = false;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Reuse idempotency + correlation key when retrying a start that never got an operation_id
    const prevOpId = activeOpIdRef.current ?? lastOperationId;
    if (!intentKeysRef.current || (isRetry && prevOpId)) {
      const next = createWipeIntentKeys();
      intentKeysRef.current = {
        idempotencyKey: next.idempotencyKey,
        correlationId:
          isRetry && lastCorrelationId ? lastCorrelationId : next.correlationId,
      };
    }
    const { idempotencyKey, correlationId } = intentKeysRef.current;

    setLastCorrelationId(correlationId);
    setErrorMessage(null);
    setErrorDetail(null);
    setFailedItems([]);
    setReconnectNotice(null);
    setElapsedSeconds(0);
    setProgressPercent(0);
    setWipeStage('queued');
    setStatusMessage(isRetry ? 'Retrying wipe…' : 'Starting wipe…');
    setPhase('starting');

    abortActivePipeline();

    try {
      const startedState =
        isRetry && prevOpId
          ? await retryWipeOperation(prevOpId, {
              idempotencyKey,
              correlationId,
              signal: controller.signal,
            })
          : await startWipeOperation(phrase.trim() || REQUIRED_PHRASE, {
              idempotencyKey,
              correlationId,
              signal: controller.signal,
            });

      if (!mountedRef.current || abortControllerRef.current !== controller) return;
      applyOperationState(startedState);
      setPhase(startedState.status === 'CANCELLING' ? 'cancelling' : 'wiping');

      const finalState = await monitorWipeOperation(startedState, {
        signal: controller.signal,
        onStage: (s) => {
          if (mountedRef.current) setWipeStage(s);
        },
        onOperationUpdate: applyOperationState,
        onReconnecting: (attempt) => {
          if (mountedRef.current) {
            setReconnectNotice(`Connection lost. Reconnecting (${attempt}/3)…`);
          }
        },
      });

      await settleOperation(finalState, controller);
    } catch (err) {
      if (!mountedRef.current || abortControllerRef.current !== controller) return;
      setReconnectNotice(null);
      if (err instanceof WipeAbortedError) {
        setErrorMessage(err.message);
        setCanRetryWithoutPhrase(Boolean(activeOpIdRef.current));
      } else if (err instanceof WipeTimeoutError) {
        setErrorMessage(err.message);
        setCanRetryWithoutPhrase(true);
      } else if (err instanceof WipeOperationError) {
        setErrorMessage(err.message);
        setFailedItems(err.failedItems);
        setCanRetryWithoutPhrase(err.retryable);
        if (err.operationId) {
          activeOpIdRef.current = err.operationId;
          setLastOperationId(err.operationId);
        }
      } else {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Could not wipe data. You are still signed in. Please retry.'
        );
        setCanRetryWithoutPhrase(Boolean(activeOpIdRef.current));
      }
      setPhase('error');
      setShakeCount((c) => c + 1);
      refreshAfterIncompleteWipe();
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (cancelTimerRef.current !== null) {
        window.clearTimeout(cancelTimerRef.current);
        cancelTimerRef.current = null;
      }
      inFlightRef.current = false;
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

  const activeStageLabel = reconnectNotice
    ? reconnectNotice
    : elapsedSeconds >= 2
      ? `${statusMessage} (${elapsedSeconds}s)`
      : statusMessage;

  const isDeterminate =
    typeof progressPercent === 'number' &&
    progressPercent > 0 &&
    (phase === 'wiping' || phase === 'verifying' || phase === 'done');

  const refId = lastCorrelationId || lastOperationId;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)' }}
      onClick={() => {
        if (canCloseNow) onClose(true);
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
              if (phase === 'starting' || phase === 'wiping' || phase === 'cancelling') {
                void cancelInFlightWipe();
                return;
              }
              if (canCloseNow) {
                onClose(true);
              }
            }}
            disabled={phase === 'done' || phase === 'verifying'}
            className="ui-modal-close"
            title={
              phase === 'wiping' || phase === 'starting'
                ? 'Stop wipe (Esc)'
                : phase === 'cancelling'
                  ? 'Close dialog'
                  : 'Close (Esc)'
            }
            aria-label={
              phase === 'wiping' || phase === 'starting'
                ? 'Cancel wipe'
                : 'Close dialog'
            }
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
                      if (errorDetail) setErrorDetail(null);
                      if (failedItems.length > 0) setFailedItems([]);
                      if (phase === 'error') {
                        setPhase('idle');
                        setCanRetryWithoutPhrase(false);
                      }
                    }}
                    placeholder={REQUIRED_PHRASE}
                    disabled={isBusy}
                    aria-invalid={errorMessage ? true : undefined}
                    aria-describedby={errorMessage ? errorId : undefined}
                    className={`wipe-modal-input${shakeCount > 0 && errorMessage ? ' motion-shake' : ''}`}
                  />
                  {errorMessage && (
                    <div id={errorId} className="wipe-modal-error-block">
                      <div role="alert" className="wipe-modal-error">
                        <AlertCircle size={13} aria-hidden="true" />
                        <span>{errorMessage}</span>
                      </div>
                      {errorDetail && (
                        <div className="wipe-modal-error-meta">{errorDetail}</div>
                      )}
                      {failedItems.length > 0 && (
                        <ul className="wipe-modal-failed-list">
                          {failedItems.slice(0, 4).map((fi, idx) => (
                            <li key={`${fi.item}-${idx}`}>
                              {fi.item} ({fi.reason.toLowerCase().replaceAll('_', ' ')})
                            </li>
                          ))}
                          {failedItems.length > 4 && (
                            <li>+{failedItems.length - 4} more</li>
                          )}
                        </ul>
                      )}
                      {refId && (
                        <div className="wipe-modal-ref">Ref: {refId}</div>
                      )}
                    </div>
                  )}
                </div>

                {(phase === 'starting' ||
                  phase === 'wiping' ||
                  phase === 'cancelling' ||
                  phase === 'verifying') && (
                  <div className="wipe-progress-block" role="status" aria-live="polite">
                    <div
                      className="wipe-progress-track"
                      role="progressbar"
                      aria-label={STAGE_LABEL[wipeStage]}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={isDeterminate ? progressPercent : undefined}
                    >
                      <div
                        className={
                          isDeterminate
                            ? 'wipe-progress-bar wipe-progress-bar--determinate'
                            : 'wipe-progress-bar'
                        }
                        style={
                          isDeterminate
                            ? { transform: `scaleX(${Math.max(0.05, Math.min(1, progressPercent / 100))})` }
                            : undefined
                        }
                      />
                    </div>
                    <span className="wipe-progress-label">{activeStageLabel}</span>
                    {refId && (
                      <span className="wipe-modal-ref">Ref: {refId}</span>
                    )}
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
                  if (phase === 'starting' || phase === 'wiping' || phase === 'cancelling') {
                    void cancelInFlightWipe();
                    return;
                  }
                  if (canCloseNow) {
                    onClose(true);
                  }
                }}
                disabled={phase === 'verifying'}
                className="btn-ghost wipe-modal-btn"
              >
                {phase === 'error'
                  ? 'Close'
                  : phase === 'cancelling'
                    ? 'Close'
                    : 'Cancel'}
              </button>
              {phase === 'error' && (isPhraseValid || canRetryWithoutPhrase) ? (
                <button
                  type="button"
                  onClick={() => {
                    void executeWipe(true);
                  }}
                  className="btn-primary wipe-modal-submit"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Retry wipe</span>
                </button>
              ) : (
                <HoldToConfirmButton
                  onConfirm={() => {
                    void executeWipe(false);
                  }}
                  disabled={!isPhraseValid || isBusy}
                  holdMs={900}
                  ariaBusy={isBusy}
                  ariaLabel="Hold to wipe all session data"
                  title={isPhraseValid ? 'Hold to confirm wipe' : 'Type WIPE first'}
                  className="btn-primary wipe-modal-submit"
                  overlay={
                    <ButtonProgressFill
                      active={
                        phase === 'starting' ||
                        phase === 'wiping' ||
                        phase === 'cancelling' ||
                        phase === 'verifying'
                      }
                    />
                  }
                >
                  {phase === 'cancelling' ? (
                    <>
                      <GooeyOrbitLoader size="xs" />
                      <span>Stopping…</span>
                    </>
                  ) : phase === 'verifying' ? (
                    <>
                      <GooeyOrbitLoader size="xs" />
                      <span>Verifying…</span>
                    </>
                  ) : phase === 'starting' || phase === 'wiping' ? (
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
