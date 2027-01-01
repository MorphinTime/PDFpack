'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import packageJson from '../../package.json';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { SpringWidth } from './SpringWidth';
import {
  buildVerificationSummary,
  getTrustSummary,
} from '../lib/trustStatus';
import {
  AlertTriangle,
  Check,
  CloudOff,
  Copy,
  Download,
  HardDrive,
  Lock,
  Monitor,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import styles from './DataPrivacyModal.module.css';

export const DataPrivacyModal: React.FC = () => {
  const {
    dataPrivacyModalOpen,
    setDataPrivacyModal,
    vaultStats,
    refreshVaultStats,
  } = useWorkstationStore(
    useShallow((s) => ({
      dataPrivacyModalOpen: s.dataPrivacyModalOpen,
      setDataPrivacyModal: s.setDataPrivacyModal,
      vaultStats: s.vaultStats,
      refreshVaultStats: s.refreshVaultStats,
    }))
  );

  const { shouldRender, isExiting } = useModalPresence(dataPrivacyModalOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(dataPrivacyModalOpen, dialogRef);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const airgapMode = vaultStats ? vaultStats.airgap_mode : null;

  const summary = useMemo(
    () => getTrustSummary({ hostname, airgapMode }),
    [hostname, airgapMode]
  );

  useEffect(() => {
    if (dataPrivacyModalOpen && vaultStats === null) {
      refreshVaultStats();
    }
  }, [dataPrivacyModalOpen, vaultStats, refreshVaultStats]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dataPrivacyModalOpen) {
        setDataPrivacyModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dataPrivacyModalOpen, setDataPrivacyModal]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyVerification = () => {
    const text = buildVerificationSummary({
      version: packageJson.version,
      origin: origin || 'Unknown',
      hostname,
      airgapMode,
    });
    navigator.clipboard.writeText(text);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  if (!shouldRender) return null;

  const isWarning = summary.tone === 'warning';
  const isSuccess = summary.tone === 'success';
  const StatusIcon = isWarning ? AlertTriangle : ShieldCheck;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setDataPrivacyModal(false);
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="data-privacy-modal-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''} ${styles.dialog}`}
      >
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerIdentity}>
            <div
              className={`${styles.headerBadge}${
                isSuccess
                  ? ` ${styles.headerBadgeSuccess}`
                  : isWarning
                    ? ` ${styles.headerBadgeWarning}`
                    : ''
              }`}
              aria-hidden="true"
            >
              <StatusIcon size={18} strokeWidth={1.75} />
            </div>
            <div>
              <h3 id="data-privacy-modal-title" className={styles.title}>
                Data &amp; privacy
              </h3>
              <p className={styles.subtitle}>
                Where PDFpack stores and processes your files
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDataPrivacyModal(false)}
            className="ui-modal-close"
            title="Close (Esc)"
            aria-label="Close Data and privacy dialog"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className={styles.body}>
          {/* Live boundary summary */}
          <div className={styles.summaryCard}>
            <div className={styles.summaryHead}>
              <h4 className={styles.summaryTitle}>{summary.heading}</h4>
              <span
                className={`${styles.statusPill}${
                  isSuccess
                    ? ` ${styles.statusPillSuccess}`
                    : isWarning
                      ? ` ${styles.statusPillWarning}`
                      : ''
                }`}
              >
                <StatusIcon size={12} strokeWidth={1.75} aria-hidden="true" />
                <span>{summary.shortLabel}</span>
              </span>
            </div>
            <p className={styles.summaryCopy}>{summary.description}</p>
            {summary.caveat && (
              <div className={styles.caveat} role="note">
                <AlertTriangle size={14} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                <span>{summary.caveat}</span>
              </div>
            )}
          </div>

          {/* Live runtime details */}
          <div className={styles.metaGrid}>
            <div className={styles.metaCard}>
              <span className={styles.metaLabel}>Server address</span>
              <span className={`${styles.metaValue} ${styles.metaValueMono}`}>
                {origin || 'Unavailable'}
              </span>
            </div>
            <div className={styles.metaCard}>
              <span className={styles.metaLabel}>Host scope</span>
              <span className={styles.metaValue}>{summary.scopeLabel}</span>
            </div>
            <div className={styles.metaCard}>
              <span className={styles.metaLabel}>Air-gap mode</span>
              <span className={styles.metaValue}>{summary.airgapLabel}</span>
            </div>
            <div className={styles.metaCard}>
              <span className={styles.metaLabel}>Browser policy</span>
              <span className={`${styles.metaValue} ${styles.metaValueMono}`}>
                connect-src &apos;self&apos;
              </span>
            </div>
          </div>

          {/* Drafting-table data flow */}
          <div className={styles.sectionCard}>
            <h4 className={styles.sectionTitle}>Where your PDF goes</h4>
            <div className={styles.flowBoundary}>
              <span className={styles.flowBoundaryLabel}>
                <Lock size={12} strokeWidth={1.75} aria-hidden="true" />
                Your PDFpack system ({summary.scopeLabel})
              </span>
              <div className={styles.flowSteps}>
                <div className={styles.flowNode}>
                  <span className={styles.flowNodeIcon} aria-hidden="true">
                    <Monitor size={16} strokeWidth={1.5} />
                  </span>
                  <span className={styles.flowNodeTitle}>1. Browser</span>
                  <span className={styles.flowNodeHint}>Select or drop PDF</span>
                </div>
                <div className={styles.flowNode}>
                  <span className={styles.flowNodeIcon} aria-hidden="true">
                    <Server size={16} strokeWidth={1.5} />
                  </span>
                  <span className={styles.flowNodeTitle}>2. API</span>
                  <span className={styles.flowNodeHint}>This server only</span>
                </div>
                <div className={styles.flowNode}>
                  <span className={styles.flowNodeIcon} aria-hidden="true">
                    <HardDrive size={16} strokeWidth={1.5} />
                  </span>
                  <span className={styles.flowNodeTitle}>3. Vault</span>
                  <span className={styles.flowNodeHint}>Local OCR &amp; SHA-256</span>
                </div>
                <div className={styles.flowNode}>
                  <span className={styles.flowNodeIcon} aria-hidden="true">
                    <Download size={16} strokeWidth={1.5} />
                  </span>
                  <span className={styles.flowNodeTitle}>4. Export</span>
                  <span className={styles.flowNodeHint}>Download WorkPack</span>
                </div>
              </div>
            </div>
            <div className={styles.flowOutsideNote}>
              <CloudOff size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>No external cloud, third-party OCR, CDN fonts, or analytics scripts</span>
            </div>
          </div>

          {/* Self-verification steps */}
          <div className={styles.sectionCard}>
            <h4 className={styles.sectionTitle}>Check it yourself</h4>
            <ol className={styles.checkList}>
              <li>
                Open browser DevTools &rarr; Network tab, upload a PDF, and confirm every request goes only to{' '}
                <code className={styles.inlineCode}>{origin || 'this server'}</code>.
              </li>
              <li>
                On a local install, turn off internet access and confirm viewing and search still work.
              </li>
              <li>
                Admins can verify <code className={styles.inlineCode}>internal: true</code> on{' '}
                <code className={styles.inlineCode}>pdfpack_worker_net</code> in{' '}
                <code className={styles.inlineCode}>docker-compose.yml</code> and{' '}
                <code className={styles.inlineCode}>AIRGAP_STRICT_MODE=true</code> in <code className={styles.inlineCode}>.env</code>.
              </li>
            </ol>
          </div>
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <SpringWidth>
            <button
              type="button"
              onClick={handleCopyVerification}
              className={`btn-ghost ${styles.copyBtn}${copied ? ` ${styles.copyBtnCopied}` : ''}`}
              title="Copy verification summary to clipboard"
            >
              {copied ? (
                <Check
                  key="check"
                  size={16}
                  color="var(--success-text)"
                  className="motion-pop-check"
                  aria-hidden="true"
                />
              ) : (
                <Copy key="copy" size={16} aria-hidden="true" />
              )}
              <span key={copied ? 'copied-lbl' : 'copy-lbl'} className="motion-chip-swap">
                {copied ? 'Copied summary' : 'Copy verification info'}
              </span>
            </button>
          </SpringWidth>

          <div className={styles.footerRight}>
            <span className={styles.versionText}>PDFpack v{packageJson.version}</span>
            <button
              type="button"
              onClick={() => setDataPrivacyModal(false)}
              className={`btn-primary ${styles.closeBtn}`}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
