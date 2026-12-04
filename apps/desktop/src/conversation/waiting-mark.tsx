import { Box } from '@mantine/core';
import type { ReactNode } from 'react';

// How a card that waits on the builder looks: a soft amber border all round and a small solid amber dot before
// its lead. It asks for attention without reading as an error.

/** The full 1px border of a card that waits on the builder. */
export const WAITING_BORDER =
  '1px solid color-mix(in srgb, var(--mantine-color-yellow-6) 35%, transparent)';

/** The solid amber dot that leads a waiting card's bold line. */
export function WaitingDot(): ReactNode {
  return (
    <Box
      component="span"
      aria-hidden
      style={{
        display: 'inline-block',
        width: 8,
        height: 8,
        borderRadius: '50%',
        background: 'var(--mantine-color-yellow-6)',
        marginRight: 8,
        flexShrink: 0,
        verticalAlign: 'middle',
      }}
    />
  );
}
