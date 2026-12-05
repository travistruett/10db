import { ChatOriginKind, type ChatOrigin } from '@10db/contracts';
import { Anchor, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { IconRadar2 } from '@tabler/icons-react';
import type { ReactNode } from 'react';

/** What the rail's tooltip says of a Radar discussion. */
export const originWords = (from: ChatOrigin): string => `Radar discussion: ${from.title}`;

/** The session header's quiet line for a chat Radar made: where it came from, as a link back to it. */
export function OriginLink({ from }: { readonly from: ChatOrigin }): ReactNode {
  const hash = from.kind === ChatOriginKind.RadarFinding && from.findingId !== null;
  return (
    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
      <IconRadar2 size={14} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden="true" />
      <Text size="xs" c="dimmed" truncate maw={280} title={originWords(from)}>
        From Radar ·{' '}
        <Anchor
          size="xs"
          c="dimmed"
          underline="hover"
          renderRoot={(props) => (
            <Link
              {...props}
              to="/radar/runs/$runId"
              params={{ runId: from.runId }}
              {...(hash ? { hash: `finding-${from.findingId ?? ''}` } : {})}
            />
          )}
        >
          {from.title}
        </Anchor>
      </Text>
    </Group>
  );
}
