'use client';

import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'muted';
export type ButtonSize = 'default' | 'sm';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pill?: boolean;
  /** Leading action icon (rendered before label, marked aria-hidden). */
  leadingIcon?: React.ReactNode;
  /** Trailing directional, dropdown, or external icon (rendered after label, marked aria-hidden). */
  trailingIcon?: React.ReactNode;
}

function decorateIcon(node: React.ReactNode): React.ReactNode {
  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return node;
  }
  const extraProps: Record<string, unknown> = { 'aria-hidden': true };
  if (node.props.size === undefined && typeof node.type !== 'string') {
    extraProps.size = 16;
  }
  if (node.props.strokeWidth === undefined && typeof node.type !== 'string') {
    extraProps.strokeWidth = 1.75;
  }
  return React.cloneElement(node, extraProps);
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'default',
      pill = false,
      leadingIcon,
      trailingIcon,
      className,
      type = 'button',
      children,
      ...rest
    },
    ref
  ) => {
    const classes = [
      `btn-${variant}`,
      size === 'sm' ? 'btn-sm' : null,
      pill ? 'btn-pill' : null,
      className || null,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button ref={ref} type={type} className={classes} {...rest}>
        {leadingIcon ? decorateIcon(leadingIcon) : null}
        {children}
        {trailingIcon ? decorateIcon(trailingIcon) : null}
      </button>
    );
  }
);

Button.displayName = 'Button';
