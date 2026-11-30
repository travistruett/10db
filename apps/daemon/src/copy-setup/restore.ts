import { posix } from 'node:path';
import { seedDirs } from '../delivery';
import type { Git } from '../git';

// After a setup session, nothing it wrote may land in the pass: the copy goes back to the commit it was cut
// at, keeping only what the cut itself seeded (spec §5.3).

/** The lockfiles whose folder the cut's install makes a `node_modules` in. */
const LOCKFILES: ReadonlySet<string> = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
]);

/**
 * The directories the cut makes in a pass's copy, as root-anchored paths, worked out from the project's own
 * checkout and the start commit, never from the copy a session has written in: the project's ignored
 * directories the seed names (`worktreeSeed`) pick, and the `node_modules` of each folder holding a lockfile.
 */
export async function seededByTheCut(
  git: Pick<Git, 'ignoredDirectories' | 'filesAt'>,
  input: {
    readonly main: string;
    readonly startSha: string;
    readonly seedNames: readonly string[];
  },
): Promise<string[]> {
  const ignored = await git.ignoredDirectories(input.main);
  const files = await git.filesAt(input.main, input.startSha);
  const installed = files
    .filter((file) => LOCKFILES.has(posix.basename(file)))
    .map((file) => posix.join(posix.dirname(file), 'node_modules'));
  return seedDirs([...ignored, ...installed], [...input.seedNames, 'node_modules']);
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
  /** What `seededByTheCut` worked out. */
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
