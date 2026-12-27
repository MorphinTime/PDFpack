'use client';

import React, { useState } from 'react';
import { SoftDialLoader } from './CreativeLoaders';

export interface SwitchProps {
  checked: boolean;
  onToggle: () => void;
  id?: string;
  labelledBy?: string;
  ariaLabel?: string;
  title?: string;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  showStatus?: boolean;
  onLabel?: string;
  offLabel?: string;
  className?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onToggle,
  id,
  labelledBy,
  ariaLabel,
  title,
  size = 'md',
  loading = false,
  disabled = false,
  showStatus = false,
  onLabel = 'On',
  offLabel = 'Off',
  className,
}) => {
  const [squashSeq, setSquashSeq] = useState(0);
  const trackSizeClass = size === 'sm' ? ' ui-switch-track--sm' : size === 'lg' ? ' ui-switch-track--lg' : '';

  const handleClick = () => {
    if (disabled || loading) return;
    setSquashSeq((s) => s + 1);
    onToggle();
  };

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={loading ? 'true' : undefined}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : ariaLabel}
      disabled={disabled}
      title={title}
      className={`ui-switch-btn${className ? ` ${className}` : ''}`}
      onClick={handleClick}
    >
      {showStatus && (
        <span className={`ui-switch-status${checked ? ' ui-switch-status--on' : ''}`}>
          <span data-active={checked ? 'true' : 'false'} aria-hidden={!checked}>
            {onLabel}
          </span>
          <span data-active={!checked ? 'true' : 'false'} aria-hidden={checked}>
            {offLabel}
          </span>
        </span>
      )}
      <span className={`ui-switch-track${trackSizeClass}`} aria-hidden="true">
        <span
          key={squashSeq}
          className={`ui-switch-thumb${squashSeq > 0 && !loading ? ' ui-switch-thumb--squash' : ''}`}
        >
          {loading && <SoftDialLoader size="xs" style={{ transform: size === 'sm' ? 'scale(0.75)' : 'scale(0.82)' }} />}
        </span>
      </span>
    </button>
  );
};
