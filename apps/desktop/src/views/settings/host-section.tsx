import { Alert, Badge, Button, Group, Stack, Table, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useDaemon } from '../../daemon/provider';
import { removeHost, type HostEntry } from '../../hosts/host-store';
import { HostSwitcher, useHostSwitch } from '../../hosts/host-switcher';
import { useRemoteHost } from '../../hosts/remote-host';
import { HOST_STATE_KEY, useHostState } from '../../hosts/use-host-state';
import { ConfirmModal } from '../../shell/confirm-modal';
import { RaisedPanel } from '../../shell/raised-panel';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';

/** How long Remove waits on the shown host to revoke this Mac before it removes the host anyway. */
const REVOKE_TIMEOUT_MS = 3_000;

/**
 * Settings › Host: which Mac the window shows, the switcher, Add Host, and each host with Remove behind a confirm.
 * Removing the shown host first asks it to revoke this Mac (`DELETE /devices/me`, best effort); removing another
 * sends nothing, since the window holds no token for it, so its confirm says where to revoke this Mac.
 */
export function HostSection() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const remote = useRemoteHost();
  const hostState = useHostState();
  const hosts = hostState.data?.hosts ?? [];
  const { addHost, dialogs } = useHostSwitch();
  const [removing, setRemoving] = useState<HostEntry | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = remote?.name ?? 'This Mac';
  const removingShown = removing !== null && removing.url === remote?.url;

  const remove = (host: HostEntry) => {
    setPending(true);
    setError(null);
    const revoke = async () => {
      await client.devices.me.$delete(undefined, {
        init: { signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS) },
      });
    };
    // Removing the shown host reloads the window onto This Mac.
    removeHost(host.url, host.url === remote?.url ? { revoke } : {}).then(
      () => {
        setPending(false);
        setRemoving(null);
        void queryClient.invalidateQueries({ queryKey: HOST_STATE_KEY });
      },
      (failure: unknown) => {
        setPending(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };

  return (
    <Stack gap="md">
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.Host}
        actions={
          <Button variant="default" onClick={addHost}>
            Add Host
          </Button>
        }
      />
      <Group gap="md">
        <ConnectionStatus tone={ConnectionTone.Works} label={`Connected to ${shown}`} />
        <HostSwitcher place="settings" />
      </Group>
      {hostState.isError ? (
        <Alert color="red" title="Can't Read the Host List">
          {hostState.error.message}
        </Alert>
      ) : hosts.length === 0 ? (
        <Text size="sm" c="dimmed">
          No hosts yet. Add Host pairs this window with another Mac&apos;s 10db by its tailnet name
          and a code from its Settings › Devices.
        </Text>
      ) : (
        <RaisedPanel>
          <Table verticalSpacing="sm" horizontalSpacing="md">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Host</Table.Th>
                <Table.Th>State</Table.Th>
                <Table.Th aria-label="Actions" />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {hosts.map((host) => (
                <Table.Tr key={host.url}>
                  <Table.Td>
                    <Text size="sm" fw={500}>
                      {host.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {new URL(host.url).hostname}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {host.url === remote?.url ? (
                      <Badge variant="light" color="teal">
                        Shown
                      </Badge>
                    ) : host.paired ? (
                      <Badge variant="light" color="gray">
                        Paired
                      </Badge>
                    ) : (
                      <Badge variant="light" color="yellow">
                        Pair Again
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    <Button
                      size="compact-sm"
                      variant="default"
                      color="red"
                      aria-label={`Remove ${host.name}`}
                      onClick={() => {
                        setError(null);
                        setRemoving(host);
                      }}
                    >
                      Remove
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </RaisedPanel>
      )}
      <ConfirmModal
        opened={removing !== null}
        title={`Remove ${removing?.name ?? 'this host'}?`}
        confirmLabel="Remove"
        destructive
        loading={pending}
        error={error}
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (removing !== null) remove(removing);
        }}
      >
        {removingShown
          ? `The window goes back to This Mac, and ${removing.name} stops listing this Mac if it can be reached. If not, revoke this Mac in Devices there.`
          : `${removing?.name ?? 'The host'} will still list this Mac. Revoke it in Devices there.`}
      </ConfirmModal>
      {dialogs}
    </Stack>
  );
}
