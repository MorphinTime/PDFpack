'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import {
  Search,
  X,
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
    clearSearch,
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
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync input value when searchQuery changes externally
  useEffect(() => {
    setInputVal(searchQuery);
  }, [searchQuery]);

  const handleClear = () => {
    setInputVal('');
    clearSearch();
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleClear();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!document) return;
    if (inputVal.trim()) {
      setSearchQuery(inputVal.trim());
      runSearch();
    } else {
      handleClear();
    }
  };

  const hasWarnings = (document?.unindexed_pages?.length || 0) > 0;
  const coveragePercent =
    document && document.total_pages > 0
      ? (((document.total_pages - (document.unindexed_pages?.length || 0)) / document.total_pages) * 100).toFixed(1)
      : '100.0';

  return (
    <header className="header-container">
      {/* Brand & Document Identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
        {/* Brand Group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: 'var(--radius-sm)',
              background: 'linear-gradient(135deg, #E5322D 0%, #C92622 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '15px',
              color: '#FFFFFF',
              boxShadow: '0 2px 8px rgba(229, 50, 45, 0.28)',
              letterSpacing: '-0.02em',
              flexShrink: 0,
            }}
          >
            P
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                fontWeight: 700,
                fontSize: '15px',
                letterSpacing: '-0.02em',
                color: 'var(--ink)',
                lineHeight: 1,
              }}
            >
              PDFpack
            </span>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: '4px',
                backgroundColor: 'var(--canvas)',
                color: 'var(--faint)',
                border: '1px solid var(--neutral-1)',
                letterSpacing: '0.04em',
                lineHeight: 1,
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              v1.0
            </span>
          </div>
        </div>

        {/* Vertical Divider */}
        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--neutral-1)', flexShrink: 0 }} />

        {/* Master Document Identity Capsule */}
        {document ? (
          <div className="header-doc-capsule">
            <FileText size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
            <span
              style={{
                fontSize: '13px',
                fontWeight: 500,
                color: 'var(--ink)',
                maxWidth: '220px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                lineHeight: 1,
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
                padding: '2px 7px',
                borderRadius: '4px',
                border: '1px solid var(--neutral-1)',
                lineHeight: 1,
                display: 'inline-flex',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              {document.total_pages} pgs
            </span>

            {/* Hairline Capsule Divider */}
            <div style={{ height: '16px', width: '1px', backgroundColor: 'var(--neutral-1)', margin: '0 2px' }} />

            {/* Action: Offload active memory */}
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
                height: '24px',
                padding: '0 8px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                fontWeight: 600,
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--ink)';
                e.currentTarget.style.backgroundColor = 'var(--canvas)';
                e.currentTarget.style.borderColor = '#B8B8C6';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--muted)';
                e.currentTarget.style.backgroundColor = 'var(--surface-alt)';
                e.currentTarget.style.borderColor = 'var(--neutral-1)';
              }}
            >
              <LogOut size={11} />
              <span>Offload</span>
            </button>

            {/* Action: Purge master from vault */}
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
                border: '1px solid transparent',
                borderRadius: 'var(--radius-xs)',
                color: 'var(--faint)',
                cursor: 'pointer',
                height: '24px',
                width: '24px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--primary)';
                e.currentTarget.style.backgroundColor = 'rgba(229, 50, 45, 0.08)';
                e.currentTarget.style.borderColor = 'rgba(229, 50, 45, 0.2)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--faint)';
                e.currentTarget.style.backgroundColor = 'transparent';
                e.currentTarget.style.borderColor = 'transparent';
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        ) : (
          <div
            style={{
              height: '34px',
              padding: '0 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: '#FAF9FB',
              border: '1px dashed var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <FileText size={14} color="var(--faint)" />
            <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--faint)', lineHeight: 1 }}>
              No Master PDF Loaded
            </span>
          </div>
        )}
      </div>

      {/* Center Search Console & Tier Filter */}
      <form
        onSubmit={handleSubmit}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flex: '1',
          maxWidth: '540px',
          margin: '0 12px',
        }}
      >
        <div
          className="header-search-box"
          style={{
            opacity: document ? 1 : 0.65,
          }}
        >
          <Search size={14} color="var(--muted)" style={{ marginRight: '8px', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={inputVal}
            disabled={!document}
            onChange={(e) => setInputVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              document
                ? 'Search words, tags, phrases...'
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
              fontFamily: 'var(--font-sans)',
            }}
          />

          {/* Clear Search Action */}
          {document && Boolean(inputVal || searchQuery) && (
            <button
              type="button"
              onClick={handleClear}
              onMouseDown={(e) => e.preventDefault()}
              className="header-search-clear-btn"
              title="Clear search query (Esc)"
              aria-label="Clear search query"
            >
              <X size={13} strokeWidth={2.2} />
            </button>
          )}

          <button
            type="submit"
            disabled={!document || !inputVal.trim()}
            className="header-search-btn"
            style={{
              backgroundColor: !document || !inputVal.trim() ? '#EAEAF0' : 'var(--primary)',
              color: !document || !inputVal.trim() ? '#8E8E98' : '#FFFFFF',
              cursor: !document || !inputVal.trim() ? 'not-allowed' : 'pointer',
              boxShadow: !document || !inputVal.trim() ? 'none' : '0 1px 4px rgba(229, 50, 45, 0.25)',
            }}
            onMouseEnter={(e) => {
              if (document && inputVal.trim()) {
                e.currentTarget.style.backgroundColor = 'var(--primary-hover)';
              }
            }}
            onMouseLeave={(e) => {
              if (document && inputVal.trim()) {
                e.currentTarget.style.backgroundColor = 'var(--primary)';
              }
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
          className={`header-btn ${exactOnly ? 'header-btn-toggle-active' : ''}`}
          title="Toggle search precision: Exact OCR / Native vs 5-tier normalized & fuzzy matching"
        >
          <SlidersHorizontal size={13} />
          <span>{exactOnly ? 'Exact Only: ON' : 'All Tiers'}</span>
        </button>
      </form>

      {/* Right Telemetry: Unified Health Badge & Actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* Unified Pipeline & Audit Health Indicator */}
        {(isBackgroundIndexing || (document && (document.status === 'EXTRACTING' || document.status === 'INVENTORYING' || document.status === 'VALIDATING'))) ? (
          <button
            type="button"
            onClick={() => setIndexingModal(true)}
            className="header-status-pill"
            style={{
              backgroundColor: '#FEF9E7',
              border: '1px solid #FCD34D',
              color: '#B45309',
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
              className="header-status-pill"
              style={{
                backgroundColor: '#FEF9E7',
                border: '1px solid #FCD34D',
                color: '#B45309',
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
              <ShieldAlert size={14} color="#D97706" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIndexingModal(true)}
              className="header-status-pill"
              style={{
                backgroundColor: '#ECFDF5',
                border: '1px solid #A7F3D0',
                color: '#047857',
              }}
              title="100% Deterministic Coverage: Click to view sheet routing matrix"
            >
              <CheckCircle2 size={14} color="#059669" />
              <span>Indexed (100% Audited)</span>
            </button>
          )
        ) : !document && !isUploading ? (
          <div
            className="header-status-pill"
            style={{
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              color: 'var(--faint)',
              cursor: 'default',
            }}
          >
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--faint)' }} />
            <span>Awaiting PDF</span>
          </div>
        ) : null}

        {/* Hairline Divider before primary actions */}
        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--neutral-1)', margin: '0 2px' }} />

        {/* Upload Master PDF Button */}
        {isUploading ? (
          <div
            className="header-status-pill"
            style={{
              backgroundColor: '#FEF9E7',
              border: '1px solid #FCD34D',
              color: '#B45309',
              cursor: 'default',
            }}
          >
            <Loader2 size={13} className="spin-slow" color="#D97706" />
            <span>{uploadStage || 'Uploading'}: {uploadProgress}%</span>
          </div>
        ) : (
          <label
            className="header-btn header-btn-upload"
            title={document ? 'Upload a new PDF to replace active document' : 'Upload an engineering drawing book or master PDF'}
          >
            <Upload size={13} color="var(--primary)" />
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
          className="header-btn"
          title="About PDFpack Workstation, Architecture & Creator"
        >
          <Info size={14} />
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
          className="header-btn header-btn-lock"
          title="Lock Workstation: Clears active session and requires security passkey"
        >
          <Lock size={13} />
          <span>Lock</span>
        </button>
      </div>
    </header>
  );
};

