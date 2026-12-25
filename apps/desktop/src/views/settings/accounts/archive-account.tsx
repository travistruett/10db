import type { AccountDto } from '@10db/contracts';
import { Alert, Button, Modal, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useArchiveAccount } from '../../../daemon/account-queries';
import { useLoginKeychain } from './login-keychain';
import { ModalActions } from '../../../shell/modal-actions';

/**
 * Archiving an account after a confirmation. The default account offers none: the daemon refuses it.
 * A refused archive shows the daemon's reason, which names the projects to move first.
 */
export function ArchiveAccount({
  account,
  onArchived,
}: {
  readonly account: AccountDto;
  readonly onArchived: () => void;
}) {
  const archive = useArchiveAccount();
  const keychain = useLoginKeychain();
  const [confirming, setConfirming] = useState(false);
  if (account.isDefault) return <Text c="dimmed">The default account can&apos;t be archived.</Text>;
  const name = account.label;
  const close = () => {
    setConfirming(false);
    archive.reset();
  };
  const confirm = async () => {
    try {
      await archive.mutateAsync(account.id);
      setConfirming(false);
      onArchived();
    } catch {
      // The mutation's error is shown in the modal.
    }
  };
  return (
    <>
      <Button
        variant="outline"
        color="red"
        style={{ alignSelf: 'flex-start' }}
        onClick={() => {
          setConfirming(true);
        }}
      >
        Archive Account
      </Button>
      <Modal
        opened={confirming}
        onClose={close}
        title={`Archive ${name}?`}
        size="md"
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <Stack gap="md">
          <Text>
            {name} stops taking projects. Archived accounts can&apos;t be restored.
            {account.secretSet ? ` Its key is removed from ${keychain}.` : null}
          </Text>
          {archive.isError ? (
            <Alert color="red" role="alert">
              {archive.error.message}
            </Alert>
          ) : null}
          <ModalActions>
            <Button size="md" variant="default" onClick={close}>
              Cancel
            </Button>
            <Button
              size="md"
              color="red"
              loading={archive.isPending}
              onClick={() => void confirm()}
            >
              Archive Account
            </Button>
          </ModalActions>
        </Stack>
      </Modal>
    </>
  );
}
