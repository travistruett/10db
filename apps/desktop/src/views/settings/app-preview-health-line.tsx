import { AppPreviewHealthState, type AppPreviewHealthDto, type ProjectId } from '@10db/contracts';
import { Box, Button, Code, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useProjectCommands } from '../../daemon/screen-queries';
import { fromNow, useNow } from '../../shell/relative';

const DOT_COLOR: Readonly<Record<AppPreviewHealthState, string>> = {
  [AppPreviewHealthState.Working]: 'var(--mantine-color-green-6)',
  [AppPreviewHealthState.Failing]: 'var(--mantine-color-red-6)',
  [AppPreviewHealthState.Unchecked]: 'var(--mantine-color-yellow-6)',
  [AppPreviewHealthState.Off]: 'var(--mantine-color-gray-5)',
};

/** The project's App Preview health: a dot, one sentence, and the failing step's masked output. */
export function AppPreviewHealthLine({ projectId }: { readonly projectId: ProjectId }) {
  const health = useProjectCommands(projectId).data?.health;
  return health === undefined ? null : <HealthLine health={health} />;
}

function HealthLine({ health }: { readonly health: AppPreviewHealthDto }) {
  const now = useNow();
  const [shown, setShown] = useState(false);
  const failing = health.state === AppPreviewHealthState.Failing;
  return (
    <Stack gap={4} data-app-preview-health={health.state}>
      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Box
          aria-hidden
          mt={6}
          w={8}
          h={8}
          style={{ borderRadius: '50%', flexShrink: 0, background: DOT_COLOR[health.state] }}
        />
        <Text size="sm" c={failing ? 'red' : 'dimmed'} role={failing ? 'alert' : 'status'}>
          {health.sentence}
          {health.at === null ? '' : ` Last checked ${fromNow(health.at, now)}.`}
        </Text>
        {failing && health.tail !== '' ? (
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => {
              setShown((on) => !on);
            }}
          >
            {shown ? 'Hide output' : 'Show output'}
          </Button>
        ) : null}
      </Group>
      {shown && health.tail !== '' ? (
        <Code block fz="xs">
          {health.tail}
        </Code>
      ) : null}
    </Stack>
  );
}
