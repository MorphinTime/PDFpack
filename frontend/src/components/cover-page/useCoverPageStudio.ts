'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computePreviewFitZoom } from '../../lib/scrollAffordance';
import {
  COMMON_DOCUMENT_TYPES,
  CoverPageConfig,
  CoverPageCustomRowConfig,
  CoverPageFieldConfig,
  CoverPageSignoffConfig,
  CoverPageTemplate,
  DEFAULT_COVER_PAGE_CONFIG,
  DocumentMeta,
  WorkPackSheetItem,
  inferDocumentType,
} from '../../types';
import {
  TEMPLATES_CHANGED_EVENT,
  createCustomTemplate,
  getAllTemplates,
} from '../../utils/coverPageTemplateStorage';
import { useWorkstationStore } from '../../store/useWorkstationStore';

export interface AuditRowItem {
  id: string;
  idx: number;
  docType: string;
  filename: string;
  slicesDisplay: string;
  rawPages: number[] | string;
  sheets: WorkPackSheetItem[];
  isCustom: boolean;
  visible: boolean;
}

export function useCoverPagePreviewZoom(coverPageModalOpen: boolean) {
  const previewCanvasRef = useRef<HTMLDivElement | null>(null);
  const resizeSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(72);
  const [fitToContainer, setFitToContainer] = useState<boolean>(true);
  const [showGuides, setShowGuides] = useState<boolean>(false);
  const [isInstantZoom, setIsInstantZoom] = useState<boolean>(true);
  const [guidesToggleSeq, setGuidesToggleSeq] = useState<number>(0);

  const computeFitZoom = useCallback(() => {
    const el = previewCanvasRef.current;
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const stage = el.querySelector<HTMLElement>('.cp-pv-stage');
    const stageGap = stage ? parseFloat(window.getComputedStyle(stage).rowGap) || 8 : 8;
    const caption = el.querySelector<HTMLElement>('.cp-pv-caption');
    const captionH = caption ? caption.offsetHeight : 16;
    return computePreviewFitZoom({
      containerWidth: el.clientWidth,
      containerHeight: el.clientHeight,
      paddingX: padX,
      paddingY: padY,
      captionHeight: captionH,
      stageGap,
    });
  }, []);

  useLayoutEffect(() => {
    if (!coverPageModalOpen || !fitToContainer) return;
    const nextFit = computeFitZoom();
    if (nextFit === null) return;
    const raf = requestAnimationFrame(() => {
      setIsInstantZoom(true);
      setZoomLevel(nextFit);
    });
    return () => cancelAnimationFrame(raf);
  }, [coverPageModalOpen, fitToContainer, computeFitZoom]);

  useEffect(() => {
    if (!coverPageModalOpen) return;
    const el = previewCanvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const applyObservedFit = () => {
      if (!fitToContainer) return;
      const nextFit = computeFitZoom();
      if (nextFit === null) return;
      setIsInstantZoom(true);
      setZoomLevel(nextFit);
      if (resizeSettleTimerRef.current) clearTimeout(resizeSettleTimerRef.current);
      resizeSettleTimerRef.current = setTimeout(() => {
        setIsInstantZoom(false);
      }, 140);
    };
    const ro = new ResizeObserver(applyObservedFit);
    ro.observe(el);
    const caption = el.querySelector<HTMLElement>('.cp-pv-caption');
    if (caption) ro.observe(caption);
    return () => {
      ro.disconnect();
      if (resizeSettleTimerRef.current) clearTimeout(resizeSettleTimerRef.current);
    };
  }, [coverPageModalOpen, fitToContainer, computeFitZoom]);

  useEffect(() => {
    if (!coverPageModalOpen) return;
    const el = previewCanvasRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 5 : -5;
      setFitToContainer(false);
      setIsInstantZoom(true);
      setZoomLevel((z) => Math.max(40, Math.min(160, z + delta)));
      if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = setTimeout(() => {
        setIsInstantZoom(false);
      }, 140);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      if (wheelSettleTimerRef.current) clearTimeout(wheelSettleTimerRef.current);
    };
  }, [coverPageModalOpen]);

  const stepZoom = useCallback((delta: number) => {
    setFitToContainer(false);
    setIsInstantZoom(false);
    setZoomLevel((z) => Math.max(40, Math.min(160, z + delta)));
  }, []);

  const applyFitZoom = useCallback(() => {
    setFitToContainer(true);
    setIsInstantZoom(false);
    const nextFit = computeFitZoom();
    if (nextFit !== null) setZoomLevel(nextFit);
  }, [computeFitZoom]);

  const toggleActualSize = useCallback(() => {
    if (fitToContainer || zoomLevel !== 100) {
      setFitToContainer(false);
      setIsInstantZoom(false);
      setZoomLevel(100);
    } else {
      applyFitZoom();
    }
  }, [fitToContainer, zoomLevel, applyFitZoom]);

  return {
    previewCanvasRef,
    zoomLevel,
    fitToContainer,
    showGuides,
    setShowGuides,
    isInstantZoom,
    guidesToggleSeq,
    setGuidesToggleSeq,
    stepZoom,
    applyFitZoom,
    toggleActualSize,
  };
}

