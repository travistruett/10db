import type { TaskId } from '@10db/contracts';
import { pendingOverridesOfTask, type DbReader } from '@10db/db';
import { quotedWords } from '../knowledge';

/**
 * What a session of a task is told about overrides that filed no change task because its run was still
 * open: each assumption, what it went ahead with, and the builder's answer. Read from the rows at every
 * session start, so it survives a restart and reaches a fresh session as well as a resumed one. The
 * lane's own words are quoted data.
 */
export function pendingOverrideNotes(db: DbReader, taskId: TaskId): string[] {
  return pendingOverridesOfTask(db, taskId).flatMap((row) =>
    row.answer === null
      ? []
      : [
          `The builder overrode assumption ${quotedWords(row.question, 200)}: you went ahead with ${quotedWords(row.assumed ?? 'nothing', 200)}; the builder's answer is ${quotedWords(row.answer, 300)}. Redo what depended on it.`,
        ],
  );
}
