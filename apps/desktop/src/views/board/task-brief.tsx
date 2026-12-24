import {
  BatchState,
  CriterionVerifier,
  isTerminal,
  PullRequestState,
  reviewRounds,
  Verdict,
  WorkstreamState,
  type BatchDto,
  type CriterionMark,
  type InboxItemDto,
  type TaskDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { Anchor, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconCircle, IconCircleCheck } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import type { RunWithSteps } from '../../daemon/run-steps';
import { useTaskLinearPosts } from '../../daemon/linear-queries';
import { RunningApps } from '../../shell/running-apps';
import { TaskGoalLink } from '../goals/task-goal-link';
import { TaskCardAnswer } from '../inbox/task-card-answer';
import { ReviewRoundsList, roundVerdict } from '../review/review-rounds-list';
import { OpenTaskLink } from '../sessions/open-task-link';
import { OpenPlanSession } from '../sessions/plan/open-plan-session';
import { TaskSizeLine } from '../sessions/plan/task-size-line';
import { BatchPanel } from './batch-panel';
import { useBriefRead } from './brief-reads';
import { BriefRow } from './brief-row';
import { CollapsedMarkdown } from './collapsed-markdown';
import { criterionMarkLabel } from './criterion-mark-label';
import { TaskEvalCoverage } from './eval-marker';
import { gist } from './gist';
import { KeptWork } from './kept-work';
import { LinearTab } from './linear-tab';
import { PlanContextDisclosure } from './plan-context-disclosure';
import { ExternalLink } from './pull-request-link';
import { QuestionRoutesLine } from './question-routes-line';
import { ShipTogether } from './ship-together';
import { TaskAttachments } from './task-attachments';
import classes from './task-drawer.module.css';
import { TaskForYou } from './task-for-you';
import { openProblems, type TaskHeadline } from './task-headline';
import { TaskNow } from './task-now';
import { TaskPictures } from './task-pictures';
import { TaskPlan } from './task-plan';
import { TaskPreviewLink } from './task-preview-link';
import { TaskRadarWhy } from './task-radar-why';
import { TaskReport } from './task-report';
import { TaskSkips } from './task-skips';
import { TryItNotes } from './try-it-notes';
import type { TaskActions } from './use-task-actions';

/** Who has to check a promise, said beside it only when that is not a reviewer: the builder, or nobody can. */
function whoChecks(mark: CriterionMark | undefined): string | null {
  if (mark?.verifier === CriterionVerifier.Builder) return 'Yours to check';
  return mark?.verifier === CriterionVerifier.Nobody ? 'Nobody can check it' : null;
}

/** What the last review said of the promises as a whole; null before one has. */
function reviewed(run: RunWithSteps | undefined): 'passed' | 'refused' | null {
  const last = reviewRounds(run?.steps ?? []).find((round) => round.role !== 'plan_review');
  if (last === undefined) return null;
  return last.result.verdict === Verdict.Reject ? 'refused' : 'passed';
}

/** What the task promises, one line each, with whether its last review accepted them. */
function Promises({
  task,
  run,
}: {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
}) {
  if (task.acceptanceCriteria.length === 0) return null;
  const review = reviewed(run);
  const checks = task.acceptanceCriteria.map((line) =>
    whoChecks(task.criterionMarks.find((mark) => mark.criterion === line)),
  );
  // One checker for all of them is said once, over the list.
  const all = checks.every((who) => who === checks[0]) ? (checks[0] ?? null) : null;
  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="sm">
        <Text size="sm" fw={600}>
          What it promises
        </Text>
        {all !== null ? (
          <Text size="xs" c="dimmed">
            {all}
          </Text>
        ) : review === null ? null : (
          <Text size="xs" c={review === 'passed' ? 'green' : 'dimmed'}>
            {review === 'passed' ? 'Review passed' : 'Review sent it back'}
          </Text>
        )}
      </Group>
      <Stack component="ul" gap={8} p={0} m={0} aria-label="What it promises">
        {task.acceptanceCriteria.map((line, index) => {
          const mark = task.criterionMarks.find((m) => m.criterion === line);
          const who = checks[index] ?? null;
          // A review accepts what it could check; what waits on the builder stays open.
          const accepted = review === 'passed' && who === null;
          const Glyph = accepted ? IconCircleCheck : IconCircle;
          return (
            <li key={`${String(index)}:${line}`} className={classes['promise']}>
              <Tooltip
                label={mark === undefined ? '' : `${criterionMarkLabel(mark)}. ${mark.why}`}
                disabled={mark === undefined}
                withArrow
                multiline
                maw={280}
              >
                <Glyph
                  size={16}
                  stroke={1.75}
                  aria-hidden
                  color={
                    accepted ? 'var(--mantine-color-green-text)' : 'var(--mantine-color-dimmed)'
                  }
                />
              </Tooltip>
              <Text size="sm" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {line}
                {who === null || all !== null ? null : (
                  <Text span size="xs" c="dimmed" ml={8}>
                    {who}
                  </Text>
                )}
              </Text>
            </li>
          );
        })}
      </Stack>
    </Stack>
  );
}

