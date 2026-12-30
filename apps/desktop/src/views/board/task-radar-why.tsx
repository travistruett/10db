import type { TaskId } from '@10db/contracts';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import { IconFileText, IconRadar2, IconTarget, IconUser, type Icon } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTaskRadarFinding } from '../../daemon/radar-queries';
import { BriefRow } from './brief-row';
import { firstSentence, runName, shortDate, VERDICT_LABELS } from '../radar/run-words';

function Line({
  icon: Glyph,
  kind,
  children,
}: {
  readonly icon: Icon;
  readonly kind: string;
  readonly children: ReactNode;
}) {
  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <Glyph
        size={16}
        stroke={1.5}
        color="var(--mantine-color-dimmed)"
        style={{ flex: 'none', marginTop: 2 }}
        aria-hidden
      />
      <Text size="sm" c="dimmed" w={144} style={{ flex: 'none' }}>
        {kind}
      </Text>
      <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
    </Group>
  );
}

/**
 * Found by: the Radar finding a task was made from, up to four lines (the topic or the one-off, the
 * report, the finding with what doing it buys, and who made it). A task from anywhere else shows nothing.
 */
export function TaskRadarWhy({ taskId }: { readonly taskId: TaskId }) {
  const found = useTaskRadarFinding(taskId).data;
  if (found === undefined || found === null) return null;
  const { finding, run } = found;
  const name = run.name ?? runName(run.input);
  return (
    <BriefRow label="Found by" value={name} testId="radar-why">
      <Stack gap="xs">
        <Line icon={IconRadar2} kind="Check">
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link {...props} to="/radar/runs/$runId" params={{ runId: run.id }} />
            )}
          >
            {name}
          </Anchor>
        </Line>
        <Line icon={IconFileText} kind="Report">
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link {...props} to="/radar/runs/$runId" params={{ runId: run.id }} />
            )}
          >
            {shortDate(run.startedAt)}
          </Anchor>
        </Line>
        <Line icon={IconTarget} kind={`Finding · ${VERDICT_LABELS[finding.verdict]}`}>
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link
                {...props}
                to="/radar/runs/$runId"
                params={{ runId: run.id }}
                hash={`finding-${finding.id}`}
              />
            )}
          >
            {finding.title}
          </Anchor>
          <Text size="xs" c="dimmed" lineClamp={2}>
            {firstSentence(finding.ifYouDo)}
          </Text>
        </Line>
        <Line icon={IconUser} kind="Made by you">
          <Text size="sm" c="dimmed">
            {finding.actedAt === null ? '' : shortDate(finding.actedAt)}
          </Text>
        </Line>
      </Stack>
    </BriefRow>
  );
}
