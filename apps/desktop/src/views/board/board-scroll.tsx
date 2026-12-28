import type { TaskId } from '@10db/contracts';
import { Box, Group, ScrollArea } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { useEffect, useRef, type ReactNode } from 'react';
import { ATTACH_KEY_ATTRIBUTE } from '../../attach';
import { SURFACE_DRAWER_COVERS } from '../../shell/surface-drawer';
import styles from './board-scroll.module.css';

/** The columns never shrink below this, however many alerts sit above them. */
export const COLUMNS_MIN_HEIGHT = 320;

const SCROLLBAR = 12;
/** Long enough that a card going under an edge is seen to go on, not to be cut. */
const FADE = 56;
/** Room between the columns and the scrollbar under them. */
const GAP = 12;

/**
 * The board's columns in a horizontal scroll area, which fades at a side while columns are hidden past it. The
 * scrollbar shows on hover in its own strip below the columns, so it is not always on screen. While a card's
 * drawer is open the board can be scrolled clear of it, and the card is brought into what is left in view; once
 * it closes the board goes back to where it was, unless the builder has scrolled it since.
 */
export function BoardScroll({
  open = null,
  children,
}: {
  /** The task whose drawer covers the board's right side. */
  readonly open?: TaskId | null;
  readonly children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  /** Where the board stood when a drawer opened over it; null while none is open or the builder has moved it. */
  const before = useRef<number | null>(null);
  const still = useReducedMotion();
  const covered = open !== null;
  useEffect(() => {
    const board = viewport.current;
    if (!covered || board === null) return;
    before.current = board.scrollLeft;
    return () => {
      if (before.current !== null)
        board.scrollTo({ left: before.current, behavior: still ? 'auto' : 'smooth' });
      before.current = null;
    };
  }, [covered, still]);
  useEffect(() => {
    if (open === null) return;
    viewport.current
      ?.querySelector(`[${ATTACH_KEY_ATTRIBUTE}="${CSS.escape(open)}"]`)
      ?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: still ? 'auto' : 'smooth',
      });
  }, [open, still]);
  return (
    <Box className={styles['board']} __vars={{ '--board-covered': SURFACE_DRAWER_COVERS }}>
      <ScrollArea
        h="100%"
        type="hover"
        scrollbars="x"
        scrollbarSize={SCROLLBAR}
        offsetScrollbars="x"
        scrollFade="x"
        scrollFadeSize={FADE}
        viewportRef={viewport}
        onPointerDown={(event) => {
          // A press beside the viewport is on the scrollbar: the builder moves the board by it.
          if (!(event.target instanceof Node) || !viewport.current?.contains(event.target))
            before.current = null;
        }}
        viewportProps={{
          // A column's own list scrolls up and down under this; only a sideways wheel moves the board.
          onWheel: (event) => {
            if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
              before.current = null;
          },
          ...(covered ? { 'data-covered': true } : {}),
        }}
        classNames={{ viewport: styles['viewport'] ?? '', content: styles['content'] ?? '' }}
      >
        <Group align="stretch" wrap="nowrap" gap="sm" pb={GAP} className={styles['columns']}>
          {children}
        </Group>
        <div className={styles['clear']} {...(covered ? { 'data-open': true } : {})} />
      </ScrollArea>
    </Box>
  );
}
