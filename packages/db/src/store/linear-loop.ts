import { LinearLoop, linearLoopKey, type ProjectId } from '@10db/contracts';
import { readAppSetting } from './settings';
import type { DbReader } from './store';

/** The Linear project this project runs to done; null when none is set, or the stored value no longer parses. */
export function projectLoop(db: DbReader, projectId: ProjectId): LinearLoop | null {
  return readAppSetting(db, linearLoopKey(projectId), LinearLoop, null);
}
