'use client';

import React, { useId, useState } from 'react';

export interface RangeSliderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  id?: string;
  className?: string;
}

export const RangeSlider: React.FC<RangeSliderProps> = ({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  disabled = false,
  onChange,
  id,
  className,
}) => {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [dragging, setDragging] = useState(false);

  const clamped = Math.min(max, Math.max(min, value));
  const ratio = max > min ? (clamped - min) / (max - min) : 0;

  return (
    <div className={`ui-slider-field${className ? ` ${className}` : ''}`}>
      <div className="ui-slider-head">
        <label htmlFor={inputId} className="ui-slider-label">
          {label}
        </label>
        <span className="ui-slider-value">
          {clamped}
          {unit}
        </span>
      </div>
      <div
        className="ui-slider-control"
        data-dragging={dragging ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
      >
        <div
          className="ui-slider-track"
          aria-hidden="true"
          style={{ position: 'absolute', left: 0, right: 0 }}
        >
          <div className="ui-slider-fill" style={{ transform: `scaleX(${ratio})` }} />
        </div>
        <input
          id={inputId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          disabled={disabled}
          className="ui-slider-input"
          onPointerDown={() => {
            if (!disabled) setDragging(true);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
};
