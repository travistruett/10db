import { PROTOCOL_VERSION } from '@10db/contracts';
import { Alert, Center, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import type { HostRef } from '../daemon/connection';
import { UseThisMac } from '../hosts/use-this-mac';

/** On a host, which side is older: the one with the lower protocol version. */
function hostWords(host: HostRef, daemonVersion: number): string {
  return daemonVersion > PROTOCOL_VERSION
    ? `This app is older than ${host.name}'s 10db.`
    : `${host.name}'s 10db is older than this app; it updates itself from main.`;
}

export function VersionMismatch({
  daemonVersion,
  host,
}: {
  readonly daemonVersion: number;
  /** The Mac whose daemon answered, when it is not this one. */
  readonly host?: HostRef;
}) {
  const [reason, setReason] = useState<string | null>(null);
  if (host !== undefined)
    return (
      <Center h="100vh">
        <Stack align="center" maw={480}>
          <Title order={2}>{`Can't Show ${host.name}`}</Title>
          <Text ta="center">{hostWords(host, daemonVersion)}</Text>
          <Text size="sm" c="dimmed" ta="center">
            {`This window speaks protocol version ${String(PROTOCOL_VERSION)}; ${host.name}'s 10db speaks version ${String(daemonVersion)}.`}
          </Text>
          {reason === null ? null : (
            <Alert color="red" title="Couldn't Use This Mac">
              {reason}
            </Alert>
          )}
          <UseThisMac onError={setReason} />
        </Stack>
      </Center>
    );
  return (
    <Center h="100vh">
      <Stack align="center" maw={480}>
        <Title order={2}>10db needs a restart</Title>
        <Text ta="center">
          This window speaks protocol version {PROTOCOL_VERSION}, but the running daemon speaks
          version {daemonVersion}. Quit 10db from the menu bar and open it again, so both come from
          the same build.
        </Text>
      </Stack>
    </Center>
  );
}
