import {
  FixBatchKind,
  mintId,
  StepRole,
  UNFINISHED_BATCH_STATES,
  type BatchDto,
  type StepPlanDto,
  type TaskDto,
  type TaskId,
  type TaskLanding,
} from '@10db/contracts';
import {
  getBatch,
  getProject,
  getTask,
  insertBatch,
  insertTask,
  listWorkstreamPlaces,
  patchBatch,
  patchWorkstream,
  type DbReader,
} from '@10db/db';
import { insertPlannedWorkstream, planForStart } from '../team';
import { oneLine, TITLE_MAX } from './ci-fix-text';
import { fixesOf, resolvesOf } from './ci-stop';
import {
  readConflictResolve,
  resolveRefusedAt,
  resolveStanding,
  ResolveStanding,
  resolveTask,
  writeConflictResolve,
} from './conflict-resolve-state';
import type { DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { cutWorktree } from './worktree-cut';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

/** How much of what each side meant the task quotes: enough to read intent, not the history. */
const MAX_QUOTED = 10;
const MAX_QUOTE_CHARS = 1_000;

const quote = (text: string): string => {
  const whole = text.trim();
  return whole.length > MAX_QUOTE_CHARS ? `${whole.slice(0, MAX_QUOTE_CHARS)}…` : whole;
};

/** What a try to start a resolve step came to. */
export type ResolveStart =
  | { readonly kind: 'started' }
  /** Another fix of the pull request has not ended: ask again later. */
  | { readonly kind: 'wait' }
  /** None can be started for this head: `why` says so. */
  | { readonly kind: 'refused'; readonly why: string };

/** Why no resolve step can be made for `head` now, or null when one can. */
function standingInTheWay(db: DbReader, root: BatchDto, head: string): ResolveStart | null {
  // One resolve step per head. A CI fix of the same head does not count: it answered the checks,
  // not the conflict.
  if (resolvesOf(db, root).some((fix) => fix.ciFixHead === head))
    return {
      kind: 'refused',
      why: '10db already made a session to resolve the conflict for this commit of the pull request.',
    };
  if (resolveRefusedAt(db, root.id, head))
    return {
      kind: 'refused',
      why: '10db could not set up a session to resolve it for this commit.',
    };
  // A resolve step whose session failed is not waited for, though its batch has not ended.
  const busy = (fix: BatchDto): boolean =>
    readConflictResolve(db, fix.id) !== null
      ? resolveStanding(db, fix) === ResolveStanding.Running
      : UNFINISHED_BATCH_STATES.includes(fix.state);
  return fixesOf(db, root).some(busy) ? { kind: 'wait' } : null;
}

function description(input: {
  readonly root: BatchDto;
  readonly paths: readonly string[];
  readonly tasks: readonly TaskDto[];
  readonly theirs: readonly string[];
}): string {
  const { root, paths, tasks, theirs } = input;
  const base = root.baseBranch;
  const mine = tasks
    .slice(0, MAX_QUOTED)
    .map((task) => `### ${oneLine(task.title)}\n\n${quote(task.description)}`);
  return [
    `The pull request ${root.prUrl ?? ''} conflicts with ${base}, and git could not merge the two by itself. These files conflict:\n${paths.map((path) => `- ${path}`).join('\n')}`,
    `Your job: ${resolveTask(root)}. 10db merges origin/${base} into this branch as your session starts, with git's conflict markers left in those files, and pushes the branch once you have committed. Do not push it yourself.`,
    `Resolve each file from what both sides meant, not by taking one side whole: keep each side's additions and removals unless they cannot both hold, and ask the builder when they cannot.`,
    `## What this pull request meant\n\n${mine.join('\n\n')}`,
    ...(theirs.length === 0
      ? []
      : [`## What ${base} changed meanwhile\n\n${theirs.map(quote).join('\n\n---\n\n')}`]),
  ].join('\n\n');
}

/**
 * Starts a session that resolves the conflict between the root batch's pull request and its base: a
 * fix batch on the pull request's own branch, whose one task runs only an implement step and is sent
 * to its merge step, on the project's own accounts as any lane is. In one write it makes the task,
 * the batch and the mark that says it is a resolve step, then queues the cut, which needs the branch
 * checked out nowhere: the caller's own worktree for the merge is gone, and `letGo` frees one that
 * stays. It is asked only once nothing else stands in the way, and a string it answers says why the
 * branch can't be had, so no session starts.
 */
export async function startConflictResolve(input: {
  readonly ctx: DeliveryContext;
  readonly root: BatchDto;
  readonly head: string;
  readonly paths: readonly string[];
  readonly letGo: () => Promise<string | null>;
}): Promise<ResolveStart> {
  const { ctx, head, paths } = input;
  const db = ctx.state.db;
  const root = getBatch(db, input.root.id);
  const { branch, baseBranch } = root;
  if (branch === null) return { kind: 'refused', why: 'The pull request has no branch here.' };
  const blocked = standingInTheWay(db, root, head);
  if (blocked !== null) return blocked;
  const held = await input.letGo();
  if (held !== null) return { kind: 'refused', why: held };

  const project = getProject(db, root.projectId);
  let theirs: string[] = [];
  try {
    const commits = await ctx.git.commitMessagesSince(
      project.repoPath,
      head,
      `refs/remotes/origin/${baseBranch}`,
    );
    theirs = commits
      .filter((commit) => commit.parents.length <= 1)
      .slice(0, MAX_QUOTED)
      .map((commit) => commit.message);
  } catch (error) {
    // The session can read them itself.
    ctx.logger.warn(
      { batchId: root.id, err: error instanceof Error ? error.message : String(error) },
      "base's commits not read for the resolve step",
    );
  }

  const id = mintId('Batch');
  const copyPath = worktreePathFor(madeWorktreeRoot(ctx.worktreeRoot), project, `fix-${id}`);
  const made = ctx.state.write((w) => {
    // Decided again on the rows the write sees, so a repeat makes nothing twice.
    const now = getBatch(w.tx, root.id);
    if (standingInTheWay(w.tx, now, head) !== null) return null;
    const tasks = listWorkstreamPlaces(w.tx, { batchId: now.id }).map((ws) =>
      getTask(w.tx, ws.taskId),
    );
    const landing: TaskLanding | undefined = tasks[0]?.landing;
    const named = `Resolve the conflict with ${now.baseBranch}: ${oneLine(now.title)}`;
    const title = named.length > TITLE_MAX ? `${named.slice(0, TITLE_MAX - 1).trimEnd()}…` : named;
    const task = insertTask(w, now.projectId, {
      title,
      description: description({ root: now, paths, tasks, theirs }),
      acceptanceCriteria: [
        `The conflicts with ${now.baseBranch} are resolved keeping what both sides intended, and the typecheck and tests related to those files pass`,
      ],
      areas: [...new Set(tasks.flatMap((t) => t.areas))],
      workspaceMode: 'worktree',
      ...(landing === undefined ? {} : { landing }),
    });
    const batch = insertBatch(w, {
      id,
      projectId: now.projectId,
      title,
      baseBranch: now.baseBranch,
      autoMerge: now.autoMerge,
      worktreePath: copyPath,
      ciFix: { of: now.id, head, kind: FixBatchKind.Resolve },
    });
    patchBatch(w, id, { branch });
    writeConflictResolve(w, id, {
      rootId: now.id,
      head,
      paths: [...paths],
      carded: false,
      merge: null,
    });
    const planned = planForStart(w.tx, task.id);
    const implement = planned.steps.filter((step) => step.role === StepRole.Implement);
    const plan: StepPlanDto =
      implement.length === 0
        ? planned
        : { ...planned, rigor: null, overBudget: [], steps: implement };
    const plans = new Map<TaskId, StepPlanDto>([[task.id, plan]]);
    // 10db filed this task and starts it itself: every session of it counts against the daily ceiling.
    const run = insertPlannedWorkstream(w, task.id, plan, id, { selfStarted: true });
    patchWorkstream(w, run.id, null, {
      nextAction: { kind: 'merge', base: `origin/${now.baseBranch}`, paths: [...paths] },
    });
    return { batch, plans };
  });
  if (made === null) return { kind: 'wait' };

  ctx.jobs.run(jobKey(made.batch, JobQueue.Cut), (signal) =>
    cutWorktree(ctx, made.batch.id, made.plans, signal),
  );
  ctx.logger.info(
    { batchId: made.batch.id, root: input.root.id, head, files: paths },
    "started a session to resolve a pull request's conflict with its base",
  );
  return { kind: 'started' };
}
