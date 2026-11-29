import {
  Alert,
  Button,
  Center,
  Group,
  Image,
  Loader,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { useState } from 'react';
import appIcon from '../../app-icon.svg';
import type { HostRef } from '../daemon/connection';
import type { ConnectingState } from '../daemon/provider';
import { absoluteTime, useNow } from '../shell/relative';
import { UseThisMac } from './use-this-mac';

/** How often the time since the first failure is drawn again. */
const TICK_MS = 1_000;

/** "12 seconds", "3 minutes", "2 hours": how long the host has not answered. */
function elapsed(ms: number): string {
  const unit = (count: number, name: string) => `${String(count)} ${name}${count === 1 ? '' : 's'}`;
  if (ms < 60_000) return unit(Math.max(1, Math.floor(ms / 1000)), 'second');
  if (ms < 3_600_000) return unit(Math.floor(ms / 60_000), 'minute');
  return unit(Math.floor(ms / 3_600_000), 'hour');
}

/**
 * A host's window before its first connection: "Connecting to <name>" until an attempt fails, then that the host is
 * unreachable, for how long, the last error behind Details, Retry (an attempt now) and Use This Mac. The provider
 * keeps trying every second on its own, so the app comes up by itself once the host answers.
 */
export function HostUnreachable({
  host,
  lastError,
  since,
  retry,
}: { readonly host: HostRef } & ConnectingState) {
  const now = useNow(TICK_MS);
  const [reason, setReason] = useState<string | null>(null);
  const failed = lastError !== null && since !== null;
  return (
    <Center h="100vh">
      <Stack align="center" gap="lg" maw={440} px="md">
        <Image src={appIcon} alt="" w={72} h={72} />
        {failed ? (
          <Stack align="center" gap={6} role="status">
            <Title order={2} ta="center">{`${host.name} is unreachable`}</Title>
            <Text size="sm" c="dimmed" ta="center" title={absoluteTime(since)}>
              {`No answer for ${elapsed(now - since)}. 10db keeps trying. Check that ${host.name} is awake and on your tailnet.`}
            </Text>
            {/* The reason is for the curious; focusable, so it is there for the keyboard too. */}
            <Tooltip label={lastError} multiline maw={480}>
              <Text size="xs" c="dimmed" td="underline" tabIndex={0}>
                Details
              </Text>
            </Tooltip>
          </Stack>
        ) : (
          <Stack align="center" gap={6} role="status">
            <Text size="lg" fw={500}>{`Connecting to ${host.name}…`}</Text>
            <Loader type="dots" size="md" color="teal" />
          </Stack>
        )}
        {reason === null ? null : (
          <Alert color="red" title="Couldn't Use This Mac">
            {reason}
          </Alert>
        )}
        <Group gap="sm">
          {failed ? <Button onClick={retry}>Retry</Button> : null}
          <UseThisMac onError={setReason} />
        </Group>
      </Stack>
    </Center>
  );
}
