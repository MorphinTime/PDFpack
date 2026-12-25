'use client';

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import Image from 'next/image';
import {
  KeyRound,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { loginWithPassword } from '../../lib/api';
import packageJson from '../../../package.json';
import { BrandMark } from './BrandMark';
import { DraftingHeroOverlay } from './DraftingHeroOverlay';
import {
  WorkflowDock,
  WORKFLOW_STEPS,
  type WorkflowStepId,
} from './WorkflowDock';
import styles from './login.module.css';

const STEP_DURATION_MS = 2800;

function sanitizeReturnUrl(from: string | null): string {
  if (!from) return '/';
  if (!/^\/(?![/\\])/.test(from)) return '/';
  if (from.includes('\\') || /[\x00-\x1f\x7f]/.test(from)) return '/';
  if (from.startsWith('/login')) return '/';
  return from;
}

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shakeCount, setShakeCount] = useState(0);
  const [curtainState, setCurtainState] = useState<'idle' | 'open' | 'closing' | 'peek'>('idle');
  const [activeStep, setActiveStep] = useState<WorkflowStepId>('markup');
  const [cycleKey, setCycleKey] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const [isDockHovered, setIsDockHovered] = useState(false);
  const curtainTimerRef = useRef<number | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const visualPaneRef = useRef<HTMLElement | null>(null);
  const authPaneRef = useRef<HTMLElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  // Play reverse curtain-close animation when arriving from Lock / logout
  // Apply classes directly in useLayoutEffect so it runs pre-paint with no cascading setState.
  useLayoutEffect(() => {
    try {
      const shouldClose = window.sessionStorage.getItem('pdfpack_curtain_close') === '1';
      if (!shouldClose) return;
      window.sessionStorage.removeItem('pdfpack_curtain_close');

      const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (prefersReducedMotion) return;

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

  // Auto-advance the 4-step workflow showcase like a crisp vector looping GIF
  const isShowcasePlaying = isAutoPlaying && !isDockHovered && curtainState === 'idle';
  useEffect(() => {
    if (!isShowcasePlaying) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const timer = window.setTimeout(() => {
      setActiveStep((prev) => {
        const idx = WORKFLOW_STEPS.findIndex((s) => s.id === prev);
        return WORKFLOW_STEPS[(idx + 1) % WORKFLOW_STEPS.length].id;
      });
      setCycleKey((k) => k + 1);
    }, STEP_DURATION_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeStep, isShowcasePlaying]);

  const handleSelectStep = (step: WorkflowStepId) => {
    setActiveStep(step);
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

  // Move focus to the error banner once after a failed submit (WCAG error summary pattern)
  useEffect(() => {
    if (error && shakeCount > 0) {
      errorBannerRef.current?.focus();
    }
  }, [error, shakeCount]);

  const handlePasswordKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPassword(e.target.value);
    if (error) setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || loading) return;

    setLoading(true);
    setError(null);

    try {
      await loginWithPassword(password.trim(), rememberMe);
      const params = new URLSearchParams(window.location.search);
      const returnUrl = sanitizeReturnUrl(params.get('from'));
      setCurtainState('open');
      // Wait for curtain split animation before navigating into workspace
      const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const delayMs = prefersReducedMotion ? 0 : 620;
      curtainTimerRef.current = window.setTimeout(() => {
        window.location.href = returnUrl;
      }, delayMs);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Wrong password. Please try again.';
      setError(message || 'Wrong password. Please try again.');
      setShakeCount((c) => c + 1);
      setLoading(false);
      // Replay peek-and-bounce-shut curtain animation even on repeated wrong attempts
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
    }
  };

  const isPasswordEmpty = !password.trim();
  const isMaskedWithValue = !showPassword && password.length > 0;
  const describedByIds = [
    error ? 'login-error' : null,
    capsLockOn ? 'capslock-hint' : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={styles.shell}>
      {/* Center Backdrop Revealed Behind Split Curtains */}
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

      {/* Left Zone: Precision Drafting Table Hero Photo + Workflow Dock */}
      <section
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
        <Image
          src="/login-hero.jpg"
          alt=""
          fill
          priority
          unoptimized
          aria-hidden="true"
          sizes="(max-width: 900px) 100vw, 60vw"
          className={styles.heroImage}
        />
        <div className={styles.heroGrain} aria-hidden="true" />
        <div className={styles.visualScrim} aria-hidden="true" />

        <DraftingHeroOverlay activeStep={activeStep} cycleKey={cycleKey} />

        {/* Light-theme bottom workflow strip matching PDFpack design system */}
        <WorkflowDock
          activeStep={activeStep}
          isPlaying={isShowcasePlaying}
          stepDurationMs={STEP_DURATION_MS}
          cycleKey={cycleKey}
          onSelectStep={handleSelectStep}
          onTogglePlay={handleTogglePlay}
          onHoverChange={setIsDockHovered}
        />
      </section>

      {/* Right Zone: Vellum Sign-in Sheet with Ruler Seam */}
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
        aria-label="Sign in"
      >
        {/* Vertical steel-ruler tick strip echoing the straightedge in the photo */}
        <div className={styles.rulerSeam} aria-hidden="true" />

        <div className={`${styles.brandRow} ${styles.stagger1}`}>
          <BrandMark size={32} className={styles.logoMarkShadow} />
          <div className={styles.brandTextGroup}>
            <span className={styles.brandName}>PDFpack</span>
          </div>
        </div>

        <div className={styles.authInner}>
          {/* Subtle architectural registration marks framing the sign-in form */}
          <span className={`${styles.formTick} ${styles.formTickTL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickTR}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBR}`} aria-hidden="true" />

          <div className={`${styles.authHeader} ${styles.stagger2}`}>
            <h2 className={styles.authTitle}>Sign in</h2>
            <p className={styles.authSubtitle}>
              Enter the password to open your workspace
            </p>
          </div>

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
              <span>{error}</span>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className={`${styles.form} ${styles.stagger3}`}
            aria-busy={loading}
          >
            <div className={styles.fieldGroup}>
              <label htmlFor="passkey-input" className={styles.label}>
                Password
              </label>
              <div
                className={[
                  styles.inputWrap,
                  error ? styles.inputWrapError : '',
                  error && shakeCount > 0 ? 'motion-shake' : '',
                  loading ? styles.inputWrapDisabled : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className={styles.inputIcon} aria-hidden="true">
                  <KeyRound size={16} strokeWidth={1.5} />
                </div>
                <input
                  id="passkey-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoFocus
                  required
                  value={password}
                  disabled={loading}
                  aria-invalid={Boolean(error)}
                  aria-describedby={describedByIds || undefined}
                  onChange={handlePasswordChange}
                  onKeyDown={handlePasswordKeyEvent}
                  onKeyUp={handlePasswordKeyEvent}
                  onBlur={() => setCapsLockOn(false)}
                  placeholder="Enter password"
                  className={[
                    styles.input,
                    isMaskedWithValue ? styles.inputMasked : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className={styles.toggleBtn}
                >
                  {showPassword ? (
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

            <div className={styles.rememberRow}>
              <label htmlFor="remember-me" className={styles.rememberLabel}>
                <input
                  id="remember-me"
                  type="checkbox"
                  checked={rememberMe}
                  disabled={loading}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className={styles.checkbox}
                />
                <span>Keep me signed in (7 days)</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loading || isPasswordEmpty}
              className={styles.submitBtn}
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="spin-slow" aria-hidden="true" />
                  <span>Signing in</span>
                </>
              ) : (
                <>
                  <span>Open PDFpack</span>
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </>
              )}
            </button>
          </form>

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
