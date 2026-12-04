import { Box } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import type { CSSProperties, ReactNode } from 'react';
import { useHiddenEdges, type HiddenEdges } from './use-hidden-edges';

/** How far a shadow reaches into the content, and how dark it is at the edge. */
const SHADOW_DEPTH_PX = 10;
const SHADOW = 'light-dark(rgba(0, 0, 0, 0.07), rgba(0, 0, 0, 0.28))';

/**
 * A very light inner shadow on a pane's top and bottom edges, drawn only while content is hidden past that edge,
 * so a pane that scrolls says so and a pane at rest is flat. Lay it over a relatively positioned pane.
 */
export function EdgeShadows({ edges }: { readonly edges: Pick<HiddenEdges, 'top' | 'bottom'> }) {
  const still = useReducedMotion();
  const shadow = (side: 'top' | 'bottom', shown: boolean) => (
    <Box
      aria-hidden="true"
      data-edge-shadow={side}
      pos="absolute"
      style={{
        left: 0,
        right: 0,
        [side]: 0,
        height: SHADOW_DEPTH_PX,
        pointerEvents: 'none',
        opacity: shown ? 1 : 0,
        transition: still ? 'none' : 'opacity 150ms ease',
        background: `linear-gradient(to ${side === 'top' ? 'bottom' : 'top'}, ${SHADOW}, transparent)`,
      }}
    />
  );
  return (
    <>
      {shadow('top', edges.top)}
      {shadow('bottom', edges.bottom)}
    </>
  );
}

/**
 * A pane that scrolls its own content vertically, with `EdgeShadows` on the edges that have content past them.
 * `padding` is the content's, inside the scrolling part, so the shadow sits on the pane's edge.
 */
export function ScrollPane({
  children,
  padding,
}: {
  readonly children: ReactNode;
  readonly padding?: CSSProperties['padding'];
}) {
  const { ref, edges, onScroll } = useHiddenEdges();
  return (
    <Box pos="relative" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Box
        ref={ref}
        onScroll={onScroll}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding }}
      >
        {children}
      </Box>
      <EdgeShadows edges={edges} />
    </Box>
  );
}