export function useCoverPageAuditRows(
  workpackSheets: WorkPackSheetItem[],
  coverPageConfig: CoverPageConfig
) {
  const auditRows = useMemo<AuditRowItem[]>(() => {
    const sortBy = coverPageConfig.audit_table_sort_by || 'idx';
    const sortOrder = coverPageConfig.audit_table_sort_order || 'asc';
    const rowMode = coverPageConfig.audit_table_row_mode || 'by_document';

    let constituentRows: AuditRowItem[] = [];

    if (workpackSheets && workpackSheets.length > 0) {
      if (rowMode === 'by_slice') {
        constituentRows = workpackSheets.map((sheet, i) => ({
          id: sheet.id,
          idx: i + 1,
          docType: sheet.documentType || inferDocumentType(sheet.documentName),
          filename: sheet.documentName,
          slicesDisplay: sheet.sliceName ? `P.${sheet.pageNumber} (${sheet.sliceName})` : `[${sheet.pageNumber}]`,
          rawPages: [sheet.pageNumber],
          sheets: [sheet],
          isCustom: false,
          visible: true,
        }));
      } else {
        const grouped: Record<string, {
          idx: number;
          docType: string;
          filename: string;
          pages: number[];
          sheets: WorkPackSheetItem[];
        }> = {};

        let idxCounter = 0;
        for (const s of workpackSheets) {
          const docType = s.documentType || inferDocumentType(s.documentName);
          const groupKey = s.documentId;
          if (!grouped[groupKey]) {
            idxCounter++;
            grouped[groupKey] = {
              idx: idxCounter,
              docType,
              filename: s.documentName,
              pages: [],
              sheets: [],
            };
          }
          if (!grouped[groupKey].pages.includes(s.pageNumber)) {
            grouped[groupKey].pages.push(s.pageNumber);
          }
          grouped[groupKey].sheets.push(s);
        }

        constituentRows = Object.entries(grouped).map(([key, g]) => ({
          id: key,
          idx: g.idx,
          docType: g.docType,
          filename: g.filename,
          slicesDisplay: `[${g.pages.join(', ')}]`,
          rawPages: g.pages,
          sheets: g.sheets,
          isCustom: false,
          visible: true,
        }));
      }
    }

    const customRows: AuditRowItem[] = (coverPageConfig.custom_audit_rows || []).map((crow, cIdx) => ({
      id: crow.id,
      idx: constituentRows.length + cIdx + 1,
      docType: crow.doc_type || 'Technical Document',
      filename: crow.document_name || 'Additional Reference Document',
      slicesDisplay: crow.pages || 'Ref',
      rawPages: crow.pages || 'Ref',
      sheets: [],
      isCustom: true,
      visible: crow.visible !== false,
    }));

    const allRows = [...constituentRows, ...customRows];

    allRows.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'doc_type') {
        cmp = a.docType.localeCompare(b.docType);
        if (cmp === 0) cmp = a.filename.localeCompare(b.filename);
      } else if (sortBy === 'document_name') {
        cmp = a.filename.localeCompare(b.filename);
      } else if (sortBy === 'slices') {
        cmp = a.slicesDisplay.localeCompare(b.slicesDisplay);
      } else {
        cmp = a.idx - b.idx;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });

    return allRows;
  }, [
    workpackSheets,
    coverPageConfig.audit_table_sort_by,
    coverPageConfig.audit_table_sort_order,
    coverPageConfig.audit_table_row_mode,
    coverPageConfig.custom_audit_rows,
  ]);

  const previewAuditRows = useMemo(
    () => auditRows.filter((r) => r.visible !== false),
    [auditRows]
  );

  return { auditRows, previewAuditRows };
}

