import { isAbsolute } from 'node:path';
import {
  InboxItemId,
  InboxState,
  NotFoundError,
  TaskId,
  TaskStatus,
  type ProjectId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getInboxItem,
  getTask,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { openReadCardNaming } from '../inbox';
import { expandHome } from '../sandbox';
import { pathsOf } from './not-now-match';

// A task 10db filed as a prerequisite, whose text names a folder the builder has an open Read card for, can
// only succeed once they answer that card. It is held: the lane's task still waits on it, but it is not
// started until the card is answered.

/** The app setting that holds each prerequisite waiting on a builder's card. */
export const PREREQUISITE_HOLDS_KEY = 'prerequisite_holds';

const PrerequisiteHold = z.object({ taskId: TaskId, inboxId: InboxItemId });
type PrerequisiteHold = z.infer<typeof PrerequisiteHold>;

/** Unset or unreadable reads as no holds. */
function readHolds(db: DbReader): PrerequisiteHold[] {
  const parsed = z.array(PrerequisiteHold).safeParse(getAppSetting(db, PREREQUISITE_HOLDS_KEY));
  return parsed.success ? parsed.data : [];
}

function writeHolds(w: WriteContext, holds: readonly PrerequisiteHold[]): void {
  if (holds.length === 0) {
    deleteAppSetting(w, PREREQUISITE_HOLDS_KEY);
    return;
  }
  setAppSetting(
    w,
    PREREQUISITE_HOLDS_KEY,
    holds.map((hold) => ({ ...hold })),
  );
}

/** The open Read card the text of a task depends on, by the absolute or home-relative folders it names. */
export function readCardTextDependsOn(
  db: DbReader,
  projectId: ProjectId,
  text: string,
  home: string,
): InboxItemId | null {
  const paths = [...pathsOf(text)].map((p) => expandHome(p, home)).filter((p) => isAbsolute(p));
  return paths.length === 0 ? null : openReadCardNaming(db, projectId, paths);
}

/** Holds the prerequisite on the card; a hold it already has keeps. */
export function holdOnCard(w: WriteContext, taskId: TaskId, inboxId: InboxItemId): void {
  const holds = readHolds(w.tx);
  if (holds.some((hold) => hold.taskId === taskId && hold.inboxId === inboxId)) return;
  writeHolds(w, [...holds, { taskId, inboxId }]);
}

/** Whether any prerequisite waits on a card, so a caller can skip a write that would find nothing. */
export function hasHolds(db: DbReader): boolean {
  return readHolds(db).length > 0;
}

/** Whether a prerequisite waits for this card's answer, so closing the card would start it without one. */
export function isHeldOn(db: DbReader, inboxId: InboxItemId): boolean {
  return readHolds(db).some((hold) => hold.inboxId === inboxId);
}

function isOpen(db: DbReader, id: InboxItemId): boolean {
  try {
    return getInboxItem(db, id).state === InboxState.Open;
  } catch (error) {
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

/**
 * Drops the holds whose card is no longer open, in the caller's write, and returns the tasks to start: those
 * still open and not started. A task removed or already started since is only forgotten.
 */
export function releaseAnsweredHolds(w: WriteContext): TaskId[] {
  const holds = readHolds(w.tx);
  const kept = holds.filter((hold) => isOpen(w.tx, hold.inboxId));
  if (kept.length === holds.length) return [];
  writeHolds(w, kept);
  const stillHeld = new Set(kept.map((hold) => hold.taskId));
  const released = holds.map((hold) => hold.taskId).filter((id) => !stillHeld.has(id));
  return [...new Set(released)].filter((id) => {
    try {
      const task = getTask(w.tx, id);
      return task.status === TaskStatus.Open && task.workstreamId === null;
    } catch (error) {
      if (error instanceof NotFoundError) return false;
      throw error;
    }
  });
}
