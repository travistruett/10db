import {
  DependencyHold,
  TaskStatus,
  type AreaDef,
  type BatchDto,
  type EvalMarkerDto,
  type TaskDto,
  type TaskId,
  LANE_STATES,
} from '@10db/contracts';
import { Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import type { RunWithSteps } from '../../daemon/run-steps';
import { useNow } from '../../shell/relative';
import { boardAreaLabel } from './area-label';
import { AUTO_STARTED_LINE, autoStartLine } from './auto-started';
import { CardLineKind, cardLine, type CardLine } from './card-line';
import { CARD_LINE_ICON } from './card-line-icon';
import { maybeDoneBy, maybeDoneReason } from './merged-elsewhere';
import { RunSteps } from './run-steps-bar';
import type { StartNote } from './start-note';
import classes from './task-card.module.css';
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
  /** What each of the project's tasks is called on its card, for a line that names one it waits for. */
  readonly names: ReadonlyMap<TaskId, string>;
  /** The eval suites the task's change touched, with where each stands. */
  readonly evalMarkers?: readonly EvalMarkerDto[] | undefined;
  /** The project's Auto-start setting: a Ready card it leaves for the builder says so. */
  readonly autoStart?: boolean | undefined;
  /** The task's drawer is open. */
  readonly selected?: boolean | undefined;
  /** A parked task is one plain row: nothing happens to it until the builder moves it. */
  readonly row?: boolean | undefined;
}

/** What a task is called where there is room for a glance: its short title, else the title. */
export function cardName(task: Pick<TaskDto, 'title' | 'shortTitle'>): string {
  return task.shortTitle ?? task.title;
}

/**
 * A start note as a card line: on its way is blue like a running task, refused is red, and no answer
 * is yellow like a card waiting on the builder in the Inbox.
 */
const NOTE_COLOR = { starting: 'blue', refused: 'red', unanswered: 'yellow' } as const;

function noteState(note: StartNote): TaskState {
  return { line: note.line, color: NOTE_COLOR[note.kind] };
}

/** What the summary adds after a dependency's title; one simply unfinished needs nothing. */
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

/** Why 10db passes over a task that has never run: merged work it appears to repeat, else Auto-start's reason. */
function passedOverLine(
  autoStart: boolean,
  task: TaskDto,
  run: RunWithSteps | undefined,
): string | null {
  const maybe = maybeDoneBy(task, run);
  return maybe === null ? autoStartLine(autoStart, task) : maybeDoneReason(maybe);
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
  const skipped = startNote === null ? passedOverLine(autoStart, task, workstream) : null;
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

/** ", 12 min" beside a step under way, kept true while the card is on screen. */
function Elapsed({ since }: { readonly since: string }) {
  const minutes = Math.floor((useNow() - Date.parse(since)) / 60_000);
  if (minutes < 1) return null;
  return minutes < 60
    ? `, ${String(minutes)} min`
    : `, ${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
}

/** The card's one line: an icon in the state's color and a few words. The whole reason is its tooltip. */
function Line({ line, whole }: { readonly line: CardLine; readonly whole: string | null }) {
  const Glyph = CARD_LINE_ICON[line.kind];
  const quiet = line.color === 'gray';
  return (
    <Tooltip
      label={whole}
      disabled={whole === null}
      withArrow
      multiline
      maw={360}
      openDelay={500}
      position="bottom-start"
    >
      <Group gap={6} wrap="nowrap" data-testid="card-line" data-color={line.color}>
        <Glyph
          size={14}
          stroke={1.75}
          aria-hidden
          style={{ flex: 'none' }}
          color={quiet ? 'var(--mantine-color-dimmed)' : `var(--mantine-color-${line.color}-text)`}
        />
        <Text size="xs" truncate c={quiet ? 'dimmed' : line.color} style={{ minWidth: 0 }}>
          {line.text}
          {line.since === undefined ? null : <Elapsed since={line.since} />}
        </Text>
      </Group>
    </Tooltip>
  );
}

/**
 * A board card: what the task is called, and one short line when there is something to act on or wait for.
 * Its column says the rest, its drawer holds everything else, and `cardSummary` still speaks it. A card that
 * asks the builder something wears a yellow edge; the open one a blue one.
 */
export function TaskCard({
  task,
  workstream,
  batch,
  batches = [],
  gateCommand = null,
  startNote = null,
  place,
  names,
  evalMarkers = [],
  autoStart = false,
  selected = false,
  row = false,
}: TaskCardProps) {
  const name = cardName(task);
  const line = row
    ? null
    : cardLine({
        task,
        run: workstream,
        batch,
        batches,
        startNote,
        place,
        autoStart,
        names,
        evals: evalMarkers,
      });
  const asks = line?.kind === CardLineKind.Asks;
  const title = (
    // The whole title is a hover away wherever the card shows a shorter one.
    <Tooltip
      label={task.title}
      // The open drawer has the whole title, and a tip would cover the card's own line.
      disabled={selected || (name === task.title && !row)}
      withArrow
      multiline
      maw={360}
      openDelay={500}
      position="bottom-start"
    >
      {/* Regular weight, so the column names lead; only a card that asks something is heavier than its neighbours. */}
      <Text
        size="sm"
        fw={asks ? 500 : 400}
        {...(row ? { truncate: true, pr: 24 } : { lineClamp: 2 })}
      >
        {name}
      </Text>
    </Tooltip>
  );
  if (row)
    return (
      <div
        className={classes['row']}
        data-testid="task-card"
        data-keeps-drawer
        {...(selected ? { 'data-selected': true } : {})}
      >
        {title}
      </div>
    );
  const whole = startNote
    ? startNote.line
    : (taskState(workstream, batch, gateCommand, place, batches, task)?.line ??
      passedOverLine(autoStart, task, workstream));
  const running = workstream !== undefined && LANE_STATES.includes(workstream.state);
  return (
    <Paper
      radius="md"
      px="sm"
      py={10}
      variant="raised"
      className={classes['card']}
      data-testid="task-card"
      data-keeps-drawer
      {...(line ? { 'data-state-color': line.color } : {})}
      {...(asks ? { 'data-asks': true } : {})}
      {...(selected ? { 'data-selected': true } : {})}
    >
      <Stack gap={6}>
        {title}
        {line ? <Line line={line} whole={whole === line.text ? null : whole} /> : null}
        {running ? <RunSteps steps={workstream.steps} at={workstream.stepIndex} /> : null}
        {/* The Inbox link is laid over this space by the board, outside the card's button. */}
        {startNote?.inbox ? <div style={{ height: 20 }} /> : null}
      </Stack>
    </Paper>
  );
}
