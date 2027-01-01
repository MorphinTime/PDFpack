'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useShallow } from 'zustand/react/shallow';
import { Header } from '../components/Header';
import { ThumbnailRail } from '../components/ThumbnailRail';
import { VaultPane } from '../components/VaultPane';
import { PdfViewport } from '../components/PdfViewport';
import { EvidenceMatrix } from '../components/EvidenceMatrix';
import { WorkPackManifest } from '../components/WorkPackManifest';
import { FooterStatusBar } from '../components/FooterStatusBar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { setTutorialOpener, shouldAutoOpenTutorial } from '../lib/tutorialStorage';
import { GlobalConfirmModal, isConfirmDialogOpen } from '../components/ConfirmModal';
import { DuplicateFileModal } from '../components/DuplicateFileModal';
import { DesktopOnlyGate } from '../components/DesktopOnlyGate';
import { AdminWorkspaceNotifications } from '../components/AdminWorkspaceNotifications';
import {
  SheetFlightOverlay,
  launchSheetFlight,
  launchSheetReturnFlight,
} from '../components/SheetFlightOverlay';
import { CadStampOverlay } from '../components/CadStampOverlay';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { isSheetSelectedInWorkPack } from '../store/selectionHelpers';

const FailClosedAlertModal = dynamic(
  () => import('../components/FailClosedAlertModal').then((m) => m.FailClosedAlertModal),
  { ssr: false }
);
const ExportResultModal = dynamic(
  () => import('../components/ExportResultModal').then((m) => m.ExportResultModal),
  { ssr: false }
);
const IndexingStatusModal = dynamic(
  () => import('../components/IndexingStatusModal').then((m) => m.IndexingStatusModal),
  { ssr: false }
);
const OrientationConfirmationModal = dynamic(
  () =>
    import('../components/OrientationConfirmationModal').then(
      (m) => m.OrientationConfirmationModal
    ),
  { ssr: false }
);
const AboutModal = dynamic(
  () => import('../components/AboutModal').then((m) => m.AboutModal),
  { ssr: false }
);
const DataPrivacyModal = dynamic(
  () => import('../components/DataPrivacyModal').then((m) => m.DataPrivacyModal),
  { ssr: false }
);
const TutorialModal = dynamic(
  () => import('../components/TutorialModal').then((m) => m.TutorialModal),
  { ssr: false }
);
const SearchTipsModal = dynamic(
  () => import('../components/SearchTipsModal').then((m) => m.SearchTipsModal),
  { ssr: false }
);
const VaultManagerModal = dynamic(
  () => import('../components/VaultManagerModal').then((m) => m.VaultManagerModal),
  { ssr: false }
);
const CoverPageStudioModal = dynamic(
  () => import('../components/CoverPageStudioModal').then((m) => m.CoverPageStudioModal),
  { ssr: false }
);
const BatchUploadModal = dynamic(
  () => import('../components/BatchUploadModal').then((m) => m.BatchUploadModal),
  { ssr: false }
);

/**
 * Defers downloading/mounting a modal chunk until it is first opened,
 * then keeps it mounted so close exit animations complete uninterrupted.
 */
function useHasOpened(isOpen: boolean): boolean {
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) {
    setHasOpened(true);
  }
  return hasOpened;
}

