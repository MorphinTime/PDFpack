'use client';

import React, { useState } from 'react';
import styles from './login.module.css';

export type WorkflowStepId = 'upload' | 'search' | 'markup' | 'workpack';

interface WorkflowStep {
  id: WorkflowStepId;
  index: string;
  label: string;
  description: string;
}

const DEFAULT_SUBLINE = 'One local workspace for P&IDs, scans, and WorkPacks.';

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: 'upload',
    index: '01',
    label: 'Upload',
    description: 'Drop in large P&IDs, manuals, or scanned PDFs.',
  },
  {
    id: 'search',
    index: '02',
    label: 'Search',
    description: 'Find exact tags and lookalikes across every sheet.',
  },
  {
    id: 'markup',
    index: '03',
    label: 'Markup',
    description: 'Box or highlight hits with exact coordinates.',
  },
  {
    id: 'workpack',
    index: '04',
    label: 'WorkPack',
    description: 'Export selected pages with a cover sheet.',
  },
];

interface WorkflowDockProps {
  onHighlightStep?: (step: WorkflowStepId | null) => void;
}

/**
 * Full-width bottom engineering dock for the login hero pane.
 * - Replaces the floating corner card so text never collides with the diagonal sheet edge.
 * - Uses ui-effect-skill's "Checkout Steps — Draw, fill, wake" GPU scaleX() connector rail.
 * - Hovering, focusing, or clicking any step previews its one-line role and optionally
 *   highlights the real red-pencil callout box on the P&ID photo.
 */
export function WorkflowDock({ onHighlightStep }: WorkflowDockProps) {
  const [hoveredId, setHoveredId] = useState<WorkflowStepId | null>(null);
  const [pinnedId, setPinnedId] = useState<WorkflowStepId | null>(null);

  const activeId = hoveredId ?? pinnedId;
  const activeIdx = activeId
    ? WORKFLOW_STEPS.findIndex((s) => s.id === activeId)
    : -1;
  const activeStep = activeIdx >= 0 ? WORKFLOW_STEPS[activeIdx] : null;

  const notify = (step: WorkflowStepId | null) => {
    onHighlightStep?.(step);
  };

  const handleEnter = (id: WorkflowStepId) => {
    setHoveredId(id);
    notify(id);
  };

  const handleLeave = () => {
    setHoveredId(null);
    notify(pinnedId);
  };

  const handleTogglePin = (id: WorkflowStepId) => {
    setPinnedId((prev) => {
      const next = prev === id ? null : id;
      notify(next ?? hoveredId);
      return next;
    });
  };

  return (
    <div
      className={styles.workflowDock}
      data-workflow-dock="true"
      onMouseLeave={handleLeave}
    >
      <div className={styles.dockTopRow}>
        <h1 className={styles.dockHeadline}>
          Still missing text in engineering drawings?
        </h1>
        <p
          key={activeStep ? activeStep.id : 'default'}
          className={styles.dockSubline}
          aria-live="polite"
        >
          {activeStep ? activeStep.description : DEFAULT_SUBLINE}
        </p>
      </div>

      <ol
        className={styles.dockRail}
        aria-label="PDFpack workflow steps"
        data-interacting={activeIdx >= 0 ? 'true' : undefined}
      >
        {WORKFLOW_STEPS.map((step, idx) => {
          const isSelected = activeId === step.id;
          const isReached = activeIdx >= idx;
          const isConnectorFilled = activeIdx > idx;

          return (
            <li
              key={step.id}
              className={[
                styles.dockStepItem,
                idx === WORKFLOW_STEPS.length - 1 ? styles.dockStepItemLast : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <button
                type="button"
                className={[
                  styles.dockStepBtn,
                  isSelected ? styles.dockStepBtnActive : '',
                  isReached ? styles.dockStepBtnReached : '',
                  styles[`dockWake${idx + 1}`],
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-pressed={pinnedId === step.id}
                onMouseEnter={() => handleEnter(step.id)}
                onFocus={() => handleEnter(step.id)}
                onBlur={() => {
                  setHoveredId(null);
                  notify(pinnedId);
                }}
                onClick={() => handleTogglePin(step.id)}
              >
                <span className={styles.dockStepNum}>{step.index}</span>
                <span className={styles.dockStepLabel}>{step.label}</span>
              </button>

              {idx < WORKFLOW_STEPS.length - 1 && (
                <span className={styles.dockConnector} aria-hidden="true">
                  <span
                    className={[
                      styles.dockConnectorFill,
                      styles[`dockFill${idx + 1}`],
                      isConnectorFilled ? styles.dockConnectorFillOn : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
