import { createHash } from 'node:crypto';
import {
  Delivery,
  TaskId,
  TaskStatus,
  WorkspaceMode,
  WorkstreamState,
  type BatchId,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  getAppSetting,
  getProject,
  getTask,
  insertTask,
  latestWorkstreamOf,
  listAppSettings,
  setAppSetting,
  transitionWorkstream,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { pause, type Clock } from '../clock';
import { classifyPath } from '../guard';
import type { Git } from '../git';
import { insertPlannedWorkstream, isStopDue, planForStart } from '../team';

// The one fix task a project gets for a failure no run owns: files nobody can settle, which no gate
// passed with. Later runs that fail the same way wait for it instead of filing another.

const UnownedFixRecord = z.object({ taskId: TaskId, paths: z.array(z.string()) });

const keyPrefix = (projectId: ProjectId): string => `gate_unowned.${projectId}.`;

/** The app setting holding a project's fix task for one failure signature. */
export function unownedFixKey(projectId: ProjectId, signature: string): string {
  const hash = createHash('sha256').update(signature).digest('hex').slice(0, 16);
  return `${keyPrefix(projectId)}${hash}`;
}

/** Whether the task is a project's fix for files no run owns, which the gates that failed on them wait for. */
export function isUnownedFix(db: DbReader, projectId: ProjectId, taskId: TaskId): boolean {
  return listAppSettings(db, keyPrefix(projectId)).some(
    ({ value }) => UnownedFixRecord.safeParse(value).data?.taskId === taskId,
  );
}

export interface UnownedFix {
  readonly taskId: TaskId;
  readonly paths: readonly string[];
}

/** The fix task filed for this failure, with the files it was filed for; null when none was. */
export function readUnownedFix(
  db: DbReader,
  projectId: ProjectId,
  signature: string,
): UnownedFix | null {
  // Read from the database: parsed, as at every boundary.
  const stored = UnownedFixRecord.safeParse(getAppSetting(db, unownedFixKey(projectId, signature)));
  return stored.success ? stored.data : null;
}

/** Where a fix task stands: working, landed, or stopped without landing (cancelled, removed or failed). */
export type FixOutcome = 'working' | 'done' | 'stopped';

export function fixOutcome(db: DbReader, taskId: TaskId): FixOutcome {
  const task = getTask(db, taskId);
  if (task.status === TaskStatus.Done) return 'done';
  if (task.status === TaskStatus.Cancelled) return 'stopped';
  const last = latestWorkstreamOf(db, taskId);
  if (last === undefined) return 'working';
  if (last.state === WorkstreamState.Done) return 'done';
  if (isStopDue(db, last.id)) return 'working';
  return last.state === WorkstreamState.Failed || last.state === WorkstreamState.Cancelled
    ? 'stopped'
    : 'working';
}

/** How long a gate held on files waits between looks at the folder. */
export const GATE_FILES_POLL_MS = 5_000;
/** How long a gate whose machinery keeps crashing waits before it runs again. */
export const INFRA_RERUN_MS = 15 * 60 * 1000;

/** How a file stands in the folder: uncommitted, or the commit that last wrote it. */
async function pathState(
  git: Pick<Git, 'changedPaths' | 'lastCommitOf'>,
  checkout: string,
  path: string,
): Promise<string> {
  const dirty = await git.changedPaths(checkout, [path]).catch((): string[] => []);
  if (dirty.includes(path)) return 'uncommitted';
  return (await git.lastCommitOf(checkout, path).catch(() => null)) ?? 'none';
}

/**
 * Waits for the project's fix task for files no run owns: 'settled' once it has landed or `blocked` says
 * the wait could now last for ever, 'stopped' when `signal` aborts. A fix task that was cancelled or failed
 * does not release the gate by itself, since nothing has changed for the gate to read: the wait then ends
 * when one of the files changes.
 */
export async function waitForUnownedFix(
  deps: {
    readonly db: DbReader;
    readonly git: Pick<Git, 'changedPaths' | 'lastCommitOf'>;
    readonly clock: Clock;
  },
  input: {
    readonly taskId: TaskId;
    readonly checkout: string;
    readonly paths: readonly string[];
    readonly signal: AbortSignal;
    readonly blocked?: () => boolean;
  },
): Promise<'settled' | 'stopped'> {
  const was = await Promise.all(input.paths.map((p) => pathState(deps.git, input.checkout, p)));
  for (;;) {
    if (!(await pause(deps.clock, GATE_FILES_POLL_MS, input.signal))) return 'stopped';
    const outcome = fixOutcome(deps.db, input.taskId);
    if (outcome === 'done' || input.blocked?.() === true) return 'settled';
    if (outcome === 'working') continue;
    for (const [at, path] of input.paths.entries()) {
      if ((await pathState(deps.git, input.checkout, path)) !== was[at]) return 'settled';
    }
  }
}

/**
 * The areas the project's fix task for `paths` claims: the ones that cover the files, else the
 * project's first, since a task needs an area to work in.
 */
export function unownedFixAreas(
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  paths: readonly string[],
): string[] {
  const covering = paths.flatMap((p) => classifyPath(p, project.areas, project.hazards).areas);
  return covering.length > 0
    ? [...new Set(covering)]
    : project.areas.slice(0, 1).map((a) => a.name);
}

/**
 * Gives a fix task whose queued run has no batch a run in `batchId`: pull-request work with no batch
 * never launches, so every gate waiting on that run would wait for ever.
 */
function moveIntoBatch(w: WriteContext, taskId: TaskId, batchId: BatchId): void {
  const run = latestWorkstreamOf(w.tx, taskId);
  if (run?.state !== WorkstreamState.Queued || run.batchId !== null) return;
  // A queued run holds no lease to fence against.
  transitionWorkstream(w, run.id, { to: WorkstreamState.Cancelled, fence: null });
  insertPlannedWorkstream(w, taskId, planForStart(w.tx, taskId), batchId, { selfStarted: true });
}

/**
 * The project's fix task for `signature`, filed here when none exists or the last one landed and the
 * failure came back. A task that was cancelled or failed is returned as it is: no second task is filed
 * for the same failure.
 *
 * In pull-request delivery the task joins the waiting run's batch, `batchId`: only batched work launches
 * there, and the failing files are in Your Folder, on that batch's branch.
 */
export function fileUnownedFix(
  w: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly batchId: BatchId | null;
    readonly signature: string;
    readonly paths: readonly string[];
    /** The failing lines, for the task's description. */
    readonly lines: string;
    readonly command: string;
  },
): UnownedFix & { readonly filed: boolean } {
  const project = getProject(w.tx, input.projectId);
  // Local delivery's work launches with no batch; a pass's batch there is not one to join.
  const batchId = project.delivery === Delivery.PullRequest ? input.batchId : null;
  const known = readUnownedFix(w.tx, input.projectId, input.signature);
  if (known !== null && fixOutcome(w.tx, known.taskId) !== 'done') {
    if (batchId !== null) moveIntoBatch(w, known.taskId, batchId);
    return { ...known, filed: false };
  }
  const files = input.paths.join(', ');
  const areas = unownedFixAreas(project, input.paths);
  const task = insertTask(
    w,
    input.projectId,
    {
      title: `Fix the failing check in ${input.paths.slice(0, 2).join(', ')}${input.paths.length > 2 ? ' and more' : ''}`,
      description: [
        `The check \`${input.command}\` fails on files no running task owns, and no passing check was run with them: ${files}.`,
        'Make the check pass. Change only what the failure needs.',
        '',
        input.lines,
      ].join('\n'),
      acceptanceCriteria: [`\`${input.command}\` passes on ${files}`],
      areas,
    },
    batchId === null
      ? undefined
      : { workspaceMode: WorkspaceMode.Shared, reason: 'works in its batch' },
  );
  insertPlannedWorkstream(w, task.id, planForStart(w.tx, task.id), batchId, { selfStarted: true });
  setAppSetting(w, unownedFixKey(input.projectId, input.signature), {
    taskId: task.id,
    paths: [...input.paths],
  });
  return { taskId: task.id, paths: [...input.paths], filed: true };
}
