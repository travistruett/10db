import { LinearLoop, linearLoopKey, type ProjectId } from '@10db/contracts';
import { getAppSetting } from './settings';
import type { DbReader } from './store';

/** The Linear project this project runs to done; null when none is set, or the stored value no longer parses. */
export function projectLoop(db: DbReader, projectId: ProjectId): LinearLoop | null {
  const parsed = LinearLoop.safeParse(getAppSetting(db, linearLoopKey(projectId)));
  return parsed.success ? parsed.data : null;
}
