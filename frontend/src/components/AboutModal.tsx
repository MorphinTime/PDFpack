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
  FileCheck2,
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
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(3, 7, 18, 0.82)',
        backdropFilter: 'blur(10px)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        animation: 'fadeIn 0.15s ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setAboutModal(false);
        }
      }}
    >
      <div
        className="glass-panel"
        style={{
          width: '540px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          backgroundColor: '#0c1322',
          border: '1px solid rgba(56, 189, 248, 0.3)',
          boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.85), 0 0 35px rgba(56, 189, 248, 0.15)',
          borderRadius: '12px',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border-hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(90deg, rgba(16, 23, 40, 0.95), rgba(12, 19, 34, 0.95))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '16px',
                color: '#ffffff',
                boxShadow: '0 2px 10px rgba(2, 132, 199, 0.45)',
              }}
            >
              P
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#f8fafc', letterSpacing: '-0.02em', margin: 0 }}>
                  PDFpack Workstation
                </h3>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: '4px',
                    backgroundColor: 'rgba(56, 189, 248, 0.15)',
                    color: '#38bdf8',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  v1.0.0-PROD
                </span>
              </div>
              <p style={{ fontSize: '11.5px', color: 'var(--text-tertiary)', marginTop: '2px', margin: 0 }}>
                Enterprise Technical Drawing & WorkPack Compiler
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAboutModal(false)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-tertiary)',
              cursor: 'pointer',
              padding: '6px',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
              e.currentTarget.style.color = '#f1f5f9';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = 'var(--text-tertiary)';
            }}
            title="Close dialog (Esc)"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Engineering Authority Card */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: '8px',
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                    border: '1px solid rgba(16, 185, 129, 0.35)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#10b981',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  JR
                </div>
                <div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#f8fafc' }}>
                    Janak Rathod
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                    Systems Architect & Full-Stack Developer
                  </div>
                </div>
              </div>

              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: '9999px',
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <CheckCircle2 size={11} /> Verified Architect
              </span>
            </div>

            <p style={{ fontSize: '11.5px', color: 'var(--text-tertiary)', lineHeight: '1.5', margin: 0 }}>
              Engineered for high-reliability technical drawing verification, automated P&ID instrumentation loop extraction, and process safety compliance across complex industrial work-packs.
            </p>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '2px' }}>
              <a
                href="https://github.com/Rjanak89585"
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '4px 10px',
                  borderRadius: '5px',
                  backgroundColor: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid var(--border-hairline)',
                  color: 'var(--text-secondary)',
                  fontSize: '11px',
                  textDecoration: 'none',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
                  e.currentTarget.style.color = '#f8fafc';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                  e.currentTarget.style.color = 'var(--text-secondary)';
                }}
              >
                <span>GitHub Profile</span>
                <ExternalLink size={10} style={{ opacity: 0.7 }} />
              </a>
            </div>
          </div>

          {/* Product & Licensing Metadata Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: '8px',
            }}
          >
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                Data Governance
              </span>
              <span style={{ fontSize: '12px', color: '#f1f5f9', fontWeight: 500 }}>
                100% Local Air-Gapped
              </span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                Zero Cloud Upload • Zero Telemetry Bleed
              </span>
            </div>

            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                Security Architecture
              </span>
              <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <ShieldCheck size={13} />
                Cryptographic Audit Vault
              </span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                Immutable FIPS 180-4 Fingerprint
              </span>
            </div>

            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                Coordinate Precision
              </span>
              <span style={{ fontSize: '12px', color: '#38bdf8', fontWeight: 500 }}>
                Sub-Millimeter Affine Matrix
              </span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                Multi-angle 72 DPI spatial transform
              </span>
            </div>

            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
              }}
            >
              <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                Search Taxonomy
              </span>
              <span style={{ fontSize: '12px', color: '#f1f5f9', fontWeight: 500 }}>
                5-Tier Match Hierarchy
              </span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                Zero false-positive promotion guarantee
              </span>
            </div>
          </div>

          {/* Compliance Assurance Banner */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              backgroundColor: 'rgba(15, 23, 42, 0.6)',
              border: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Award size={14} color="#38bdf8" />
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>
                  Enforced Industry Standards
                </span>
              </div>
              <span
                style={{
                  fontSize: '10px',
                  color: '#10b981',
                  fontFamily: 'var(--font-mono)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#10b981' }} />
                Active Verification
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: '6px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '7px 4px',
                  borderRadius: '5px',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  textAlign: 'center',
                }}
                title="OSHA 1910.119 Process Safety Management"
              >
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#f1f5f9', fontFamily: 'var(--font-mono)' }}>
                  OSHA 1910
                </span>
                <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  PSM Gate
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '7px 4px',
                  borderRadius: '5px',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  textAlign: 'center',
                }}
                title="ISA-5.1 Instrumentation Symbols & Identification"
              >
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#f1f5f9', fontFamily: 'var(--font-mono)' }}>
                  ISA-5.1
                </span>
                <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  P&ID Tagging
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '7px 4px',
                  borderRadius: '5px',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  textAlign: 'center',
                }}
                title="ISO 19005-1 Archival PDF/A Standard"
              >
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#f1f5f9', fontFamily: 'var(--font-mono)' }}>
                  ISO 19005-1
                </span>
                <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  PDF/A Stream
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '7px 4px',
                  borderRadius: '5px',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  textAlign: 'center',
                }}
                title="FIPS 180-4 Cryptographic Hash Standard"
              >
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#f1f5f9', fontFamily: 'var(--font-mono)' }}>
                  FIPS 180-4
                </span>
                <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  SHA-256 Vault
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--border-hairline)',
            backgroundColor: 'var(--bg-panel)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {/* Action: Copy Diagnostic Info */}
          <button
            type="button"
            onClick={handleCopyDiagnostics}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 10px',
              borderRadius: '5px',
              background: 'transparent',
              border: '1px solid var(--border-subtle)',
              color: copied ? '#10b981' : 'var(--text-tertiary)',
              fontSize: '11px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            title="Copy system and build diagnostics to clipboard"
          >
            {copied ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
            <span>{copied ? 'Copied Diagnostics' : 'Copy System Info'}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              © 2026 Janak Rathod. All rights reserved.
            </span>

            <button
              type="button"
              onClick={() => setAboutModal(false)}
              style={{
                padding: '6px 16px',
                borderRadius: '6px',
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid var(--border-subtle)',
                color: '#f8fafc',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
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
