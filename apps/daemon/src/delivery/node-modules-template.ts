import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { chmod, lstat, readFile, readdir, rename, rm, mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { existsAsEntry } from '../git';
import { realPathOf } from '../guard';
import type { Logger } from '../log';
import { readRepoFileBytesIn } from '../sessions';
import {
  checkInstall,
  INSTALL_SUMMARY,
  insideCopy,
  lockfileImporters,
  MAX_LOCKFILE_BYTES,
  PNPM_LOCKFILE,
  pnpmPackageDirs,
  ROOT_PACKAGE,
} from './install-health';
import { cloneWholeTrees } from './clone-tree';
import { isDirectoryInside, seedWorktree } from './worktree-seed';

/** The file a finished template holds beside its tree, written last: a template without it is unfinished. */
const MARKER = 'template.json';

/** The directory in a template that holds the `node_modules` directories, at their paths in the copy. */
const TREE = 'tree';

/** The name a capture builds under before it renames the result to its key. */
const STAGING_PREFIX = '.staging-';

/** How many hex characters of the sha256 name a template. */
const KEY_LENGTH = 32;

/** The files besides each workspace package's manifest whose bytes decide what pnpm installs. */
const KEY_FILES = [PNPM_LOCKFILE, 'pnpm-workspace.yaml', '.npmrc', 'package.json'] as const;

const NODE_MODULES = 'node_modules';

const TemplateMarker = z.object({
  key: z.string(),
  dirs: z
    .array(z.string().refine((dir) => insideCopy(dir) && basename(dir) === NODE_MODULES))
    .min(1),
});

/** A template that can't be cloned whole: what is wrong with it. */
class DamagedTemplate extends Error {
  override readonly name = 'DamagedTemplate';
}

/** Where the daemon keeps its `node_modules` templates: inside its data dir, which no sandbox reads or writes. */
export function templatesRoot(dataDir: string): string {
  return join(dataDir, 'node-modules');
}

/** The name prefix of the templates one pnpm major makes, so a sweep for one major leaves another's alone. */
export function templateScope(pnpmVersion: string): string {
  return `p${pnpmVersion.split('.', 1)[0] ?? ''}`;
}

/**
 * The name of the template a copy at `path` can use: a hash of the pnpm that installs, the install
 * command, and the bytes of every file that decides what it installs (the lockfile, the workspace
 * file, `.npmrc`, the root manifest and each workspace package's). Null when the copy has no
 * lockfile, the pnpm's version is unknown, or one of those files is not a regular file (a link
 * could name a file that changes outside the copy). Reads files only; nothing runs.
 */
export function templateKey(
  root: string,
  pnpmVersion: string | null,
  packageDir: string = ROOT_PACKAGE,
): string | null {
  if (pnpmVersion === null || !existsSync(join(root, packageDir, PNPM_LOCKFILE))) return null;
  const files = new Set<string>(KEY_FILES);
  for (const importer of lockfileImporters(root, packageDir))
    files.add(normalize(join(importer, 'package.json')));
  const hash = createHash('sha256').update(`pnpm@${pnpmVersion}\n${INSTALL_SUMMARY}\n`);
  let realRoot: string;
  try {
    realRoot = realpathSync.native(root);
  } catch {
    return null;
  }
  // Named in the hash by its path in the package, so a package's key is the same wherever it sits.
  for (const file of [...files].sort()) {
    let digest = '-';
    // Opened by `openInRoot` under the copy's root: a link, in the name or in a folder on the way
    // (the package's own included), is refused at the open.
    try {
      const read = readRepoFileBytesIn(realRoot, join(packageDir, file), MAX_LOCKFILE_BYTES);
      if (read !== null) digest = createHash('sha256').update(read.bytes).digest('hex');
    } catch {
      return null;
    }
    hash.update(`${file}\0${digest}\n`);
  }
  return `${templateScope(pnpmVersion)}-${hash.digest('hex').slice(0, KEY_LENGTH)}`;
}

/** The names of the templates every pnpm package of the checkout at `path` (the root's or one below it) can use. */
export function templateKeysIn(path: string, pnpmVersion: string | null): string[] {
  return pnpmPackageDirs(path).flatMap((dir) => templateKey(path, pnpmVersion, dir) ?? []);
}

/**
 * The `node_modules` directories pnpm makes for the pnpm package at `packageDir` in the copy at
 * `root`, relative to that package: its own and each workspace package's, those that are directories
 * (not links), none inside another.
 */
export function nodeModulesDirs(root: string, packageDir: string = ROOT_PACKAGE): string[] {
  const path = join(root, packageDir);
  const named = new Set([
    NODE_MODULES,
    ...lockfileImporters(root, packageDir).map((importer) =>
      normalize(join(importer, NODE_MODULES)),
    ),
  ]);
  const dirs = [...named].filter((dir) => {
    try {
      return lstatSync(join(path, dir)).isDirectory();
    } catch {
      return false;
    }
  });
  return dirs
    .filter((dir) => !dirs.some((other) => other !== dir && dir.startsWith(`${other}/`)))
    .sort();
}

const execFileAsync = promisify(execFile);

/**
 * Clones the directories `dirs` (relative, absent in `to`) from `from` into `to`, links copied as
 * links and never followed, nothing from the source run. On macOS every directory is one
 * `clonefile` of its whole tree, all in one call (`cloneWholeTrees`); one that can't be made is a
 * `cp -c`, which clones file by file; and elsewhere, or when `cp` fails, `seedWorktree` copies.
 * Like the seed, a directory whose parent is not a directory inside `to` is skipped, not copied.
 */
async function cloneDirs(input: {
  readonly from: string;
  readonly to: string;
  readonly dirs: readonly string[];
  readonly signal: AbortSignal;
}): Promise<{ readonly skipped: readonly string[] }> {
  if (process.platform !== 'darwin') return seedWorktree(input);
  const realTo = realPathOf(input.to);
  const skipped: string[] = [];
  const pending: string[] = [];
  for (const dir of input.dirs) {
    input.signal.throwIfAborted();
    const target = join(input.to, dir);
    if (!(await isDirectoryInside(dirname(target), realTo))) {
      skipped.push(dir);
      continue;
    }
    // cp would copy into a directory that is there, not as it.
    if (existsAsEntry(target)) throw new DamagedTemplate(`${dir} is already in ${input.to}`);
    pending.push(dir);
  }
  const cloned = await cloneWholeTrees({
    clones: pending.map((dir) => ({ from: join(input.from, dir), to: join(input.to, dir) })),
    signal: input.signal,
  });
  for (const [index, dir] of pending.entries()) {
    if (cloned.has(index)) continue;
    input.signal.throwIfAborted();
    const target = join(input.to, dir);
    // A clone that stopped part-way, or a target another clone left, would have cp copy into it.
    await rm(target, { recursive: true, force: true });
    try {
      await execFileAsync('/bin/cp', ['-cRP', join(input.from, dir), target], {
        signal: input.signal,
      });
    } catch {
      input.signal.throwIfAborted();
      await rm(target, { recursive: true, force: true });
      const result = await seedWorktree({ ...input, dirs: [dir] });
      skipped.push(...result.skipped);
    }
  }
  return { skipped };
}

export type CloneOutcome =
  /** The copy holds the template's `node_modules`, and every dependency resolves. */
  | 'cloned'
  /** There is no usable template: the copy is as it was, or without its `node_modules`. */
  | 'none'
  /** Shutdown stopped the clone; what it cloned is removed. */
  | 'aborted';

export interface NodeModulesTemplates {
  /**
   * Replaces the `node_modules` of the pnpm package at `packageDir` (default the root's) in the copy
   * at `path` with the template's; a template that turns out damaged is removed.
   */
  cloneInto(input: {
    readonly key: string;
    readonly path: string;
    readonly packageDir?: string;
    readonly signal: AbortSignal;
  }): Promise<CloneOutcome>;
  /**
   * Makes the template `key` from the `node_modules` of the pnpm package at `packageDir` (default the
   * root's) in the copy at `path`, unless one exists. Logs and never throws.
   */
  capture(input: {
    readonly key: string;
    readonly path: string;
    readonly packageDir?: string;
  }): Promise<void>;
  /**
   * Removes every template and leftover staging directory not in `keep` and not in use. With a `scope`
   * (`templateScope`), only that pnpm major's templates and names of no scope go: another major's
   * templates belong to projects that pin it.
   */
  sweep(keep: ReadonlySet<string>, scope?: string): Promise<void>;
}

/**
 * The daemon's `node_modules` templates, one per key, under `root`. Only the daemon writes them: a
 * copy gets a copy-on-write clone (`cloneDirs`), so nothing a lane or gate writes in its copy
 * reaches a template or another copy.
 */
export function createNodeModulesTemplates(deps: {
  readonly root: string;
  readonly logger: Logger;
}): NodeModulesTemplates {
  /** Templates and staging directories being read or written, which a sweep leaves alone. */
  const busy = new Map<string, number>();
  const hold = (name: string): void => {
    busy.set(name, (busy.get(name) ?? 0) + 1);
  };
  const release = (name: string): void => {
    const left = (busy.get(name) ?? 1) - 1;
    if (left > 0) busy.set(name, left);
    else busy.delete(name);
  };

  /** Removes a tree the daemon made, opening any directory whose mode keeps its children from it. */
  async function removeTree(dir: string): Promise<void> {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      await openUp(dir);
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * Removes the entries `names` of the package at `path`, a link as a link. One whose folder is reached
   * through a link out of the package is left alone.
   */
  async function removeFrom(path: string, names: readonly string[]): Promise<void> {
    const real = realPathOf(path);
    await Promise.all(
      names.map(async (name) => {
        const target = join(path, name);
        if (await isDirectoryInside(dirname(target), real))
          await rm(target, { recursive: true, force: true });
      }),
    );
  }

  async function openUp(dir: string): Promise<void> {
    try {
      if (!(await lstat(dir)).isDirectory()) return;
      await chmod(dir, 0o700);
      for (const name of await readdir(dir)) await openUp(join(dir, name));
    } catch {
      // The removal that follows says what is left.
    }
  }

  async function readMarker(dir: string, key: string): Promise<readonly string[]> {
    const marker = TemplateMarker.parse(JSON.parse(await readFile(join(dir, MARKER), 'utf8')));
    if (marker.key !== key) throw new DamagedTemplate(`its ${MARKER} names ${marker.key}`);
    return marker.dirs;
  }

  return {
    async cloneInto({ key, path: root, packageDir = ROOT_PACKAGE, signal }) {
      const path = join(root, packageDir);
      const dir = join(deps.root, key);
      hold(key);
      let cloned: readonly string[] = [];
      const removeCloned = (): Promise<unknown> => removeFrom(path, cloned);
      try {
        if (!existsSync(dir)) return 'none';
        const dirs = await readMarker(dir, key);
        // The template's own names too: a link there is no directory of the copy's, yet is in the way.
        await removeFrom(path, [...new Set([...dirs, ...nodeModulesDirs(root, packageDir)])]);
        cloned = dirs;
        const result = await cloneDirs({ from: join(dir, TREE), to: path, dirs, signal });
        if (result.skipped.length > 0)
          throw new DamagedTemplate(`it could not clone ${result.skipped.join(', ')}`);
        const health = checkInstall(root, packageDir);
        if (health.kind !== 'whole')
          throw new DamagedTemplate(`the clone does not resolve every dependency`);
        return 'cloned';
      } catch (error) {
        await removeCloned().catch(() => undefined);
        if (signal.aborted) return 'aborted';
        deps.logger.warn(
          { key, path, err: error instanceof Error ? error.message : String(error) },
          'node_modules template damaged: removed it, and the copy installs instead',
        );
        await removeTree(dir).catch((removal: unknown) => {
          deps.logger.warn(
            { key, err: removal },
            'could not remove a damaged node_modules template',
          );
        });
        return 'none';
      } finally {
        release(key);
      }
    },

    async capture({ key, path: root, packageDir = ROOT_PACKAGE }) {
      const path = join(root, packageDir);
      const target = join(deps.root, key);
      if (existsSync(target)) return;
      const name = `${STAGING_PREFIX}${randomUUID()}`;
      const staging = join(deps.root, name);
      hold(name);
      hold(key);
      try {
        const dirs = nodeModulesDirs(root, packageDir);
        if (dirs.length === 0) return;
        const tree = join(staging, TREE);
        for (const dir of dirs) await mkdir(dirname(join(tree, dir)), { recursive: true });
        const result = await cloneDirs({
          from: path,
          to: tree,
          dirs,
          signal: new AbortController().signal,
        });
        if (result.skipped.length > 0)
          throw new DamagedTemplate(`it could not copy ${result.skipped.join(', ')}`);
        await writeFile(join(staging, MARKER), `${JSON.stringify({ key, dirs })}\n`);
        try {
          await rename(staging, target);
          deps.logger.info({ key, path, dirs }, 'node_modules template made');
        } catch (error) {
          // Another capture of the same key finished first; its template stands.
          if (!existsSync(target)) throw error;
        }
      } catch (error) {
        deps.logger.warn(
          { key, path, err: error instanceof Error ? error.message : String(error) },
          'could not make a node_modules template',
        );
      } finally {
        if (existsSync(staging)) await removeTree(staging).catch(() => undefined);
        release(name);
        release(key);
      }
    },

    async sweep(keep, scope) {
      let names: string[];
      try {
        names = await readdir(deps.root);
      } catch {
        return;
      }
      for (const name of names) {
        if (keep.has(name) || busy.has(name)) continue;
        if (scope !== undefined && /^p\d+-/.test(name) && !name.startsWith(`${scope}-`)) continue;
        try {
          await removeTree(join(deps.root, name));
          deps.logger.info({ template: name }, 'removed a node_modules template no copy uses');
        } catch (error) {
          deps.logger.warn(
            { template: name, err: error },
            'could not remove a node_modules template',
          );
        }
      }
    },
  };
}
