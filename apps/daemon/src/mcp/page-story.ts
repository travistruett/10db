import {
  copyStartCommand,
  WorkspaceMode,
  type ProjectDto,
  type TaskDto,
  type WorkstreamId,
} from '@10db/contracts';
import { listTaskPageReports, passHoldingTask, type TendbDatabase } from '@10db/db';
import { taskChangedFiles } from '../delivery';
import type { Git } from '../git';
import { isUnshownFile, pageAreaRoutes, taskInLocalCopy } from '../pictures';

/** Whether 10db pictures the task's pages: it runs in Your folder, or in a copy whose app 10db can run. */
export function picturesTaken(db: TendbDatabase, project: ProjectDto, task: TaskDto): boolean {
  return (
    task.workspaceMode === WorkspaceMode.Shared ||
    taskInLocalCopy(db, task.id) ||
    copyStartCommand(project) !== null
  );
}

/**
 * Whether a run's change could show on a page and no page story says where: the project's pages are
 * pictured, no call of this run stored a story, and a changed file is one a page could show. False
 * when git can't say what changed, and for a pass's page, whose pictures belong to its turns.
 */
export async function needsPageStory(
  deps: { readonly db: TendbDatabase; readonly git: Git },
  run: {
    readonly project: ProjectDto;
    readonly task: TaskDto;
    readonly workstreamId: WorkstreamId;
  },
): Promise<boolean> {
  const { db } = deps;
  const { project, task, workstreamId } = run;
  if (passHoldingTask(db, task) !== undefined) return false;
  if (project.appUrl === null || pageAreaRoutes(project.areas).length === 0) return false;
  if (!picturesTaken(db, project, task)) return false;
  const reports = listTaskPageReports(db, { taskId: task.id, workstreamId });
  if (reports.some((report) => report.story !== null)) return false;
  const files = await taskChangedFiles(deps, task.id);
  return files !== null && files.some((file) => !isUnshownFile(file));
}
