'use client';

import React, { useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  X,
  ShieldCheck,
  CheckCircle2,
  ExternalLink,
  Copy,
  Check,
  Award,
} from 'lucide-react';

export const AboutModal: React.FC = () => {
  const { aboutModalOpen, setAboutModal } = useWorkstationStore();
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
      'Version: 1.0.0 (Production Release)',
      'Build: 2026.10-PROD',
      'Architect: Janak Rathod',
      'Data Governance: 100% Local Air-Gapped (Zero Cloud Ingestion)',
      'Standards: OSHA 1910.119 PSM | ISA-5.1 | ISO 19005-1 | FIPS 180-4',
      'Security: Cryptographic SHA-256 Tamper-Evident Seal',
    ].join('\n');

    navigator.clipboard.writeText(diagnosticInfo);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!aboutModalOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setAboutModal(false);
        }
      }}
    >
      <div
        className="modal-surface"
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
                fontWeight: 700,
                fontSize: '16px',
                color: 'var(--on-primary)',
                boxShadow: '0 2px 8px rgba(229, 50, 45, 0.25)',
              }}
            >
              P
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '17px', fontWeight: 600, color: 'var(--ink)', letterSpacing: '-0.01em', margin: 0 }}>
                  PDFpack Workstation
                </h3>
                <span
                  className="badge-secondary"
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    padding: '2px 8px',
                    textTransform: 'uppercase',
                  }}
                >
                  v1.0.0-PROD
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '2px', margin: 0 }}>
                Enterprise Technical Drawing &amp; WorkPack Compiler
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
              padding: '16px 18px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              boxShadow: 'var(--shadow-sm)',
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
                    fontWeight: 700,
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

              <span
                className="badge-secondary"
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  backgroundColor: '#F0FDF4',
                  borderColor: 'rgba(5, 150, 105, 0.3)',
                  color: '#059669',
                }}
              >
                <CheckCircle2 size={12} /> Verified Architect
              </span>
            </div>

            <p style={{ fontSize: '13px', color: 'var(--body)', lineHeight: '1.5', margin: 0 }}>
              Engineered for high-reliability technical drawing verification, automated P&amp;ID instrumentation loop extraction, and process safety compliance across complex industrial work-packs.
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
                padding: '12px 14px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Data Governance
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 600 }}>
                100% Local Air-Gapped
              </span>
              <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                Zero Cloud Upload • Zero Telemetry Bleed
              </span>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Security Architecture
              </span>
              <span style={{ fontSize: '13px', color: '#059669', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <ShieldCheck size={14} />
                Cryptographic Audit Vault
              </span>
              <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                Immutable FIPS 180-4 Fingerprint
              </span>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Coordinate Precision
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 600 }}>
                Sub-Millimeter Affine Matrix
              </span>
              <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                Multi-angle 72 DPI spatial transform
              </span>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-none)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                Search Taxonomy
              </span>
              <span style={{ fontSize: '13px', color: 'var(--ink)', fontWeight: 600 }}>
                5-Tier Match Hierarchy
              </span>
              <span style={{ fontSize: '11px', color: 'var(--faint)' }}>
                Zero false-positive promotion guarantee
              </span>
            </div>
          </div>

          {/* Compliance Assurance Banner */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Award size={15} color="var(--primary)" />
                <span style={{ fontSize: '12px', color: 'var(--ink)', fontWeight: 600 }}>
                  Enforced Industry Standards
                </span>
              </div>
              <span
                style={{
                  fontSize: '10px',
                  color: '#059669',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#059669' }} />
                Active Verification
              </span>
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
                <span style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px' }}>
                  PSM Gate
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
                <span style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px' }}>
                  P&amp;ID Tagging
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
                <span style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px' }}>
                  PDF/A Stream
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
                <span style={{ fontSize: '10px', color: 'var(--muted)', marginTop: '2px' }}>
                  SHA-256 Vault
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
          {/* Action: Copy Diagnostic Info */}
          <button
            type="button"
            onClick={handleCopyDiagnostics}
            className="btn-ghost"
            style={{
              height: '32px',
              padding: '0 12px',
              fontSize: '12px',
              borderRadius: 'var(--radius-sm)',
            }}
            title="Copy system and build diagnostics to clipboard"
          >
            {copied ? <Check size={13} color="#059669" /> : <Copy size={13} />}
            <span>{copied ? 'Copied Diagnostics' : 'Copy System Info'}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span style={{ fontSize: '12px', color: 'var(--faint)' }}>
              © 2026 PDFpack. All rights reserved.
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
