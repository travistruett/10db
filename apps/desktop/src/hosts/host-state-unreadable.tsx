import { Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { HostScreen } from './host-screen';
import { UseThisMac } from './use-this-mac';

/**
 * The shell couldn't read its list of Macs at load, so the window can't tell which Mac to show. Retry reads it
 * again; Use This Mac has the shell set an unreadable file aside and start this Mac's daemon.
 */
export function HostStateUnreadable({ message }: { readonly message: string }) {
  const [reason, setReason] = useState<string | null>(null);
  return (
    <HostScreen>
      <Stack gap="md">
        <Title order={2}>10db can&apos;t read this window&apos;s list of Macs</Title>
        <Alert color="yellow" title="The App Said">
          {message}
        </Alert>
        <Text size="sm">
          Retry reads the list again. Use This Mac shows this Mac; a list 10db can&apos;t read is
          kept beside it with .unreadable added to its name, and the window starts with no hosts.
        </Text>
        {reason === null ? null : (
          <Alert color="red" title="Couldn't Use This Mac">
            {reason}
          </Alert>
        )}
        <Group>
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Retry
          </Button>
          <UseThisMac onError={setReason} />
        </Group>
      </Stack>
    </HostScreen>
  );
}
