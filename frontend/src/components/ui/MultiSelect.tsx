'use client';

import React, { useId, useRef, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { useModalPresence } from '../useModalPresence';
import { Chip } from './Chip';
import { getNextRovingIndex } from './helpers';

export interface MultiSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface MultiSelectProps {
  label?: string;
  placeholder?: string;
  options: ReadonlyArray<MultiSelectOption>;
  values: string[];
  onChange: (values: string[]) => void;
  maxLimit?: number;
  error?: string | boolean;
  disabled?: boolean;
  className?: string;
}

export const MultiSelect: React.FC<MultiSelectProps> = ({
  label,
  placeholder = 'Filter options',
  options,
  values,
  onChange,
  maxLimit,
  error = false,
  disabled = false,
  className,
}) => {
  const id = useId();
  const listboxId = `${id}-listbox`;
  const helperId = `${id}-helper`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const { shouldRender: menuRendered, isExiting: menuExiting } = useModalPresence(open && !disabled, 180);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);

  const atMax = typeof maxLimit === 'number' && values.length >= maxLimit;
  const hasError = Boolean(error);
  const errorMessage = typeof error === 'string' ? error : undefined;

  const filtered = options.filter((opt) =>
    opt.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  const toggleValue = (opt: MultiSelectOption) => {
    if (disabled || opt.disabled) return;
    if (values.includes(opt.value)) {
      onChange(values.filter((v) => v !== opt.value));
    } else if (!atMax) {
      onChange([...values, opt.value]);
    }
  };

  return (
    <div className={`ui-multiselect${className ? ` ${className}` : ''}`}>
      {label && (
        <label htmlFor={id} className="ui-select-label">
          {label}
        </label>
      )}
      <div
        className="ui-multiselect-trigger"
        data-error={hasError ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
        onClick={() => {
          if (!disabled) {
            inputRef.current?.focus();
            setOpen(true);
          }
        }}
      >
        {values.map((val) => {
          const opt = options.find((o) => o.value === val);
          return (
            <Chip
              key={val}
              size="sm"
              selected
              disabled={disabled}
              dismissLabel={`Remove ${opt?.label ?? val}`}
              onDismiss={() => onChange(values.filter((v) => v !== val))}
            >
              {opt?.label ?? val}
            </Chip>
          );
        })}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-invalid={hasError ? 'true' : undefined}
          aria-describedby={errorMessage || atMax ? helperId : undefined}
          disabled={disabled}
          value={query}
          placeholder={values.length === 0 ? placeholder : ''}
          className="ui-multiselect-input"
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              return;
            }
            if (e.key === 'Enter' && open && activeIdx >= 0 && filtered[activeIdx]) {
              e.preventDefault();
              toggleValue(filtered[activeIdx]);
              return;
            }
            const next = getNextRovingIndex(activeIdx, e.key, filtered.length, 'vertical');
            if (next !== null) {
              e.preventDefault();
              setOpen(true);
              setActiveIdx(next);
            }
          }}
        />
      </div>

      {menuRendered && (
        <div
          id={listboxId}
          role="listbox"
          aria-multiselectable="true"
          className={`ui-multiselect-menu${menuExiting ? ' ui-multiselect-menu--exiting' : ''}`}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: '10px', fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
              No matching options
            </div>
          ) : (
            filtered.map((opt, idx) => {
              const selected = values.includes(opt.value);
              const optDisabled = Boolean(opt.disabled) || (!selected && atMax);
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={optDisabled}
                  data-highlighted={idx === activeIdx ? 'true' : undefined}
                  className="ui-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toggleValue(opt)}
                >
                  <span>{opt.label}</span>
                  {selected && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
      )}

      {(errorMessage || atMax) && (
        <p
          id={helperId}
          role={errorMessage ? 'alert' : 'status'}
          className={`ui-field-helper${errorMessage ? ' ui-field-helper--error' : ''}`}
        >
          {errorMessage && <AlertCircle size={12} aria-hidden="true" />}
          <span>{errorMessage ?? `Maximum of ${maxLimit} selected`}</span>
        </p>
      )}
    </div>
  );
};
