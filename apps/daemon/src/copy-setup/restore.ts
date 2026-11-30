import { seedDirs } from '../delivery';
import type { Git } from '../git';

// After a setup session, nothing it wrote may land in the pass: the copy goes back to the commit it was cut
// at, keeping only what the cut itself seeded (spec §5.3).

/** The most ignored entries read from a fresh copy; a cut's seed is a handful of directories. */
const MOST_ENTRIES = 10_000;

/**
 * The directories the cut made in the copy, as root-anchored paths: the ignored directories of a copy that
 * holds nothing but its cut (the seed and the install's `node_modules`). Read before any session works in it.
 */
export async function seededByTheCut(
  git: Pick<Git, 'untrackedAndIgnored'>,
  copy: string,
  seedNames: readonly string[],
): Promise<string[]> {
  const entries = await git.untrackedAndIgnored(copy, MOST_ENTRIES);
  return seedDirs(
    entries.filter((entry) => entry.endsWith('/')),
    [...seedNames, 'node_modules'],
  );
}

/** A name as a gitignore pattern that matches only itself. */
function literal(path: string): string {
  return path.replace(/[\\*?[\]]/g, '\\$&');
}

/** Where a pass's copy stands and what its cut made. */
export interface CopyRestore {
  readonly copy: string;
  /** The pass's own branch, which the copy's HEAD names and the only ref the restore moves. */
  readonly branch: string;
  /** The commit the copy was cut at. */
  readonly start: string;
  /** What `seededByTheCut` read. */
  readonly seeded: readonly string[];
}

/**
 * Resets the copy's branch, index and tracked files to its start and removes every untracked file, ignored
 * ones included, except the root-anchored directories the cut made. Names only the copy.
 */
export async function restoreCopyToStart(
  git: Pick<Git, 'restoreCopy'>,
  input: CopyRestore,
): Promise<void> {
  await git.restoreCopy(
    input.copy,
    input.branch,
    input.start,
    input.seeded.map((dir) => `/${literal(dir)}`),
  );
}
