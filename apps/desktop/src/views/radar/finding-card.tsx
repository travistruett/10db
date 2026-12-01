import {
  FindingState,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type TaskId,
} from '@10db/contracts';
import { Collapse, Paper, Stack, Text } from '@mantine/core';
import { useId, useState } from 'react';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { DiscussingLine } from './discussing-line';
import { FindingActions } from './finding-actions';
import { FindingBody } from './finding-body';
import { OutcomeLine } from './finding-outcome';
import { readProjects, suggestedProject } from './finding-projects';
import { findingMeta, isFolded } from './run-words';

/** "Where it touches acme-web", or "Where it touches your projects" when the run read several. */
export function touchesLabel(run: ResearchRunDto, projects: readonly ProjectViewDto[]): string {
  const read = readProjects(run, projects);
  const [only] = read;
  return read.length === 1 && only !== undefined
    ? `Where it touches ${only.name}`
    : 'Where it touches your projects';
}

/** The "for acme-web" part of a card's meta line: only when the run read several projects. */
export function forProject(
  finding: ResearchFindingDto,
  run: ResearchRunDto,
  projects: readonly ProjectViewDto[],
): string | null {
  const read = readProjects(run, projects);
  if (read.length <= 1) return null;
  return suggestedProject(finding, read)?.name ?? null;
}

/**
 * An Act finding as a raised card: title, meta, the cause and effect grid, the next step, the sources and
 * the four actions. Once acted on it folds to one line; its chevron opens the argument again, read-only.
 */
export function FindingCard({
  finding,
  run,
  projects,
  onOpenTask,
  onOpenRecord,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const folded = isFolded(finding.state);
  const body = (
    <FindingBody
      finding={finding}
      touchesLabel={touchesLabel(run, projects)}
      onOpenRecord={onOpenRecord}
    />
  );
  return (
    <Paper
      variant="raised"
      radius="md"
      px={16}
      py={folded ? 0 : 16}
      id={`finding-${finding.id}`}
      data-finding={finding.state}
      style={{ scrollMarginTop: 16 }}
    >
      {folded ? (
        <>
          <OutcomeLine
            finding={finding}
            run={run}
            projects={projects}
            open={open}
            panelId={panelId}
            onToggle={() => {
              setOpen((now) => !now);
            }}
            onOpenTask={onOpenTask}
            onOpenRecord={onOpenRecord}
          />
          <Collapse expanded={open} id={panelId} keepMounted={false} transitionDuration={150}>
            <Stack pb="md">{body}</Stack>
          </Collapse>
        </>
      ) : (
        <Stack gap="md">
          <Stack gap={2}>
            <Text fz={14} fw={500} c="var(--mantine-color-bright)" component="h3" m={0}>
              {finding.title}
            </Text>
            <Text fz={12} c="dimmed">
              {findingMeta(finding, forProject(finding, run, projects))}
            </Text>
          </Stack>
          {body}
          {finding.state === FindingState.Discussing && finding.chatId !== null ? (
            <DiscussingLine chatId={finding.chatId} />
          ) : null}
          <FindingActions finding={finding} run={run} projects={projects} />
        </Stack>
      )}
    </Paper>
  );
}