/** Another task of the project, by its title; it opens in this drawer's place on the Board. */
function TaskLink({ task }: { readonly task: Pick<TaskDto, 'id' | 'title'> }) {
  return (
    <Anchor
      size="sm"
      data-keeps-drawer
      renderRoot={(props) => <Link {...props} to="/board" search={{ task: task.id }} />}
    >
      {task.title}
    </Anchor>
  );
}

/** Why the task exists and how it was described when it was filed. */
function Ask({ task }: { readonly task: TaskDto }) {
  const description = task.description.trim();
  if (task.why === '' && description === '') return null;
  const value = task.why === '' ? gist(description) : task.why;
  return (
    <BriefRow label="The ask" value={value} testId="task-ask">
      <Stack gap="xs">
        {task.why === '' ? null : <Text size="sm">{task.why}</Text>}
        {description === '' ? null : <CollapsedMarkdown text={description} />}
      </Stack>
    </BriefRow>
  );
}

/** The verdicts its reviews gave, the last one named on the closed row. */
function Reviews({ run }: { readonly run: RunWithSteps | undefined }) {
  const steps = run?.steps ?? [];
  const rounds = reviewRounds(steps);
  const last = rounds[0];
  if (last === undefined) return null;
  const count = `${String(rounds.length)} ${rounds.length === 1 ? 'round' : 'rounds'}`;
  return (
    <BriefRow
      label="Reviews"
      value={`${count}, last ${roundVerdict(steps, last).label.toLowerCase()}`}
      testId="task-reviews"
    >
      <ReviewRoundsList steps={steps} />
    </BriefRow>
  );
}

/** The Linear issue the task reports to, or where to link one in a project that works from Linear. */
function Linear({ task }: { readonly task: TaskDto }) {
  // A follow-up of a Linear-linked task reports to its source's issue, so the link is the daemon's to say.
  const linear = useTaskLinearPosts(task.id).data;
  const linked = task.external?.kind === 'linear' || (linear?.link ?? null) !== null;
  if (!linked && linear?.linkable !== true) return null;
  return (
    <BriefRow
      label="Linear"
      value={
        linked
          ? task.external?.kind === 'linear'
            ? task.external.id
            : 'Reports to its source’s issue'
          : 'Not linked'
      }
    >
      <LinearTab taskId={task.id} />
    </BriefRow>
  );
}

/** The states in which a run is on one of its steps, so the top draws how far it has come. */
const UNDER_WAY: ReadonlySet<WorkstreamState> = new Set([
  WorkstreamState.Starting,
  WorkstreamState.Running,
  WorkstreamState.Verifying,
]);

export interface TaskBriefProps {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
  readonly batch: BatchDto | undefined;
  readonly headline: TaskHeadline;
  readonly actions: TaskActions;
  /** The open Inbox card the run waits on, answered here. */
  readonly card: InboxItemDto | null;
  readonly peers: ReadonlyMap<TaskId, Pick<TaskDto, 'title'>>;
  readonly workstreams: readonly WorkstreamSummaryDto[];
  readonly gateCommand: string | null;
  /** The project delivers in a local copy, not by pull request. */
  readonly localCopy: boolean;
  readonly offersPlanSession: boolean;
  readonly onOpenWorkbench: (() => void) | undefined;
}

/**
 * What the builder needs to know about a task, in the order they need it: where it stands and what to do, or the
 * question it asks with its answers; what it promises; then one line for each thing there is to look into, which
 * opens in place. A line with nothing behind it is not drawn, and the lines wait for each other, so none moves
 * under the pointer as the drawer opens.
 */
