'use client';

import React, { useState, useEffect, useRef } from 'react';
import packageJson from '../../package.json';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { SpringWidth } from './SpringWidth';
import {
  X,
  ExternalLink,
  Copy,
  Check,
  Award,
} from 'lucide-react';

export const AboutModal: React.FC = () => {
  const { aboutModalOpen, setAboutModal } = useWorkstationStore(
    useShallow((s) => ({
      aboutModalOpen: s.aboutModalOpen,
    setAboutModal: s.setAboutModal,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(aboutModalOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(aboutModalOpen, dialogRef);
  const [copied, setCopied] = useState(false);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && aboutModalOpen) {
        setAboutModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [aboutModalOpen, setAboutModal]);

  const handleCopyDiagnostics = () => {
    const diagnosticInfo = [
      'PDFpack Workstation',
      `Version: ${packageJson.version}`,
      'Author: Janak Rathod',
      'Storage: Local only (no external cloud calls)',
      'Standards: OSHA 1910.119 PSM | ISA-5.1 | ISO 19005-1 | FIPS 180-4',
      'Integrity: SHA-256 checksum verification',
    ].join('\n');

    navigator.clipboard.writeText(diagnosticInfo);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!shouldRender) return null;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setAboutModal(false);
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '560px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 24px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 600,
                fontSize: '16px',
                color: 'var(--on-primary)',
              }}
            >
              P
            </div>
            <div>
              <h3 id="about-modal-title" style={{ fontSize: '16px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
                PDFpack
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Local PDF search and WorkPack builder
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAboutModal(false)}
            className="btn-ghost"
            style={{
              height: '32px',
              width: '32px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            title="Close dialog (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '18px', backgroundColor: 'var(--canvas)' }}>
          {/* Engineering Authority Card */}
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: 'var(--radius-full)',
                    backgroundColor: '#FDF2F2',
                    border: '1px solid rgba(229, 50, 45, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--primary)',
                    fontSize: '13px',
                    fontWeight: 600,
                  }}
                >
                  JR
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--ink)' }}>
                    Janak Rathod
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--muted)' }}>
                    Systems Architect &amp; Full-Stack Developer
                  </div>
                </div>
              </div>
            </div>

            <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: '1.5', margin: 0 }}>
              Built for searching large technical drawings and scanned PDFs locally, checking exact match locations, and exporting selected pages as clean WorkPacks.
            </p>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '4px' }}>
              <a
                href="https://github.com/Rjanak89585"
                target="_blank"
                rel="noreferrer"
                className="btn-ghost"
                style={{
                  height: '28px',
                  padding: '0 10px',
                  fontSize: '11px',
                  textDecoration: 'none',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                }}
              >
                <span>GitHub Profile</span>
                <ExternalLink size={11} style={{ opacity: 0.7 }} />
              </a>
            </div>
          </div>

          {/* Product & Licensing Metadata Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: '10px',
            }}
          >
            <div
              style={{
                padding: '12px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                Data storage
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 500 }}>
                Local session only
              </span>
            </div>

            <div
              style={{
                padding: '12px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                Integrity checks
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 500 }}>
                SHA-256 audit vault
              </span>
            </div>

            <div
              style={{
                padding: '12px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                Coordinate mapping
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 500 }}>
                Affine PDF transform
              </span>
            </div>

            <div
              style={{
                padding: '12px 16px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                Search ranking
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 500 }}>
                Five match tiers
              </span>
            </div>
          </div>

          {/* Standards Supported Banner */}
          <div
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Award size={16} strokeWidth={1.5} color="var(--muted)" />
                <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 500 }}>
                  Enforced industry standards
                </span>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '8px 4px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  textAlign: 'center',
                }}
                title="OSHA 1910.119 Process Safety Management"
              >
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  OSHA 1910
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '8px 4px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  textAlign: 'center',
                }}
                title="ISA-5.1 Instrumentation Symbols & Identification"
              >
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  ISA-5.1
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '8px 4px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  textAlign: 'center',
                }}
                title="ISO 19005-1 Archival PDF/A Standard"
              >
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  ISO 19005-1
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '8px 4px',
                  borderRadius: 'var(--radius-xs)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  textAlign: 'center',
                }}
                title="FIPS 180-4 Cryptographic Hash Standard"
              >
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}>
                  FIPS 180-4
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid var(--neutral-1)',
            backgroundColor: 'var(--surface-alt)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {/* Action: Copy Diagnostic Info (Copy-to-Check Morph + SpringWidth) */}
          <SpringWidth>
            <button
              type="button"
              onClick={handleCopyDiagnostics}
              className="btn-ghost"
              style={{
                height: '32px',
                padding: '0 12px',
                fontSize: '12px',
                borderRadius: 'var(--radius-sm)',
                color: copied ? 'var(--success-text)' : undefined,
                borderColor: copied ? 'var(--success-border)' : undefined,
                backgroundColor: copied ? 'var(--success-surface)' : undefined,
              }}
              title="Copy system and build diagnostics to clipboard"
            >
              {copied ? (
                <Check key="check" size={13} color="var(--success-text)" className="motion-pop-check" />
              ) : (
                <Copy key="copy" size={13} />
              )}
              <span key={copied ? 'copied-lbl' : 'copy-lbl'} className="motion-chip-swap">
                {copied ? 'Copied Diagnostics' : 'Copy System Info'}
              </span>
            </button>
          </SpringWidth>

          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span style={{ fontSize: '12px', color: 'var(--faint)' }}>
              PDFpack v{packageJson.version}
            </span>

            <button
              type="button"
              onClick={() => setAboutModal(false)}
              className="btn-primary"
              style={{
                height: '34px',
                padding: '0 18px',
                fontSize: '13px',
              }}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
