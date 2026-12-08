import { AppPreviewHealthState, type AppPreviewHealthDto, type ProjectId } from '@10db/contracts';
import { Anchor, Box, Button, Code, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useProjectCommands } from '../../daemon/screen-queries';
import { fromNow, useNow } from '../../shell/relative';
import { SettingsSectionKey } from './sections';

const DOT_COLOR: Readonly<Record<AppPreviewHealthState, string>> = {
  [AppPreviewHealthState.Working]: 'var(--mantine-color-green-6)',
  [AppPreviewHealthState.Failing]: 'var(--mantine-color-red-6)',
  [AppPreviewHealthState.Unchecked]: 'var(--mantine-color-yellow-6)',
  [AppPreviewHealthState.Off]: 'var(--mantine-color-gray-5)',
};

export interface AppPreviewHealthLineProps {
  readonly projectId: ProjectId;
  /** A failing line links to Settings' app commands; Settings itself leaves the link off. */
  readonly linkToSettings?: boolean;
  /** Said where another line already says there is no app; the Workbench start page leaves it out. */
  readonly hideWhenOff?: boolean;
}

function HealthLine({
  health,
  linkToSettings,
}: {
  readonly health: AppPreviewHealthDto;
  readonly linkToSettings: boolean;
}) {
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
        {failing && linkToSettings ? (
          <Anchor
            size="sm"
            style={{ flexShrink: 0 }}
            renderRoot={(props) => (
              <Link
                {...props}
                to="/settings/$section"
                params={{ section: SettingsSectionKey.PagesAndPictures }}
              />
            )}
          >
            Open App Commands
          </Anchor>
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

/** The project's App Preview health: a dot, one sentence, and the failing step's masked output. */
export function AppPreviewHealthLine(props: AppPreviewHealthLineProps) {
  const commands = useProjectCommands(props.projectId);
  const health = commands.data?.health;
  if (health === undefined) return null;
  if (props.hideWhenOff === true && health.state === AppPreviewHealthState.Off) return null;
  return <HealthLine health={health} linkToSettings={props.linkToSettings === true} />;
}
