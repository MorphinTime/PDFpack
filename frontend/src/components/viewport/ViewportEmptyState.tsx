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
import { useWorkstationStore } from '../../store/useWorkstationStore';

interface ViewportEmptyStateProps {
  isDragOver: boolean;
  isUploading: boolean;
  isLoadingDocument?: boolean;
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
  isLoadingDocument = false,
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
}) => {
  const setDataPrivacyModal = useWorkstationStore((s) => s.setDataPrivacyModal);
  return (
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
      {isLoadingDocument && !isUploading ? (
        <div
          className="viewport-loading-skeleton"
          role="status"
          aria-busy="true"
          aria-label="Loading PDF"
        >
          <div className="orient-skeleton-line" style={{ width: '56%' }} />
          <div className="orient-skeleton-line" style={{ width: '82%' }} />
          <div className="orient-skeleton-block viewport-loading-skeleton-page" />
          <div className="orient-skeleton-line" style={{ width: '42%' }} />
          <span className="orient-skeleton-caption">Loading PDF...</span>
        </div>
      ) : isUploading ? (
        <div className="viewport-uploading-state">
          <div className="viewport-uploading-icon">
            <PixelSnakeLoader size="md" style={{ color: 'var(--primary)' }} />
          </div>

          <div style={{ textAlign: 'center' }}>
            <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: '0 0 6px 0' }}>
              Uploading to server
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
              Your PDF is sent to this PDFpack server for your session. It is not sent to any external cloud service.
            </p>
          </div>

          <div className="badge-secondary viewport-uploading-badge">
            <Lock size={12} strokeWidth={1.5} color="var(--success-text)" />
            <span>Isolated server session</span>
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
            Drop a PDF file here, or select a file from Vault on the left.
          </p>

          <span className="viewport-empty-meta">PDF only · Up to 500 MB per file</span>

          <div className="viewport-empty-privacy">
            <ShieldCheck size={16} color="var(--muted)" style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                Stays on this PDFpack server
              </span>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--muted)', lineHeight: 1.5 }}>
                Files are stored and processed on this server. Nothing is sent to an external cloud.
              </p>
              <button
                type="button"
                className="viewport-empty-privacy-link"
                onClick={() => setDataPrivacyModal(true)}
              >
                How to verify
              </button>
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
};
