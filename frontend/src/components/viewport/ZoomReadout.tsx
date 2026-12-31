'use client';

import React, { useState } from 'react';
import { RollingNumber } from '../RollingNumber';
import type { ZoomReadoutHandle } from './zoomHelpers';

export const ZoomReadout = React.memo(
  React.forwardRef<ZoomReadoutHandle, { zoom: number }>(function ZoomReadout({ zoom }, ref) {
    const [preview, setPreview] = useState<{ baseZoom: number; value: number } | null>(null);

    React.useImperativeHandle(
      ref,
      () => ({
        setPreview: (baseZoom: number, value: number) => {
          setPreview((prev) =>
            prev && prev.baseZoom === baseZoom && prev.value === value
              ? prev
              : { baseZoom, value }
          );
        },
        clear: () => {
          setPreview((prev) => (prev === null ? prev : null));
        },
      }),
      []
    );

    const displayed = preview && preview.baseZoom === zoom ? preview.value : zoom;
    return <RollingNumber value={displayed} suffix="%" ariaLive="off" />;
  })
);
