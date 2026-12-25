import {
  copyStartCommand,
  RehearsalOutcome,
  STORY_FAILURE_TEXT,
  WorkspaceMode,
  type ProjectDto,
  type TaskDto,
  type WorkstreamId,
  isUnshownFile,
  pageAreaRoutes,
} from '@10db/contracts';
import {
  listTaskPageReports,
  passHoldingTask,
  type TaskPageReportRow,
  type TendbDatabase,
} from '@10db/db';
import { taskChangedFiles } from '../delivery';
import type { Git } from '../git';
import { taskInLocalCopy } from '../pictures';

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

/** How far a story's rehearsal got, in fixed words: never an error message or a page's text. */
function storyState(report: TaskPageReportRow): string | null {
  const { rehearsal, storyAt } = report;
  if (rehearsal === null || rehearsal.storyAt !== storyAt) return 'was not rehearsed yet';
  if (rehearsal.outcome === RehearsalOutcome.Passed) return null;
  const failed = rehearsal.steps.find((step) => !step.ok);
  if (rehearsal.outcome === RehearsalOutcome.Failed && failed !== undefined)
    return `failed at step ${String(failed.step)}${
      failed.why === null ? '' : `: ${STORY_FAILURE_TEXT[failed.why]}`
    }`;
  return 'was not rehearsed';
}

/**
 * The stories of this run that nothing has shown to reach their target, each with why; empty when every one
 * passed its rehearsal. A pass's page and a task in a local copy are not rehearsed, so they name none.
 */
export function unprovenStories(
  db: TendbDatabase,
  run: { readonly task: TaskDto; readonly workstreamId: WorkstreamId },
): string[] {
  const { task, workstreamId } = run;
  if (passHoldingTask(db, task) !== undefined || taskInLocalCopy(db, task.id)) return [];
  return listTaskPageReports(db, { taskId: task.id, workstreamId }).flatMap((report) => {
    if (report.story === null) return [];
    const state = storyState(report);
    return state === null ? [] : [`the story for ${report.route} ${state}`];
  });
}
