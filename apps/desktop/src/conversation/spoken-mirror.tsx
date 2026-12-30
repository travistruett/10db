import { Box, Input, Text } from '@mantine/core';
import { useLayoutEffect, useRef } from 'react';

export interface SpokenMirrorProps {
  /** The draft's shown text before the spoken words and after them, drawn as typed. */
  readonly before: string;
  /** The spoken words, dim and italic, with a caret after them. */
  readonly words: string;
  readonly after: string;
  /** The input's own size and fewest and most rows, so the text stands where the input's would. */
  readonly size: 'sm' | 'md';
  readonly minRows: number;
  readonly maxRows: number;
  /** How far it is scrolled, for the input to take over. Stable, since a new one scrolls to the words. */
  readonly onScrolled: (top: number) => void;
}

/**
 * The composer's text drawn in the input's place, since a textarea can't style a part of its own. It is an
 * `Input` as the textarea is, so both lay their text out alike. The end of the spoken words stays in view.
 */
export function SpokenMirror({
  before,
  words,
  after,
  size,
  minRows,
  maxRows,
  onScrolled,
}: SpokenMirrorProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const caret = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const scroller = box.current;
    const end = caret.current;
    if (scroller === null || end === null) return;
    const bottom = end.offsetTop + end.offsetHeight;
    if (bottom > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = bottom - scroller.clientHeight;
    else if (end.offsetTop < scroller.scrollTop) scroller.scrollTop = end.offsetTop;
    onScrolled(scroller.scrollTop);
    // Only words move it, so the builder can scroll through a long draft meanwhile.
  }, [words, onScrolled]);
  return (
    // An `Input` as the input's own box is, so both lay their text out alike; inside it, what scrolls.
    <Input
      component="div"
      multiline
      variant="unstyled"
      size={size}
      aria-hidden="true"
      // A press here must not take the focus from the input beneath.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      <Box
        ref={box}
        pos="relative"
        onScroll={(event) => {
          onScrolled(event.currentTarget.scrollTop);
        }}
        mih={`${String(minRows)}lh`}
        mah={`${String(maxRows)}lh`}
        style={{
          overflowY: 'auto',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          cursor: 'default',
        }}
      >
        {before}
        <Text span fs="italic" c="dimmed" inherit>
          {words}
        </Text>
        <Box
          component="span"
          ref={caret}
          w={1}
          h="1.2em"
          mr={-1}
          bg="var(--mantine-color-text)"
          display="inline-block"
          style={{ verticalAlign: 'text-bottom' }}
        />
        {/* A last line break needs something after it to take its line. */}
        {after.endsWith('\n') ? `${after}\u200B` : after}
      </Box>
    </Input>
  );
}
