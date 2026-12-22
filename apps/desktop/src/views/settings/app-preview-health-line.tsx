import { AppPreviewHealthState, type AppPreviewHealthDto, type ProjectId } from '@10db/contracts';
import { Anchor, Box, Button, Code, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useProjectCommands } from '../../daemon/screen-queries';
import { GridLine, LineText } from '../../shell/line-grid';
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
  /** A failing or untried line links to Settings' app commands; Settings itself leaves the link off. */
  readonly linkToSettings?: boolean;
  /** Says nothing while the app works or there is none: the Workbench's start bar has room only for a problem. */
  readonly onlyProblems?: boolean;
  /**
   * Drawn as one short line of a `LineGrid`: a long sentence is cut, with the whole of it in a tooltip, and a
   * failing step's output stays in Settings, where the line's link goes.
   */
  readonly inGrid?: boolean;
}

function HealthLine({
  health,
  linkToSettings,
  inGrid,
}: {
  readonly health: AppPreviewHealthDto;
  readonly linkToSettings: boolean;
  readonly inGrid: boolean;
}) {
  const now = useNow();
  const [shown, setShown] = useState(false);
  const failing = health.state === AppPreviewHealthState.Failing;
  const dot = (
    <Box
      aria-hidden
      w={8}
      h={8}
      style={{ borderRadius: '50%', flexShrink: 0, background: DOT_COLOR[health.state] }}
    />
  );
  const whole = `${health.sentence}${health.at === null ? '' : ` Last checked ${fromNow(health.at, now)}.`}`;
  const outputButton =
    failing && health.tail !== '' ? (
      <Button
        variant="subtle"
        size="compact-xs"
        onClick={() => {
          setShown((on) => !on);
        }}
      >
        {shown ? 'Hide output' : 'Show output'}
      </Button>
    ) : null;
  const settingsLink =
    linkToSettings && (failing || health.state === AppPreviewHealthState.Unchecked) ? (
      <Anchor
        size={inGrid ? 'xs' : 'sm'}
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
    ) : null;
  if (inGrid)
    return (
      <GridLine
        data-app-preview-health={health.state}
        mark={dot}
        text={
          <LineText whole={whole} failing={failing}>
            {health.sentence}
          </LineText>
        }
        link={settingsLink}
      />
    );
  return (
    <Stack gap={4} data-app-preview-health={health.state}>
      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Box mt={6}>{dot}</Box>
        <Text size="sm" c={failing ? 'red' : 'dimmed'} role={failing ? 'alert' : 'status'}>
          {whole}
        </Text>
        {outputButton}
        {settingsLink}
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
  if (
    props.onlyProblems === true &&
    (health.state === AppPreviewHealthState.Off || health.state === AppPreviewHealthState.Working)
  )
    return null;
  return (
    <HealthLine
      health={health}
      linkToSettings={props.linkToSettings === true}
      inGrid={props.inGrid === true}
    />
  );
}