export function useCoverPageTemplates(
  coverPageConfig: CoverPageConfig,
  setCoverPageConfig: (cfg: CoverPageConfig) => void,
  showStudioToast: (msg: string) => void
) {
  const [templatesList, setTemplatesList] = useState<CoverPageTemplate[]>([]);

  useEffect(() => {
    const handleSync = () => setTemplatesList(getAllTemplates());
    const initTimer = window.setTimeout(handleSync, 0);
    window.addEventListener(TEMPLATES_CHANGED_EVENT, handleSync);
    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener(TEMPLATES_CHANGED_EVENT, handleSync);
    };
  }, []);

  const matchingTemplateId = useMemo(() => {
    const { enabled: _currEnabled, ...currRest } = coverPageConfig;
    void _currEnabled;
    const currentKey = JSON.stringify(currRest);
    for (const tmpl of templatesList) {
      const merged = { ...DEFAULT_COVER_PAGE_CONFIG, ...tmpl.config };
      const { enabled: _tmplEnabled, ...tmplRest } = merged;
      void _tmplEnabled;
      if (JSON.stringify(tmplRest) === currentKey) {
        return tmpl.id;
      }
    }
    return null;
  }, [coverPageConfig, templatesList]);

  const applyTemplateConfig = useCallback(
    (template: CoverPageTemplate) => {
      setCoverPageConfig({
        ...DEFAULT_COVER_PAGE_CONFIG,
        ...template.config,
        enabled: true,
      });
      showStudioToast(`Applied template: "${template.name}"`);
    },
    [setCoverPageConfig, showStudioToast]
  );

  const saveQuickTemplate = useCallback(
    (name: string, badge: string) => {
      const created = createCustomTemplate({
        name: name.trim(),
        badge: badge.trim() || 'Custom',
        config: coverPageConfig,
      });
      showStudioToast(`Saved template "${created.name}"`);
      return created;
    },
    [coverPageConfig, showStudioToast]
  );

  return {
    templatesList,
    matchingTemplateId,
    applyTemplateConfig,
    saveQuickTemplate,
  };
}

