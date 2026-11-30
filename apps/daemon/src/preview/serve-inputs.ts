import { posix } from 'node:path';
import { PackageJsonFields } from '@10db/contracts';
import type { Git } from '../git';
import { PackageManager, type WebPackage } from './serve-command';

/** The most `package.json` files read, how deep one may be, and the most of one read. */
export const MAX_PACKAGE_FILES = 200;
export const MAX_PACKAGE_DEPTH = 6;
export const MAX_PACKAGE_BYTES = 256 * 1024;

const LOCKFILES: ReadonlyMap<string, PackageManager> = new Map([
  ['pnpm-lock.yaml', PackageManager.Pnpm],
  ['package-lock.json', PackageManager.Npm],
  ['npm-shrinkwrap.json', PackageManager.Npm],
  ['yarn.lock', PackageManager.Yarn],
  ['bun.lock', PackageManager.Bun],
  ['bun.lockb', PackageManager.Bun],
]);

const dirOf = (path: string): string => {
  const dir = posix.dirname(path);
  return dir === '.' ? '' : dir;
};

/** The manager a lockfile at or above `dir` names: the nearest one wins, so a workspace root's serves its packages. */
function lockfileManager(
  dir: string,
  locks: ReadonlyMap<string, PackageManager>,
): PackageManager | null {
  for (let at = dir; ; at = dirOf(at)) {
    const manager = locks.get(at);
    if (manager !== undefined) return manager;
    if (at === '') return null;
  }
}

/** The manager a `packageManager` field (`pnpm@9.1.0`) names. */
function declaredManager(field: string | undefined): PackageManager | null {
  const name = field?.split('@', 1)[0];
  return Object.values(PackageManager).find((m) => m === name) ?? null;
}

/**
 * Every package of the repository at `commit` that could be served: each `package.json` under it, at the
 * base's bytes and never a checkout's. A package's manager is the nearest lockfile's at or above it, else
 * its `packageManager` field, else npm. A file that is too large, is not JSON of the expected shape or
 * can't be read counts as absent. Never throws.
 *
 * @public Read by the preparation of a pass's copy, which names this file directly.
 */
export async function readServePackages(
  git: Pick<Git, 'filesAt' | 'fileAt'>,
  repo: string,
  commit: string,
): Promise<WebPackage[]> {
  try {
    const files = (await git.filesAt(repo, commit)).filter(
      (p) => !p.split('/').includes('node_modules'),
    );
    const locks = new Map<string, PackageManager>();
    for (const file of files) {
      const manager = LOCKFILES.get(posix.basename(file));
      if (manager !== undefined && !locks.has(dirOf(file))) locks.set(dirOf(file), manager);
    }
    const manifests = files
      .filter((p) => posix.basename(p) === 'package.json')
      .filter((p) => p.split('/').length <= MAX_PACKAGE_DEPTH)
      .slice(0, MAX_PACKAGE_FILES);
    const packages: WebPackage[] = [];
    for (const path of manifests) {
      const file = await git.fileAt(repo, commit, path, MAX_PACKAGE_BYTES);
      if (file.kind !== 'file') continue;
      const parsed = parsedFields(file.text);
      if (parsed === null) continue;
      const dir = dirOf(path);
      packages.push({
        dir,
        scripts: parsed.scripts ?? {},
        manager:
          lockfileManager(dir, locks) ??
          declaredManager(parsed.packageManager) ??
          PackageManager.Npm,
      });
    }
    return packages;
  } catch {
    return [];
  }
}

function parsedFields(text: string): PackageJsonFields | null {
  try {
    const result = PackageJsonFields.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
