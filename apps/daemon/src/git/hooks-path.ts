import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Husky points `core.hooksPath` at its generated shims, in a folder under the one holding the hooks. */
const HUSKY_SHIMS = /(^|\/)\.husky\/_$/;

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * The folders of a checkout that its `core.hooksPath` value names, as repository-relative paths with `/`
 * separators: the folder as written and, when a symlink leads elsewhere, the folder it reaches. An absolute
 * value may name the worktree's own folder or the main checkout's. The repository root and anything outside
 * the repository are left out.
 */
export function hooksFoldersOf(
  value: string | null,
  worktree: string,
  commonDir: string,
  home: string = homedir(),
): string[] {
  if (value === null || value === '') return [];
  const written = resolve(worktree, value.startsWith('~/') ? join(home, value.slice(2)) : value);
  const roots = [worktree, ...(basename(commonDir) === '.git' ? [dirname(commonDir)] : [])];
  const folders = new Set<string>();
  for (const target of [written, realpathOrNull(written)]) {
    if (target === null) continue;
    for (const root of roots) {
      const rel = relative(root, target);
      if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
      const folder = rel.split(sep).join('/');
      folders.add(folder);
      if (HUSKY_SHIMS.test(folder)) folders.add(folder.slice(0, -'/_'.length));
    }
  }
  return [...folders];
}
