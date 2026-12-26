'use client';

import React, { useId, useState } from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'readOnly'> {
  label?: string;
  helperText?: string;
  error?: boolean | string;
  readOnly?: boolean;
  wrapClassName?: string;
}

export const Select: React.FC<SelectProps> = ({
  id,
  label,
  helperText,
  error = false,
  readOnly = false,
  disabled = false,
  className,
  wrapClassName,
  children,
  onFocus,
  onBlur,
  ...rest
}) => {
  const autoId = useId();
  const selectId = id ?? autoId;
  const helperId = `${selectId}-helper`;
  const [isOpen, setIsOpen] = useState(false);

  const hasError = Boolean(error);
  const errorMessage = typeof error === 'string' ? error : undefined;
  const showHelper = Boolean(errorMessage || helperText);

  return (
    <div className={`ui-select-field${wrapClassName ? ` ${wrapClassName}` : ''}`}>
      {label && (
        <label htmlFor={selectId} className="ui-select-label">
          {label}
        </label>
      )}
      <div className="ui-select-wrap" data-open={isOpen ? 'true' : 'false'}>
        <select
          id={selectId}
          disabled={disabled}
          tabIndex={readOnly ? 0 : rest.tabIndex}
          aria-readonly={readOnly ? 'true' : undefined}
          aria-invalid={hasError ? 'true' : undefined}
          aria-describedby={showHelper ? helperId : undefined}
          className={`ui-select${className ? ` ${className}` : ''}`}
          onFocus={(e) => {
            if (!readOnly && !disabled) setIsOpen(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setIsOpen(false);
            onBlur?.(e);
          }}
          {...rest}
        >
          {children}
        </select>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="ui-select-chevron" />
      </div>
      {showHelper && (
        <p
          id={helperId}
          role={errorMessage ? 'alert' : undefined}
          className={`ui-field-helper${errorMessage ? ' ui-field-helper--error' : ''}`}
        >
          {errorMessage && <AlertCircle size={12} aria-hidden="true" />}
          <span>{errorMessage ?? helperText}</span>
        </p>
      )}
    </div>
  );
};
