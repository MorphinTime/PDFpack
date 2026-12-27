'use client';

import React, { type RefObject } from 'react';
import {
  AlertCircle,
  Database,
  FileText,
  Lock,
  ShieldCheck,
  Upload,
  UploadCloud,
} from 'lucide-react';
import { Dropzone } from '../ui/Dropzone';
import { PixelSnakeLoader } from '../ui/CreativeLoaders';

interface ViewportEmptyStateProps {
  isDragOver: boolean;
  isUploading: boolean;
  uploadError: string | null;
  vaultDocCount: number;
  singleFileInputRef: RefObject<HTMLInputElement | null>;
  batchFileInputRef: RefObject<HTMLInputElement | null>;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSingleFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBatchFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenVault: () => void;
}

export const ViewportEmptyState: React.FC<ViewportEmptyStateProps> = ({
  isDragOver,
  isUploading,
  uploadError,
  vaultDocCount,
  singleFileInputRef,
  batchFileInputRef,
  onDragOver,
  onDragLeave,
  onDrop,
  onSingleFileInputChange,
  onBatchFileInputChange,
  onOpenVault,
}) => (
  <main
    className="viewport-empty-main"
    onDragOver={onDragOver}
    onDragLeave={onDragLeave}
    onDrop={onDrop}
  >
    {isDragOver && (
      <div className="viewport-drop-overlay">
        <div className="viewport-drop-icon">
          <UploadCloud size={28} />
        </div>
        <div style={{ textAlign: 'center' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
            Drop PDF files here
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '4px', marginBottom: 0 }}>
            One file opens right away. Multiple files upload to the vault together.
          </p>
        </div>
      </div>
    )}

    <input
      ref={singleFileInputRef}
      type="file"
      accept=".pdf"
      style={{ display: 'none' }}
      onChange={onSingleFileInputChange}
    />
    <input
      ref={batchFileInputRef}
      type="file"
      accept=".pdf"
      multiple
      style={{ display: 'none' }}
      onChange={onBatchFileInputChange}
    />

    <Dropzone
      state={isUploading ? 'uploading' : isDragOver ? 'drag-over' : uploadError ? 'error' : 'default'}
      className={`viewport-empty-card${isDragOver ? ' viewport-empty-card--drag' : ''}`}
    >
      {isUploading ? (
        <div className="viewport-uploading-state">
          <div className="viewport-uploading-icon">
            <PixelSnakeLoader size="md" style={{ color: 'var(--primary)' }} />
          </div>

          <div style={{ textAlign: 'center' }}>
            <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: '0 0 6px 0' }}>
              Processing in your session
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
              Your PDF stays in your local session and is not sent to any external server.
            </p>
          </div>

          <div className="badge-secondary viewport-uploading-badge">
            <Lock size={12} strokeWidth={1.5} color="var(--success-text)" />
            <span>Local session only</span>
          </div>
        </div>
      ) : (
        <>
          <div className="ready-search-icon-wrap" aria-hidden="true" style={{ marginBottom: 0 }}>
            <div className="ready-search-icon-badge viewport-empty-icon-badge">
              <Upload size={24} strokeWidth={1.9} />
            </div>
          </div>

          <h2 className="viewport-empty-title">Open a PDF</h2>
          <span className="viewport-empty-divider" aria-hidden="true" />
          <p className="viewport-empty-subtitle">
            Drop a file here, or pick one PDF or a batch to upload to the vault
          </p>

          <div className="viewport-empty-actions">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                singleFileInputRef.current?.click();
              }}
              className="btn-primary viewport-empty-action-btn"
              title="Select one PDF to open right away"
            >
              <FileText size={16} />
              <span>Select PDF</span>
            </button>

            <button
              type="button"
              className="btn-ghost viewport-empty-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                batchFileInputRef.current?.click();
              }}
              title="Upload multiple PDFs to the vault"
            >
              <UploadCloud size={16} />
              <span>Batch upload</span>
            </button>

            {vaultDocCount > 0 && (
              <button
                type="button"
                className="btn-ghost viewport-empty-action-btn viewport-empty-action-btn--vault"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenVault();
                }}
                title="Open vault"
              >
                <Database size={15} color="var(--primary)" />
                <span>Open vault ({vaultDocCount})</span>
              </button>
            )}
          </div>

          <span className="viewport-empty-meta">PDF only · Up to 500 MB per file</span>

          <div className="viewport-empty-privacy">
            <ShieldCheck size={16} color="var(--muted)" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                Processed locally
              </span>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--muted)', lineHeight: 1.5 }}>
                Files stay in your isolated session and are not uploaded to any cloud database or external service.
              </p>
            </div>
          </div>

          {uploadError && (
            <div role="alert" className="viewport-upload-error">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}
        </>
      )}
    </Dropzone>
  </main>
);
