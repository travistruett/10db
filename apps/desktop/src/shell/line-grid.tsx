import { Box, Text, Tooltip } from '@mantine/core';
import type { ReactNode } from 'react';
import classes from './line-grid.module.css';

/**
 * Status lines that line up: each `GridLine` is a mark, a sentence and a link, and the grid puts every link at the
 * same x however long its sentence is (the Workbench's start bar). With no line to draw it takes no room.
 */
export function LineGrid({ children }: { readonly children: ReactNode }) {
  return <Box className={classes['grid']}>{children}</Box>;
}

/** A line's words, kept to one line beside its link: what doesn't fit is cut, with `whole` in a tooltip. */
export function LineText({
  children,
  whole = children,
  failing = false,
}: {
  readonly children: string;
  readonly whole?: string;
  readonly failing?: boolean;
}) {
  return (
    <Tooltip label={whole} multiline maw={360} withArrow>
      <Text size="xs" c={failing ? 'red' : 'dimmed'} role={failing ? 'alert' : 'status'} truncate>
        {children}
      </Text>
    </Tooltip>
  );
}

/**
 * One line of a `LineGrid`: three cells, an empty one where a part is absent. It draws only inside a `LineGrid`.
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
