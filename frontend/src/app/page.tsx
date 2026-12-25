'use client';

import React, { useEffect } from 'react';
import { Header } from '../components/Header';
import { ThumbnailRail } from '../components/ThumbnailRail';
import { PdfViewport } from '../components/PdfViewport';
import { EvidenceMatrix } from '../components/EvidenceMatrix';
import { WorkPackManifest } from '../components/WorkPackManifest';
import { FooterStatusBar } from '../components/FooterStatusBar';
import { FailClosedAlertModal } from '../components/FailClosedAlertModal';
import { ExportResultModal } from '../components/ExportResultModal';
import { IndexingStatusModal } from '../components/IndexingStatusModal';
import { OrientationConfirmationModal } from '../components/OrientationConfirmationModal';
import { AboutModal } from '../components/AboutModal';
import { TutorialModal } from '../components/TutorialModal';
import { TUTORIAL_STORAGE_KEY } from '../components/tutorialContent';
import { VaultManagerModal } from '../components/VaultManagerModal';
import { CoverPageStudioModal } from '../components/CoverPageStudioModal';
import { BatchUploadModal } from '../components/BatchUploadModal';
import { GlobalConfirmModal, isConfirmDialogOpen } from '../components/ConfirmModal';
import { DesktopOnlyGate } from '../components/DesktopOnlyGate';
import {
  SheetFlightOverlay,
  launchSheetFlight,
  launchSheetReturnFlight,
} from '../components/SheetFlightOverlay';
import { CadStampOverlay } from '../components/CadStampOverlay';
import { useWorkstationStore } from '../store/useWorkstationStore';

function WorkstationContent() {
  const {
    document,
    loadDocumentById,
    jumpToNextHit,
    jumpToPrevHit,
    togglePageSelection,
    activePageNumber,
    triggerExport,
    setWarningDrawer,
    setExportModal,
    setIndexingModal,
    setTutorialModal,
    vaultModalOpen,
    setVaultModal,
    setCoverPageModal,
    cancelPendingUpload,
    toggleHighlights,
    hydratePaneLayout,
  } = useWorkstationStore();

  // Hydrate saved pane collapse state on client mount (avoids SSR mismatch)
  useEffect(() => {
    hydratePaneLayout();
    if (typeof window !== 'undefined' && localStorage.getItem(TUTORIAL_STORAGE_KEY) !== 'true') {
      setTutorialModal(true, 0);
    }
  }, [hydratePaneLayout, setTutorialModal]);

  // Auto-restore document from URL (?documentId=...) or localStorage on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const urlDocId = urlParams.get('documentId');
      const savedDocId = localStorage.getItem('pdfpack_active_doc_id');
      const targetDocId = urlDocId || savedDocId;

      if (targetDocId && !document) {
        loadDocumentById(targetDocId);
      }
    }
  }, [document, loadDocumentById]);

  // Keyboard-first hotkey bindings per Architecture.md Section 5.3
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when user is typing inside an input
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) {
        return;
      }

      if (e.key === 'Escape') {
        if (isConfirmDialogOpen()) return;
        setWarningDrawer(false);
        setExportModal(false);
        setIndexingModal(false);
        setTutorialModal(false);
        setVaultModal(false);
        setCoverPageModal(false);
        cancelPendingUpload();
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setTutorialModal(true, 0);
        return;
      }

      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        setVaultModal(!vaultModalOpen);
        return;
      }

      if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        jumpToNextHit();
        return;
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        jumpToPrevHit();
        return;
      }

      if (!document) return;

      if (e.code === 'Space') {
        e.preventDefault();
        const isAlreadySelected = useWorkstationStore
          .getState()
          .selectedPages.includes(activePageNumber);
        const itemId = `${document.document_id}_p${activePageNumber}`;
        const wpThumbRect = isAlreadySelected
          ? window.document
              .querySelector<HTMLElement>(`[data-workpack-sheet-thumb="${itemId}"]`)
              ?.getBoundingClientRect() ?? null
          : null;
        togglePageSelection(activePageNumber);
        if (!isAlreadySelected) {
          launchSheetFlight({
            documentId: document.document_id,
            pageNumber: activePageNumber,
          });
        } else {
          launchSheetReturnFlight({
            documentId: document.document_id,
            pageNumber: activePageNumber,
            sourceRect: wpThumbRect,
          });
        }
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        triggerExport();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        toggleHighlights();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    document,
    jumpToNextHit,
    jumpToPrevHit,
    togglePageSelection,
    activePageNumber,
    triggerExport,
    setWarningDrawer,
    setExportModal,
    setIndexingModal,
    setTutorialModal,
    toggleHighlights,
    vaultModalOpen,
    setVaultModal,
  ]);


  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      {/* Top Header */}
      <Header />

      {/* 4-Pane Industrial Workstation Layout */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          overflow: 'hidden',
        }}
      >
        {/* Pane 1: Sheet Thumbnail Rail */}
        <ThumbnailRail />

        {/* Pane 2: High-Res Viewport with Dynamic Coordinate Overlays */}
        <PdfViewport />

        {/* Pane 3: Evidence & Match Matrix */}
        <EvidenceMatrix />

        {/* Pane 4: Export Work Pack Manifest */}
        <WorkPackManifest />
      </div>

      {/* Bottom Telemetry Status Bar */}
      <FooterStatusBar />

      {/* Modals & Diagnostic Drawers */}
      <FailClosedAlertModal />
      <ExportResultModal />
      <IndexingStatusModal />
      <OrientationConfirmationModal />
      <AboutModal />
      <TutorialModal />
      <VaultManagerModal />
      <CoverPageStudioModal />
      <BatchUploadModal />
      <GlobalConfirmModal />
      <SheetFlightOverlay />
      <CadStampOverlay />
    </div>
  );
}

export default function WorkstationPage() {
  return (
    <DesktopOnlyGate>
      <WorkstationContent />
    </DesktopOnlyGate>
  );
}