export function useCoverPageMutators(
  coverPageConfig: CoverPageConfig,
  setCoverPageConfig: (cfg: CoverPageConfig) => void,
  showStudioToast: (msg: string) => void
) {
  const [removingRowIds, setRemovingRowIds] = useState<Set<string>>(() => new Set());
  const [removingFieldIdx, setRemovingFieldIdx] = useState<number | null>(null);
  const [removingSignoffIdx, setRemovingSignoffIdx] = useState<number | null>(null);
  const removeTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = removeTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const patchConfig = useCallback(
    (patch: Partial<CoverPageConfig>) => {
      setCoverPageConfig({ ...coverPageConfig, ...patch });
    },
    [coverPageConfig, setCoverPageConfig]
  );

  const patchHeader = (key: 'title' | 'subtitle', val: string) => {
    patchConfig({ header: { ...coverPageConfig.header, [key]: val } });
  };

  const patchField = (idx: number, patch: Partial<CoverPageFieldConfig>) => {
    const next = coverPageConfig.provenance_fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    patchConfig({ provenance_fields: next });
  };

  const addCustomAuditRow = () => {
    const newRow: CoverPageCustomRowConfig = {
      id: `custom-row-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      doc_type: 'Specification',
      document_name: 'Supplemental Reference Document.pdf',
      pages: 'Ref Only',
      visible: true,
    };
    const next = [...(coverPageConfig.custom_audit_rows || []), newRow];
    patchConfig({ custom_audit_rows: next });
    showStudioToast('Added custom row');
  };

  const patchCustomAuditRow = (rowId: string, patch: Partial<CoverPageCustomRowConfig>) => {
    const next = (coverPageConfig.custom_audit_rows || []).map((r) =>
      r.id === rowId ? { ...r, ...patch } : r
    );
    patchConfig({ custom_audit_rows: next });
  };

  const removeCustomAuditRow = (rowId: string) => {
    if (removingRowIds.has(rowId)) return;
    setRemovingRowIds((prev) => {
      const nextSet = new Set(prev);
      nextSet.add(rowId);
      return nextSet;
    });
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(rowId);
      const currentRows = useWorkstationStore.getState().coverPageConfig.custom_audit_rows || [];
      const nextRows = currentRows.filter((r) => r.id !== rowId);
      useWorkstationStore.getState().setCoverPageConfig({
        ...useWorkstationStore.getState().coverPageConfig,
        custom_audit_rows: nextRows,
      });
      setRemovingRowIds((prev) => {
        const nextSet = new Set(prev);
        nextSet.delete(rowId);
        return nextSet;
      });
      showStudioToast('Removed custom row');
    }, 240);
    removeTimersRef.current.set(rowId, timer);
  };

  const addField = () => {
    patchConfig({
      provenance_fields: [
        ...coverPageConfig.provenance_fields,
        { label: 'Custom Specification:', value: '', visible: true },
      ],
    });
    showStudioToast('Added metadata field');
  };

  const removeField = (idx: number) => {
    if (removingFieldIdx !== null) return;
    setRemovingFieldIdx(idx);
    const timerKey = `field-${idx}`;
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(timerKey);
      const current = useWorkstationStore.getState().coverPageConfig;
      useWorkstationStore.getState().setCoverPageConfig({
        ...current,
        provenance_fields: current.provenance_fields.filter((_, i) => i !== idx),
      });
      setRemovingFieldIdx(null);
      showStudioToast('Removed metadata field');
    }, 240);
    removeTimersRef.current.set(timerKey, timer);
  };

  const moveField = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...coverPageConfig.provenance_fields];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    patchConfig({ provenance_fields: arr });
  };

  const patchSignoff = (idx: number, patch: Partial<CoverPageSignoffConfig>) => {
    const next = coverPageConfig.signoff_boxes.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    patchConfig({ signoff_boxes: next });
  };

  const addSignoff = () => {
    if (coverPageConfig.signoff_boxes.length >= 5) return;
    patchConfig({
      signoff_boxes: [
        ...coverPageConfig.signoff_boxes,
        { role_label: 'QA / Field Engineer', name: null, visible: true, include_signature_line: true, include_date: true },
      ],
    });
    showStudioToast('Added approval box');
  };

  const removeSignoff = (idx: number) => {
    if (removingSignoffIdx !== null) return;
    setRemovingSignoffIdx(idx);
    const timerKey = `signoff-${idx}`;
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(timerKey);
      const current = useWorkstationStore.getState().coverPageConfig;
      useWorkstationStore.getState().setCoverPageConfig({
        ...current,
        signoff_boxes: current.signoff_boxes.filter((_, i) => i !== idx),
      });
      setRemovingSignoffIdx(null);
      showStudioToast('Removed approval box');
    }, 240);
    removeTimersRef.current.set(timerKey, timer);
  };

  const moveSignoff = (from: number, to: number) => {
    if (from === to) return;
    const arr = [...coverPageConfig.signoff_boxes];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    patchConfig({ signoff_boxes: arr });
  };

  return {
    removingRowIds,
    removingFieldIdx,
    removingSignoffIdx,
    patchConfig,
    patchHeader,
    patchField,
    addCustomAuditRow,
    patchCustomAuditRow,
    removeCustomAuditRow,
    addField,
    removeField,
    moveField,
    patchSignoff,
    addSignoff,
    removeSignoff,
    moveSignoff,
  };
}

export function resolveCoverFieldValue(
  field: CoverPageFieldConfig,
  activeDoc: DocumentMeta | null,
  workpackSheets: WorkPackSheetItem[],
  nowUtcString: string,
  primaryDocName: string,
  uniqueDocNamesCount: number,
  mockSha256: string
): string {
  if (field.value !== null && field.value !== '') return field.value;
  const lbl = field.label.toLowerCase();
  if (lbl.includes('identifier') || lbl.includes('id')) {
    return activeDoc ? `EXP-${activeDoc.document_id.substring(0, 8).toUpperCase()}` : 'EXP-98B2C4E1';
  }
  if (lbl.includes('timestamp') || lbl.includes('date')) return nowUtcString;
  if (lbl.includes('sha') || lbl.includes('digest')) return mockSha256.substring(0, 32) + '...';
  if (lbl.includes('source') || lbl.includes('file')) {
    return uniqueDocNamesCount > 1
      ? `${uniqueDocNamesCount} master documents (${primaryDocName}, ...)`
      : primaryDocName;
  }
  if (lbl.includes('sheet') || lbl.includes('page') || lbl.includes('constituent')) {
    return `${workpackSheets.length} pages compiled losslessly`;
  }
  if (lbl.includes('reviewer') || lbl.includes('authoriz')) return 'Lead Project Engineer';
  return '(Computed at export)';
}

export { COMMON_DOCUMENT_TYPES };
