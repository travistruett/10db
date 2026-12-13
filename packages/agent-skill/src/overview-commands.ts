import {
  BatchId,
  BatchState,
  isTerminal,
  latestPerTask,
  listReachSearch,
  PullRequestState,
  TaskId,
  UNFINISHED_BATCH_STATES,
  WorkstreamState,
  type RequiredCheckJobDto,
} from '@10db/contracts';
import { z } from 'zod';
import { BatchStateView, WorkstreamView, type ProjectView } from './api-views';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { openCards, read } from './detail-commands';
import { TendbError } from './errors';
import { onlyProjectByRef } from './project-ref';
import { readHolds } from './runs-commands';

const OVERVIEW_USAGE = usageOf('overview');
const BATCH_USAGE = usageOf('batch');

/** What both reads can and can't say, in the output itself so a reader without the guide has it too. */
const LIMITS =
  'Last-known values: what 10db had recorded at readAt, not a live read of GitHub. pr.checkedAt is when ' +
  '10db last read the pull request. When pr.state is unknown, the latest read failed at pr.readFailedAt: ' +
  'pr.checkedAt is null, and pr.checks and pr.failing are from an earlier read whose time is not kept. ' +
  'requiredChecks has no time of its own and can be older than pr.checkedAt; its head names the commit it ' +
  'was read at. Only the latest reading of each is kept. A null means never read or not known, and a notice ' +
  'is a message, never a check result.';

/**
 * A path of this machine: an error 10db passes on can carry one. A space carries it on when the next word
 * holds a slash, as in "Application Support/10db", unless a colon comes first, as in a URL.
 */
