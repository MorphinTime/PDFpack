'use client';

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  KeyRound,
  Mail,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  ShieldCheck,
  Fingerprint,
  MessageCircle,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { PaperPlaneLoader } from '../../components/ui/CreativeLoaders';
import { ButtonProgressFill, MagneticButton } from '../../components/ui/InteractiveEffects';
import {
  fetchAuthBootstrap,
  isPasskeySupported,
  loginWithPasskey,
  loginWithPin,
  registerUser,
  setupInitialAdmin,
  type ApiAuthError,
} from '../../lib/apiAuth';
import { prefersReducedMotion } from '../../lib/motion';
import packageJson from '../../../package.json';
import { BrandMark } from './BrandMark';
import { WorkstationTheatre } from './WorkstationTheatre';
import { Checkbox } from '../../components/ui/Checkbox';
import styles from './login.module.css';

type AuthMode = 'loading' | 'setup' | 'signin' | 'register' | 'pending';

function sanitizeReturnUrl(from: string | null): string {
  if (!from) return '/';
  if (!/^\/(?![/\\])/.test(from)) return '/';
  if (from.includes('\\') || /[\x00-\x1f\x7f]/.test(from)) return '/';
  if (from.startsWith('/login')) return '/';
  return from;
}

export default function LoginPage() {
  const [mode, setMode] = useState<AuthMode>('loading');
  const [requireApproval, setRequireApproval] = useState(true);
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNotifyUrl, setPendingNotifyUrl] = useState<string | null>(null);
  const [pendingSummary, setPendingSummary] = useState<{ name: string; email: string } | null>(null);
  const [shakeCount, setShakeCount] = useState(0);
  const [curtainState, setCurtainState] = useState<'idle' | 'open' | 'closing' | 'peek'>('idle');

  const curtainTimerRef = useRef<number | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const visualPaneRef = useRef<HTMLDivElement | null>(null);
  const authPaneRef = useRef<HTMLElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchAuthBootstrap()
      .then((state) => {
        if (!active) return;
        setPasskeyAvailable(isPasskeySupported());
        setRequireApproval(state.requireApproval);
        setMode(state.needsSetup ? 'setup' : 'signin');
      })
      .catch(() => {
        if (!active) return;
        setPasskeyAvailable(isPasskeySupported());
        setMode('signin');
        setError('Could not check server status. You can still try signing in.');
      });
    return () => {
      active = false;
    };
  }, []);

  useLayoutEffect(() => {
    try {
      const shouldClose = window.sessionStorage.getItem('pdfpack_curtain_close') === '1';
      if (!shouldClose) return;
      window.sessionStorage.removeItem('pdfpack_curtain_close');

      if (prefersReducedMotion()) return;

      const backdrop = backdropRef.current;
      const visualPane = visualPaneRef.current;
      const authPane = authPaneRef.current;
      backdrop?.classList.add(styles.revealBackdropClosing);
      visualPane?.classList.add(styles.curtainCloseLeft);
      authPane?.classList.add(styles.curtainCloseRight);

      curtainTimerRef.current = window.setTimeout(() => {
        backdrop?.classList.remove(styles.revealBackdropClosing);
        visualPane?.classList.remove(styles.curtainCloseLeft);
        authPane?.classList.remove(styles.curtainCloseRight);
        curtainTimerRef.current = null;
      }, 800);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  useEffect(() => {
    return () => {
      if (curtainTimerRef.current !== null) {
        window.clearTimeout(curtainTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (error && shakeCount > 0) {
      errorBannerRef.current?.focus();
    }
  }, [error, shakeCount]);

  const openWorkspaceWithCurtain = () => {
    const params = new URLSearchParams(window.location.search);
    const returnUrl = sanitizeReturnUrl(params.get('from'));
    setCurtainState('open');
    const delayMs = prefersReducedMotion() ? 0 : 620;
    curtainTimerRef.current = window.setTimeout(() => {
      window.location.href = returnUrl;
    }, delayMs);
  };

  const triggerErrorFeedback = (message: string, notifyUrl?: string | null) => {
    setError(message);
    setPendingNotifyUrl(notifyUrl || null);
    setShakeCount((c) => c + 1);
    setLoading(false);
    setPasskeyLoading(false);
    if (curtainTimerRef.current !== null) {
      window.clearTimeout(curtainTimerRef.current);
    }
    setCurtainState('idle');
    window.requestAnimationFrame(() => {
      setCurtainState('peek');
      curtainTimerRef.current = window.setTimeout(() => {
        setCurtainState('idle');
        curtainTimerRef.current = null;
      }, 620);
    });
  };

  const switchMode = (next: AuthMode) => {
    setError(null);
    setPendingNotifyUrl(null);
    setMode(next);
  };

  const handlePinKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || passkeyLoading || mode === 'loading' || mode === 'pending') return;

    const cleanEmail = email.trim().toLowerCase();
    const cleanPin = pin.trim();
    const cleanName = name.trim();

    if (mode === 'setup') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).');
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.');
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        triggerErrorFeedback('PINs do not match.');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        await setupInitialAdmin({
          name: cleanName,
          email: cleanEmail,
          pin: cleanPin,
          rememberMe,
        });
        openWorkspaceWithCurtain();
      } catch (err: unknown) {
        const authErr = err as ApiAuthError;
        if (authErr.code === 'SETUP_CLOSED') {
          switchMode('signin');
          setError('Setup is already complete. Sign in with your account.');
          setLoading(false);
          return;
        }
        triggerErrorFeedback(authErr.message || 'Could not create admin account.');
      }
      return;
    }

    if (mode === 'register') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).');
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await registerUser({
          name: cleanName,
          email: cleanEmail,
          pin: cleanPin,
          rememberMe,
        });
        if (res.autoApproved) {
          openWorkspaceWithCurtain();
          return;
        }
        setPendingSummary({ name: res.user.name, email: res.user.email });
        setPendingNotifyUrl(res.notifyUrl || null);
        setLoading(false);
        setMode('pending');
      } catch (err: unknown) {
        const authErr = err as ApiAuthError;
        triggerErrorFeedback(authErr.message || 'Could not submit registration.');
      }
      return;
    }

    // Sign-in mode
    if (!cleanEmail || !cleanPin) return;
    setLoading(true);
    setError(null);
    setPendingNotifyUrl(null);
    try {
      await loginWithPin({
        email: cleanEmail,
        pin: cleanPin,
        rememberMe,
      });
      openWorkspaceWithCurtain();
    } catch (err: unknown) {
      const authErr = err as ApiAuthError;
      triggerErrorFeedback(
        authErr.message || 'Invalid email or PIN.',
        authErr.code === 'ACCOUNT_PENDING' ? authErr.notifyUrl : null
      );
    }
  };

  const handlePasskeySignIn = async () => {
    if (loading || passkeyLoading) return;
    setPasskeyLoading(true);
    setError(null);
    setPendingNotifyUrl(null);
    try {
      await loginWithPasskey(email.trim() || undefined, rememberMe);
      openWorkspaceWithCurtain();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Passkey sign-in failed. Use your PIN instead.';
      triggerErrorFeedback(msg);
    }
  };

  const busy = loading || passkeyLoading;
  const isMaskedWithValue = !showPin && pin.length > 0;
  const describedByIds = [error ? 'login-error' : null, capsLockOn ? 'capslock-hint' : null]
    .filter(Boolean)
    .join(' ');

  const headerTitle =
    mode === 'setup'
      ? 'Set up admin account'
      : mode === 'register'
        ? requireApproval
          ? 'Request access'
          : 'Create account'
        : mode === 'pending'
          ? 'Waiting for approval'
          : 'Sign in';

  const headerSubtitle =
    mode === 'setup'
      ? 'Create the first admin account to protect PDFpack. Setup closes once this account is created.'
      : mode === 'register'
        ? requireApproval
          ? 'Enter your details. An admin will review and approve your workspace.'
          : 'Create your account to open your own workspace.'
        : mode === 'pending'
          ? 'Your request is saved. You can sign in once an admin approves your account.'
          : 'Sign in with your email and PIN, or use a passkey.';

  return (
    <div className={styles.shell}>
      <div
        ref={backdropRef}
        className={[
          styles.revealBackdrop,
          curtainState === 'open' ? styles.revealBackdropOpen : '',
          curtainState === 'closing' ? styles.revealBackdropClosing : '',
          curtainState === 'peek' ? styles.revealBackdropPeek : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden="true"
      >
        <BrandMark size={48} className={styles.revealMark} />
        <span className={styles.revealText}>Opening workspace</span>
      </div>

      <div
        ref={visualPaneRef}
        className={[
          styles.visualPane,
          curtainState === 'open' ? styles.curtainOpenLeft : '',
          curtainState === 'closing' ? styles.curtainCloseLeft : '',
          curtainState === 'peek' ? styles.curtainPeekLeft : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <WorkstationTheatre pausedByTransition={curtainState !== 'idle'} />
      </div>

      <main
        ref={authPaneRef}
        className={[
          styles.authPane,
          curtainState === 'open' ? styles.curtainOpenRight : '',
          curtainState === 'closing' ? styles.curtainCloseRight : '',
          curtainState === 'peek' ? styles.curtainPeekRight : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={headerTitle}
      >
        <div className={styles.rulerSeam} aria-hidden="true" />

        <div className={`${styles.brandRow} ${styles.stagger1}`}>
          <BrandMark size={32} className={styles.logoMarkShadow} />
          <div className={styles.brandTextGroup}>
            <span className={styles.brandName}>PDFpack</span>
          </div>
        </div>

        <div className={styles.authInner}>
          <span className={`${styles.formTick} ${styles.formTickTL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickTR}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBR}`} aria-hidden="true" />

          {mode === 'loading' ? (
            <div className={styles.loadingBlock} aria-live="polite" aria-busy="true">
              <div className="ui-skeleton" style={{ width: '58%', height: '28px', marginBottom: '12px' }} />
              <div className="ui-skeleton" style={{ width: '88%', height: '16px', marginBottom: '24px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px', marginBottom: '14px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px', marginBottom: '18px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px' }} />
            </div>
          ) : (
            <>
              {(mode === 'signin' || mode === 'register') && (
                <div className={styles.modeTabs} role="tablist" aria-label="Account access">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={`${styles.modeTab} ${mode === 'signin' ? styles.modeTabActive : ''}`}
                    onClick={() => switchMode('signin')}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    className={`${styles.modeTab} ${mode === 'register' ? styles.modeTabActive : ''}`}
                    onClick={() => switchMode('register')}
                  >
                    {requireApproval ? 'Request access' : 'Register'}
                  </button>
                </div>
              )}

              <div className={`${styles.authHeader} ${styles.stagger2}`}>
                <h2 className={styles.authTitle}>{headerTitle}</h2>
                <p className={styles.authSubtitle}>{headerSubtitle}</p>
              </div>

              {mode === 'pending' ? (
                <div className={styles.pendingCard} role="status" aria-live="polite">
                  <div className={styles.pendingIconRow}>
                    <Clock size={18} strokeWidth={1.75} aria-hidden="true" />
                    <span>Pending admin review</span>
                  </div>
                  {pendingSummary && (
                    <div className={styles.pendingMeta}>
                      <div>{pendingSummary.name}</div>
                      <div className={styles.pendingEmail}>{pendingSummary.email}</div>
                    </div>
                  )}
                  {pendingNotifyUrl && (
                    <a
                      href={pendingNotifyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.notifyBtn}
                    >
                      <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" />
                      <span>Notify Admin</span>
                    </a>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryActionBtn}
                    onClick={() => switchMode('signin')}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : (
                <>
                  {error && (
                    <div
                      ref={errorBannerRef}
                      id="login-error"
                      role="alert"
                      tabIndex={-1}
                      aria-live="polite"
                      className={styles.errorBanner}
                    >
                      <AlertCircle
                        size={16}
                        strokeWidth={1.75}
                        className={styles.errorIcon}
                        aria-hidden="true"
                      />
                      <div className={styles.errorContent}>
                        <span>{error}</span>
                        {pendingNotifyUrl && (
                          <a
                            href={pendingNotifyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles.inlineNotifyLink}
                          >
                            <MessageCircle size={14} strokeWidth={1.75} aria-hidden="true" />
                            <span>Notify Admin</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={handleSubmit}
                    className={`${styles.form} ${styles.stagger3}`}
                    aria-busy={busy}
                  >
                    {(mode === 'setup' || mode === 'register') && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="name-input" className={styles.label}>
                          Full name
                        </label>
                        <div className={styles.inputWrap}>
                          <div className={styles.inputIcon} aria-hidden="true">
                            <User size={16} strokeWidth={1.5} />
                          </div>
                          <input
                            id="name-input"
                            type="text"
                            autoComplete="name"
                            required
                            minLength={2}
                            maxLength={100}
                            value={name}
                            disabled={busy}
                            onChange={(e) => {
                              setName(e.target.value);
                              if (error) setError(null);
                            }}
                            placeholder="Your name"
                            className={styles.input}
                          />
                        </div>
                      </div>
                    )}

                    <div className={styles.fieldGroup}>
                      <label htmlFor="email-input" className={styles.label}>
                        Email
                      </label>
                      <div className={styles.inputWrap}>
                        <div className={styles.inputIcon} aria-hidden="true">
                          <Mail size={16} strokeWidth={1.5} />
                        </div>
                        <input
                          id="email-input"
                          type="email"
                          autoComplete="email"
                          autoFocus={mode === 'signin'}
                          required
                          value={email}
                          disabled={busy}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="you@example.com"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label htmlFor="pin-input" className={styles.label}>
                        PIN
                      </label>
                      <div
                        className={[
                          styles.inputWrap,
                          error ? styles.inputWrapError : '',
                          error && shakeCount > 0 ? 'motion-shake' : '',
                          busy ? styles.inputWrapDisabled : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <div className={styles.inputIcon} aria-hidden="true">
                          <KeyRound size={16} strokeWidth={1.5} />
                        </div>
                        <input
                          id="pin-input"
                          type={showPin ? 'text' : 'password'}
                          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                          required
                          minLength={mode === 'signin' ? 1 : 6}
                          maxLength={64}
                          value={pin}
                          disabled={busy}
                          aria-invalid={Boolean(error)}
                          aria-describedby={describedByIds || undefined}
                          onChange={(e) => {
                            setPin(e.target.value);
                            if (error) setError(null);
                          }}
                          onKeyDown={handlePinKeyEvent}
                          onKeyUp={handlePinKeyEvent}
                          onBlur={() => setCapsLockOn(false)}
                          placeholder={mode === 'signin' ? 'Enter PIN' : 'At least 6 characters'}
                          className={[styles.input, isMaskedWithValue ? styles.inputMasked : '']
                            .filter(Boolean)
                            .join(' ')}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowPin((prev) => !prev)}
                          aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                          aria-pressed={showPin}
                          title={showPin ? 'Hide PIN' : 'Show PIN'}
                          className={styles.toggleBtn}
                        >
                          {showPin ? (
                            <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                          ) : (
                            <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
                          )}
                        </button>
                      </div>

                      {capsLockOn && (
                        <div id="capslock-hint" className={styles.capsHint} role="status">
                          Caps Lock is on
                        </div>
                      )}
                    </div>

                    {mode === 'setup' && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="confirm-pin-input" className={styles.label}>
                          Confirm PIN
                        </label>
                        <div className={styles.inputWrap}>
                          <div className={styles.inputIcon} aria-hidden="true">
                            <CheckCircle2 size={16} strokeWidth={1.5} />
                          </div>
                          <input
                            id="confirm-pin-input"
                            type={showPin ? 'text' : 'password'}
                            autoComplete="new-password"
                            required
                            minLength={6}
                            maxLength={64}
                            value={confirmPin}
                            disabled={busy}
                            onChange={(e) => {
                              setConfirmPin(e.target.value);
                              if (error) setError(null);
                            }}
                            placeholder="Repeat PIN"
                            className={styles.input}
                          />
                        </div>
                      </div>
                    )}

                    {(mode === 'signin' || mode === 'setup' || (mode === 'register' && !requireApproval)) && (
                      <div className={styles.rememberRow}>
                        <Checkbox
                          id="remember-me"
                          checked={rememberMe}
                          disabled={busy}
                          onChange={setRememberMe}
                          label="Keep me signed in (7 days)"
                        />
                      </div>
                    )}

                    <MagneticButton
                      type="submit"
                      disabled={busy || !email.trim() || !pin.trim()}
                      className={styles.submitBtn}
                      style={{ position: 'relative', overflow: 'hidden' }}
                    >
                      <ButtonProgressFill active={loading} />
                      {loading ? (
                        <>
                          <PaperPlaneLoader size="sm" ariaLabel="Working" />
                          <span>
                            {mode === 'setup'
                              ? 'Creating admin'
                              : mode === 'register'
                                ? 'Submitting'
                                : 'Signing in'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            {mode === 'setup'
                              ? 'Create admin account'
                              : mode === 'register'
                                ? requireApproval
                                  ? 'Submit request'
                                  : 'Create account'
                                : 'Sign in'}
                          </span>
                          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                        </>
                      )}
                    </MagneticButton>

                    {mode === 'signin' && passkeyAvailable && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handlePasskeySignIn}
                        className={styles.passkeyBtn}
                      >
                        <Fingerprint size={16} strokeWidth={1.75} aria-hidden="true" />
                        <span>{passkeyLoading ? 'Waiting for passkey' : 'Sign in with passkey'}</span>
                      </button>
                    )}
                  </form>
                </>
              )}
            </>
          )}

          <div className={`${styles.securityNote} ${styles.stagger4}`}>
            <ShieldCheck
              size={14}
              strokeWidth={1.5}
              className={styles.securityIcon}
              aria-hidden="true"
            />
            <span>Authorized users only</span>
          </div>
        </div>

        <footer className={`${styles.authFooter} ${styles.stagger4}`}>
          <span>PDFpack local workstation</span>
          <span className={styles.versionText}>v{packageJson.version}</span>
        </footer>
      </main>
    </div>
  );
}
