'use client';

import React from 'react';
import Link, { type LinkProps } from 'next/link';

export interface AppLinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: LinkProps['href'] | string;
  disabled?: boolean;
  external?: boolean;
}

export const AppLink: React.FC<AppLinkProps> = ({
  href,
  disabled = false,
  external = false,
  className,
  onClick,
  children,
  ...rest
}) => {
  const cls = `ui-link${className ? ` ${className}` : ''}`;

  if (disabled) {
    return (
      <a
        aria-disabled="true"
        tabIndex={-1}
        className={cls}
        onClick={(e) => e.preventDefault()}
        {...rest}
      >
        {children}
      </a>
    );
  }

  if (external || (typeof href === 'string' && /^https?:\/\//.test(href))) {
    return (
      <a
        href={typeof href === 'string' ? href : String(href)}
        target="_blank"
        rel="noreferrer"
        className={cls}
        onClick={onClick}
        {...rest}
      >
        {children}
      </a>
    );
  }

  return (
    <Link href={href} className={cls} onClick={onClick} {...rest}>
      {children}
    </Link>
  );
};
