'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { HoldToConfirmButton } from './HoldToConfirmButton';
import {
  X,
  FileText,
  Sliders,
  Table,
  PenLine,
  ShieldCheck,
  RotateCcw,
  EyeOff,
  Download,
  Layers,
  Check,
  FileCheck2,
  AlertTriangle,
} from 'lucide-react';
import { OrigamiFoldLoader } from './ui/CreativeLoaders';
import { ButtonProgressFill, MagneticButton } from './ui/InteractiveEffects';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { Toast } from './ui';
import { RollingNumber } from './RollingNumber';
import { CoverPageFieldConfig, DEFAULT_COVER_PAGE_CONFIG } from '../types';
import { CoverPageTemplateManagerModal } from './CoverPageTemplateManagerModal';
import {
  STUDIO_TAB_ORDER,
  StudioGlidePill,
  type StudioTabId,
} from './cover-page/StudioControls';
import { QuickSaveTemplateModal } from './cover-page/QuickSaveTemplateModal';
import { TemplatesDropdown } from './cover-page/TemplatesDropdown';
import { CoverPageAuditTab } from './cover-page/CoverPageAuditTab';
import { CoverPageHeaderTab } from './cover-page/CoverPageHeaderTab';
import { CoverPageFieldsTab } from './cover-page/CoverPageFieldsTab';
import { CoverPageSignoffTab } from './cover-page/CoverPageSignoffTab';
import { CoverPageBannerTab } from './cover-page/CoverPageBannerTab';
import { CoverPageLivePreview } from './cover-page/CoverPageLivePreview';
import {
  resolveCoverFieldValue,
  useCoverPageAuditRows,
  useCoverPageMutators,
  useCoverPagePreviewZoom,
  useCoverPageTemplates,
} from './cover-page/useCoverPageStudio';

