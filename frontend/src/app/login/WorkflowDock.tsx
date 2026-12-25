'use client';

import React from 'react';
import {
  Upload,
  Search,
  SquareSlash,
  Layers,
  Pause,
  Play,
} from 'lucide-react';
import styles from './login.module.css';

export type WorkflowStepId = 'upload' | 'search' | 'markup' | 'workpack';

export interface WorkflowStepDef {
  id: WorkflowStepId;
  label: string;
  description: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
}

export const WORKFLOW_STEPS: WorkflowStepDef[] = [
  {
    id: 'upload',
    label: 'Upload',
    description: 'Drop in P&IDs, manuals, or scanned PDFs',
    Icon: Upload,
  },
  {
    id: 'search',
    label: 'Search',
    description: 'Find exact tags and lookalikes across sheets',
    Icon: Search,
  },
  {
    id: 'markup',
    label: 'Markup',
    description: 'Box or highlight hits with exact coordinates',
    Icon: SquareSlash,
  },
  {
    id: 'workpack',
    label: 'WorkPack',
    description: 'Export selected pages with a cover sheet',
    Icon: Layers,
  },
];

interface WorkflowDockProps {
  activeStep: WorkflowStepId;
  isPlaying: boolean;
  stepDurationMs: number;
  cycleKey: number;
  onSelectStep: (step: WorkflowStepId) => void;
  onTogglePlay: () => void;
  onHoverChange: (hovering: boolean) => void;
}

/**
 * Light-theme bottom workflow strip using PDFpack's exact design tokens
 * (--surface, --canvas, --neutral-1, --ink, --primary) and workstation lucide icons.
 * Auto-advances through Upload -> Search -> Markup -> WorkPack with a GPU scaleX()
 * progress connector and includes pause/play + direct step selection for accessibility.
 */
export function WorkflowDock({
  activeStep,
  isPlaying,
  stepDurationMs,
  cycleKey,
  onSelectStep,
  onTogglePlay,
  onHoverChange,
}: WorkflowDockProps) {
  const activeIdx = WORKFLOW_STEPS.findIndex((s) => s.id === activeStep);
  const current = WORKFLOW_STEPS[activeIdx] ?? WORKFLOW_STEPS[0];

  return (
    <div
      className={styles.workflowDock}
      data-workflow-dock="true"
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}
    >
      <div className={styles.dockTopRow}>
        <h1 className={styles.dockHeadline}>
          Still missing text in engineering drawings?
        </h1>
        <div className={styles.dockMetaRight}>
          <p
            key={current.id}
            className={styles.dockSubline}
            aria-live="polite"
          >
            {current.description}
          </p>
          <button
            type="button"
            className={styles.dockPlayToggle}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause workflow preview' : 'Play workflow preview'}
            aria-pressed={!isPlaying}
            title={isPlaying ? 'Pause preview' : 'Play preview'}
          >
            {isPlaying ? (
              <Pause size={13} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Play size={13} strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <ol className={styles.dockRail} aria-label="PDFpack workflow steps">
        {WORKFLOW_STEPS.map((step, idx) => {
          const { Icon } = step;
          const isActive = idx === activeIdx;
          const isCompleted = idx < activeIdx;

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
                  isActive ? styles.dockStepBtnActive : '',
                  isCompleted ? styles.dockStepBtnDone : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => onSelectStep(step.id)}
              >
                <Icon size={14} strokeWidth={1.5} className={styles.dockStepIcon} aria-hidden="true" />
                <span>{step.label}</span>
              </button>

              {idx < WORKFLOW_STEPS.length - 1 && (
                <span className={styles.dockConnector} aria-hidden="true">
                  {isCompleted ? (
                    <span className={`${styles.dockConnectorFill} ${styles.dockConnectorFillDone}`} />
                  ) : isActive && isPlaying ? (
                    <span
                      key={`${step.id}-${cycleKey}`}
                      className={`${styles.dockConnectorFill} ${styles.dockConnectorFillAnimating}`}
                      style={{ animationDuration: `${stepDurationMs}ms` }}
                    />
                  ) : null}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
