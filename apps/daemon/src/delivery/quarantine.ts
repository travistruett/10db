import type { ProjectDto } from '@10db/contracts';
import { followUpChainOf, listOpenTasksTitled, type DbReader, type WorkstreamRow } from '@10db/db';
import { flakeCountOf, flakyTitle, type FlakyTest } from './flaky-tests';

/** A failing test, by the file it is in. */
export type FailingTest = Pick<FlakyTest, 'file'>;

const TITLE_PREFIX = flakyTitle('');

/**
 * The vitest files set aside in 10db's own checks for `run`: those whose open "Fix flaky test file" task
 * counts at least the project's `flakeQuarantineAfter` flakes. The open task is the record, so the
 * quarantine ends when it closes. A file whose fix is the run's own task, or the root of the run's
 * follow-up chain, is never in it: that run must see the test red.
 */
export function quarantinedFiles(
  db: DbReader,
  project: ProjectDto,
  run: WorkstreamRow,
): ReadonlySet<string> {
  const after = project.flakeQuarantineAfter;
  if (after === null) return new Set();
  const own = new Set([run.taskId, followUpChainOf(db, run.taskId)[0]]);
  const files = new Set<string>();
  for (const task of listOpenTasksTitled(db, project.id, TITLE_PREFIX)) {
    if (own.has(task.id) || flakeCountOf(task.description) < after) continue;
    files.add(task.title.slice(TITLE_PREFIX.length));
  }
  return files;
}

/** Whether a check that failed in `failing` passes under the quarantine: every failure is in a set-aside file. */
export function passesUnderQuarantine(
  failing: readonly FailingTest[],
  quarantined: ReadonlySet<string>,
): boolean {
  return failing.length > 0 && failing.every((t) => quarantined.has(t.file));
}
