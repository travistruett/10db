import { ResearchRunState, type ResearchRunDto } from '@10db/contracts';
import { Button, Group, Text } from '@mantine/core';
import { fromNow, useNow } from '../../shell/relative';
import { openWords } from './run-words';

/** The draft's first run, in one line: "Running · 2 min", then "Filed · 3 findings" with Open Report. */
export function FirstRunLine({
  run,
  onOpen,
}: {
  readonly run: ResearchRunDto | null;
  readonly onOpen: () => void;
}) {
  const now = useNow();
  if (run === null)
    return (
      <Text size="sm" c="dimmed">
        Not yet. Run Once Now tries the brief and shows its report here; nothing is saved.
      </Text>
    );
  const findings = run.tally.act + run.tally.try + run.tally.watch;
  const words =
    run.state === ResearchRunState.Queued
      ? 'Waiting to start'
      : run.state === ResearchRunState.Running
        ? `Running · ${fromNow(run.startedAt, now).replace(' ago', '')}`
        : run.state === ResearchRunState.Failed
          ? 'Failed'
          : `Filed · ${String(findings)} ${findings === 1 ? 'finding' : 'findings'}${
              openWords(run) === '' ? '' : ` · ${openWords(run)}`
            }`;
  return (
    <Group gap="sm" wrap="nowrap" justify="space-between">
      <Text size="sm" c="var(--mantine-color-bright)">
        {words}
      </Text>
      <Button size="compact-sm" variant="default" onClick={onOpen}>
        Open Report
      </Button>
    </Group>
  );
}
