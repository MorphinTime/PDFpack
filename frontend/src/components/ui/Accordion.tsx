'use client';

import React, { useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface AccordionProps {
  title: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
  panelId?: string;
  triggerClassName?: string;
  className?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}

export const Accordion: React.FC<AccordionProps> = ({
  title,
  open,
  onToggle,
  disabled = false,
  panelId,
  triggerClassName,
  className,
  badge,
  children,
}) => {
  const autoId = useId();
  const id = panelId ?? `${autoId}-panel`;

  return (
    <div className={`ui-accordion${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className={`ui-accordion-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onClick={onToggle}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {title}
          {badge}
        </span>
        <ChevronDown
          size={15}
          strokeWidth={1.75}
          aria-hidden="true"
          className="ui-accordion-chevron"
          data-open={open ? 'true' : 'false'}
        />
      </button>
      <div id={id} className="ui-accordion-panel" data-open={open ? 'true' : 'false'}>
        <div className="ui-accordion-clip">
          <div className="ui-accordion-inner" aria-hidden={!open}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
