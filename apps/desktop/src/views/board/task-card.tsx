import {
  DependencyHold,
  TaskStatus,
  type AreaDef,
  type BatchDto,
  type EvalMarkerDto,
  type TaskDto,
} from '@10db/contracts';
import { Box, Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconPaperclip } from '@tabler/icons-react';
import type { RunWithSteps } from '../../daemon/run-steps';
import { boardAreaLabel } from './area-label';
import { AUTO_STARTED_LABEL, AUTO_STARTED_LINE, autoStartLine } from './auto-started';
import { ciResult } from './ci-line';
import { EvalMarkerLines } from './eval-marker';
import { IndicatorRow, type Indicator } from './indicator-row';
import type { StartNote } from './start-note';
import { reviewSentBackLine, shippedAtLimitLine, taskState, type TaskState } from './task-state';

export interface TaskCardProps {
  readonly task: TaskDto;
  /**
   * The task's workstream while it is active or failed, or finished work that is not shipped yet, with the
   * steps read for it (none until they are).
   */
  readonly workstream: RunWithSteps | undefined;
  /** The batch the workstream ships in; it says whether finished work was shipped. */
  readonly batch?: BatchDto | undefined;
  /** Every batch of the project: a CI fix batch finds the root that holds the required checks. */
  readonly batches?: readonly BatchDto[] | undefined;
  /** The project's gate command, named while the task is checked. */
  readonly gateCommand?: string | null | undefined;
  /** A Start asked for and not yet answered, or refused; it takes the place of the task's own line. */
  readonly startNote?: StartNote | null | undefined;
  /** A queued task's place in line, counting from 1. */
  readonly place?: number | undefined;
  /** The title of the goal the task belongs to, shown as a short badge; none under a Goal filter. */
  readonly goalTitle?: string | undefined;
  /** The eval suites the task's change touched, with where each stands. */
  readonly evalMarkers?: readonly EvalMarkerDto[] | undefined;
  /** The project's Auto-start setting: a Ready card it leaves for the builder says so. */
  readonly autoStart?: boolean | undefined;
}

/**
 * A start note as a card line: on its way is blue like a running task, refused is red, and no answer
 * is yellow like a card waiting on the builder in the Inbox.
 */
const NOTE_COLOR = { starting: 'blue', refused: 'red', unanswered: 'yellow' } as const;

function noteState(note: StartNote): TaskState {
  return { line: note.line, color: NOTE_COLOR[note.kind] };
}

/** What the Waits On mark adds after a dependency's title; one simply unfinished needs nothing. */
const HOLD_NOTES: Record<DependencyHold, string> = {
  [DependencyHold.Unfinished]: '',
  [DependencyHold.Unlanded]: ' (not landed)',
  [DependencyHold.Cancelled]: ' (cancelled)',
  [DependencyHold.Failed]: ' (failed)',
  [DependencyHold.Unmerged]: ' (not merged)',
};

/** How deep in a chain of auto-filed prerequisites the task sits, as a sentence; null for any other task. */
function prerequisiteLine(task: TaskDto): string | null {
  const depth = task.prerequisiteDepth;
  if (depth === undefined) return null;
  return depth === 1
    ? '10db filed it as a prerequisite of another task'
    : `10db filed it as a prerequisite ${String(depth)} levels down a chain of prerequisites`;
}

/** The dependencies that are not done, as the daemon says them. */
function waitsOn(task: TaskDto): string[] {
  return (task.unmetDependencies ?? []).map(({ title, hold }) => `${title}${HOLD_NOTES[hold]}`);
}

