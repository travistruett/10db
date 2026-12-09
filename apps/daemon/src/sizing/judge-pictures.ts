import {
  JudgeDecision,
  PICTURES_NEEDS,
  PicturesNeed,
  StoredPicturesNeed,
  TaskId,
  TaskStatus,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  listAppSettings,
  readTaskSizing,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import type { JudgeAnswer, JudgeRequest } from '../judge';
import type { Asked } from './judge-sizing';

export const PICTURES_QUESTION = 'Does this task need pictures of a page?';

const CRITERIA: Readonly<Record<PicturesNeed, string>> = {
  none: 'no page changes: a backend, tooling, data or documentation change nobody could see in the app',
  pictures: 'a page changes: a before and an after show it',
  pictures_and_gif:
    'a page changes and the change is a flow of steps (a form, a wizard, a multi-step action) worth a recording',
};

/** What every stored answer's key starts with. */
export const PICTURES_NEED_PREFIX = 'task-pictures:';

/** The key of a task's stored answer. */
export const picturesNeedKey = (taskId: TaskId): string => `${PICTURES_NEED_PREFIX}${taskId}`;

/**
 * Removes the stored answers of tasks that are done, cancelled or gone, in the caller's write; the answers
 * of open tasks stay. Returns how many it removed.
 */
export function sweepPicturesNeeds(ctx: WriteContext): number {
  let removed = 0;
  for (const { key } of listAppSettings(ctx.tx, PICTURES_NEED_PREFIX)) {
    const id = TaskId.safeParse(key.slice(PICTURES_NEED_PREFIX.length));
    const status = id.success ? readTaskSizing(ctx.tx, id.data)?.status : undefined;
    if (status === TaskStatus.Open) continue;
    deleteAppSetting(ctx, key);
    removed += 1;
  }
  return removed;
}

/** A page area the task names and the route a picture of it loads. */
export interface RoutedPageText {
  readonly area: string;
  readonly route: string;
}

/** The line that tells the judge which of the task's pages a picture could show, inside the state's fence. */
export function routedPagesLine(pages: readonly RoutedPageText[]): string {
  return pages.length === 0
    ? 'Routed pages: none (the task names no page area with a route a picture can load)'
    : `Routed pages: ${pages.map((p) => `${p.area} (${p.route})`).join(', ')}`;
}

/** The pictures question: one of the three needs, over the same fenced state the other sizing calls read. */
export function picturesRequest(asked: Asked): JudgeRequest {
  return {
    decision: JudgeDecision.TaskPictures,
    state: asked.state,
    question: PICTURES_QUESTION,
    options: [PicturesNeed.None, PicturesNeed.Pictures, PicturesNeed.PicturesAndGif],
    criteria: CRITERIA,
    taskId: asked.taskId,
    ...(asked.signal === undefined ? {} : { signal: asked.signal }),
  };
}

/** The need an answer at or above the floor chose; none for a fallback, a low confidence or an unknown option. */
export function readPicturesNeed(answer: JudgeAnswer, floor: number): PicturesNeed | null {
  if (answer.kind !== 'answered' || answer.confidence < floor) return null;
  return PICTURES_NEEDS.find((n) => n === answer.choice) ?? null;
}

/** The task's stored need; null when none was judged or the stored value is not one. */
export function readTaskPicturesNeed(db: DbReader, taskId: TaskId): PicturesNeed | null {
  const stored = getAppSetting(db, picturesNeedKey(taskId));
  const parsed = StoredPicturesNeed.safeParse(stored);
  return parsed.success ? parsed.data.need : null;
}
