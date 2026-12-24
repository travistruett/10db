import { Spoiler } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import type { ReactNode } from 'react';
import classes from './show-all-fold.module.css';

/**
 * How much a fold must hide before it folds: about three lines of small text. A fold that hides less, such as
 * the bottom of one line, offers Show All with nothing to show.
 */
const MIN_HIDDEN_PX = 64;

/**
 * Long text cut to its first `maxHeight` pixels, fading out, with Show All under it. Text that runs only a little past the
 * cut is shown whole instead, so Show All always reveals something.
 */
export function ShowAllFold({
  maxHeight,
  children,
}: {
  readonly maxHeight: number;
  readonly children: ReactNode;
}) {
  const { ref, height } = useElementSize();
  const folds = height > maxHeight + MIN_HIDDEN_PX;
  return (
    <Spoiler
      maxHeight={folds ? maxHeight : Math.max(height, maxHeight) + MIN_HIDDEN_PX}
      showLabel="Show All"
      hideLabel="Show Less"
      classNames={{
        root: classes['fold'] ?? '',
        control: classes['control'] ?? '',
        content: classes['content'] ?? '',
      }}
    >
      <div ref={ref}>{children}</div>
    </Spoiler>
  );
}
