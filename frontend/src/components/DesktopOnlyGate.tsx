'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, LogOut, Monitor } from 'lucide-react';
import { logoutWorkstation } from '../lib/api';

const MOBILE_MEDIA_QUERY = '(max-width: 1023px)';

interface DesktopOnlyGateProps {
  children: React.ReactNode;
}

export function DesktopOnlyGate({ children }: DesktopOnlyGateProps) {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);

    const updateMatch = () => {
      setIsMobile(mediaQuery.matches);
    };

    updateMatch();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', updateMatch);
      return () => mediaQuery.removeEventListener('change', updateMatch);
    }

    mediaQuery.addListener(updateMatch);
    return () => mediaQuery.removeListener(updateMatch);
  }, []);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
      setCopied(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await logoutWorkstation();
  };

  if (isMobile === false) {
    return <>{children}</>;
  }

  return (
    <div
      className={
        isMobile === null
          ? 'desktop-only-screen desktop-only-screen-ssr'
          : 'desktop-only-screen'
      }
      role="region"
      aria-label="Desktop browser required"
    >
      <div className="desktop-only-card">
        <div className="desktop-only-brand">
          <div className="desktop-only-logo" aria-hidden="true">
            P
          </div>
          <span className="desktop-only-brand-name">PDFpack</span>
        </div>

        <div className="desktop-only-icon-wrap" aria-hidden="true">
          <Monitor size={24} strokeWidth={1.75} />
        </div>

        <h1 className="desktop-only-title">Open PDFpack on a desktop</h1>
        <p className="desktop-only-text">
          This app is built for desktop screens and can&apos;t be used on mobile.
          Open it on a laptop or desktop browser to text search onPDFs and build work packs.
        </p>
        <p className="desktop-only-hint">
          If you&apos;re on a computer, widen your browser window to continue.
        </p>

        <div className="desktop-only-actions">
          <button
            type="button"
            className={`btn-primary desktop-only-btn${copied ? ' motion-pop-check' : ''}`}
            onClick={handleCopyLink}
          >
            {copied ? (
              <>
                <Check size={15} aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={15} aria-hidden="true" />
                <span>Copy link</span>
              </>
            )}
          </button>

          <button
            type="button"
            className="btn-ghost desktop-only-btn btn-danger-icon"
            onClick={handleSignOut}
            disabled={signingOut}
          >
            <LogOut size={15} aria-hidden="true" />
            <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
