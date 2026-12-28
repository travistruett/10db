import { join } from 'node:path';
import {
  CiStopped,
  FixBatchKind,
  mintId,
  type BatchDto,
  type BatchId,
  type RequiredCheckJobDto,
  type RequiredChecksDto,
  type StepPlanDto,
  type TaskId,
  type TaskLanding,
} from '@10db/contracts';
import {
  getBatch,
  getProject,
  getTask,
  insertBatch,
  insertTask,
  listWorkstreams,
  patchBatch,
  type DbReader,
} from '@10db/db';
import { GhError, GhFailure, type GhCall } from '../github';
import { insertPlannedWorkstream, planForStart } from '../team';
import { recordFixChecks } from './checks-card';
import { ciFailureAction } from './ci-failure-action';
import { CI_LOGS_IN_COPY, removeStagedCiLogs, stageCiLogs, stagedCiLogsDir } from './ci-fix-logs';
import {
  ciFixCriterion,
  ciFixDescription,
  ciFixLogName,
  ciFixTitle,
  logExcerpt,
  stripAnsi,
  type CiFixJob,
  type CiFixOther,
} from './ci-fix-text';
import { endSupersededResolves } from './conflict-resolve-end';
import { resolveStanding, ResolveStanding } from './conflict-resolve-state';
import { ghCall, type DeliveryContext } from './context';
import {
  ciFixesOf,
  patchCiOutOfMoves,
  readCiOutOfMoves,
  resolvesOf,
  stopCiFixing,
} from './ci-stop';
import { jobKey, JobQueue } from './jobs';
import { causesByCheck, leadSharedFix, sharedLeads, waitForLeads } from './shared-ci-fix';
import { cutWorktree } from './worktree-cut';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

/**
 * The failing jobs whose logs one fix task carries, enough for every job the gate splits into on CI;
 * any others are named without a log.
 */
export const MAX_LOGGED_JOBS = 8;

/** A failing check named in the task without a log. */
const other = (job: RequiredCheckJobDto): CiFixOther => ({ name: job.name, link: job.link });

/** A failing Actions job whose log a fix reads; `reportedBy` names the required check it failed behind. */
type LoggedJob = RequiredCheckJobDto & { readonly reportedBy?: string };

/**
 * The failing required Actions jobs, each followed by the other jobs of its run that failed. A required
 * check can be an aggregate (one job that needs the others and only reports how they ended), whose
 * own log names no cause: the failure is in the jobs it waited on. One read per run; a run whose
 * jobs GitHub won't list adds none. Throws gh's failure when gh itself is down.
 */
export async function withRunFailures(
  ctx: DeliveryContext,
  root: BatchDto,
  repo: string,
  failing: readonly RequiredCheckJobDto[],
  call: GhCall,
  onWork: () => void,
): Promise<LoggedJob[]> {
  const required = failing.filter((job) => job.jobId !== null);
  const listed = new Set(required.map((job) => job.jobId));
  const byRun = new Map<string, LoggedJob[]>();
  for (const job of required) {
    if (job.runId === null || byRun.has(job.runId)) continue;
    let failed: RequiredCheckJobDto[];
    onWork();
    try {
      failed = await ctx.gh.runFailedJobs({ repo, runId: job.runId }, call);
    } catch (error) {
      if (!(error instanceof GhError) || error.kind !== GhFailure.Failed) throw error;
      ctx.logger.warn(
        { batchId: root.id, runId: job.runId, err: error.message },
        'could not list the failed jobs of a run',
      );
      failed = [];
    }
    const behind: LoggedJob[] = [];
    for (const sibling of failed)
      if (!listed.has(sibling.jobId)) {
        listed.add(sibling.jobId);
        behind.push({ ...sibling, reportedBy: job.name });
      }
    byRun.set(job.runId, behind);
  }
  return required.flatMap((job): LoggedJob[] => {
    if (job.runId === null) return [job];
    const behind = byRun.get(job.runId) ?? [];
    byRun.delete(job.runId);
    return [job, ...behind];
  });
}

