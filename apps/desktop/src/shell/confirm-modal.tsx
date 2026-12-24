import { Button, Modal, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ModalActions } from './modal-actions';

/**
 * Asks before an action that reaches outside 10db or can't be undone from here, such as a post in
 * Slack. Cancel takes the focus, so Enter never confirms by accident.
 */
export function ConfirmModal({
  opened,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  loading = false,
  error = null,
  destructive = false,
  onConfirm,
  onCancel,
}: {
  readonly opened: boolean;
  readonly title: string;
  /** What the action does, in one or two plain sentences. */
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly loading?: boolean;
  readonly error?: string | null;
  /** The action stops or removes something, so its button is red. */
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onCancel} title={title} centered size="md">
      <Text size="sm">{children}</Text>
      <ModalActions error={error}>
        <Button variant="default" data-autofocus onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button {...(destructive ? { color: 'red' } : {})} loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </ModalActions>
    </Modal>
  );
}
