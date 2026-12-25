import {
  NotFoundError,
  TaskId,
  TaskStatus,
  type EvalFiledTaskDto,
  type EvalSuiteKey,
  type ProjectId,
  type TaskDto,
} from '@10db/contracts';
import { getAppSetting, getTask, setAppSetting, type DbReader } from '@10db/db';
import type { StateStore } from '../events';

/**
 * The tasks an eval window files (Switch to <model>, Let 10db Pick Models), kept as app settings so a reopened
 * window, or a second click, finds the one already filed instead of filing it again.
 */
export const FiledEvalTask = {
  switchTo: (projectId: ProjectId, suiteKey: EvalSuiteKey, model: string): string =>
    `evals-filed:switch:${projectId}:${suiteKey}:${model}`,
  pickModels: (projectId: ProjectId, suiteKey: EvalSuiteKey): string =>
    `evals-filed:pick-models:${projectId}:${suiteKey}`,
} as const;

/** The task filed under `key`, while it still exists and was not cancelled; null otherwise. */
export function filedEvalTask(db: DbReader, key: string): EvalFiledTaskDto | null {
  const id = TaskId.safeParse(getAppSetting(db, key));
  if (!id.success) return null;
  try {
    const task = getTask(db, id.data);
    return task.status === TaskStatus.Cancelled ? null : { id: task.id, title: task.title };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** The filing under way by key, so two overlapping requests file one task. */
const filing = new WeakMap<StateStore, Map<string, Promise<TaskDto>>>();

/**
 * The task filed under `key` when it is still open, else the one `file` makes, which is then kept under `key`.
 * A null key files without keeping.
 */
export async function fileEvalTaskOnce(
  state: StateStore,
  key: string | null,
  file: () => Promise<TaskDto>,
): Promise<TaskDto> {
  if (key === null) return file();
  const kept = filedEvalTask(state.db, key);
  if (kept !== null) return getTask(state.db, kept.id);
  const running = filing.get(state) ?? new Map<string, Promise<TaskDto>>();
  filing.set(state, running);
  const joined = running.get(key);
  if (joined !== undefined) return joined;
  const started = file()
    .then((task) => {
      state.write((ctx) => {
        setAppSetting(ctx, key, task.id);
      });
      return task;
    })
    .finally(() => {
      running.delete(key);
    });
  running.set(key, started);
  return started;
}