/**
 * Starts a fix for the root batch's pull request when `ciFailureAction` says so, with `head` the
 * commit its required checks failed on: reads the log of each failing Actions job and of the other
 * failed jobs of its run (`withRunFailures`, within the same cap), stages each in
 * full under the worktree root, then in one write makes the task and its fix batch, and queues the
 * cut of that batch on the pull request's own branch. The cut carries the staged logs into the fix
 * batch's copy (`carryCiLogs`), where the lane reads them at the paths the task's brief names.
 * Resolves whether a fix was made.
 *
 * Nothing starts while any failing job's run is still in progress (its log is not ready), and a job
 * whose log GitHub no longer has is skipped. When `ciFailureAction` stops, or no failing job's log can
 * be read, fixing stops: one write sets `ci_stopped` on the root with its card or its pending notice
 * (`stopCiFixing`). Any other failure of gh is thrown, for the watch to treat as gh being down. Fixes
 * made before the builder's Spend More Attempts don't count, and a Change the Task note leads the
 * next fix task's description. A fix of this head that changed nothing first brings the base into the
 * branch when it lacks it (`bringBase`), and waits for the head that comes of it: only if the checks
 * still fail there does fixing stop, its card saying the base was merged in.
 *
 * A check another pull request has a fix for, for the same cause (`sharedLeads`), is left to it: the
 * wait is recorded and no fix here names the check. A fix made records its own causes the same way.
 */
