import { join } from 'node:path';
import {
  CiStopped,
  mintId,
  type BatchDto,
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
import { GhError, GhFailure } from '../github';
import { insertPlannedWorkstream, planForStart } from '../team';
import { ciFailureAction } from './ci-failure-action';
import { CI_LOGS_IN_COPY, stageCiLogs, stagedCiLogsDir } from './ci-fix-logs';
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
import { cutWorktree } from './worktree-cut';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

/**
 * The failing jobs whose logs one fix task carries, enough for every job the gate splits into on CI;
 * any others are named without a log.
 */
const MAX_LOGGED_JOBS = 8;

/** A failing check named in the task without a log. */
const other = (job: RequiredCheckJobDto): CiFixOther => ({ name: job.name, link: job.link });

/**
 * Starts a fix for the root batch's pull request when `ciFailureAction` says so, with `head` the
 * commit its required checks failed on: reads the log of each failing Actions job, stages each in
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
 * next fix task's description.
 */
export async function startCiFix(input: {
  readonly ctx: DeliveryContext;
  readonly root: BatchDto;
  readonly required: RequiredChecksDto;
  readonly head: string | null;
  readonly signal: AbortSignal;
  /** Called as a job log download or the giving up of a copy starts: the caller's reads are then old. */
  readonly onWork: () => void;
}): Promise<boolean> {
  const { ctx, required, head, signal, onWork } = input;
  const db = ctx.state.db;
  const root = getBatch(db, input.root.id);
  const { branch, prUrl, repo } = root;
  if (head === null || branch === null || prUrl === null || repo === null) return false;
  // A session that failed resolving a conflict on an earlier commit gives up the branch first.
  await ctx.git.operation(() => endSupersededResolves(ctx, root, head, signal, onWork));
  // A session resolving a conflict with the base is on the branch, and the head it was made for
  // takes no second fix batch: neither counts against the CI fixes, and both are waited for.
  const resolving = (reader: DbReader, of: BatchDto): boolean =>
    resolvesOf(reader, of).some(
      (fix) => resolveStanding(reader, fix) === ResolveStanding.Running || fix.ciFixHead === head,
    );
  if (resolving(db, root)) return false;
  const action = ciFailureAction(
    root,
    required,
    ciFixesOf(db, root),
    head,
    readCiOutOfMoves(db, root.id).ignoreFixesBefore,
  );
  if (action.kind === 'stop') {
    ctx.state.write((w) => {
      stopCiFixing(w, root.id, action.reason);
    });
    return false;
  }
  if (action.kind !== 'fix') return false;

  const actions = required.failing.filter((job) => job.jobId !== null);
  const logged = actions.slice(0, MAX_LOGGED_JOBS);
  const call = ghCall(ctx, signal);
  // The fix batch's id and copy are known before its row, so the brief can name where a log will be.
  const id = mintId('Batch');
  const worktrees = madeWorktreeRoot(ctx.worktreeRoot);
  const copyPath = worktreePathFor(worktrees, getProject(db, root.projectId), `fix-${id}`);
  const jobs: { readonly check: RequiredCheckJobDto; readonly shown: CiFixJob }[] = [];
  const unread: RequiredCheckJobDto[] = [];
  const logs: { readonly name: string; readonly text: string }[] = [];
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
    logs.push({ name, text: stripAnsi(log.log) });
    jobs.push({
      check,
      shown: {
        job: check.name,
        link: check.link,
        excerpt: logExcerpt(log.log),
        logFile: join(copyPath, CI_LOGS_IN_COPY, name),
      },
    });
  }
  if (signal.aborted) return false;
  // Every failing job's log is gone, so there is nothing to give a fix session.
  if (jobs.length === 0) {
    ctx.state.write((w) => {
      stopCiFixing(w, root.id, CiStopped.NoLog);
    });
    return false;
  }

  stageCiLogs(stagedCiLogsDir(worktrees, id), logs);

  const fixed = new Set(jobs.map((job) => job.check));
  const others = [
    ...required.failing.filter((job) => !fixed.has(job) && !unread.includes(job)).map(other),
    ...unread.map(other),
  ];
  const description = ciFixDescription({
    pullRequest: prUrl,
    jobs: jobs.map((job) => job.shown),
    others,
  });
  const names = jobs.map((job) => job.check.name);

  const made = ctx.state.write((w) => {
    // Decided again on the rows the write sees, so a repeat of this round makes nothing twice.
    const now = getBatch(w.tx, root.id);
    const stored = readCiOutOfMoves(w.tx, now.id);
    if (
      resolving(w.tx, now) ||
      ciFailureAction(now, required, ciFixesOf(w.tx, now), head, stored.ignoreFixesBefore).kind !==
        'fix'
    )
      return null;
    const project = getProject(w.tx, now.projectId);
    const rootTasks = listWorkstreams(w.tx, { batchId: now.id }).map((ws) =>
      getTask(w.tx, ws.taskId),
    );
    const landing: TaskLanding | undefined = rootTasks[0]?.landing;
    const task = insertTask(w, project.id, {
      title: ciFixTitle(names.join(', '), now.title),
      // The builder's note from Change the Task leads the task; this fix is the one that carries it.
      description: stored.note === null ? description : `${stored.note}\n\n${description}`,
      acceptanceCriteria: names.map(ciFixCriterion),
      areas: [...new Set(rootTasks.flatMap((t) => t.areas))],
      workspaceMode: 'worktree',
      ...(landing === undefined ? {} : { landing }),
    });
    const batch = insertBatch(w, {
      id,
      projectId: project.id,
      title: task.title,
      baseBranch: now.baseBranch,
      autoMerge: now.autoMerge,
      worktreePath: copyPath,
      ciFix: { of: now.id, head },
    });
    patchBatch(w, id, { branch });
    if (stored.note !== null) patchCiOutOfMoves(w, now.id, { note: null });
    const plans = new Map<TaskId, StepPlanDto>([[task.id, planForStart(w.tx, task.id)]]);
    // 10db filed this task and starts it itself: every session of it counts against the daily ceiling.
    for (const [taskId, plan] of plans)
      insertPlannedWorkstream(w, taskId, plan, id, { selfStarted: true });
    return { batch, plans, project };
  });
  if (made === null) return false;

  ctx.jobs.run(jobKey(made.batch, JobQueue.Cut), (jobSignal) =>
    cutWorktree(ctx, made.batch.id, made.plans, jobSignal),
  );
  ctx.logger.info(
    { batchId: made.batch.id, root: root.id, head, jobs: names },
    'started a fix for failing required checks',
  );
  return true;
}
