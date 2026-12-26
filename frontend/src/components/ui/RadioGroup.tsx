'use client';

import React, { useId, useRef } from 'react';
import { AlertCircle } from 'lucide-react';

export interface RadioOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string | number> {
  name?: string;
  ariaLabel: string;
  options: ReadonlyArray<RadioOption<T>>;
  value: T;
  onChange: (next: T) => void;
  direction?: 'row' | 'column';
  error?: boolean | string;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
}

export function RadioGroup<T extends string | number>({
  name,
  ariaLabel,
  options,
  value,
  onChange,
  direction = 'column',
  error = false,
  disabled = false,
  readOnly = false,
  className,
}: RadioGroupProps<T>) {
  const autoName = useId();
  const groupName = name ?? autoName;
  const helperId = `${autoName}-helper`;
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const hasError = Boolean(error);
  const errorMessage = typeof error === 'string' ? error : undefined;

  const moveFocus = (currentIdx: number, delta: number) => {
    const enabled = options
      .map((opt, idx) => ({ opt, idx }))
      .filter(({ opt }) => !disabled && !opt.disabled);
    if (enabled.length === 0) return;
    const pos = enabled.findIndex((item) => item.idx === currentIdx);
    const nextPos = pos >= 0 ? (pos + delta + enabled.length) % enabled.length : 0;
    const next = enabled[nextPos];
    inputRefs.current[next.idx]?.focus();
    if (!readOnly) onChange(next.opt.value);
  };

  return (
    <fieldset
      className={`ui-radio-group${direction === 'row' ? ' ui-radio-group--row' : ''}${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel}
      aria-invalid={hasError ? 'true' : undefined}
      aria-describedby={errorMessage ? helperId : undefined}
    >
      {options.map((opt, idx) => {
        const isChecked = opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        const optId = `${groupName}-${idx}`;

        return (
          <label
            key={String(opt.value)}
            htmlFor={optId}
            className="ui-radio-label"
            data-disabled={isDisabled ? 'true' : undefined}
            data-readonly={readOnly ? 'true' : undefined}
            data-error={hasError ? 'true' : undefined}
          >
            <input
              ref={(el) => {
                inputRefs.current[idx] = el;
              }}
              id={optId}
              name={groupName}
              type="radio"
              className="ui-radio-native"
              checked={isChecked}
              disabled={isDisabled}
              data-readonly={readOnly ? 'true' : undefined}
              onChange={() => {
                if (!isDisabled && !readOnly) onChange(opt.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  moveFocus(idx, 1);
                } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  moveFocus(idx, -1);
                }
              }}
            />
            <span className="ui-radio-dot" aria-hidden="true">
              <span className="ui-radio-dot-inner" />
            </span>
            <span>{opt.label}</span>
          </label>
        );
      })}
      {errorMessage && (
        <span id={helperId} role="alert" className="ui-field-helper ui-field-helper--error">
          <AlertCircle size={12} aria-hidden="true" />
          <span>{errorMessage}</span>
        </span>
      )}
    </fieldset>
  );
}
