'use client';

import React, { useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Search,
  ShieldAlert,
  CheckCircle2,
  SlidersHorizontal,
  FileText,
  ArrowRight,
  Upload,
  Loader2,
  LogOut,
  Trash2,
  Info,
  Lock,
} from 'lucide-react';
import { logoutWorkstation } from '../lib/api';

export const Header: React.FC = () => {
  const {
    document,
    searchQuery,
    setSearchQuery,
    exactOnly,
    toggleExactOnly,
    runSearch,
    setWarningDrawer,
    isUploading,
    uploadProgress,
    uploadStage,
    uploadFile,
    offloadActiveDocument,
    isBackgroundIndexing,
    setIndexingModal,
    setAboutModal,
  } = useWorkstationStore();

  const [inputVal, setInputVal] = useState(searchQuery);

  // Sync input value when searchQuery changes externally
  useEffect(() => {
    setInputVal(searchQuery);
  }, [searchQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!document) return;
    if (inputVal.trim()) {
      setSearchQuery(inputVal.trim());
      runSearch();
    }
  };

  const hasWarnings = (document?.unindexed_pages?.length || 0) > 0;
  const coveragePercent =
    document && document.total_pages > 0
      ? (((document.total_pages - (document.unindexed_pages?.length || 0)) / document.total_pages) * 100).toFixed(1)
      : '100.0';

  return (
    <header
      style={{
        height: 'var(--header-height)',
        backgroundColor: 'var(--surface-alt)',
        borderBottom: '1px solid var(--neutral-1)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 20px',
        userSelect: 'none',
        zIndex: 20,
      }}
    >
      {/* Brand & Document Identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '14px',
              color: 'var(--on-primary)',
              boxShadow: '0 2px 8px rgba(229, 50, 45, 0.25)',
            }}
          >
            P
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  fontWeight: 600,
                  fontSize: '16px',
                  letterSpacing: '-0.01em',
                  color: 'var(--ink)',
                  fontFamily: 'var(--font-sans)',
                }}
              >
                PDFpack
              </span>
              <span
                className="badge-secondary"
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '2px 8px',
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                v1.0
              </span>
            </div>
          </div>
        </div>

        <div style={{ height: '22px', width: '1px', backgroundColor: 'var(--neutral-1)' }} />

        {/* Document Metadata Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FileText size={15} color="var(--muted)" />
          {document ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '4px 10px',
                backgroundColor: 'var(--canvas)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--neutral-1)',
              }}
            >
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--ink)',
                  maxWidth: '220px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={document.filename}
              >
                {document.filename}
              </span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: 'var(--muted)',
                  backgroundColor: 'var(--surface-alt)',
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-full)',
                  border: '1px solid var(--neutral-1)',
                }}
              >
                {document.total_pages} pgs
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '2px' }}>
                <button
                  type="button"
                  onClick={() => offloadActiveDocument(false)}
                  title="Offload Document: Instantly frees workstation RAM and backend memory while preserving vault cache"
                  style={{
                    background: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    color: 'var(--muted)',
                    borderRadius: 'var(--radius-xs)',
                    cursor: 'pointer',
                    padding: '2px 6px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11px',
                    fontWeight: 600,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = 'var(--ink)';
                    e.currentTarget.style.borderColor = 'var(--faint)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = 'var(--muted)';
                    e.currentTarget.style.borderColor = 'var(--neutral-1)';
                  }}
                >
                  <LogOut size={11} />
                  <span>Offload</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Permanently delete "${document.filename}" from vault and disk storage?`)) {
                      offloadActiveDocument(true);
                    }
                  }}
                  title="Purge from Vault: Permanently deletes master PDF and all records from disk"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--faint)',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--primary)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--faint)'; }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ) : (
            <span style={{ fontSize: '13px', color: 'var(--faint)' }}>
              No Master PDF Loaded
            </span>
          )}
        </div>
      </div>

      {/* Center Search Console */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flex: '1',
          maxWidth: '540px',
          margin: '0 20px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            backgroundColor: 'var(--canvas)',
            border: '1px solid var(--neutral-1)',
            borderRadius: 'var(--radius-sm)',
            padding: '4px 10px',
            width: '100%',
            transition: 'border-color 0.15s ease',
            opacity: document ? 1 : 0.6,
          }}
        >
          <Search size={16} color="var(--muted)" style={{ marginRight: '8px' }} />
          <input
            type="text"
            className="font-mono"
            value={inputVal}
            disabled={!document}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder={
              document
                ? 'Search words, tags (PT-001A), phrases, numbers (102)...'
                : 'Upload a master PDF to enable search...'
            }
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--ink)',
              fontSize: '13px',
              fontWeight: 500,
              width: '100%',
            }}
          />
          <button
            type="submit"
            disabled={!document || !inputVal.trim()}
            className="btn-primary"
            style={{
              height: '30px',
              padding: '0 12px',
              fontSize: '12px',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <span>Search</span>
            <ArrowRight size={12} />
          </button>
        </div>

        {/* Exact Only Mode Toggle */}
        <button
          type="button"
          disabled={!document}
          onClick={toggleExactOnly}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: document ? 'pointer' : 'not-allowed',
            backgroundColor: exactOnly ? 'var(--accent-1)' : 'var(--surface-alt)',
            color: exactOnly ? 'var(--surface-alt)' : 'var(--muted)',
            border: exactOnly ? '1px solid var(--accent-1)' : '1px solid var(--neutral-1)',
            whiteSpace: 'nowrap',
            opacity: document ? 1 : 0.6,
            transition: 'all 0.15s ease',
          }}
        >
          <SlidersHorizontal size={13} />
          {exactOnly ? 'Exact Only: ON' : 'All Tiers'}
        </button>
      </form>

      {/* Right Telemetry: Unified Health Badge & Actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* Unified Pipeline & Audit Health Indicator */}
        {(isBackgroundIndexing || (document && (document.status === 'EXTRACTING' || document.status === 'INVENTORYING' || document.status === 'VALIDATING'))) ? (
          <button
            type="button"
            onClick={() => setIndexingModal(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 12px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: '#FEF9E7',
              border: '1px solid var(--accent)',
              color: 'var(--body)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            title="Click to view live extraction diagnostics and indexing progress"
          >
            <Loader2 size={13} className="spin-slow" color="#D97706" />
            <span>Indexing: {uploadProgress}%</span>
          </button>
        ) : document && !isUploading ? (
          hasWarnings ? (
            <button
              type="button"
              onClick={() => setWarningDrawer(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '5px 12px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: '#FEF9E7',
                border: '1px solid rgba(217, 119, 6, 0.4)',
                cursor: 'pointer',
                color: '#B45309',
                fontSize: '12px',
                fontWeight: 600,
                transition: 'all 0.15s ease',
              }}
              title="Click to view fail-closed coverage diagnostics and unindexed sheets"
            >
              <span
                className="live-beacon"
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: '#D97706',
                  display: 'inline-block',
                }}
              />
              <span>Coverage: {coveragePercent}% ({document.unindexed_pages?.length} Warn)</span>
              <ShieldAlert size={14} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIndexingModal(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '5px 12px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: '#F0FDF4',
                border: '1px solid rgba(5, 150, 105, 0.3)',
                color: '#059669',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="100% Deterministic Coverage: Click to view sheet routing matrix"
            >
              <CheckCircle2 size={13} />
              <span>Indexed (100% Audited)</span>
            </button>
          )
        ) : !document && !isUploading ? (
          <div
            className="badge-secondary"
            style={{
              padding: '5px 12px',
              fontSize: '12px',
            }}
          >
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--faint)' }} />
            <span>Awaiting PDF</span>
          </div>
        ) : null}

        {/* Upload Master PDF Button */}
        {isUploading ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: '#FEF9E7',
              border: '1px solid var(--accent)',
              color: 'var(--body)',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            <Loader2 size={13} className="spin-slow" color="#D97706" />
            <span>{uploadStage || 'Uploading'}: {uploadProgress}%</span>
          </div>
        ) : (
          <label
            className="btn-secondary"
            style={{
              height: '34px',
              padding: '0 14px',
              fontSize: '12px',
              cursor: 'pointer',
            }}
            title={document ? 'Upload a new PDF to replace active document' : 'Upload an engineering drawing book or master PDF'}
          >
            <Upload size={13} />
            <span>{document ? 'Upload New' : 'Upload PDF'}</span>
            <input
              type="file"
              accept=".pdf"
              disabled={isUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  uploadFile(file);
                  e.target.value = '';
                }
              }}
              style={{ display: 'none' }}
            />
          </label>
        )}

        {/* About PDFpack Trigger Button */}
        <button
          type="button"
          onClick={() => setAboutModal(true)}
          className="btn-ghost"
          style={{
            height: '34px',
            padding: '0 12px',
            fontSize: '12px',
          }}
          title="About PDFpack Workstation, Architecture & Creator"
        >
          <Info size={13} />
          <span>About</span>
        </button>

        {/* Lock Workstation / Sign Out Button */}
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Lock workstation session and return to passkey prompt?')) {
              logoutWorkstation();
            }
          }}
          className="btn-ghost"
          style={{
            height: '34px',
            padding: '0 12px',
            fontSize: '12px',
            color: 'var(--muted)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = 'var(--primary)';
            e.currentTarget.style.borderColor = 'rgba(229, 50, 45, 0.4)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = 'var(--muted)';
            e.currentTarget.style.borderColor = 'var(--neutral-1)';
          }}
          title="Lock Workstation: Clears active session and requires security passkey"
        >
          <Lock size={13} />
          <span>Lock</span>
        </button>
      </div>
    </header>
  );
};