export async function startCiFix(input: {
  readonly ctx: DeliveryContext;
  readonly root: BatchDto;
  readonly required: RequiredChecksDto;
  readonly head: string | null;
  readonly signal: AbortSignal;
  /** Called as a job log download or the giving up of a copy starts: the caller's reads are then old. */
  readonly onWork: () => void;
  readonly now: number;
  /** The checks this pull request already waits for another's fix of. */
  readonly waiting: ReadonlySet<string>;
  /** False for a pull request that fixes its failures itself, whoever else fails the same way. */
  readonly shares: boolean;
  /**
   * Asks for the base to be merged into the pull request's branch, so its checks run on a fresh merge.
   * Resolves whether it was asked: false when the branch already holds the base, or 10db may not push
   * to it. Left out where the watch cannot push.
   */
  readonly bringBase?: (root: BatchDto, signal: AbortSignal) => Promise<boolean>;
  /** Whether a merge of the base into the branch is being made. */
  readonly bringingBase?: boolean;
}): Promise<boolean> {
  const { ctx, required, head, signal, onWork, now, waiting, shares } = input;
  const db = ctx.state.db;
  const root = getBatch(db, input.root.id);
  const { branch, prUrl, repo } = root;
  if (head === null || branch === null || prUrl === null || repo === null) return false;
  if (required.failing.every((job) => waiting.has(job.name))) return false;
  // A session that failed resolving a conflict on an earlier commit gives up the branch first.
  await ctx.git.operation(() => endSupersededResolves(ctx, root, head, signal, onWork));
  // A session resolving a conflict with the base is on the branch, and the head it was made for
  // takes no CI fix after it: neither counts against the CI fixes, and both are waited for.
  const resolving = (reader: DbReader, of: BatchDto): boolean =>
    resolvesOf(reader, of).some(
      (fix) => resolveStanding(reader, fix) === ResolveStanding.Running || fix.ciFixHead === head,
    );
  if (resolving(db, root)) return false;
  const first = readCiOutOfMoves(db, root.id);
  // The merge asked for at this head is still being made: its result is what the checks run on next.
  if (input.bringingBase === true && first.baseBroughtFrom === head) return false;
  let action = ciFailureAction(
    root,
    required,
    ciFixesOf(db, root),
    head,
    first.ignoreFixesBefore,
    first.baseBroughtFrom,
  );
  // A fix that changed nothing may have run on a merge the base has since moved past, and a rerun
  // of the same checks keeps that merge: a new commit on the branch is what makes GitHub test again.
  if (action.kind === 'bring_base') {
    const asked = input.bringBase !== undefined && (await input.bringBase(root, signal));
    if (signal.aborted) return false;
    if (asked) {
      ctx.state.write((w) => {
        patchCiOutOfMoves(w, root.id, { baseBroughtFrom: head });
      });
      return false;
    }
    action = { kind: 'stop', reason: CiStopped.NoChange };
  }
  if (action.kind === 'stop') {
    const stop = action;
    ctx.state.write((w) => {
      if (stop.baseBrought === true) patchCiOutOfMoves(w, root.id, { baseBrought: true });
      stopCiFixing(w, root.id, stop.reason);
    });
    return false;
  }
  if (action.kind !== 'fix') return false;

  const call = ghCall(ctx, signal);
  /** The required check a job is fixed under. */
  const checkOf = (job: LoggedJob): string => job.reportedBy ?? job.name;
  const actions = (await withRunFailures(ctx, root, repo, required.failing, call, onWork)).filter(
    (job) => !waiting.has(checkOf(job)),
  );
  const logged = actions.slice(0, MAX_LOGGED_JOBS);
  // The fix batch's id and copy are known before its row, so the brief can name where a log will be.
  const id = mintId('Batch');
  const worktrees = madeWorktreeRoot(ctx.worktreeRoot);
  const copyPath = worktreePathFor(worktrees, getProject(db, root.projectId), `fix-${id}`);
  const jobs: { readonly check: LoggedJob; readonly shown: CiFixJob; readonly log: string }[] = [];
  const unread: LoggedJob[] = [];
  for (const check of logged) {
    if (check.jobId === null) continue;
    let log;
    onWork();
    try {
      log = await ctx.gh.jobLog({ repo, jobId: check.jobId }, call);
    } catch (error) {
      if (!(error instanceof GhError) || error.kind !== GhFailure.Failed) throw error;
      ctx.logger.warn(
        { batchId: root.id, job: check.name, err: error.message },
        'could not read a failing job log',
      );
      unread.push(check);
      continue;
    }
    // The run is still going: its log is not whole, so the next round reads again.
    if (log.kind === 'not_yet') return false;
    const name = ciFixLogName(check.name, check.jobId, head);
    jobs.push({
      check,
      log: log.log,
      shown: {
        job: check.name,
        link: check.link,
        excerpt: logExcerpt(log.log),
        logFile: join(copyPath, CI_LOGS_IN_COPY, name),
        ...(check.reportedBy === undefined ? {} : { reportedBy: check.reportedBy }),
      },
    });
  }
  if (signal.aborted) return false;
  // Every failing job's log is gone, so there is nothing to give a fix session. A pull request that
  // waits on another's fix is not stopped: the check it left there had its log.
  if (jobs.length === 0) {
    if (waiting.size === 0)
      ctx.state.write((w) => {
        stopCiFixing(w, root.id, CiStopped.NoLog);
      });
    return false;
  }

  const read = new Map(jobs.map((job) => [job.check, job.log]));
  const causes = causesByCheck(
    actions.map((job) => ({
      name: job.name,
      ...(job.reportedBy === undefined ? {} : { reportedBy: job.reportedBy }),
      log: read.get(job) ?? null,
    })),
  );
  // From here to the write nothing waits, so the leads read now are the ones the write sees.
  const leads = shares ? sharedLeads(db, root, causes, now) : new Map<string, BatchId>();
  const mine = jobs.filter((job) => !leads.has(checkOf(job.check)));
  if (mine.length === 0) {
    ctx.state.write((w) => {
      waitForLeads(w, root, leads, now);
    });
    return false;
  }

  stageCiLogs(
    stagedCiLogsDir(worktrees, id),
    mine.map((job) => ({
      name: ciFixLogName(job.check.name, job.check.jobId ?? '', head),
      text: stripAnsi(job.log),
    })),
  );

  const fixed = new Set<LoggedJob>(mine.map((job) => job.check));
  const elsewhere = (job: LoggedJob): boolean => leads.has(checkOf(job));
  const others = [
    ...actions
      .filter((job) => !fixed.has(job) && !unread.includes(job) && !elsewhere(job))
      .map(other),
    ...required.failing.filter((job) => job.jobId === null).map(other),
    ...unread.filter((job) => !elsewhere(job)).map(other),
  ];
  const description = ciFixDescription({
    pullRequest: prUrl,
    jobs: mine.map((job) => job.shown),
    others,
  });
  // A job that failed behind a required check is fixed under that check's name.
  const names = [...new Set(mine.map((job) => checkOf(job.check)))];
  // Label the work with the failed jobs we actually gave the repair. Keep the required
  // checks as its acceptance criteria even when their only job is to summarize a run.
  const jobNames = [
    ...new Set(
      mine.filter(({ check }) => check.reportedBy !== undefined).map(({ check }) => check.name),
    ),
  ];
  const label = jobNames.length ? `${jobNames.join(', ')} (${names.join(', ')})` : names.join(', ');

  const made = ctx.state.write((w) => {
    // Decided again on the rows the write sees, so a repeat of this round makes nothing twice.
    const current = getBatch(w.tx, root.id);
    const stored = readCiOutOfMoves(w.tx, current.id);
    if (
      resolving(w.tx, current) ||
      ciFailureAction(
        current,
        required,
        ciFixesOf(w.tx, current),
        head,
        stored.ignoreFixesBefore,
        stored.baseBroughtFrom,
      ).kind !== 'fix'
    )
      return null;
    const project = getProject(w.tx, current.projectId);
    const rootTasks = listWorkstreams(w.tx, { batchId: current.id }).map((ws) =>
      getTask(w.tx, ws.taskId),
    );
    const landing: TaskLanding | undefined = rootTasks[0]?.landing;
    const task = insertTask(w, project.id, {
      title: ciFixTitle(label, current.title),
      // The builder's note from Change the Task leads the task; this fix is the one that carries it.
      description: stored.note === null ? description : `${stored.note}\n\n${description}`,
      acceptanceCriteria: names.map(ciFixCriterion),
      areas: [...new Set(rootTasks.flatMap((t) => t.areas))],
      workspaceMode: 'worktree',
      ...(landing === undefined ? {} : { landing }),
    });
    // A fix of this head made before the builder spent more attempts no longer counts, so it gives
    // up its place as the head's one CI fix.
    for (const earlier of ciFixesOf(w.tx, current))
      if (earlier.ciFixHead === head) patchBatch(w, earlier.id, { ciFixKind: null });
    const batch = insertBatch(w, {
      id,
      projectId: project.id,
      title: task.title,
      baseBranch: current.baseBranch,
      autoMerge: current.autoMerge,
      worktreePath: copyPath,
      ciFix: { of: current.id, head, kind: FixBatchKind.Ci },
    });
    patchBatch(w, id, { branch });
    // Each job it reads by its own name too: a job behind a required check is listed as failing itself.
    recordFixChecks(w, id, [...new Set([...names, ...mine.map((job) => job.check.name)])]);
    waitForLeads(w, current, leads, now);
    leadSharedFix(w, current, new Map([...causes].filter(([name]) => names.includes(name))), now);
    if (stored.note !== null) patchCiOutOfMoves(w, current.id, { note: null });
    const plans = new Map<TaskId, StepPlanDto>([[task.id, planForStart(w.tx, task.id)]]);
    // 10db filed this task and starts it itself: every session of it counts against the daily ceiling.
    for (const [taskId, plan] of plans)
      insertPlannedWorkstream(w, taskId, plan, id, { selfStarted: true });
    return { batch, plans, project };
  });
  if (made === null) {
    removeStagedCiLogs(worktrees, id, ctx.logger);
    return false;
  }

  ctx.jobs.run(jobKey(made.batch, JobQueue.Cut), (jobSignal) =>
    cutWorktree(ctx, made.batch.id, made.plans, jobSignal),
  );
  ctx.logger.info(
    { batchId: made.batch.id, root: root.id, head, jobs: names },
    'started a fix for failing required checks',
  );
  return true;
}
