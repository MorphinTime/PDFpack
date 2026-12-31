'use client';

import React, { useState } from 'react';
import { Eye, EyeOff, GripVertical, Plus, Trash2 } from 'lucide-react';
import type { CoverPageConfig, CoverPageFieldConfig } from '../../types';
import { RollingNumber } from '../RollingNumber';

interface CoverPageFieldsTabProps {
  tabSwitchSeq: number;
  tabSlideDir: 'initial' | 'from-right' | 'from-left';
  coverPageConfig: CoverPageConfig;
  removingFieldIdx: number | null;
  addField: () => void;
  patchField: (idx: number, patch: Partial<CoverPageFieldConfig>) => void;
  removeField: (idx: number) => void;
  moveField: (from: number, to: number) => void;
  getResolvedFieldValue: (field: CoverPageFieldConfig) => string;
}

export const CoverPageFieldsTab: React.FC<CoverPageFieldsTabProps> = ({
  tabSwitchSeq,
  tabSlideDir,
  coverPageConfig,
  removingFieldIdx,
  addField,
  patchField,
  removeField,
  moveField,
  getResolvedFieldValue,
}) => {
  const [dragFieldIdx, setDragFieldIdx] = useState<number | null>(null);
  const [dragOverFieldIdx, setDragOverFieldIdx] = useState<number | null>(null);

  return (
    <div
      key={`fields-${tabSwitchSeq}`}
      id="cp-panel-fields"
      role="tabpanel"
      aria-labelledby="cp-tab-fields"
      className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
    >
      <div className="cp-card cp-rows-card">
        <div className="cp-rows-header">
          <div className="cp-rows-heading">
            <span>Document metadata fields</span>
            <span className="cp-rows-badge">
              <RollingNumber value={coverPageConfig.provenance_fields.length} ariaLive="polite" />
            </span>
          </div>
          {coverPageConfig.provenance_fields.length > 0 && (
            <button
              type="button"
              className="btn-primary cp-add-btn"
              onClick={addField}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Add field</span>
            </button>
          )}
        </div>

        {coverPageConfig.provenance_fields.length === 0 ? (
          <div className="cp-empty-state">
            <div className="cp-empty-wireframe" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '32px 1fr', gap: '6px', alignItems: 'center' }}>
                  <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" />
                  <span className="cp-empty-wireframe-bar" style={{ width: i === 1 ? '68%' : '92%' }} />
                </div>
              ))}
            </div>
            <div className="cp-empty-title">No metadata fields yet</div>
            <div className="cp-empty-desc">
              Add a field to display document details on the cover page.
            </div>
            <button
              type="button"
              className="btn-primary cp-empty-cta"
              onClick={addField}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Add field</span>
            </button>
          </div>
        ) : (
          <div className="cp-table-scroll overscroll-contain" style={{ maxHeight: '460px' }}>
            <div className="cp-table-head cp-fields-head">
              <span />
              <span>Label</span>
              <span>Value</span>
              <span style={{ textAlign: 'center' }}>Actions</span>
            </div>

            <div className="cp-fields-list">
              {coverPageConfig.provenance_fields.map((f, idx) => {
                const isRemoving = removingFieldIdx === idx;
                const isDropAbove = dragFieldIdx !== null && dragOverFieldIdx === idx && dragFieldIdx > idx;
                const isDropBelow = dragFieldIdx !== null && dragOverFieldIdx === idx && dragFieldIdx < idx;
                return (
                  <div
                    key={idx}
                    className={`cp-list-slot${isRemoving ? ' cp-list-slot--removing' : ''}`}
                    style={{ animationDelay: `${Math.min(idx, 6) * 50}ms` }}
                  >
                    <div
                      draggable
                      onDragStart={() => setDragFieldIdx(idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragFieldIdx !== null && dragFieldIdx !== idx) setDragOverFieldIdx(idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverFieldIdx === idx) setDragOverFieldIdx(null);
                      }}
                      onDrop={() => {
                        if (dragFieldIdx !== null) moveField(dragFieldIdx, idx);
                        setDragFieldIdx(null);
                        setDragOverFieldIdx(null);
                      }}
                      onDragEnd={() => {
                        setDragFieldIdx(null);
                        setDragOverFieldIdx(null);
                      }}
                      className={[
                        'cp-drag-card',
                        'cp-fields-row',
                        dragFieldIdx === idx ? 'cp-drag-card--dragging' : '',
                        isDropAbove ? 'cp-drag-card--over-above' : '',
                        isDropBelow ? 'cp-drag-card--over-below' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{ opacity: f.visible ? 1 : 0.48 }}
                    >
                      <span className="cp-drag-handle" aria-hidden="true">
                        <GripVertical size={14} />
                      </span>

                      <input
                        type="text"
                        aria-label={`Field ${idx + 1} label`}
                        value={f.label}
                        onChange={(e) => patchField(idx, { label: e.target.value })}
                        placeholder="Field label"
                        className="cp-input cp-input--compact"
                        style={{ fontWeight: 600 }}
                      />

                      <input
                        type="text"
                        aria-label={`Field ${idx + 1} value`}
                        value={f.value ?? ''}
                        onChange={(e) => patchField(idx, { value: e.target.value === '' ? null : e.target.value })}
                        placeholder={`Auto: ${getResolvedFieldValue(f)}`}
                        className="cp-input cp-input--compact cp-input--mono"
                      />

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                        <button
                          type="button"
                          aria-label={f.visible ? `Hide field ${idx + 1}` : `Show field ${idx + 1}`}
                          aria-pressed={f.visible}
                          className={`cp-row-icon-btn${f.visible ? ' cp-row-icon-btn--active' : ''}`}
                          onClick={() => patchField(idx, { visible: !f.visible })}
                          title={f.visible ? 'Hide field on cover page' : 'Show field on cover page'}
                        >
                          {f.visible ? (
                            <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                          ) : (
                            <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove field ${idx + 1}`}
                          className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                          onClick={() => removeField(idx)}
                          title="Remove field"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
