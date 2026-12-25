import React from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Geometric PDFpack emblem echoing the layered vellum sheets and red-pencil
 * callout bracket in login-hero.jpg. Uses pure SVG with zero external assets.
 */
export function BrandMark({ size = 32, className }: BrandMarkProps) {
  return (
    <div
      className={className}
      style={{
        width: size,
        height: size,
        borderRadius: size >= 44 ? 'var(--radius-md)' : 'var(--radius-sm)',
        backgroundColor: 'var(--primary)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.625)}
        height={Math.round(size * 0.625)}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Back vellum sheet */}
        <path
          d="M8.5 3.5H18.5C19.05 3.5 19.5 3.95 19.5 4.5V14.5"
          stroke="rgba(255,255,255,0.52)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {/* Front drafting sheet */}
        <rect
          x="4.5"
          y="6.5"
          width="12"
          height="14"
          rx="1.6"
          fill="#FFFFFF"
        />
        {/* Red-pencil callout box inside sheet */}
        <rect
          x="7.4"
          y="10.4"
          width="6.2"
          height="4.4"
          rx="0.6"
          stroke="#C82823"
          strokeWidth="1.6"
        />
        {/* Fine drawing linework below callout */}
        <path
          d="M7.4 17.3H13.6"
          stroke="rgba(22,22,22,0.28)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