export function TaskBrief({
  task,
  run,
  batch,
  headline,
  actions,
  card,
  peers,
  workstreams,
  gateCommand,
  localCopy,
  offersPlanSession,
  onOpenWorkbench,
}: TaskBriefProps) {
  const waitsOn = task.dependsOn.flatMap((id) => {
    const peer = peers.get(id);
    return peer ? [{ id, title: peer.title }] : [];
  });
  const [onlyOne] = waitsOn;
  const earlier = workstreams
    .filter((w) => w.taskId === task.id && w.id !== run?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const linesRead = useBriefRead(task, batch, run, earlier);
  const underWay = run !== undefined && UNDER_WAY.has(run.state);
  const problems = openProblems(run);
  // The problems a review left are on top already, in its own words.
  const reason =
    run?.state === WorkstreamState.Failed && problems.length === 0 ? run.failureReason : null;
  const pullRequest =
    batch?.prUrl != null &&
    batch.state === BatchState.Shipped &&
    batch.pr?.state !== PullRequestState.Merged
      ? batch.prUrl
      : null;
  return (
    <Stack gap="xl">
      {card === null ? (
        <TaskNow
          headline={headline}
          problems={problems}
          steps={underWay ? { all: run.steps, at: run.stepIndex } : null}
          actions={actions}
          links={
            <>
              {pullRequest === null ? null : (
                <ExternalLink url={pullRequest} label="View Pull Request" asButton />
              )}
              <TaskPreviewLink task={task} batch={batch} size="sm" />
            </>
          }
        />
      ) : (
        <TaskCardAnswer key={card.id} item={card} />
      )}
      {batch?.passId == null ? <TryItNotes task={task} /> : null}
      <Promises task={task} run={run} />
      {linesRead ? (
        <>
          <div>
            <Ask task={task} />
            {onlyOne === undefined ? null : waitsOn.length === 1 ? (
              <BriefRow label="Waits on" value={<TaskLink task={onlyOne} />} testId="waits-on" />
            ) : (
              <BriefRow
                label="Waits on"
                value={`${String(waitsOn.length)} tasks`}
                testId="waits-on"
              >
                <Stack gap={4} align="flex-start">
                  {waitsOn.map((waited) => (
                    <TaskLink key={waited.id} task={waited} />
                  ))}
                </Stack>
              </BriefRow>
            )}
            {reason === null ? null : (
              <BriefRow label="Error" value={reason.split('\n')[0]}>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {reason}
                </Text>
              </BriefRow>
            )}
            <TaskForYou workstreamId={run?.id} />
            {batch === undefined ? null : (
              <BriefRow
                // A batch that fails to ship while the drawer is open opens its row then.
                key={batch.state === BatchState.Failed ? 'branch-failed' : 'branch'}
                label="Branch"
                value={batch.branch ?? 'Not cut yet'}
                // A batch that did not ship is moved on from here, so its buttons are in sight.
                startsOpen={batch.state === BatchState.Failed}
                testId="task-branch"
              >
                <BatchPanel
                  batch={batch}
                  workstreams={workstreams}
                  gateCommand={gateCommand}
                  localCopy={localCopy}
                  onOpenWorkbench={onOpenWorkbench}
                />
              </BriefRow>
            )}
            <Reviews run={run} />
            <TaskEvalCoverage taskId={task.id} projectId={task.projectId} />
            <TaskPictures taskId={task.id} />
            <TaskSkips workstream={run} />
            {/* An earlier run's skips stay here, each with its own Run These Now, once its card is gone. */}
            {earlier.map((w) => (
              <TaskSkips key={w.id} workstream={w} earlier />
            ))}
            <TaskPlan steps={run?.steps ?? []} />
            <TaskReport steps={run?.steps ?? []} />
            <TaskAttachments taskId={task.id} />
            {task.keptWork === true ? <KeptWork taskId={task.id} /> : null}
            <ShipTogether task={task} />
            <TaskGoalLink task={task} />
            <TaskRadarWhy taskId={task.id} />
            <Linear task={task} />
            <QuestionRoutesLine task={task} />
            <TaskSizeLine taskId={task.id} />
            <PlanContextDisclosure taskId={task.id} />
          </div>
          <Group gap="sm">
            {offersPlanSession ? <OpenPlanSession target={{ taskId: task.id }} /> : null}
            <OpenTaskLink taskId={task.id} projectId={task.projectId} />
            {run !== undefined && !isTerminal(run.state) ? <RunningApps /> : null}
          </Group>
        </>
      ) : null}
    </Stack>
  );
}
