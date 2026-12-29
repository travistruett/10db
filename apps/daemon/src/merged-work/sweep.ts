/**
 * Marks done every open task that a pull request merged into its project's base branch declares
 * (`task-line.ts`). Run after each round of the pull request watch.
 */
import type { ProjectDto, TaskDto } from '@10db/contracts';
import { listActiveProjects, listOpenTasks } from '@10db/db';
import type { DeliveryContext } from '../delivery';
import type { MergedPullRequest } from '../github';
import { appliedPullRequests, type MarkDone } from './mark-done';
import { mergedPullsOf, mergedSince, type MergedPullsContext } from './merged-pulls';
import { tasksNamedBy } from './task-line';

export interface SweepDeps {
  readonly ctx: MergedPullsContext & Pick<DeliveryContext, 'state' | 'logger'>;
  readonly markDone: MarkDone;
}

/** Marks done the tasks of `tasks` that one of `pulls` declares. */
export async function markDeclared(
  deps: SweepDeps,
  tasks: readonly TaskDto[],
  pulls: readonly MergedPullRequest[],
): Promise<void> {
  // A Workbench page is the builder's to settle, and the store refuses it.
  const open = new Map(tasks.filter((t) => t.passId == null).map((task) => [task.id, task]));
  for (const pr of pulls) {
    for (const id of tasksNamedBy(pr.body)) {
      const task = open.get(id);
      if (task === undefined || !mergedSince(pr, task)) continue;
      if (appliedPullRequests(deps.ctx.state.db, id).includes(pr.url)) continue;
      open.delete(id);
      try {
        await deps.markDone(id, pr.url);
      } catch (error) {
        // Tried again next round; one task's failure never holds the others.
        deps.ctx.logger.warn(
          { taskId: id, pr: pr.url, err: error instanceof Error ? error.message : String(error) },
          'could not mark a task done by its merged pull request',
        );
      }
    }
  }
}

async function sweepProject(
  deps: SweepDeps,
  project: ProjectDto,
  signal: AbortSignal,
): Promise<void> {
  const tasks = listOpenTasks(deps.ctx.state.db, project.id);
  if (tasks.length === 0) return;
  await markDeclared(deps, tasks, await mergedPullsOf(deps.ctx, project, signal));
}

/** Reads each project with open tasks; one that can't be read now is read next time. */
export async function sweepMergedWork(deps: SweepDeps, signal: AbortSignal): Promise<void> {
  for (const project of listActiveProjects(deps.ctx.state.db)) {
    if (signal.aborted) return;
    try {
      await sweepProject(deps, project, signal);
    } catch (error) {
      deps.ctx.logger.warn(
        { projectId: project.id, err: error instanceof Error ? error.message : String(error) },
        'merged pull requests not read',
      );
    }
  }
}
