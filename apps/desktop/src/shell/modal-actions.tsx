import { Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import classes from './modal-actions.module.css';

/**
 * The buttons at the foot of a modal, at the right, the same distance under the content in every modal (DESIGN.md,
 * Modals). `FormModal` draws its own footer at that distance, because its body scrolls.
 */
export function ModalActions({
  start,
  error = null,
  children,
}: {
  /** What sits at the left of the buttons: a Back, a quiet link or a line of small print. */
  readonly start?: ReactNode;
  /** Why the last press failed, said beside the buttons that caused it. */
  readonly error?: string | null;
  readonly children: ReactNode;
}) {
  return (
    <Group gap="md" className={classes['root']}>
      {error === null ? (
        start === undefined ? null : (
          <div className={classes['start']}>{start}</div>
        )
      ) : (
        <Text size="xs" c="red" role="alert" className={classes['start']}>
          {error}
        </Text>
      )}
      <Group gap="sm" justify="flex-end" className={classes['buttons']}>
        {children}
      </Group>
    </Group>
  );
}
