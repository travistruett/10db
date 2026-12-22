import {
  GoalStatus,
  WorkstreamState,
  type GoalId,
  type GoalListDto,
  type ProjectId,
  type ProjectViewDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import {
  Accordion,
  Badge,
  Box,
  Collapse,
  Group,
  HoverCard,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useRef, useState, type ReactNode } from 'react';
import { useQaChecklist } from '../../daemon/qa-checklist-queries';
import type { RunWithSteps } from '../../daemon/run-steps';
import { ProjectTile } from '../../shell/project-tile';
import { useSelectedProject } from '../../shell/selected-project';
import { QaChecklist } from '../goals/qa-checklist';
import {
  barCounts,
  projectLine,
  projectRank,
  startsOpen,
  type BarCounts,
  type LiveRow,
} from './factory-summary';
import classes from './factory-overview.module.css';
import { useBarColumn } from './bar-column';
import { ClippedText } from './clipped-text';
import { GoalList } from './goal-list';
import { LiveGroup, lastMoment } from './live-groups';
import { shortAgo } from './short-ago';
import { BarBreakdown, StackedBar } from './stacked-bar';
import { StoppedDot } from './stopped-dot';
import { doing, LineTone, RunMark, TaskLine, whyStopped } from './task-line';
import { STATE_COLORS } from './workstream-state';

/** A goal in one of these opens its project's row, as a run that needs the builder or runs would. */
const OPENING_GOALS: ReadonlySet<GoalStatus> = new Set([
  GoalStatus.Failed,
  GoalStatus.WaitingOnYou,
  GoalStatus.Running,
]);

/** A UI Workbench pass at work, which reads as a running line of its project. */
export interface BusyPass {
  readonly key: string;
  readonly projectId: ProjectId;
  readonly title: string;
}

export interface ProjectEntry {
  readonly project: ProjectViewDto;
  readonly rows: readonly LiveRow[];
  readonly passes: readonly BusyPass[];
  /** Workbench passes of this project with pages waiting on the builder. */
  readonly passesWaiting: number;
  /** The Inbox's decisions about this project, which its badge counts. */
  readonly asks: number;
  readonly goals: GoalListDto | undefined;
}

export interface ProjectListProps {
  readonly entries: readonly ProjectEntry[];
  /** Each task's goal, for telling a project's work in a goal from the rest. */
  readonly goalOf: ReadonlyMap<TaskId, GoalId | null>;
  readonly now: number;
  /** Whether the daemon takes a retry of this failed run. */
  readonly canRetry: (ws: WorkstreamSummaryDto) => boolean;
  /** Whether the daemon closes this failed run's task. */
  readonly canClose: (ws: WorkstreamSummaryDto) => boolean;
  readonly onOpen: (ws: WorkstreamSummaryDto) => void;
  readonly onOpenPass: (projectId: ProjectId) => void;
}

/** A line that opens and closes the lines under it, such as "5 pull requests open". */
function Fold({
  label,
  detail,
  mark,
  children,
}: {
  readonly label: string;
  readonly detail: string;
  readonly mark: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <>
      <div className={classes['line']}>
        <div className={classes['cols']}>
          <span className={classes['lineMark']}>{mark}</span>
          <UnstyledButton
            className={classes['lineOpen']}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            <ClippedText text={label} className={classes['lineTitle']} />
            <ClippedText text={detail} c="dimmed" className={classes['lineState']} wide />
            <span className={classes['when']}>
              <Chevron size={14} stroke={1.5} aria-hidden />
            </span>
          </UnstyledButton>
        </div>
      </div>
      <Collapse expanded={open} keepMounted={false} pl={24}>
        {children}
      </Collapse>
    </>
  );
}

/** A line's mark: yellow waits on the builder, blue moves or is in review, else its state's color. */
function markColor(run: RunWithSteps, group: LiveGroup): string {
  if (group === LiveGroup.NeedsYou) return 'yellow';
  // A finished run whose pull request is open is in review, never done's green, and a run 10db is working out is
  // never failed's red.
  if (group === LiveGroup.InReview || run.state === WorkstreamState.Failed) return 'blue';
  return STATE_COLORS[run.state];
}

/**
 * The work of a project that is in no goal: what needs the builder and what moves, then folds for the rest. What
 * stopped is the whole project's, its goals' tasks too, so nothing kept is out of sight.
 */
function Work({
  rows,
  stopped,
  passes,
  now,
  canRetry,
  canClose,
  onOpen,
  onOpenPass,
}: {
  readonly rows: readonly LiveRow[];
  readonly stopped: readonly RunWithSteps[];
  readonly passes: readonly BusyPass[];
  readonly now: number;
  readonly canRetry: (ws: WorkstreamSummaryDto) => boolean;
  readonly canClose: (ws: WorkstreamSummaryDto) => boolean;
  readonly onOpen: (ws: WorkstreamSummaryDto) => void;
  readonly onOpenPass: (projectId: ProjectId) => void;
}) {
  const of = (group: LiveGroup): RunWithSteps[] =>
    rows.filter((r) => r.group === group).map((r) => r.run);
  const line = (run: RunWithSteps, group: LiveGroup) => (
    <TaskLine
      key={run.id}
      mark={
        group === LiveGroup.Stopped ? (
          <StoppedDot run={run} canRetry={canRetry(run)} canClose={canClose(run)} />
        ) : (
          <RunMark color={markColor(run, group)} />
        )
      }
      title={run.taskTitle}
      run={run}
      detail={
        group === LiveGroup.InReview
          ? 'Pull request open'
          : group === LiveGroup.Stopped
            ? whyStopped(run)
            : group === LiveGroup.NeedsYou && run.state === WorkstreamState.Failed
              ? 'Waiting on you'
              : doing(run)
      }
      tone={group === LiveGroup.NeedsYou ? LineTone.You : LineTone.Plain}
      when={shortAgo(lastMoment(run), now)}
      onOpen={() => {
        onOpen(run);
      }}
    />
  );
  const parked = stopped.filter((run) => run.stopped !== null);
  const inReview = of(LiveGroup.InReview);
  const merged = of(LiveGroup.Done);
  return (
    <>
      {[LiveGroup.NeedsYou, LiveGroup.Running, LiveGroup.Waiting].flatMap((group) =>
        of(group).map((run) => line(run, group)),
      )}
      {/* A failure 10db does not take on has no card and no one on it, so it is never folded away. */}
      {stopped.filter((run) => run.stopped === null).map((run) => line(run, LiveGroup.Stopped))}
      {passes.map((pass) => (
        <TaskLine
          key={pass.key}
          mark={<RunMark color="blue" />}
          title={pass.title}
          detail="UI Workbench"
          when=""
          onOpen={() => {
            onOpenPass(pass.projectId);
          }}
        />
      ))}
      {inReview.length > 0 ? (
        <Fold
          mark={<RunMark color="blue" />}
          label={`${String(inReview.length)} ${inReview.length === 1 ? 'pull request' : 'pull requests'} open`}
          detail="In review"
        >
          {inReview.map((run) => line(run, LiveGroup.InReview))}
        </Fold>
      ) : null}
      {parked.length > 0 ? (
        <Fold
          mark={<RunMark color="gray" />}
          label={`${String(parked.length)} couldn't finish`}
          detail="Nothing needs you now"
        >
          {parked.map((run) => line(run, LiveGroup.Stopped))}
        </Fold>
      ) : null}
      {merged.length > 0 ? (
        <Fold
          mark={<RunMark color="green" />}
          label={`${String(merged.length)} merged today`}
          detail="Done"
        >
          {merged.map((run) => line(run, LiveGroup.Done))}
        </Fold>
      ) : null}
    </>
  );
}

/** The project's QA steps that belong to no goal, as a fold after its work; nothing while there are none. */
function ProjectQaChecklist({ projectId }: { readonly projectId: ProjectId }) {
  const checklist = useQaChecklist(projectId, null);
  const items = checklist.data ?? [];
  if (items.length === 0) return null;
  const open = items.filter((item) => item.doneAt === null).length;
  return (
    <Fold
      mark={<RunMark color="gray" />}
      label={`QA checklist (${String(open)} open)`}
      detail="Steps for you"
    >
      <QaChecklist projectId={projectId} goalId={null} />
    </Fold>
  );
}

/** A project's row: the control (tile, name, bar, line, when) and, opened, its goals and its other work. */
function ProjectItem({
  entry,
  props,
}: {
  readonly entry: ProjectEntry;
  readonly props: ProjectListProps;
}) {
  const { project, rows, passes, goals } = entry;
  const { select } = useSelectedProject();
  const counts = withPasses(entry);
  const verdict = verdictOf(entry);
  const line = projectLine(verdict);
  // Nothing needs the builder, runs or waits: the bar steps back so busy projects stand out.
  const idle = projectRank(verdict) === 2;
  const latest = latestOf(entry);
  const hasGoals = goals !== undefined && goals.goals.length > 0;
  const loose = hasGoals
    ? rows.filter((r) => (props.goalOf.get(r.run.taskId) ?? null) === null)
    : rows;
  const stopped = rows.filter((r) => r.group === LiveGroup.Stopped).map((r) => r.run);
  const card = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  // The bar starts on the goal bars' edge and runs to their status column; folded, it keeps its own size.
  const column = useBarColumn(card, header, classes['cols']);
  return (
    <Accordion.Item value={project.id} ref={card}>
      <Accordion.Control aria-label={`${project.name} ${line}`}>
        <Group ref={header} gap={12} wrap="nowrap">
          <ProjectTile name={project.name} projectId={project.id} size={18} />
          <Text
            fw={600}
            c="bright"
            truncate
            // The tile and two gaps sit before the name.
            w={column === null ? 220 : Math.max(0, column.left - 42)}
            style={{ flex: 'none' }}
          >
            {project.name}
          </Text>
          {/* The card repeats the control's accessible name, so it adds no popup roles to the bar. */}
          <HoverCard
            position="bottom-start"
            openDelay={150}
            shadow="float"
            width={220}
            withRoles={false}
          >
            <HoverCard.Target>
              <Box
                py={6}
                // The bar gives way before the badges do on a narrow card.
                style={{
                  flex: column === null ? '0 1 240px' : `0 1 ${String(column.width)}px`,
                  minWidth: 60,
                  opacity: idle ? 0.45 : undefined,
                }}
              >
                <StackedBar counts={counts} tips={false} />
              </Box>
            </HoverCard.Target>
            {/* Words only, so the card never takes a click meant for the rows it lies over. */}
            <HoverCard.Dropdown style={{ pointerEvents: 'none' }}>
              <BarBreakdown counts={counts} />
            </HoverCard.Dropdown>
          </HoverCard>
          {/* Only what needs the builder has words beside the bar; the hover card says the rest. */}
          <Group gap={6} wrap="nowrap" ml={10} style={{ flex: '1 0 auto' }}>
            {entry.asks > 0 ? (
              <Badge size="xs" variant="light" color="yellow" tt="none" style={{ flex: 'none' }}>
                {`${String(entry.asks)} ${entry.asks === 1 ? 'needs' : 'need'} you`}
              </Badge>
            ) : null}
          </Group>
          <Text size="xs" c="dimmed" w={64} ta="right" style={{ flex: 'none' }}>
            {latest === '' ? '' : shortAgo(latest, props.now)}
          </Text>
        </Group>
      </Accordion.Control>
      <Accordion.Panel
        // Capture runs before a click reaches a link inside, so the project is chosen first.
        onClickCapture={() => {
          select(project.id);
        }}
      >
        {hasGoals ? <GoalList project={project} list={goals} /> : null}
        {hasGoals && loose.length + passes.length > 0 ? (
          <Text size="xs" fw={600} c="dimmed" pt={16} pb={6}>
            Not in a goal
          </Text>
        ) : null}
        <Work
          rows={loose}
          stopped={stopped}
          passes={passes}
          now={props.now}
          canRetry={props.canRetry}
          canClose={props.canClose}
          onOpen={props.onOpen}
          onOpenPass={props.onOpenPass}
        />
        <ProjectQaChecklist projectId={project.id} />
        {!hasGoals && loose.length + passes.length === 0 ? (
          <Text size="xs" c="dimmed" pt={4}>
            Nothing open
          </Text>
        ) : null}
      </Accordion.Panel>
    </Accordion.Item>
  );
}

const latestOf = (e: ProjectEntry): string =>
  e.rows
    .map((r) => lastMoment(r.run))
    .sort()
    .at(-1) ?? '';

/** What a project's bar is split by: its runs, with its Workbench passes, waiting on the builder or at work. */
const withPasses = (e: ProjectEntry): BarCounts => {
  const counts = barCounts(e.rows);
  return {
    ...counts,
    needs_you: counts.needs_you + e.passesWaiting,
    running: counts.running + e.passes.length,
  };
};

/** What a project's words, order and opening follow: its bar's counts, with the Inbox's word on what is the builder's. */
const verdictOf = (e: ProjectEntry): BarCounts => ({ ...withPasses(e), needs_you: e.asks });

/**
 * Every shown project as an accordion row: its bar and one line, then, opened, its goals and the rest of its
 * work. Projects that need the builder come first and start open, idle ones last and folded.
 */
export function ProjectList(props: ProjectListProps) {
  const { entries } = props;
  const ranked = [...entries].sort(
    (a, b) =>
      projectRank(verdictOf(a)) - projectRank(verdictOf(b)) ||
      latestOf(b).localeCompare(latestOf(a)) ||
      a.project.name.localeCompare(b.project.name),
  );
  const goalAsks = (e: ProjectEntry): boolean =>
    e.goals?.goals.some((g) => OPENING_GOALS.has(g.digest.status)) ?? false;
  const failures = (e: ProjectEntry): boolean =>
    e.rows.some((r) => r.group === LiveGroup.Stopped && r.run.stopped === null);
  // One project shown opens whatever it holds; several open only those with something going on.
  const opened = ranked
    .filter((e) => entries.length === 1 || startsOpen(verdictOf(e)) || goalAsks(e) || failures(e))
    .map((e) => e.project.id);
  return (
    <Stack component="section" aria-labelledby="factory-projects" gap={12}>
      <Title id="factory-projects" order={2} fz={14} fw={600} c="bright">
        Projects
      </Title>
      <Accordion
        multiple
        variant="separated"
        defaultValue={opened}
        chevronPosition="left"
        keepMounted={false}
        // Folded points right and open points down, as the goal rows inside do.
        chevron={<IconChevronRight size={16} stroke={1.5} />}
        classNames={{
          chevron: classes['chevron'],
          item: classes['projectCard'],
          control: classes['projectControl'],
          label: classes['projectLabel'],
          content: classes['projectContent'],
        }}
      >
        {ranked.map((entry) => (
          <ProjectItem key={entry.project.id} entry={entry} props={props} />
        ))}
      </Accordion>
    </Stack>
  );
}
