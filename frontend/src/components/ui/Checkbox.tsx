'use client';

import React, { useEffect, useId, useRef } from 'react';
import { AlertCircle } from 'lucide-react';

export interface CheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange?: (checked: boolean) => void;
  label?: React.ReactNode;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  readOnly?: boolean;
  error?: boolean | string;
  helperText?: string;
  compact?: boolean;
  className?: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({
  checked,
  indeterminate = false,
  onChange,
  label,
  ariaLabel,
  id,
  disabled = false,
  readOnly = false,
  error = false,
  helperText,
  compact = false,
  className,
}) => {
  const autoId = useId();
  const inputId = id ?? autoId;
  const helperId = `${inputId}-helper`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const errorMessage = typeof error === 'string' ? error : undefined;
  const hasError = Boolean(error);
  const showHelper = Boolean(errorMessage || helperText);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled || readOnly) {
      e.preventDefault();
      return;
    }
    onChange?.(e.target.checked);
  };

  return (
    <span className={`ui-check-wrap${className ? ` ${className}` : ''}`}>
      <label
        htmlFor={inputId}
        className={`ui-check-label${compact ? ' ui-check-label--compact' : ''}`}
        data-disabled={disabled ? 'true' : undefined}
        data-readonly={readOnly ? 'true' : undefined}
        data-error={hasError ? 'true' : undefined}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="checkbox"
          className="ui-check-native"
          checked={checked}
          disabled={disabled}
          aria-checked={indeterminate ? 'mixed' : checked}
          aria-readonly={readOnly ? 'true' : undefined}
          aria-invalid={hasError ? 'true' : undefined}
          aria-label={!label ? ariaLabel : undefined}
          aria-describedby={showHelper ? helperId : undefined}
          onChange={handleChange}
          onClick={(e) => {
            if (readOnly) e.preventDefault();
          }}
        />
        <span
          className="ui-check-box"
          data-checked={checked ? 'true' : 'false'}
          data-indeterminate={indeterminate ? 'true' : 'false'}
          aria-hidden="true"
        >
          <span className="ui-check-minus" />
          <svg
            className="ui-check-svg"
            viewBox="0 0 12 12"
            width="10"
            height="10"
            fill="none"
          >
            <path
              className="ui-check-tick"
              d="M2.2 6.3L4.8 8.9L9.8 3.4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        {label && <span>{label}</span>}
      </label>
      {showHelper && (
        <span
          id={helperId}
          role={errorMessage ? 'alert' : undefined}
          className={`ui-field-helper${errorMessage ? ' ui-field-helper--error' : ''}`}
        >
          {errorMessage && <AlertCircle size={12} aria-hidden="true" />}
          <span>{errorMessage ?? helperText}</span>
        </span>
      )}
    </span>
  );
};
