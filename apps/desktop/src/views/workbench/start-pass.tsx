import type {
  GoalId,
  PageRow,
  PassOpenRequest,
  PassStartDto,
  ProjectViewDto,
  TaskDto,
  TaskId,
} from '@10db/contracts';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { ModelMenu } from '../../conversation/model-menu';
import { LineGrid } from '../../shell/line-grid';
import { AppPreviewHealthLine } from '../settings/app-preview-health-line';
import { WorkItOutLine } from '../onboarding/work-it-out-line';
import { FoundPages } from './found-pages';
import { PageList } from './page-list';
import { StartLines } from './start-lines';
import { LoopbackLine } from './prerequisite-lines';
import {
  joinableTasks,
  NO_PICK,
  openRequest,
  tickedWords,
  type PassPick,
  type PickTicks,
} from './start-pass-rules';

export interface StartPassProps {
  readonly project: ProjectViewDto;
  readonly start: PassStartDto;
  /** The project's tasks; the open ones that work on a page are offered. */
  readonly tasks: readonly TaskDto[];
  /** What a link ticks: the Board's Work on These, or the pages of Factory's Work on This. */
  readonly initial: { readonly pages: readonly string[]; readonly taskIds: readonly TaskId[] };
  /** The goal the new pages join, from Factory's Work on This. */
  readonly goalId: GoalId | null;
  /** Now, in epoch milliseconds. */
  readonly now: number;
  readonly onStart: (request: PassOpenRequest) => void;
  /** Whether the app-setup checklist is open above the page (the address says so). */
  readonly workItOut: boolean;
  readonly starting: boolean;
  /** Why the daemon refused the last Start Pass; said beside the button. */
  readonly error: string | null;
  /** What the setup found, and how to scan again; null when there is no setup to open. */
  readonly setUp?: {
    /** The pages the repository has that the project lacks and the builder has not left out. */
    readonly newPages: readonly PageRow[];
    /** Reads the repository again and opens the setup to review it; `opener` gets focus back when it closes. */
    readonly onScan: (opener: HTMLElement) => void;
  } | null;
}

/**
 * The Workbench with no pass open (spec §4.2): the project's pages and open UI tasks to tick, then
 * Start Pass with what is ticked beside it.
 */
export function StartPass(props: StartPassProps) {
  const { project, start, tasks, initial, goalId, now, onStart, starting, error, setUp } = props;
  const open = props.workItOut;
  const joinable = joinableTasks(tasks, project.areas);
  const [ticks, setTicks] = useState<PickTicks>(() => ({
    pages: initial.pages.filter((page) => start.pages.some((p) => p.area === page)),
    tasks: joinable.filter((task) => initial.taskIds.includes(task.taskId)),
  }));
  const [pick, setPick] = useState<PassPick>(NO_PICK);
  const count = ticks.pages.length + ticks.tasks.length;
  const refusal = error ?? start.refusal?.message ?? null;
  return (
    <Stack gap="lg">
      <PageList
        pages={start.pages}
        tasks={joinable}
        areas={project.areas}
        ticks={ticks}
        onTicks={setTicks}
        now={now}
        {...(setUp == null
          ? {}
          : {
              onScan: setUp.onScan,
              found: <FoundPages project={project} pages={setUp.newPages} />,
            })}
      />
      <Box
        // The bar stays at the panel's foot while the lists scroll under it, so Start Pass is always in view.
        pos="sticky"
        // The panel pads its content, and a sticky edge is measured inside that padding: reach over it.
        bottom="calc(var(--shell-content-padding-block) * -1)"
        py="sm"
        // Reaches over the side padding, so the tables' shadows never show beside the bar as they pass under it.
        mx="calc(var(--shell-content-padding-inline) * -1)"
        px="var(--shell-content-padding-inline)"
        // Reaches over the panel's bottom padding, so the page ends at the bar: no extra scroll below it.
        mb="calc(var(--shell-content-padding-block) * -1)"
        bg="var(--mantine-color-body)"
        style={{
          borderTop: '1px solid var(--mantine-color-default-border)',
          zIndex: 'var(--mantine-z-index-app)',
        }}
        data-start-bar
      >
        <Group justify="space-between" gap="md">
          {/* One block beside the buttons: what is ticked, and under it only what is wrong with the app. */}
          <Stack gap={2} miw={0} flex="1 1 320px">
            <Text size="sm" fw={500}>
              {count === 0 ? 'Tick the pages to work on.' : tickedWords(ticks)}
            </Text>
            <LineGrid>
              <AppPreviewHealthLine projectId={project.id} linkToSettings onlyProblems inGrid />
              <WorkItOutLine projectId={project.id} open={open} card />
              <StartLines start={start} />
              <LoopbackLine project={project} size="xs" />
            </LineGrid>
            {refusal === null ? null : (
              <Text size="sm" c="red" role="alert">
                {refusal}
              </Text>
            )}
          </Stack>
          <Group gap="md" justify="flex-end" ml="auto">
            <ModelMenu
              offered={start.offered}
              default={null}
              automatic="Each Task's Model"
              picked={pick.model}
              effort={pick.effort}
              busy={false}
              onPick={(model, effort) => {
                setPick({ model, effort });
              }}
            />
            <Button
              // The daemon would refuse to open now, for the reason beside the button.
              disabled={count === 0 || start.refusal !== null}
              loading={starting}
              onClick={() => {
                onStart(openRequest(ticks, goalId, project.areas, pick));
              }}
            >
              Start Pass
            </Button>
          </Group>
        </Group>
      </Box>
    </Stack>
  );
}
