import { Box } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * Status lines that line up: each `GridLine` is a mark, a sentence and a link, and the grid puts every link at the
 * same x however long its sentence is (the Workbench's start bar).
 */
export function LineGrid({ children }: { readonly children: ReactNode }) {
  return (
    <Box
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, max-content) fit-content(42%)',
        columnGap: 12,
        rowGap: 4,
        alignItems: 'center',
        justifyContent: 'start',
      }}
    >
      {children}
    </Box>
  );
}

/**
 * One line of a `LineGrid`: three cells, an empty one where a part is absent. `below` spans the whole width under
 * it, such as a failing step's output. It draws only inside a `LineGrid`.
 */
export function GridLine({
  mark,
  text,
  link,
  below,
  ...rest
}: {
  readonly mark?: ReactNode;
  readonly text: ReactNode;
  readonly link?: ReactNode;
  readonly below?: ReactNode;
} & Readonly<Record<`data-${string}`, string>>) {
  return (
    <Box style={{ display: 'contents' }} {...rest}>
      <Box style={{ display: 'flex', alignItems: 'center' }}>{mark}</Box>
      <Box style={{ minWidth: 0 }}>{text}</Box>
      <Box>{link}</Box>
      {below === undefined ? null : <Box style={{ gridColumn: '1 / -1' }}>{below}</Box>}
    </Box>
  );
}
