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
  XCircle,
  LogOut,
  Trash2,
  Info,
  Cpu,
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
    resetDocument,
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
        backgroundColor: 'var(--bg-header)',
        borderBottom: '1px solid var(--border-hairline)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        userSelect: 'none',
        zIndex: 20,
      }}
    >
      {/* Brand & Document Identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '6px',
              background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '13px',
              color: '#ffffff',
              boxShadow: '0 2px 8px rgba(2, 132, 199, 0.4)',
            }}
          >
            P
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontWeight: 700, fontSize: '15px', letterSpacing: '-0.02em', color: '#f8fafc' }}>
                PDFpack
              </span>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '1px 5px',
                  borderRadius: '3px',
                  backgroundColor: 'rgba(56, 189, 248, 0.15)',
                  color: '#38bdf8',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                }}
              >
                PROD v1.0
              </span>
            </div>
          </div>
        </div>

        <div style={{ height: '20px', width: '1px', backgroundColor: 'var(--border-subtle)' }} />

        {/* Document Metadata Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FileText size={14} color="var(--text-tertiary)" />
          {document ? (
            <>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  maxWidth: '240px',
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
                  color: 'var(--text-muted)',
                  backgroundColor: 'var(--bg-surface)',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                {document.total_pages} pgs
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '4px' }}>
                <button
                  type="button"
                  onClick={() => offloadActiveDocument(false)}
                  title="Offload Document: Instantly frees workstation RAM and backend memory while preserving vault cache"
                  style={{
                    background: 'rgba(56, 189, 248, 0.1)',
                    border: '1px solid rgba(56, 189, 248, 0.25)',
                    color: '#38bdf8',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    padding: '2px 6px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11px',
                    fontWeight: 600,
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
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                    opacity: 0.7,
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444'; e.currentTarget.style.opacity = '1'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.opacity = '0.7'; }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </>
          ) : (
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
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
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '6px',
            padding: '4px 8px',
            width: '100%',
            transition: 'border-color 0.15s ease',
            opacity: document ? 1 : 0.6,
          }}
        >
          <Search size={16} color="var(--text-tertiary)" style={{ marginRight: '8px' }} />
          <input
            type="text"
            className="font-mono"
            value={inputVal}
            disabled={!document}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder={
              document
                ? 'Search words, tags (PT-001A), phrases, numbers (102), symbols (3/4", #1, P&ID)...'
                : 'Upload a master PDF to enable search...'
            }
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontSize: '13px',
              fontWeight: 600,
              letterSpacing: '0.02em',
              width: '100%',
            }}
          />
          <button
            type="submit"
            disabled={!document || !inputVal.trim()}
            style={{
              background:
                document && inputVal.trim()
                  ? 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)'
                  : 'var(--bg-panel)',
              border: 'none',
              color: document && inputVal.trim() ? '#ffffff' : 'var(--text-muted)',
              padding: '4px 10px',
              borderRadius: '4px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: document && inputVal.trim() ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            Search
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
            borderRadius: '6px',
            fontSize: '12px',
            fontWeight: 500,
            cursor: document ? 'pointer' : 'not-allowed',
            backgroundColor: exactOnly ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-surface)',
            color: exactOnly ? '#10b981' : 'var(--text-secondary)',
            border: exactOnly
              ? '1px solid rgba(16, 185, 129, 0.4)'
              : '1px solid var(--border-hairline)',
            whiteSpace: 'nowrap',
            opacity: document ? 1 : 0.6,
          }}
        >
          <SlidersHorizontal size={13} />
          {exactOnly ? 'Exact Only: ON' : 'All Tiers'}
        </button>
      </form>



      {/* Right Telemetry: Unified Health Badge & Upload Action */}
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
              borderRadius: '6px',
              backgroundColor: 'rgba(56, 189, 248, 0.18)',
              border: '1px solid #38bdf8',
              color: '#38bdf8',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              boxShadow: '0 0 12px rgba(56, 189, 248, 0.25)',
              transition: 'all 0.15s ease',
            }}
            title="Click to view live extraction diagnostics, sheet routes, and indexing progress"
          >
            <Loader2 size={13} className="spin-slow" />
            <span>Indexing: {uploadProgress}%</span>
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                backgroundColor: '#38bdf8',
                boxShadow: '0 0 6px #38bdf8',
              }}
            />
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
                borderRadius: '6px',
                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.3)',
                cursor: 'pointer',
                color: '#f59e0b',
                fontSize: '12px',
                fontWeight: 600,
                transition: 'all 0.15s ease',
              }}
              title="Click to view fail-closed coverage diagnostics and unindexed sheets"
            >
              <span
                className="live-beacon"
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  backgroundColor: '#f59e0b',
                  display: 'inline-block',
                }}
              />
              <span>Coverage: {coveragePercent}% ({document.unindexed_pages?.length} Warn)</span>
              <ShieldAlert size={14} style={{ marginLeft: '2px' }} />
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
                borderRadius: '6px',
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                color: '#10b981',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="100% Deterministic Coverage: Click to view sheet routing matrix and pipeline diagnostics"
            >
              <CheckCircle2 size={13} />
              <span>Indexed (100% Audited)</span>
            </button>
          )
        ) : !document && !isUploading ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 12px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-muted)',
              fontSize: '12px',
            }}
          >
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: 'var(--text-muted)' }} />
            <span>Awaiting PDF</span>
          </div>
        ) : null}

        {/* Upload Master PDF Button (Transmitting state or Clean File Picker) */}
        {isUploading ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 12px',
              borderRadius: '6px',
              backgroundColor: 'rgba(56, 189, 248, 0.15)',
              border: '1px solid #38bdf8',
              color: '#38bdf8',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            <Loader2 size={13} className="spin-slow" />
            <span>{uploadStage || 'Uploading'}: {uploadProgress}%</span>
          </div>
        ) : (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 12px',
              borderRadius: '6px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-secondary)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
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
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: '6px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'rgba(56, 189, 248, 0.4)';
            e.currentTarget.style.color = '#38bdf8';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'var(--border-hairline)';
            e.currentTarget.style.color = 'var(--text-secondary)';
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
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: '6px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            color: 'var(--text-secondary)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.4)';
            e.currentTarget.style.color = '#ef4444';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'var(--border-hairline)';
            e.currentTarget.style.color = 'var(--text-secondary)';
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