const MACHINE_PATH =
  /(?<![\w.-])\/(?:Users|Volumes|home|opt|private|var|tmp)\/[^\s'"`,;)]*(?: [^\s'"`,;)/:]*\/[^\s'"`,;)]*)*/g;

const clean = (text: string): string => text.replace(MACHINE_PATH, '<local path>');
const cleanOrNull = (text: string | null): string | null => (text === null ? null : clean(text));

/** A run as these reads take it: the run list's view, with its task's ID and its state checked. */
const RunView = WorkstreamView.extend({ taskId: TaskId, state: z.enum(WorkstreamState) });
type RunView = z.infer<typeof RunView>;

const batchesOf = (deps: CommandDeps, projectId: string, history = false) =>
  read(
    deps,
    `/projects/${projectId}/batches${listReachSearch(history ? { history } : undefined)}`,
    z.array(BatchStateView),
  );

const names = (jobs: readonly RequiredCheckJobDto[]): string[] => jobs.map((job) => job.name);

/** One batch as printed. `batches` holds its root and its fixes. */
function batchOf(batch: BatchStateView, batches: readonly BatchStateView[]) {
  // A CI fix shares its root's pull request, and the required checks are kept on the root only.
  const root = batch.ciFixOf === null ? batch : batches.find((b) => b.id === batch.ciFixOf);
  const required = root?.prRequired ?? null;
  // A failed read keeps the earlier checks, and its time is not theirs.
  const readFailed = batch.pr?.state === PullRequestState.Unknown;
  return {
    id: batch.id,
    title: clean(batch.title),
    state: batch.state,
    branch: batch.branch,
    baseBranch: batch.baseBranch,
    prUrl: batch.prUrl,
    pr:
      batch.pr === null
        ? null
        : {
            state: batch.pr.state,
            checks: batch.pr.checks,
            failing: batch.pr.failingChecks.map((check) => check.name),
            checkedAt: readFailed ? null : batch.pr.checkedAt,
            readFailedAt: readFailed ? batch.pr.checkedAt : null,
            unknownReason: cleanOrNull(batch.pr.unknownReason),
          },
    requiredChecks:
      root === undefined || required === null
        ? null
        : {
            state: required.state,
            head: required.head ?? null,
            failing: names(required.failing),
            pending: names(required.pending),
            cancelled: names(required.cancelled),
            readFromBatchId: root.id,
          },
    mergeBlocked: batch.prMergeBlocked,
    landing: { protection: batch.landingProtection, inLine: batch.landingInLine },
    ciFix: batch.ciFixOf === null ? null : { of: batch.ciFixOf, head: batch.ciFixHead },
    fixes: batches
      .filter((b) => b.ciFixOf === batch.id)
      .map((b) => ({ id: b.id, state: b.state, head: b.ciFixHead, createdAt: b.createdAt })),
    ciStopped: batch.ciStopped,
    failure: batch.failure,
    notices: batch.notices.map((notice) => clean(notice.line)),
    updatedAt: batch.updatedAt,
  };
}

function mayLackFixes(batch: BatchStateView, batches: readonly BatchStateView[]): boolean {
  const settled =
    batch.pr?.state === PullRequestState.Merged || batch.pr?.state === PullRequestState.Closed;
  return settled && batches.some((b) => b.ciFixOf === batch.id);
}

/**
 * The batches that still need someone: the unfinished ones, and each shipped pull request that has not
 * merged, unless it was closed and a later run took its tasks over. Then the roots and fixes beside them.
 */
function actionable(
  batches: readonly BatchStateView[],
  runs: readonly RunView[],
): BatchStateView[] {
  const current = new Set(latestPerTask(runs).map((run) => run.batchId));
  const selected = new Set(
    batches
      .filter(
        (b) =>
          UNFINISHED_BATCH_STATES.includes(b.state) ||
          (b.state === BatchState.Shipped &&
            b.ciFixOf === null &&
            b.prUrl !== null &&
            b.pr?.state !== PullRequestState.Merged &&
            (b.pr?.state !== PullRequestState.Closed || current.has(b.id))),
      )
      .map((b) => b.id),
  );
  for (const b of batches) if (b.ciFixOf !== null && selected.has(b.id)) selected.add(b.ciFixOf);
  return batches.filter(
    (b) => selected.has(b.id) || (b.ciFixOf !== null && selected.has(b.ciFixOf)),
  );
}

function runOf(run: RunView) {
  return {
    taskId: run.taskId,
    taskTitle: clean(run.taskTitle),
    workstreamId: run.id,
    batchId: run.batchId,
    state: run.state,
    step: { number: run.stepIndex + 1 },
    wait: cleanOrNull(run.wait?.line ?? null),
    notice: cleanOrNull(run.notice?.line ?? null),
    pausedUntil: run.pausedUntil,
    lastActivityAt: run.lastActivityAt,
  };
}

/** Prints once, after every read has answered, so a failed read leaves nothing that looks complete. */
function print(deps: CommandDeps, project: ProjectView, body: object): void {
  const { id, name } = project;
  deps.out(
    JSON.stringify(
      { readAt: new Date().toISOString(), limits: LIMITS, project: { id, name }, ...body },
      null,
      2,
    ),
  );
}

/**
 * One project now, as JSON: its unfinished runs, the batches that need someone, its open Inbox cards, and
 * what holds new work on the machine. A fixed number of reads, whatever the project holds. Reads only.
 */
export async function overviewCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref] = args;
  if (ref === undefined || args.length > 1) throw new TendbError(`usage: ${OVERVIEW_USAGE}`);
  const project = await onlyProjectByRef(deps, ref);
  const [batches, allRuns, cards, machine] = await Promise.all([
    batchesOf(deps, project.id),
    // The run list, finished runs included: a later run shows a closed pull request was replaced.
    read(deps, '/workstreams?active=false', z.array(RunView)),
    openCards(deps),
    readHolds(deps),
  ]);
  const runs = allRuns.filter((run) => run.projectId === project.id);
  print(deps, project, {
    machine: {
      scope: 'machine',
      holding: machine.holding,
      holds: machine.holds.map((hold) => ({ name: hold.name, line: clean(hold.line) })),
      lanes: { running: machine.admission.lanesRunning, cap: machine.admission.machineLaneCap },
    },
    runs: runs.filter((run) => !isTerminal(run.state)).map(runOf),
    batches: actionable(batches, runs).map((batch) => batchOf(batch, batches)),
    inbox: cards
      .filter((card) => card.projectId === project.id)
      .map((card) => ({
        id: card.id,
        kind: card.kind,
        urgency: card.urgency,
        title: clean(card.title),
        workstreamIds: [...new Set(card.targets.map((target) => target.workstreamId))],
      })),
  });
}

/** One batch of one project, as JSON, however long ago it finished. Reads only. */
export async function batchCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, raw] = args;
  const id = BatchId.safeParse(raw);
  if (ref === undefined || args.length > 2 || !id.success)
    throw new TendbError(`usage: ${BATCH_USAGE} (bat_…)`);
  const project = await onlyProjectByRef(deps, ref);
  const byId = (b: BatchStateView) => b.id === id.data;
  let batches = await batchesOf(deps, project.id);
  const listed = batches.find(byId);
  // An old finished batch is in no default list, and a merged or closed one listed for a recent fix
  // comes without its older fixes: only these read all of history.
  if (!listed || mayLackFixes(listed, batches)) batches = await batchesOf(deps, project.id, true);
  const batch = batches.find(byId);
  if (!batch)
    throw new TendbError(
      `No batch ${id.data} in ${project.name} (${project.id}). It may belong to another project.`,
    );
  print(deps, project, { batch: batchOf(batch, batches) });
}