export const CoverPageStudioModal: React.FC = () => {
  const {
    coverPageModalOpen,
    setCoverPageModal,
    coverPageConfig,
    setCoverPageConfig,
    resetCoverPageConfig,
    workpackSheets,
    updateWorkpackSheet,
    document: activeDoc,
    triggerExport,
    isExporting,
  } = useWorkstationStore(
    useShallow((s) => ({
      coverPageModalOpen: s.coverPageModalOpen,
      setCoverPageModal: s.setCoverPageModal,
      coverPageConfig: s.coverPageConfig,
      setCoverPageConfig: s.setCoverPageConfig,
      resetCoverPageConfig: s.resetCoverPageConfig,
      workpackSheets: s.workpackSheets,
      updateWorkpackSheet: s.updateWorkpackSheet,
      document: s.document,
      triggerExport: s.triggerExport,
      isExporting: s.isExporting,
    }))
  );

  const [activeTab, setActiveTab] = useState<StudioTabId>('audit');
  const [tabSlideDir, setTabSlideDir] = useState<'initial' | 'from-right' | 'from-left'>('initial');
  const [tabSwitchSeq, setTabSwitchSeq] = useState(0);
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [quickSaveModalOpen, setQuickSaveModalOpen] = useState(false);
  const [quickSaveName, setQuickSaveName] = useState('');
  const [quickSaveBadge, setQuickSaveBadge] = useState('Custom');
  const [headerToggleSeq, setHeaderToggleSeq] = useState(0);
  const [resetSpinSeq, setResetSpinSeq] = useState(0);
  const [studioToast, setStudioToast] = useState<{ id: number; message: string } | null>(null);
  const [nowUtcString, setNowUtcString] = useState<string>('2026-10-25 12:00:00 UTC');

  const studioTabsRef = useRef<HTMLDivElement | null>(null);
  const templatesTriggerRef = useRef<HTMLButtonElement | null>(null);
  const studioToastSeqRef = useRef(0);
  const studioDialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(
    coverPageModalOpen && !templateManagerOpen && !quickSaveModalOpen,
    studioDialogRef,
    { autoFocus: false }
  );

  const showStudioToast = useCallback((msg: string) => {
    studioToastSeqRef.current += 1;
    setStudioToast({ id: studioToastSeqRef.current, message: msg });
  }, []);

  const selectTab = useCallback(
    (next: StudioTabId) => {
      if (next === activeTab) return;
      const fromIdx = STUDIO_TAB_ORDER.indexOf(activeTab);
      const toIdx = STUDIO_TAB_ORDER.indexOf(next);
      setTabSlideDir(toIdx > fromIdx ? 'from-right' : 'from-left');
      setTabSwitchSeq((s) => s + 1);
      setActiveTab(next);
    },
    [activeTab]
  );

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % STUDIO_TAB_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + STUDIO_TAB_ORDER.length) % STUDIO_TAB_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = STUDIO_TAB_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = STUDIO_TAB_ORDER[nextIdx];
    selectTab(nextTab);
    const tabEl = studioTabsRef.current?.querySelector<HTMLButtonElement>(`#cp-tab-${nextTab}`);
    tabEl?.focus();
    tabEl?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  };

  useEffect(() => {
    const t = window.setTimeout(() => {
      setNowUtcString(new Date().toISOString().replace('T', ' ').substring(0, 19) + ' UTC');
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!coverPageModalOpen || e.key !== 'Escape') return;
      if (presetMenuOpen) {
        e.preventDefault();
        setPresetMenuOpen(false);
        templatesTriggerRef.current?.focus();
        return;
      }
      if (quickSaveModalOpen) {
        e.preventDefault();
        setQuickSaveModalOpen(false);
        return;
      }
      if (templateManagerOpen) return;
      setCoverPageModal(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [coverPageModalOpen, presetMenuOpen, quickSaveModalOpen, templateManagerOpen, setCoverPageModal]);

  const zoom = useCoverPagePreviewZoom(coverPageModalOpen);
  const { auditRows, previewAuditRows } = useCoverPageAuditRows(workpackSheets, coverPageConfig);
  const { templatesList, matchingTemplateId, applyTemplateConfig, saveQuickTemplate } =
    useCoverPageTemplates(coverPageConfig, setCoverPageConfig, showStudioToast);
  const mutators = useCoverPageMutators(coverPageConfig, setCoverPageConfig, showStudioToast);

  const uniqueDocIds = Array.from(new Set(workpackSheets.map((s) => s.documentId)));
  const uniqueDocNames = Array.from(new Set(workpackSheets.map((s) => s.documentName)));
  const primaryDocName = uniqueDocNames[0] || (activeDoc?.filename ?? 'Industrial_Master_Spec.pdf');
  const mockSha256 = activeDoc?.sha256 ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  const getResolvedFieldValue = useCallback(
    (field: CoverPageFieldConfig) =>
      resolveCoverFieldValue(
        field,
        activeDoc,
        workpackSheets,
        nowUtcString,
        primaryDocName,
        uniqueDocNames.length,
        mockSha256
      ),
    [activeDoc, workpackSheets, nowUtcString, primaryDocName, uniqueDocNames.length, mockSha256]
  );

  const currentFrameHex = useMemo(() => {
    if (!coverPageConfig.frame_color) return '#263B5C';
    const [r, g, b] = coverPageConfig.frame_color;
    return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
  }, [coverPageConfig.frame_color]);

  const handleQuickSaveTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSaveName.trim()) return;
    saveQuickTemplate(quickSaveName, quickSaveBadge);
    setQuickSaveModalOpen(false);
    setQuickSaveName('');
    setQuickSaveBadge('Custom');
  };

  const isModified = JSON.stringify(coverPageConfig) !== JSON.stringify(DEFAULT_COVER_PAGE_CONFIG);
  const { shouldRender, isExiting } = useModalPresence(coverPageModalOpen);

  if (!shouldRender) return null;

  const sheetCountLabel = workpackSheets.length === 1 ? 'sheet' : 'sheets';
  const sourceFileCountLabel = uniqueDocIds.length === 1 ? 'source file' : 'source files';
  const footerStatusAnnouncement =
    workpackSheets.length === 0
      ? 'No sheets in WorkPack yet. Add sheets from the viewer to export.'
      : `${workpackSheets.length} ${sheetCountLabel} across ${uniqueDocIds.length} ${sourceFileCountLabel}. ${
          coverPageConfig.enabled ? 'Cover page included.' : 'Cover page excluded.'
        }`;

  return (
    <div
      ref={studioDialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cp-studio-title"
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{
        zIndex: 1050,
        padding: '16px',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <div
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: 'min(96vw, 1580px)',
          height: 'min(94vh, 960px)',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'var(--surface-alt)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--neutral-1)',
          overflow: 'hidden',
        }}
      >
        <header className="cp-hdr">
          <div className="cp-hdr-identity">
            <div className="cp-hdr-icon-tile" aria-hidden="true">
              <FileCheck2 size={18} />
              <span
                key={headerToggleSeq > 0 ? `pip-${headerToggleSeq}` : 'pip-init'}
                className={`cp-hdr-icon-pip${coverPageConfig.enabled ? ' cp-hdr-icon-pip--on' : ''}${
                  headerToggleSeq > 0 ? ' cp-hdr-icon-pip--pop' : ''
                }`}
              />
            </div>

            <div className="cp-hdr-titles">
              <h2 id="cp-studio-title" className="cp-hdr-title">
                Cover Page Studio
              </h2>
              <p className="cp-hdr-subtitle">
                Edit your cover sheet with a live preview
              </p>
            </div>
          </div>

          <div className="cp-hdr-actions">
            <button
              type="button"
              id="cover-page-master-toggle-btn"
              role="switch"
              aria-checked={coverPageConfig.enabled}
              className="cp-hdr-switch-pill"
              onClick={() => {
                setHeaderToggleSeq((s) => s + 1);
                mutators.patchConfig({ enabled: !coverPageConfig.enabled });
              }}
              title="Include or skip the cover page when exporting the WorkPack"
            >
              <span className="cp-hdr-mini-track" aria-hidden="true">
                <span
                  key={headerToggleSeq}
                  className={`cp-hdr-mini-thumb${headerToggleSeq > 0 ? ' cp-hdr-mini-thumb--squash' : ''}`}
                />
              </span>
              <span className="cp-swap-label">
                <span data-active={coverPageConfig.enabled ? 'true' : 'false'}>
                  Included in WorkPack
                </span>
                <span data-active={coverPageConfig.enabled ? 'false' : 'true'}>
                  Cover page excluded
                </span>
              </span>
            </button>

            <div className="cp-hdr-tools-group">
              <TemplatesDropdown
                templatesList={templatesList}
                matchingTemplateId={matchingTemplateId}
                presetMenuOpen={presetMenuOpen}
                setPresetMenuOpen={setPresetMenuOpen}
                templatesTriggerRef={templatesTriggerRef}
                onApplyTemplate={applyTemplateConfig}
                onOpenQuickSave={() => {
                  setQuickSaveName('');
                  setQuickSaveBadge('Custom');
                  setQuickSaveModalOpen(true);
                }}
                onOpenManager={() => setTemplateManagerOpen(true)}
              />

              <div className="cp-hdr-reset-slot" data-visible={isModified ? 'true' : 'false'}>
                <div className="cp-hdr-reset-clip">
                  <HoldToConfirmButton
                    className="cp-hdr-reset-btn"
                    holdMs={1200}
                    disabled={!isModified}
                    onConfirm={() => {
                      setResetSpinSeq((s) => s + 1);
                      resetCoverPageConfig();
                    }}
                    title="Hold to reset all settings to defaults"
                    ariaLabel="Hold to reset cover page settings to defaults"
                    style={!isModified ? { visibility: 'hidden' } : undefined}
                  >
                    <RotateCcw
                      key={resetSpinSeq}
                      size={13}
                      aria-hidden="true"
                      className={resetSpinSeq > 0 ? 'cp-hdr-reset-icon--spin' : undefined}
                    />
                    <span>Hold to reset</span>
                  </HoldToConfirmButton>
                </div>
              </div>
            </div>

            <div className="cp-hdr-divider" aria-hidden="true" />

            <button
              type="button"
              id="cover-page-studio-close-btn"
              className="ui-modal-close"
              onClick={() => setCoverPageModal(false)}
              aria-label="Close Cover Page Studio"
              title="Close (Esc)"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
          <div className="cp-editor-pane">
            <div className="cp-tabs-bar">
              <div
                ref={studioTabsRef}
                className="cp-tabs-track"
                role="tablist"
                aria-label="Cover page sections"
              >
                <StudioGlidePill
                  containerRef={studioTabsRef}
                  activeKey={activeTab}
                  activeSelector='[aria-selected="true"]'
                  variant="tab"
                />
                {[
                  { id: 'audit' as const, label: 'Audit Table', title: 'Document summary table and rows', icon: <Table size={13} aria-hidden="true" />, count: auditRows.length },
                  { id: 'header' as const, label: 'Header & Frame', title: 'Title, frame color, and margin', icon: <FileText size={13} aria-hidden="true" /> },
                  { id: 'fields' as const, label: 'Document Fields', title: 'Cover sheet metadata fields', icon: <Sliders size={13} aria-hidden="true" />, count: coverPageConfig.provenance_fields.filter((f) => f.visible).length },
                  { id: 'signoff' as const, label: 'Sign-off Grid', title: 'Approval signature boxes', icon: <PenLine size={13} aria-hidden="true" />, count: coverPageConfig.signoff_boxes.filter((b) => b.visible).length },
                  { id: 'status' as const, label: 'Safety Banner', title: 'Verification banner', icon: <ShieldCheck size={13} aria-hidden="true" /> },
                ].map((tab, tabIdx) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`cp-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={`cp-panel-${tab.id}`}
                      tabIndex={isActive ? 0 : -1}
                      title={tab.title}
                      className="cp-tab-btn"
                      onClick={(e) => {
                        selectTab(tab.id);
                        e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
                      }}
                      onKeyDown={(e) => handleTabKeyDown(e, tabIdx)}
                    >
                      <span
                        key={isActive && tabSwitchSeq > 0 ? `${tab.id}-${tabSwitchSeq}` : tab.id}
                        className={`cp-tab-icon${isActive && tabSwitchSeq > 0 ? ' cp-tab-icon--pop' : ''}`}
                      >
                        {tab.icon}
                      </span>
                      <span className="cp-tab-label" data-label={tab.label}>
                        {tab.label}
                      </span>
                      {typeof tab.count === 'number' && (
                        <span
                          className={`cp-tab-count${tab.count === 0 ? ' cp-tab-count--zero' : ''}`}
                        >
                          <RollingNumber value={tab.count} ariaLive="polite" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cp-editor-body overscroll-contain">
              {activeTab === 'audit' && (
                <CoverPageAuditTab
                  tabSwitchSeq={tabSwitchSeq}
                  tabSlideDir={tabSlideDir}
                  coverPageConfig={coverPageConfig}
                  patchConfig={mutators.patchConfig}
                  auditRows={auditRows}
                  removingRowIds={mutators.removingRowIds}
                  addCustomAuditRow={mutators.addCustomAuditRow}
                  patchCustomAuditRow={mutators.patchCustomAuditRow}
                  removeCustomAuditRow={mutators.removeCustomAuditRow}
                  updateWorkpackSheet={updateWorkpackSheet}
                />
              )}

              {activeTab === 'header' && (
                <CoverPageHeaderTab
                  tabSwitchSeq={tabSwitchSeq}
                  tabSlideDir={tabSlideDir}
                  coverPageConfig={coverPageConfig}
                  patchConfig={mutators.patchConfig}
                  patchHeader={mutators.patchHeader}
                />
              )}

              {activeTab === 'fields' && (
                <CoverPageFieldsTab
                  tabSwitchSeq={tabSwitchSeq}
                  tabSlideDir={tabSlideDir}
                  coverPageConfig={coverPageConfig}
                  removingFieldIdx={mutators.removingFieldIdx}
                  addField={mutators.addField}
                  patchField={mutators.patchField}
                  removeField={mutators.removeField}
                  moveField={mutators.moveField}
                  getResolvedFieldValue={getResolvedFieldValue}
                />
              )}

              {activeTab === 'signoff' && (
                <CoverPageSignoffTab
                  tabSwitchSeq={tabSwitchSeq}
                  tabSlideDir={tabSlideDir}
                  coverPageConfig={coverPageConfig}
                  patchConfig={mutators.patchConfig}
                  removingSignoffIdx={mutators.removingSignoffIdx}
                  addSignoff={mutators.addSignoff}
                  patchSignoff={mutators.patchSignoff}
                  removeSignoff={mutators.removeSignoff}
                  moveSignoff={mutators.moveSignoff}
                />
              )}

              {activeTab === 'status' && (
                <CoverPageBannerTab
                  tabSwitchSeq={tabSwitchSeq}
                  tabSlideDir={tabSlideDir}
                  coverPageConfig={coverPageConfig}
                  patchConfig={mutators.patchConfig}
                  workpackSheetsCount={workpackSheets.length}
                />
              )}
            </div>
          </div>

          <CoverPageLivePreview
            previewCanvasRef={zoom.previewCanvasRef}
            coverPageConfig={coverPageConfig}
            currentFrameHex={currentFrameHex}
            activeTab={activeTab}
            tabSwitchSeq={tabSwitchSeq}
            selectTab={selectTab}
            zoomLevel={zoom.zoomLevel}
            fitToContainer={zoom.fitToContainer}
            showGuides={zoom.showGuides}
            setShowGuides={zoom.setShowGuides}
            isInstantZoom={zoom.isInstantZoom}
            guidesToggleSeq={zoom.guidesToggleSeq}
            setGuidesToggleSeq={zoom.setGuidesToggleSeq}
            stepZoom={zoom.stepZoom}
            applyFitZoom={zoom.applyFitZoom}
            toggleActualSize={zoom.toggleActualSize}
            workpackSheetsCount={workpackSheets.length}
            previewAuditRows={previewAuditRows}
            nowUtcString={nowUtcString}
            getResolvedFieldValue={getResolvedFieldValue}
            onIncludeCoverPage={() => {
              setHeaderToggleSeq((s) => s + 1);
              mutators.patchConfig({ enabled: true });
            }}
          />
        </div>

        <footer className="cp-ftr">
          <div
            className="cp-ftr-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="sr-only">{footerStatusAnnouncement}</span>

            {workpackSheets.length === 0 ? (
              <>
                <span className="cp-ftr-chip cp-ftr-chip--warn" aria-hidden="true">
                  <AlertTriangle size={12} />
                  <span>No sheets added</span>
                </span>
                <span className="cp-ftr-metric" aria-hidden="true">
                  Add sheets from the viewer to export.
                </span>
              </>
            ) : (
              <>
                <span
                  className={`cp-ftr-chip${coverPageConfig.enabled ? ' cp-ftr-chip--on' : ''}`}
                  aria-hidden="true"
                >
                  <span
                    key={headerToggleSeq > 0 ? `ftr-icon-${headerToggleSeq}` : 'ftr-icon-init'}
                    className={`cp-ftr-chip-icon${headerToggleSeq > 0 ? ' cp-ftr-chip-icon--pop' : ''}`}
                  >
                    {coverPageConfig.enabled ? <Check size={12} strokeWidth={2.4} /> : <EyeOff size={12} />}
                  </span>
                  <span className="cp-swap-label">
                    <span data-active={coverPageConfig.enabled ? 'true' : 'false'}>
                      Cover included
                    </span>
                    <span data-active={coverPageConfig.enabled ? 'false' : 'true'}>
                      Cover excluded
                    </span>
                  </span>
                </span>

                <span className="cp-ftr-sep" aria-hidden="true" />

                <span className="cp-ftr-metric" aria-hidden="true">
                  <Layers size={14} className="cp-ftr-metric-icon" />
                  <span className="cp-ftr-stats">
                    <span className="cp-ftr-stat">
                      <strong className="cp-ftr-num">
                        <RollingNumber value={workpackSheets.length} ariaLive="off" />
                      </strong>
                      <span>{sheetCountLabel}</span>
                    </span>
                    <span className="cp-ftr-dot">·</span>
                    <span className="cp-ftr-stat">
                      <strong className="cp-ftr-num">
                        <RollingNumber value={uniqueDocIds.length} ariaLive="off" />
                      </strong>
                      <span>{sourceFileCountLabel}</span>
                    </span>
                  </span>
                </span>
              </>
            )}
          </div>

          <div className="cp-ftr-actions">
            <button
              type="button"
              onClick={() => setCoverPageModal(false)}
              className="btn-ghost cp-ftr-done-btn"
              title="Close and keep your edits (Esc)"
            >
              Done
            </button>

            <MagneticButton
              type="button"
              onClick={() => {
                setCoverPageModal(false);
                triggerExport();
              }}
              disabled={workpackSheets.length === 0 || isExporting}
              className="btn-primary btn-download cp-ftr-export-btn"
              style={{ position: 'relative', overflow: 'hidden' }}
              title={
                workpackSheets.length === 0
                  ? 'Add at least one sheet to your WorkPack before exporting'
                  : 'Export WorkPack PDF'
              }
            >
              <ButtonProgressFill active={isExporting} />
              {isExporting ? (
                <>
                  <OrigamiFoldLoader size="xs" />
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <Download size={15} aria-hidden="true" />
                  <span>Export WorkPack</span>
                </>
              )}
            </MagneticButton>
          </div>
        </footer>
      </div>

      <CoverPageTemplateManagerModal
        isOpen={templateManagerOpen}
        onClose={() => setTemplateManagerOpen(false)}
        currentConfig={coverPageConfig}
        activeTemplateId={matchingTemplateId}
        onApplyTemplate={(tmpl) => {
          applyTemplateConfig(tmpl);
          setTemplateManagerOpen(false);
        }}
      />

      <QuickSaveTemplateModal
        open={quickSaveModalOpen}
        name={quickSaveName}
        badge={quickSaveBadge}
        onNameChange={setQuickSaveName}
        onBadgeChange={setQuickSaveBadge}
        onClose={() => setQuickSaveModalOpen(false)}
        onSubmit={handleQuickSaveTemplate}
      />

      <Toast
        open={Boolean(studioToast)}
        toastKey={studioToast?.id}
        message={studioToast?.message ?? ''}
        kind="success"
        durationMs={3000}
        scoped
        onDismiss={() => setStudioToast(null)}
      />
    </div>
  );
};
