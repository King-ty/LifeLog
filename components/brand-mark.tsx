import { createElement, useId } from 'react';
import {
  brandGradient,
  brandRadius,
  brandShapes,
  brandViewBox,
} from '@/lib/brand';

export function BrandMark({ size = 34 }: { size?: number }) {
  const gradient = 'brand-' + useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox={brandViewBox}
      aria-hidden="true"
      className="brand-symbol"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor={brandGradient[0]} />
          <stop offset="1" stopColor={brandGradient[1]} />
        </linearGradient>
      </defs>
      <rect
        width="192"
        height="192"
        rx={brandRadius}
        fill={`url(#${gradient})`}
      />
      {brandShapes.map(({ tag, props }, index) =>
        createElement(tag, { ...props, key: index }),
      )}
    </svg>
  );
}
