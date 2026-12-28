import { lstat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { InvalidError } from '@10db/contracts';
import { realPathOf } from '../guard';
import { daemonRoots, forbiddenPlaceOf, liesAtOrUnder } from './forbidden-places';

// Where an export may go when an agent can ask for it: outside every checkout, 10db's own roots and any git work
// tree, so it lands in no commit and no folder a lane writes to.

/** Where no export is written. */
export interface ExportForbidden {
  readonly checkouts: readonly string[];
  readonly worktreeRoot: string;
  readonly dataDir: string;
  readonly sandboxRoots: readonly string[];
}

/** The real path a folder names, made or not yet; a folder that can't be resolved is refused. */
function realFolderOf(dir: string): string {
  try {
    return realPathOf(dir);
  } catch {
    throw new InvalidError(`${dir} could not be resolved`);
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** Refuses a folder at or under any forbidden place, read both as written and as the kernel opens it. */
function refuseForbidden(dir: string, real: string, forbidden: ExportForbidden): void {
  const place = forbiddenPlaceOf(
    [real, resolve(dir)],
    [
      ...forbidden.checkouts.map((path) => ({ path, what: 'a registered checkout' })),
      ...daemonRoots(forbidden),
    ],
  );
  if (place !== null) throw new InvalidError(`${real} ${liesAtOrUnder(place)}`);
}

/** Refuses a folder in a git work tree: a `.git`, folder or file, at it or any folder above it. */
async function refuseGitTree(real: string): Promise<void> {
  for (let at = real; ; at = dirname(at)) {
    if (await exists(join(at, '.git')))
      throw new InvalidError(`${real} lies in a git work tree (${at})`);
    if (dirname(at) === at) return;
  }
}

/** The real path of a folder an export may be written to; any other is refused with the reason. */
export async function exportFolderOf(dir: string, forbidden: ExportForbidden): Promise<string> {
  if (!isAbsolute(dir)) throw new InvalidError('The export folder must be an absolute path');
  const real = realFolderOf(dir);
  refuseForbidden(dir, real, forbidden);
  await refuseGitTree(real);
  return real;
}
