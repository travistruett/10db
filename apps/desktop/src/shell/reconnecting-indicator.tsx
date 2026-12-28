import { Badge, Button, Group, HoverCard, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import type { HostRef } from '../daemon/connection';
import { useDaemonStatus } from '../daemon/provider';
import { useRemoteHost } from '../hosts/remote-host';
import { hostsAvailable } from '../hosts/host-store';
import { UseThisMac } from '../hosts/use-this-mac';
import { absoluteTime, fromNow, useNow } from './relative';
import { StatusDot } from './status-dot';

/** How long the connection is lost before the pill shows, so a daemon restart doesn't flash it. */
const SHOW_AFTER_MS = 5_000;
/** From here the pill says how long it has been. */
const ELAPSED_AFTER_MS = 2 * 60_000;
/** How often the pill checks the time while the connection is lost: it appears within a second of the delay. */
const TICK_MS = 1_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** "3m", or "2h" from an hour on: the pill's short form of how long the connection has been lost. */
function shortElapsed(ms: number): string {
  return ms < HOUR_MS
    ? `${String(Math.floor(ms / MINUTE_MS))}m`
    : `${String(Math.floor(ms / HOUR_MS))}h`;
}

/**
 * The frame's one sign that the daemon is unreachable: nothing while connected or for the first few seconds of an
 * outage, then a quiet pill at the right of the title row whose hover card says what it means. The provider retries
 * every second on its own; on a host the card says it is unreachable and for how long, and offers Retry and Use
 * This Mac.
 */
export function ReconnectingIndicator() {
  const status = useDaemonStatus();
  const host = useRemoteHost();
  if (status.kind !== 'reconnecting') return null;
  return <ReconnectingPill since={status.since} host={host} retry={status.retry} />;
}

function ReconnectingPill({
  since,
  host,
  retry,
}: {
  readonly since: number;
  readonly host: HostRef | null;
  readonly retry: () => void;
}) {
  const now = useNow(TICK_MS);
  const [reason, setReason] = useState<string | null>(null);
  const elapsed = now - since;
  if (elapsed < SHOW_AFTER_MS) return null;
  const word = host === null ? 'Reconnecting' : `Reconnecting to ${host.name}`;
  const label = elapsed < ELAPSED_AFTER_MS ? `${word}…` : `${word} · ${shortElapsed(elapsed)}`;
  return (
    <HoverCard position="bottom-end" width={280} withArrow openDelay={150}>
      <HoverCard.Target>
        <Badge
          role="status"
          variant="light"
          color="gray"
          size="lg"
          radius="xl"
          tt="none"
          fw={500}
          tabIndex={0}
          // After the title row's spacer and before the view's actions (`app-frame.module.css`).
          style={{ flex: 'none', order: 1, cursor: 'default' }}
          leftSection={<StatusDot color="yellow" />}
        >
          {label}
        </Badge>
      </HoverCard.Target>
      <HoverCard.Dropdown>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {host === null ? 'Reconnecting to the daemon' : `${host.name} is unreachable`}
          </Text>
          <Text size="xs" c="dimmed" title={absoluteTime(since)}>
            {host === null ? 'Work keeps running.' : `Work keeps running on ${host.name}.`} Lost the
            connection {fromNow(since, now)}. 10db tries again every second on its own.
          </Text>
          {host === null ? null : (
            <>
              <Group gap="xs">
                <Button size="xs" onClick={retry}>
                  Retry
                </Button>
                {/* Only the app has a Mac of its own to go back to. */}
                {hostsAvailable() ? <UseThisMac size="xs" onError={setReason} /> : null}
              </Group>
              {reason === null ? null : (
                <Text size="xs" c="red">
                  {reason}
                </Text>
              )}
            </>
          )}
        </Stack>
      </HoverCard.Dropdown>
    </HoverCard>
  );
}
