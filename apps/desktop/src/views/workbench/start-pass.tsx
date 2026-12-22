import type {
  GoalId,
  PageRow,
  PassOpenRequest,
  PassStartDto,
  ProjectViewDto,
  TaskDto,
  TaskId,
} from '@10db/contracts';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { ModelMenuItems } from '../../conversation/model-menu';
import { chipLabel } from '../../conversation/model-menu-options';
import { useModels } from '../../daemon/model-queries';
import { SplitButton } from '../../shell/split-button';
import { FoundPages } from './found-pages';
import { PageList } from './page-list';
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
  readonly starting: boolean;
  /** Why the daemon refused the last Start Pass; said under the button. */
  readonly error: string | null;
  /** What the setup found, and how to scan again; null when there is no setup to open. */
  readonly setUp?: {
    /** The pages the repository has that the project lacks and the builder has not left out. */
    readonly newPages: readonly PageRow[];
    /** Reads the repository again and opens the setup to review it; `opener` gets focus back when it closes. */
    readonly onScan: (opener: HTMLElement) => void;
  } | null;
}

/** What runs until the builder picks a model for the whole pass. */
const EACH_TASKS_MODEL = "Each Task's Model";

/**
 * The Workbench with no pass open (spec §4.2): the project's pages and open UI tasks to tick. Once something is
 * ticked, a bar floats at the foot with what is ticked and Start Pass, and nothing else.
 */
export function StartPass(props: StartPassProps) {
  const { project, start, tasks, initial, goalId, now, onStart, starting, error, setUp } = props;
  const joinable = joinableTasks(tasks, project.areas);
  const [ticks, setTicks] = useState<PickTicks>(() => ({
    pages: initial.pages.filter((page) => start.pages.some((p) => p.area === page)),
    tasks: joinable.filter((task) => initial.taskIds.includes(task.taskId)),
  }));
  const [pick, setPick] = useState<PassPick>(NO_PICK);
  const rows = new Map((useModels(null).data ?? []).map((row) => [row.model, row]));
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
      {count === 0 ? null : (
        <Paper
          role="region"
          aria-label="Start a pass"
          data-start-bar
          shadow="float"
          radius="lg"
          bg="var(--tendb-color-card)"
          px="md"
          py="xs"
          // It floats at the panel's foot while the lists scroll under it, so Start Pass is always in view.
          pos="sticky"
          bottom={0}
          mx="auto"
          w="fit-content"
          maw="100%"
          style={{ zIndex: 'var(--mantine-z-index-app)' }}
        >
          <Group gap="sm">
            <Text size="sm" fw={500}>
              {tickedWords(ticks)}
            </Text>
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              onClick={() => {
                setTicks({ pages: [], tasks: [] });
              }}
            >
              Clear
            </Button>
            {/* The model is said only once picked: until then each page runs its own. */}
            {pick.model === null && pick.effort === null ? null : (
              <Text size="sm" c="dimmed">
                {chipLabel(pick.model, pick.effort, rows, EACH_TASKS_MODEL)}
              </Text>
            )}
            <SplitButton
              // The daemon would refuse to open now, for the reason under the button.
              disabledReason={start.refusal?.message ?? null}
              loading={starting}
              onClick={() => {
                onStart(openRequest(ticks, goalId, project.areas, pick));
              }}
              menuLabel="Model and effort"
              menu={
                <ModelMenuItems
                  offered={start.offered}
                  default={null}
                  automatic={EACH_TASKS_MODEL}
                  picked={pick.model}
                  effort={pick.effort}
                  onPick={(model, effort) => {
                    setPick({ model, effort });
                  }}
                />
              }
            >
              Start Pass
            </SplitButton>
          </Group>
          {refusal === null ? null : (
            <Text size="sm" c="red" role="alert" maw={420} mt={4}>
              {refusal}
            </Text>
          )}
        </Paper>
      )}
    </Stack>
  );
}
