import type { ProjectDto } from '@10db/contracts';
import {
  flakyFilesWithOpenFix,
  followUpChainOf,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { FlakyTest } from './flaky-tests';

/** A failing test, by the file it is in. */
export type FailingTest = Pick<FlakyTest, 'file'>;

/**
 * The vitest files set aside in 10db's own checks for `run`: those the daemon counted at least the
 * project's `flakeQuarantineAfter` flakes for, while their fix task is open. The count is the daemon's own
 * record (`flaky_test_files`), never a task's title or words, which a lane can write; the quarantine ends
 * when the fix task closes. A file whose fix is the run's own task, or the root of the run's follow-up
 * chain, is never in it: that run must see the test red.
 */
export function quarantinedFiles(
  db: DbReader,
  project: ProjectDto,
  run: WorkstreamRow,
): ReadonlySet<string> {
  const after = project.flakeQuarantineAfter;
  if (after === null) return new Set();
  const own = new Set([run.taskId, followUpChainOf(db, run.taskId)[0]]);
  return new Set(
    flakyFilesWithOpenFix(db, project.id, after)
      .filter((row) => !own.has(row.taskId))
      .map((row) => row.file),
  );
}

/** Whether a check that failed in `failing` passes under the quarantine: every failure is in a set-aside file. */
export function passesUnderQuarantine(
  failing: readonly FailingTest[],
  quarantined: ReadonlySet<string>,
): boolean {
  return failing.length > 0 && failing.every((t) => quarantined.has(t.file));
}
