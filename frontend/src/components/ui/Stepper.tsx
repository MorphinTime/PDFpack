'use client';

import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';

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
        const icon =
          step.state === 'completed' ? (
            <Check size={11} strokeWidth={2.8} aria-hidden="true" />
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
