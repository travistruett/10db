import type { ProjectDto } from '@10db/contracts';
import {
  flakyFilesWithOpenFix,
  followUpChainOf,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { FlakyTest } from './flaky-tests';
import { touchedBy } from './gate-failures';

/** A failing test, by the file it is in. */
export type FailingTest = Pick<FlakyTest, 'file'>;

/**
 * The vitest files set aside in 10db's own checks for `run`: those at least the project's
 * `flakeQuarantineAfter` other tasks' checks flaked in, while their fix task is open. The count is the
 * daemon's own record (`flaky_test_files`), never a task's title or words, which a lane can write, and
 * it counts each task once and leaves out the run's own follow-up chain: a lane can't make its own
 * failures flakes. A file the run's own commits changed (`changed`, repo-relative paths; null when they
 * could not be read) is never in it, nor is the file of the run's own fix task: that run sees its test red.
 */
export function quarantinedFiles(
  db: DbReader,
  project: ProjectDto,
  run: WorkstreamRow,
  changed: readonly string[] | null,
): ReadonlySet<string> {
  const after = project.flakeQuarantineAfter;
  if (after === null || changed === null) return new Set();
  const chain = new Set(followUpChainOf(db, run.taskId));
  chain.add(run.taskId);
  const files = new Set<string>();
  for (const row of flakyFilesWithOpenFix(db, project.id)) {
    if (chain.has(row.taskId)) continue;
    if (row.sources.filter((id) => !chain.has(id)).length < after) continue;
    if (touchedBy(row.file, changed)) continue;
    files.add(row.file);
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
