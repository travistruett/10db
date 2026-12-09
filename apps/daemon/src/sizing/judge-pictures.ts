import {
  JudgeDecision,
  PICTURES_NEEDS,
  PicturesNeed,
  StoredPicturesNeed,
  type TaskId,
} from '@10db/contracts';
import { getAppSetting, type DbReader } from '@10db/db';
import type { JudgeAnswer, JudgeRequest } from '../judge';
import type { Asked } from './judge-sizing';

export const PICTURES_QUESTION = 'Does this task need pictures of a page?';

const CRITERIA: Readonly<Record<PicturesNeed, string>> = {
  none: 'no page changes: a backend, tooling, data or documentation change nobody could see in the app',
  pictures: 'a page changes: a before and an after show it',
  pictures_and_gif:
    'a page changes and the change is a flow of steps (a form, a wizard, a multi-step action) worth a recording',
};

/** The key of a task's stored answer. */
export const picturesNeedKey = (taskId: TaskId): string => `task-pictures:${taskId}`;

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
