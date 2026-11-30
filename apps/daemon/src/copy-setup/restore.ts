import { seedDirs } from '../delivery';
import type { Git } from '../git';

// After a setup session, nothing it wrote may land in the pass: the copy goes back to the commit it was cut
// at, keeping only what the cut itself seeded (spec §5.3).

/** Where a pass's copy stands and what it was cut with. */
export interface CopyRestore {
  /** The project's own checkout, whose ignored directories the cut seeded the copy from. */
  readonly main: string;
  readonly copy: string;
  /** The commit the copy was cut at. */
  readonly start: string;
  /** The project's `worktreeSeed` names. */
  readonly seed: readonly string[];
}

/**
 * Resets the copy's tracked files and branch to its start and removes every untracked file, ignored ones
 * included, except the seeded directories and any `node_modules` its install made. Names only the copy.
 */
export async function restoreCopyToStart(
  git: Pick<Git, 'restoreCopy' | 'ignoredDirectories'>,
  input: CopyRestore,
): Promise<void> {
  const seeded = seedDirs(await git.ignoredDirectories(input.main), input.seed);
  await git.restoreCopy(input.copy, input.start, ['node_modules', ...seeded.map((d) => `/${d}`)]);
}
