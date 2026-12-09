import { lstatSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Git } from '../git';
import { isSecretFileName } from '../guard';
import { UNWALKED_DIRECTORIES } from '../sandbox';

// The one rule for which of a copy's env files its own commands may read: those tracked in git at the commit
// the copy starts from (a tracked file is the project's own, not a secret) that are still plain files at that
// path in the copy. An untracked `.env*` file stays closed. A path whose parent directory is now a link, or
// that sits under a directory the secret walk skips, is dropped: the first would open what the link leads to,
// the second is refused by the sandbox and would fail every start.

/** The `.env*` files among `files` (paths tracked at the copy's start) that are still plain files in `folder`. */
export function trackedEnvFiles(files: readonly string[], folder: string): string[] {
  let root: string;
  try {
    root = realpathSync.native(folder);
  } catch {
    return [];
  }
  return files.filter((file) => {
    if (!isSecretFileName(basename(file))) return false;
    if (
      file
        .split('/')
        .slice(0, -1)
        .some((part) => UNWALKED_DIRECTORIES.has(part))
    )
      return false;
    try {
      if (!lstatSync(join(folder, file)).isFile()) return false;
      return realpathSync.native(join(folder, file)) === join(root, file);
    } catch {
      return false;
    }
  });
}

/**
 * `trackedEnvFiles` of the files tracked in `repo` at `rev`; none when git cannot list them. A copy the
 * daemon did not cut is read at its own `HEAD`: the daemon is the only committer and never commits a
 * `.env*` name, so a tracked one there came from the project's own history.
 */
export async function trackedEnvFilesAt(
  git: Pick<Git, 'filesAt'>,
  repo: string,
  rev: string,
  folder: string,
): Promise<string[]> {
  return trackedEnvFiles(await git.filesAt(repo, rev).catch(() => []), folder);
}
