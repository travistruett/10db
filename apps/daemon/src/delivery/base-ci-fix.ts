import { createHash } from 'node:crypto';
import { TaskId, type BatchDto, type RequiredCheckJobDto } from '@10db/contracts';
import {
  getAppSetting,
  getProject,
  getTask,
  insertTask,
  listWorkstreamPlaces,
  setAppSetting,
  type DbReader,
} from '@10db/db';
import { z } from 'zod';
import { GhError, GhFailure, type GhCall } from '../github';
import { MAX_LOGGED_JOBS, withRunFailures } from './ci-fix';
import {
  baseFixCriterion,
  baseFixDescription,
  logExcerpt,
  oneLine,
  TITLE_MAX,
  type CiFixJob,
  type CiFixOther,
} from './ci-fix-text';
import { ghCall, type DeliveryContext } from './context';
import { SHARED_FIX_WAIT_MS } from './shared-ci-fix';
import { fixOutcome, unownedFixAreas } from './unowned-fix';

// A check that still fails on a base branch after the watch's wait gets one fix task of the base,
// which every pull request failing it waits on.

/** How long a finished fix task is the answer for its checks before a new failure gets another. */
const REPLACED_AFTER_MS = 24 * 60 * 60_000;

const BaseFixes = z.array(
  z.object({ taskId: TaskId, checks: z.array(z.string()), at: z.number() }),
);
type BaseFix = z.infer<typeof BaseFixes>[number];

/** The app setting holding the fix tasks of one base branch of a project. */
function baseFixKey(root: BatchDto, branch: string): string {
  const hash = createHash('sha256')
    .update(`${root.repo ?? ''}\0${branch}`)
    .digest('hex')
    .slice(0, 16);
  return `ci_base_fix.${root.projectId}.${hash}`;
}

function readBaseFixes(db: DbReader, root: BatchDto, branch: string): BaseFix[] {
  // Read from the database: parsed, as at every boundary.
  const stored = BaseFixes.safeParse(getAppSetting(db, baseFixKey(root, branch)));
  return stored.success ? stored.data : [];
}

/** Whether the batch is itself the fix of its base, so its failing checks are its own to fix. */
export function isBaseFix(db: DbReader, root: BatchDto): boolean {
  const fixes = new Set(readBaseFixes(db, root, root.baseBranch).map((fix) => fix.taskId));
  return (
    fixes.size > 0 &&
    listWorkstreamPlaces(db, { batchId: root.id }).some((ws) => fixes.has(ws.taskId))
  );
}

/** The checks of the branch whose fix task is recent and has not stopped: pull requests wait for it. */
export function checksWithBaseFix(
  db: DbReader,
  root: BatchDto,
  branch: string,
  now: number,
): ReadonlySet<string> {
  return new Set(
    readBaseFixes(db, root, branch)
      .filter(
        (fix) => now - fix.at < SHARED_FIX_WAIT_MS && fixOutcome(db, fix.taskId) !== 'stopped',
      )
      .flatMap((fix) => fix.checks),
  );
}

/** The checks of `jobs` that no fix task of the branch answers for. */
function unanswered(
  db: DbReader,
  root: BatchDto,
  branch: string,
  jobs: readonly RequiredCheckJobDto[],
  now: number,
): string[] {
  const answered = new Set(
    readBaseFixes(db, root, branch)
      .filter((fix) => now - fix.at < REPLACED_AFTER_MS || fixOutcome(db, fix.taskId) === 'working')
      .flatMap((fix) => fix.checks),
  );
  return [...new Set(jobs.map((job) => job.name))].filter((name) => !answered.has(name));
}

/**
 * Files the fix task for the checks of `failing` that fail on `branch` and have none, with the logs
 * of this pull request's jobs of them. Returns the new task to start; null when every check has its
 * task already; `later` while a job's log is not ready.
 */
export async function fileBaseFix(input: {
  readonly ctx: DeliveryContext;
  readonly root: BatchDto;
  readonly repo: string;
  readonly branch: string;
  readonly failing: readonly RequiredCheckJobDto[];
  readonly now: number;
  readonly signal: AbortSignal;
  readonly onWork: () => void;
}): Promise<TaskId | 'later' | null> {
  const { ctx, root, repo, branch, now, signal, onWork } = input;
  const checks = unanswered(ctx.state.db, root, branch, input.failing, now);
  if (checks.length === 0) return null;
  const failing = input.failing.filter((job) => checks.includes(job.name));
  const call: GhCall = ghCall(ctx, signal);
  const actions = await withRunFailures(ctx, root, repo, failing, call, onWork);
  const jobs: Pick<CiFixJob, 'job' | 'link' | 'excerpt'>[] = [];
  const others: CiFixOther[] = failing
    .filter((job) => job.jobId === null)
    .map((job) => ({ name: job.name, link: job.link }));
  for (const [at, job] of actions.entries()) {
    if (job.jobId === null || at >= MAX_LOGGED_JOBS) {
      others.push({ name: job.name, link: job.link });
      continue;
    }
    onWork();
    try {
      const log = await ctx.gh.jobLog({ repo, jobId: job.jobId }, call);
      if (log.kind === 'not_yet') return 'later';
      jobs.push({ job: job.name, link: job.link, excerpt: logExcerpt(log.log) });
    } catch (error) {
      if (!(error instanceof GhError) || error.kind !== GhFailure.Failed) throw error;
      ctx.logger.warn(
        { batchId: root.id, job: job.name, err: error.message },
        'could not read a failing job log',
      );
      others.push({ name: job.name, link: job.link });
    }
  }
  if (signal.aborted) return 'later';

  return ctx.state.write((w) => {
    const project = getProject(w.tx, root.projectId);
    const areas = [
      ...new Set(
        listWorkstreamPlaces(w.tx, { batchId: root.id }).flatMap(
          (ws) => getTask(w.tx, ws.taskId).areas,
        ),
      ),
    ];
    const title = `Fix ${oneLine(branch)}: ${checks.map(oneLine).join(', ')} is failing`;
    const task = insertTask(w, project.id, {
      title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title,
      description: baseFixDescription({
        branch,
        checks,
        pullRequest: root.prUrl ?? '',
        jobs,
        others,
      }),
      acceptanceCriteria: checks.map((check) => baseFixCriterion(check, branch)),
      areas: areas.length > 0 ? areas : unownedFixAreas(project, []),
      workspaceMode: 'worktree',
      landing: branch === project.baseBranch ? { kind: 'base' } : { kind: 'branch', branch },
    });
    setAppSetting(w, baseFixKey(root, branch), [
      ...readBaseFixes(w.tx, root, branch).filter(
        (fix) => !fix.checks.every((check) => checks.includes(check)),
      ),
      { taskId: task.id, checks, at: now },
    ]);
    return task.id;
  });
}
