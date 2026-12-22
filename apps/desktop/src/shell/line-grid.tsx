import { Box } from '@mantine/core';
import type { ReactNode } from 'react';
import classes from './line-grid.module.css';

/**
 * Status lines that line up: each `GridLine` is a mark, a sentence and a link, and the grid puts every link at the
 * same x however long its sentence is (the Workbench's setup). With no line to draw it takes no room.
 */
export function LineGrid({ children }: { readonly children: ReactNode }) {
  return <Box className={classes['grid']}>{children}</Box>;
}

/**
 * One line of a `LineGrid`: three cells, an empty one where a part is absent. It draws only inside a
 * `LineGrid`.
 */
export function GridLine({
  mark,
  text,
  link,
  ...rest
}: {
  readonly mark?: ReactNode;
  readonly text: ReactNode;
  readonly link?: ReactNode;
} & Readonly<Record<`data-${string}`, string>>) {
  return (
    <Box style={{ display: 'contents' }} {...rest}>
      <Box style={{ display: 'flex', alignItems: 'center' }}>{mark}</Box>
      <Box style={{ minWidth: 0 }}>{text}</Box>
      <Box>{link}</Box>
    </Box>
  );
}
