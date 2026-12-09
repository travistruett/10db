import { lstatSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Git } from '../git';
import { isSecretFileName } from '../guard';

// The one rule for which of a copy's env files its own commands may read: those tracked in git at the commit
// the copy starts from (a tracked file is the project's own, not a secret) that are still plain files in the
// copy. An untracked `.env*` file stays closed.

/** The `.env*` files among `files` (paths tracked at the copy's start) that are still plain files in `folder`. */
export function trackedEnvFiles(files: readonly string[], folder: string): string[] {
  return files.filter((file) => {
    if (!isSecretFileName(basename(file))) return false;
    try {
      return lstatSync(join(folder, file)).isFile();
    } catch {
      return false;
    }
  });
}

/** `trackedEnvFiles` of the files tracked in `repo` at `rev`; none when git cannot list them. */
export async function trackedEnvFilesAt(
  git: Pick<Git, 'filesAt'>,
  repo: string,
  rev: string,
  folder: string,
): Promise<string[]> {
  return trackedEnvFiles(await git.filesAt(repo, rev).catch(() => []), folder);
}