/** What the card shows besides its title, as a sentence a screen reader can speak. */
export function cardSummary(
  task: TaskDto,
  projectAreas: readonly AreaDef[],
  workstream: RunWithSteps | undefined,
  batch?: BatchDto,
  gateCommand: string | null = null,
  landing: string | null = null,
  startNote: StartNote | null = null,
  place?: number,
  batches?: readonly BatchDto[],
  placement: string | null = null,
  sharedWith = 1,
  autoStart = false,
): string {
  const waits = waitsOn(task);
  const skipped = startNote === null ? autoStartLine(autoStart, task) : null;
  const criteria = task.criteriaCount ?? task.acceptanceCriteria.length;
  const state = startNote
    ? noteState(startNote)
    : taskState(workstream, batch, gateCommand, place, batches, task);
  const sentBack = reviewSentBackLine(workstream);
  const atLimit = shippedAtLimitLine(workstream);
  const prerequisite = prerequisiteLine(task);
  return [
    task.areas.length > 0
      ? `Areas: ${task.areas.map((area) => boardAreaLabel(area, projectAreas)).join(', ')}.`
      : null,
    criteria > 0 ? `${String(criteria)} ${criteria === 1 ? 'criterion' : 'criteria'}.` : null,
    placement ? `Runs in ${placement}.` : null,
    batch?.passId != null ? 'A page open in the UI Workbench.' : null,
    sharedWith > 1
      ? `Shares its branch with ${String(sharedWith - 1)} other ${sharedWith === 2 ? 'task' : 'tasks'}.`
      : null,
    waits.length > 0 ? `Waits on ${waits.join(', ')}.` : null,
    prerequisite ? `${prerequisite}.` : null,
    workstream?.pulledAt ? AUTO_STARTED_LINE : null,
    skipped ? `${skipped}.` : null,
    landing ? `${landing}.` : null,
    task.status === TaskStatus.Cancelled ? 'Cancelled.' : null,
    task.linearUnlinked === true ? 'Not linked to a Linear issue.' : null,
    task.attachmentCount === undefined
      ? null
      : `${String(task.attachmentCount)} attached ${task.attachmentCount === 1 ? 'file' : 'files'}.`,
    state ? (state.line.endsWith('.') ? state.line : `${state.line}.`) : null,
    state?.detail ? `Reason: ${state.detail.replace(/\.$/, '')}.` : null,
    sentBack ? `${sentBack}.` : null,
    atLimit ? `${atLimit}.` : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

/**
 * The state colors whose line the card shows: waiting on the builder, failed or paused (spec §5). A
 * task in Blocked shows its line whatever the color, whole: it says why and what moves it.
 */
const LINE_COLORS: ReadonlySet<string> = new Set(['yellow', 'red', 'orange']);

/** The goal badge's longest label, ellipsis included; the tooltip carries the whole title. */
const GOAL_BADGE_LENGTH = 18;

function shortGoalTitle(title: string): string {
  const chars = Array.from(title);
  return chars.length <= GOAL_BADGE_LENGTH
    ? title
    : `${chars
        .slice(0, GOAL_BADGE_LENGTH - 1)
        .join('')
        .trimEnd()}…`;
}

/**
 * The card's indicators, in the order they show: the goal it serves, whether 10db started it by itself,
 * then only what says where it stands (it waits on another task, its CI failed, it was cancelled). Rigor,
 * kinds, a passing CI, a shared branch and the Workbench are the drawer's to say.
 */
function indicatorsOf(
  task: TaskDto,
  workstream: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  batches: readonly BatchDto[],
  goalTitle: string | undefined,
): Indicator[] {
  const waits = waitsOn(task);
  const ci = ciResult(batch, batches);
  const prerequisite = prerequisiteLine(task);
  return [
    goalTitle
      ? {
          kind: 'goal',
          label: shortGoalTitle(goalTitle),
          color: 'gray',
          tooltip: goalTitle,
        }
      : null,
    workstream?.pulledAt
      ? {
          kind: 'auto-started',
          label: AUTO_STARTED_LABEL,
          color: 'gray',
          tooltip: AUTO_STARTED_LINE,
        }
      : null,
    ci === 'failed' ? { kind: 'ci', label: 'CI failed', color: 'red' } : null,
    task.prerequisiteDepth !== undefined && prerequisite !== null
      ? {
          kind: 'prerequisite-depth',
          label: `Prerequisite ${String(task.prerequisiteDepth)}`,
          color: 'gray',
          tooltip: `${prerequisite}.`,
        }
      : null,
    waits.length > 0
      ? { kind: 'waits-on', label: 'Waits On', color: 'gray', tooltip: waits.join(', ') }
      : null,
    task.status === TaskStatus.Cancelled
      ? { kind: 'cancelled', label: 'Cancelled', color: 'gray' }
      : null,
    task.linearUnlinked === true
      ? {
          kind: 'linear-unlinked',
          label: 'Not in Linear',
          color: 'gray',
          tooltip: 'No Linear issue matched this task. Link one from its Linear tab.',
        }
      : null,
  ].filter((indicator) => indicator !== null);
}

/**
 * A board card: what (the title), why, and where it stands: a status line only when the task needs the
 * builder, has failed or is in Blocked, then the indicator row (its goal, and what holds it up).
 * Everything else about the task is in its drawer; `cardSummary` still speaks it.
 */
export function TaskCard({
  task,
  workstream,
  batch,
  batches = [],
  gateCommand = null,
  startNote = null,
  place,
  goalTitle,
  evalMarkers = [],
  autoStart = false,
}: TaskCardProps) {
  const state = startNote
    ? noteState(startNote)
    : taskState(workstream, batch, gateCommand, place, batches, task);
  // The border takes the state's DESIGN.md color whatever the line says, thicker when it is the builder's
  // turn: no fill, no stripe, no animation. Queued keeps the plain border, and so does a done task: its
  // column says it, and a column of green borders would be the Board's loudest.
  const colored =
    state !== null &&
    state.color !== 'gray' &&
    state.plainBorder !== true &&
    task.status !== TaskStatus.Done;
  const waiting = colored && state.color === 'yellow';
  const blocked = task.blocked !== undefined;
  const line = state !== null && (blocked || LINE_COLORS.has(state.color)) ? state : null;
  const indicators = indicatorsOf(task, workstream, batch, batches, goalTitle);
  const skipped = startNote === null ? autoStartLine(autoStart, task) : null;
  return (
    <Paper
      withBorder
      radius="md"
      p="sm"
      variant="raised"
      data-testid="task-card"
      data-keeps-drawer
      {...(colored ? { 'data-state-color': state.color } : {})}
      style={
        colored
          ? {
              borderColor: `var(--mantine-color-${state.color}-filled)`,
              borderWidth: waiting ? 2 : 1,
            }
          : // A queued card's border is its own fill: the tone lifts it off the column, not a line.
            { borderColor: 'var(--tendb-color-card)', borderWidth: 1 }
      }
    >
      <Stack gap="xs">
        {/* The card's menu sits over the top-right corner, outside this element. */}
        <Text size="sm" fw={500} pr={28} lineClamp={3}>
          {task.title}
        </Text>
        {task.why ? (
          <Text size="xs" c="dimmed" lineClamp={2} data-testid="task-card-why">
            {task.why}
          </Text>
        ) : null}
        {line ? (
          <Group gap={6} wrap="nowrap" align="flex-start">
            <Box
              data-testid="state-dot"
              data-color={line.color}
              mt={5}
              w={8}
              h={8}
              style={{
                flex: 'none',
                borderRadius: '50%',
                background: `var(--mantine-color-${line.color}-filled)`,
              }}
            />
            {/* Two lines at most, so a long reason (a quoted question, a file path) can't take over the
                card; the whole line is on hover and in the drawer. A path wraps anywhere rather than
                running past the card's edge. */}
            <Tooltip label={line.detail ?? line.line} withArrow multiline maw={360} openDelay={300}>
              <Text
                size="sm"
                fw={waiting ? 600 : 400}
                lineClamp={2}
                style={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {line.line}
              </Text>
            </Tooltip>
          </Group>
        ) : null}
        {/* Dimmed, not a state color: it says why Auto-start leaves the task, not that it failed. */}
        {skipped ? (
          <Text size="xs" c="dimmed">
            {skipped}
          </Text>
        ) : null}
        <EvalMarkerLines markers={evalMarkers} />
        <IndicatorRow indicators={indicators} />
        {task.attachmentCount === undefined ? null : (
          // The count is the task row's own: the files are read only when the drawer opens.
          <Group gap={4} c="dimmed" data-testid="task-card-attachments" aria-hidden>
            <IconPaperclip size={14} stroke={1.5} />
            <Text size="xs">{task.attachmentCount}</Text>
          </Group>
        )}
        {/* The Inbox link and the tracker link are laid over this space by the board, outside the card's button. */}
        {startNote?.inbox || task.external != null ? <div style={{ height: 20 }} /> : null}
      </Stack>
    </Paper>
  );
}
