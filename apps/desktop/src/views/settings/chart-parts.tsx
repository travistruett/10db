import { Paper } from '@mantine/core';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { PICK_COLOR } from './pick-color';

/** The data item a scatter chart hands its tooltip: its id leads to the point. */
export const TooltipPoint = z.object({ id: z.number() });

/** How a scatter chart rings a model in use. */
export const PICK_RING = {
  r: 9,
  fill: 'none',
  stroke: `var(--mantine-color-${PICK_COLOR}-6)`,
  strokeWidth: 2.5,
} as const;

/** A chart's tooltip: an opaque surface above the plot. */
export function ChartTooltip({ children }: { readonly children: ReactNode }) {
  return (
    <Paper
      px="sm"
      py="xs"
      withBorder
      shadow="float"
      style={{
        background: 'var(--mantine-color-default)',
        borderColor: 'var(--mantine-color-default-border)',
      }}
    >
      {children}
    </Paper>
  );
}
