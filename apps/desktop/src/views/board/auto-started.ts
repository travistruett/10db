import { BoardStatus, TaskStatus, WorkspaceMode, type TaskDto } from '@10db/contracts';

/** What a Ready card says when Auto-start leaves its task for the builder's Start. */
export const AUTO_START_SKIPS_LINE = "Auto-start won't start it in Your folder";

/** Whether the lane pull would take this Ready task if it were not set to Your folder. */
export function autoStartSkips(autoStart: boolean, task: TaskDto): boolean {
  return (
    autoStart &&
    task.status === TaskStatus.Open &&
    task.boardStatus === BoardStatus.Ready &&
    task.boardColumnId === null &&
    task.workstreamId === null &&
    (task.passId ?? null) === null &&
    task.workspaceMode === WorkspaceMode.Shared
  );
}

/** The mark of a run that Auto-start's lane pull started, as the Board and the Factory say it. */
export const AUTO_STARTED_LABEL = 'Auto-started';

/** What the mark stands for: who started the task and the setting that allowed it. */
export const AUTO_STARTED_LINE =
  "Started by the lane pull, allowed by this project's Auto-start setting.";
