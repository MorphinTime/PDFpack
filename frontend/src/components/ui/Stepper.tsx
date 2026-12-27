'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';

export type StepState = 'upcoming' | 'current' | 'completed' | 'error' | 'disabled';

export interface StepItem {
  id: string;
  label: string;
  state: StepState;
  onClick?: () => void;
}

export interface StepperProps {
  steps: ReadonlyArray<StepItem>;
  orientation?: 'horizontal' | 'vertical';
  ariaLabel?: string;
  className?: string;
}

export const Stepper: React.FC<StepperProps> = ({
  steps,
  orientation = 'horizontal',
  ariaLabel = 'Progress steps',
  className,
}) => {
  const isVertical = orientation === 'vertical';

  return (
    <ol
      className={`ui-stepper${isVertical ? ' ui-stepper--vertical' : ''}${className ? ` ${className}` : ''}`}
      style={
        !isVertical ? { gridTemplateColumns: `repeat(${Math.max(1, steps.length)}, minmax(0, 1fr))` } : undefined
      }
      aria-label={ariaLabel}
    >
      {steps.map((step, idx) => {
        const prevCompleted = idx > 0 && steps[idx - 1].state === 'completed';
        const icon =
          step.state === 'completed' ? (
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path
                className="ui-step-tick"
                d="M2.2 6.3L4.8 8.9L9.8 3.4"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : step.state === 'error' ? (
            <AlertTriangle size={10} aria-hidden="true" />
          ) : (
            idx + 1
          );

        return (
          <li
            key={step.id}
            className="ui-step"
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
          >
            {!isVertical && idx > 0 && (
              <span className="ui-step-connector" aria-hidden="true">
                <span
                  className="ui-step-connector-fill"
                  data-filled={prevCompleted ? 'true' : 'false'}
                />
              </span>
            )}
            {step.onClick ? (
              <button
                type="button"
                className="ui-step-btn"
                disabled={step.state === 'disabled'}
                onClick={step.onClick}
              >
                <span className="ui-step-node">{icon}</span>
                <span className="ui-step-label">{step.label}</span>
              </button>
            ) : (
              <>
                <span className="ui-step-node">{icon}</span>
                <span className="ui-step-label">{step.label}</span>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
};