function WorkstationContent() {
  const {
    document,
    loadDocumentById,
    setInitialDocResolved,
    jumpToNextHit,
    jumpToPrevHit,
    togglePageSelection,
    activePageNumber,
    triggerExport,
    warningDrawerOpen,
    setWarningDrawer,
    exportModalOpen,
    setExportModal,
    indexingModalOpen,
    setIndexingModal,
    isOrientationModalOpen,
    aboutModalOpen,
    dataPrivacyModalOpen,
    tutorialModalOpen,
    setTutorialModal,
    searchTipsModalOpen,
    setSearchTipsModal,
    vaultModalOpen,
    setVaultModal,
    coverPageModalOpen,
    setCoverPageModal,
    batchModalOpen,
    cancelPendingUpload,
    toggleHighlights,
    hydratePaneLayout,
  } = useWorkstationStore(
    useShallow((s) => ({
      document: s.document,
      loadDocumentById: s.loadDocumentById,
      setInitialDocResolved: s.setInitialDocResolved,
      jumpToNextHit: s.jumpToNextHit,
      jumpToPrevHit: s.jumpToPrevHit,
      togglePageSelection: s.togglePageSelection,
      activePageNumber: s.activePageNumber,
      triggerExport: s.triggerExport,
      warningDrawerOpen: s.warningDrawerOpen,
      setWarningDrawer: s.setWarningDrawer,
      exportModalOpen: s.exportModalOpen,
      setExportModal: s.setExportModal,
      indexingModalOpen: s.indexingModalOpen,
      setIndexingModal: s.setIndexingModal,
      isOrientationModalOpen: s.isOrientationModalOpen,
      aboutModalOpen: s.aboutModalOpen,
      dataPrivacyModalOpen: s.dataPrivacyModalOpen,
      tutorialModalOpen: s.tutorialModalOpen,
      setTutorialModal: s.setTutorialModal,
      searchTipsModalOpen: s.searchTipsModalOpen,
      setSearchTipsModal: s.setSearchTipsModal,
      vaultModalOpen: s.vaultModalOpen,
      setVaultModal: s.setVaultModal,
      coverPageModalOpen: s.coverPageModalOpen,
      setCoverPageModal: s.setCoverPageModal,
      batchModalOpen: s.batchModalOpen,
      cancelPendingUpload: s.cancelPendingUpload,
      toggleHighlights: s.toggleHighlights,
      hydratePaneLayout: s.hydratePaneLayout,
    }))
  );

  const warningMounted = useHasOpened(warningDrawerOpen);
  const exportMounted = useHasOpened(exportModalOpen);
  const indexingMounted = useHasOpened(indexingModalOpen);
  const orientationMounted = useHasOpened(isOrientationModalOpen);
  const aboutMounted = useHasOpened(aboutModalOpen);
  const dataPrivacyMounted = useHasOpened(dataPrivacyModalOpen);
  const tutorialMounted = useHasOpened(tutorialModalOpen);
  const searchTipsMounted = useHasOpened(searchTipsModalOpen);
  const vaultMounted = useHasOpened(vaultModalOpen);
  const coverPageMounted = useHasOpened(coverPageModalOpen);
  const batchMounted = useHasOpened(batchModalOpen);

  // Hydrate saved pane collapse state on client mount (avoids SSR mismatch)
  useEffect(() => {
    hydratePaneLayout();
    if (shouldAutoOpenTutorial()) {
      setTutorialModal(true, 0);
    }
  }, [hydratePaneLayout, setTutorialModal]);

  const didAutoRestoreRef = useRef(false);

  // Auto-restore document from URL (?documentId=...) or localStorage once before first paint
  useLayoutEffect(() => {
    if (didAutoRestoreRef.current) return;
    didAutoRestoreRef.current = true;
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const urlDocId = urlParams.get('documentId');
      const savedDocId = localStorage.getItem('pdfpack_active_doc_id');
      const targetDocId = urlDocId || savedDocId;

      if (targetDocId && !document) {
        loadDocumentById(targetDocId);
        return;
      }
    }
    setInitialDocResolved(true);
  }, [document, loadDocumentById, setInitialDocResolved]);

  const isAnyModalOpen =
    warningDrawerOpen ||
    exportModalOpen ||
    indexingModalOpen ||
    isOrientationModalOpen ||
    aboutModalOpen ||
    dataPrivacyModalOpen ||
    tutorialModalOpen ||
    searchTipsModalOpen ||
    vaultModalOpen ||
    coverPageModalOpen ||
    batchModalOpen;

  // Keyboard-first hotkey bindings per Architecture.md Section 5.3
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when user is typing inside an editable element
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (isConfirmDialogOpen()) return;
        setWarningDrawer(false);
        setExportModal(false);
        setIndexingModal(false);
        setTutorialModal(false);
        setSearchTipsModal(false);
        setVaultModal(false);
        setCoverPageModal(false);
        cancelPendingUpload();
        return;
      }

      // Never trigger background workspace shortcuts while a modal or dialog is open
      if (isAnyModalOpen || isConfirmDialogOpen()) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setTutorialOpener(
          window.document.activeElement instanceof HTMLElement
            ? window.document.activeElement
            : null
        );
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
        const focusedEl = target ?? (window.document.activeElement as HTMLElement | null);
        if (
          focusedEl &&
          (['BUTTON', 'A', 'SUMMARY'].includes(focusedEl.tagName) ||
            focusedEl.closest('button, a, summary, [role="button"], [role="checkbox"], [role="tab"], [role="menuitem"], [role="switch"]'))
        ) {
          return;
        }
        e.preventDefault();
        const isAlreadySelected = isSheetSelectedInWorkPack(
          useWorkstationStore.getState().workpackSheets,
          document.document_id,
          activePageNumber
        );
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
    setSearchTipsModal,
    toggleHighlights,
    isAnyModalOpen,
    vaultModalOpen,
    setVaultModal,
    setCoverPageModal,
    cancelPendingUpload,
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

      {/* 5-Pane Industrial Workstation Layout */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          overflow: 'hidden',
        }}
      >
        {/* Pane 0: Vault File Explorer */}
        <ErrorBoundary name="Vault" variant="pane">
          <VaultPane />
        </ErrorBoundary>

        {/* Pane 1: Sheet Thumbnail Rail (Pages) */}
        <ErrorBoundary name="Thumbnail rail" variant="pane">
          <ThumbnailRail />
        </ErrorBoundary>

        {/* Pane 2: High-Res Viewport with Dynamic Coordinate Overlays */}
        <ErrorBoundary name="PDF viewer" variant="pane">
          <PdfViewport />
        </ErrorBoundary>

        {/* Pane 3: Evidence & Match Matrix */}
        <ErrorBoundary name="Search results" variant="pane">
          <EvidenceMatrix />
        </ErrorBoundary>

        {/* Pane 4: Export WorkPack Manifest */}
        <ErrorBoundary name="WorkPack builder" variant="pane">
          <WorkPackManifest />
        </ErrorBoundary>
      </div>

      {/* Bottom Telemetry Status Bar */}
      <FooterStatusBar />

      {/* Modals & Diagnostic Drawers (code-split, fault-isolated & mounted on first open) */}
      {warningMounted && (
        <ErrorBoundary name="Coverage warning" variant="modal">
          <FailClosedAlertModal />
        </ErrorBoundary>
      )}
      {exportMounted && (
        <ErrorBoundary name="Export result" variant="modal">
          <ExportResultModal />
        </ErrorBoundary>
      )}
      {indexingMounted && (
        <ErrorBoundary name="Indexing status" variant="modal">
          <IndexingStatusModal />
        </ErrorBoundary>
      )}
      {orientationMounted && (
        <ErrorBoundary name="Orientation preview" variant="modal">
          <OrientationConfirmationModal />
        </ErrorBoundary>
      )}
      {aboutMounted && (
        <ErrorBoundary name="About dialog" variant="modal">
          <AboutModal />
        </ErrorBoundary>
      )}
      {dataPrivacyMounted && (
        <ErrorBoundary name="Data and privacy" variant="modal">
          <DataPrivacyModal />
        </ErrorBoundary>
      )}
      {tutorialMounted && (
        <ErrorBoundary name="Tutorial" variant="modal">
          <TutorialModal />
        </ErrorBoundary>
      )}
      {searchTipsMounted && (
        <ErrorBoundary name="Search tips" variant="modal">
          <SearchTipsModal />
        </ErrorBoundary>
      )}
      {vaultMounted && (
        <ErrorBoundary name="Vault manager" variant="modal">
          <VaultManagerModal />
        </ErrorBoundary>
      )}
      {coverPageMounted && (
        <ErrorBoundary name="Cover page studio" variant="modal">
          <CoverPageStudioModal />
        </ErrorBoundary>
      )}
      {batchMounted && (
        <ErrorBoundary name="Batch upload" variant="modal">
          <BatchUploadModal />
        </ErrorBoundary>
      )}
      <DuplicateFileModal />
      <GlobalConfirmModal />
      <AdminWorkspaceNotifications />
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
