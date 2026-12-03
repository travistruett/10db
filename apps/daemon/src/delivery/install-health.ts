import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { rm } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';
import { parse, parseAllDocuments } from 'yaml';
import { z } from 'zod';
import { readRepoConfigFileIn } from '../sessions';

/** The lockfile that says a project's packages are pnpm's. */
export const PNPM_LOCKFILE = 'pnpm-lock.yaml';

/** A pnpm lockfile larger than this is read as unreadable; a large monorepo's is a few MiB. */
export const MAX_LOCKFILE_BYTES = 64 * 1024 * 1024;

/** pnpm's install record, `node_modules/.modules.yaml`, as a path inside the copy. */
const MODULES_RECORD = join('node_modules', '.modules.yaml');

/** An install record larger than this is read as unreadable. */
const MAX_MODULES_RECORD_BYTES = 8 * 1024 * 1024;

/** The package directory of a lockfile at the copy's root. */
export const ROOT_PACKAGE = '.';

/**
 * The install record of the pnpm package at `packageDir` in the copy at `root`, as text; null when
 * there is none. Opened by `openInRoot` under the copy's root, never under the package's own folder,
 * which a lane can swap for a link: a link anywhere below the root is refused, and any refusal throws.
 */
function readModulesRecord(root: string, packageDir: string): string | null {
  return readRepoConfigFileIn(root, join(packageDir, MODULES_RECORD), MAX_MODULES_RECORD_BYTES);
}

/** How many folder levels below the root a pnpm package's own lockfile is looked for. */
const PACKAGE_DEPTH = 3;

/** Folders a package search never enters: dependencies and git's own. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['node_modules', '.git']);

/**
 * The directories of the copy that are pnpm packages of their own, relative to it: `.` when the root
 * holds the lockfile (the one pnpm project of the copy, its workspace packages named by that
 * lockfile), otherwise each folder up to three levels down that holds one, such as `amps/frontend`.
 * A folder holding a lockfile owns what lies below it, which is not searched. Reads directories only.
 */
export function pnpmPackageDirs(path: string): string[] {
  if (existsSync(join(path, PNPM_LOCKFILE))) return [ROOT_PACKAGE];
  const found: string[] = [];
  const search = (relative: string, depth: number): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(path, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || SKIPPED_FOLDERS.has(entry.name)) continue;
      const dir = join(relative, entry.name);
      if (existsSync(join(path, dir, PNPM_LOCKFILE))) found.push(dir);
      else if (depth < PACKAGE_DEPTH) search(dir, depth + 1);
    }
  };
  search('', 1);
  return found;
}

/**
 * What the builder is told runs. The real command (`installCommand`) also fixes the program, the
 * store and the directories, which the repository's own config could otherwise choose.
 */
export const INSTALL_SUMMARY = 'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile';

/** What pnpm records about an install in `node_modules/.modules.yaml`; only the store is read. */
const ModulesState = z.looseObject({ storeDir: z.string().optional() });

/**
 * What is wrong with the store a copy's `node_modules` records in its `.modules.yaml`, if anything:
 * `other_store` when it names a store other than the one about to be used, `unreadable` when the
 * record doesn't parse or fails its schema (so it names none). Either way the install starts over.
 * A `node_modules` with no record, or a record naming no store, has no problem.
 */
export type StoreRecordProblem = 'other_store' | 'unreadable';

export function storeRecordProblem(
  root: string,
  store: string | undefined,
  packageDir: string = ROOT_PACKAGE,
): StoreRecordProblem | null {
  let parsed: unknown;
  try {
    const text = readModulesRecord(root, packageDir);
    if (text === null) return null;
    parsed = parse(text);
  } catch {
    return 'unreadable';
  }
  const state = ModulesState.safeParse(parsed);
  if (!state.success) return 'unreadable';
  const recorded = state.data.storeDir;
  return recorded !== undefined && recorded !== store ? 'other_store' : null;
}

/** What a copy's installed packages look like against its pnpm lockfile. */
export type InstallHealth =
  /** The project has no pnpm lockfile: there is nothing to check. */
  | { readonly kind: 'not_pnpm' }
  /** Every dependency the lockfile names for each workspace package resolves from that package. */
  | { readonly kind: 'whole' }
  | {
      readonly kind: 'broken';
      /** `<workspace package>: <dependency>` for each that does not resolve; capped at `MAX_NAMED`. */
      readonly missing: readonly string[];
      /** How many dependencies the lockfile names in all. */
      readonly total: number;
      /** How many of them do not resolve. */
      readonly unresolved: number;
    };

/** How many unresolved dependencies a report names before it counts the rest. */
const MAX_NAMED = 10;

/** Not `optionalDependencies`: pnpm leaves out the ones this platform cannot use, and the lockfile still names them. */
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies'] as const;

/** A path inside the copy, relative, with no `..` that leaves it. */
export function insideCopy(importer: string): boolean {
  if (isAbsolute(importer)) return false;
  const clean = normalize(importer);
  return clean !== '..' && !clean.startsWith('../');
}

/**
 * Whether `name` resolves from the workspace package at `importer` the way Node looks for it: in
 * `node_modules/<name>` of the package and of each directory above it, up to the copy's root and
 * no further. pnpm's isolated linker puts the link in the package's own `node_modules`; a hoisted
 * one (`node-linker=hoisted`, `dedupe-direct-deps`) leaves it in the root's.
 */
function resolvesFrom(path: string, importer: string, name: string): boolean {
  const segments = normalize(importer)
    .split(/[\\/]/)
    .filter((part) => part !== '' && part !== '.');
  for (let depth = segments.length; depth >= 0; depth -= 1) {
    if (existsSync(join(path, ...segments.slice(0, depth), 'node_modules', name))) return true;
  }
  return false;
}

const UNREADABLE = Symbol('unreadable lockfile');

/**
 * The project's own document of a lockfile. pnpm 12 writes its env lockfile (the pnpm it runs as)
 * as a document before the project's, so the project's is the last one.
 */
function projectDocument(text: string): unknown {
  const documents = parseAllDocuments(text);
  const last = documents.at(-1);
  if (last === undefined || documents.some((doc) => doc.errors.length > 0)) return UNREADABLE;
  return last.toJS();
}

function brokenLockfile(): InstallHealth {
  return { kind: 'broken', missing: ['pnpm-lock.yaml (unreadable)'], total: 0, unresolved: 1 };
}

/**
 * The workspace packages the lockfile of the pnpm package at `packageDir` in the copy at `root`
 * names, each with its entry: null with no lockfile, `UNREADABLE` when it doesn't parse or is behind
 * a link. An importer path that leaves the package is dropped, since a lockfile is something a lane
 * can write.
 */
function readImporters(
  root: string,
  packageDir: string,
): (readonly [string, Record<string, unknown>])[] | null | typeof UNREADABLE {
  let importers: Record<string, unknown>;
  try {
    const text = readRepoConfigFileIn(root, join(packageDir, PNPM_LOCKFILE), MAX_LOCKFILE_BYTES);
    if (text === null) return null;
    const parsed = projectDocument(text);
    if (parsed === UNREADABLE) return UNREADABLE;
    const found =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as { importers?: unknown }).importers
        : undefined;
    // A single-package project's lockfile keeps its dependencies at the top, with no importers.
    importers =
      typeof found === 'object' && found !== null
        ? (found as Record<string, unknown>)
        : { '.': parsed };
  } catch {
    return UNREADABLE;
  }
  return Object.entries(importers).flatMap(([importer, entry]) =>
    insideCopy(importer) && typeof entry === 'object' && entry !== null
      ? [[importer, entry as Record<string, unknown>] as const]
      : [],
  );
}

/**
 * The paths of the workspace packages the lockfile of the pnpm package at `packageDir` in the copy at
 * `root` names, relative to that package and inside it only; none when it has no lockfile or the
 * lockfile can't be read.
 */
export function lockfileImporters(root: string, packageDir: string = ROOT_PACKAGE): string[] {
  const importers = readImporters(root, packageDir);
  return importers === null || importers === UNREADABLE ? [] : importers.map(([name]) => name);
}

/**
 * Whether the copy's packages are installed: for every workspace package the lockfile names, each
 * direct dependency must resolve from that package (its `node_modules` or one above it, inside the
 * copy, as Node looks) (`existsSync` follows the link,
 * so one that points into a pruned `.pnpm` fails). This is what the gate's tools need to start: the
 * run of 2026-11-03 left `.pnpm` with a fifth of its packages and `tsx` could not be found. It reads
 * the lockfile and the file system only; no program from the repository runs. An importer path
 * that leaves the copy is not looked at, since a lockfile is something a lane can write. `root` is
 * the copy's root and `packageDir` the pnpm package in it, so the lockfile is opened under the root.
 */
export function checkInstall(root: string, packageDir: string = ROOT_PACKAGE): InstallHealth {
  const path = join(root, packageDir);
  const importers = readImporters(root, packageDir);
  if (importers === null) return { kind: 'not_pnpm' };
  if (importers === UNREADABLE) return brokenLockfile();
  let total = 0;
  const missing: string[] = [];
  for (const [importer, entry] of importers) {
    for (const field of DEPENDENCY_FIELDS) {
      const names = entry[field];
      if (typeof names !== 'object' || names === null) continue;
      for (const name of Object.keys(names)) {
        total += 1;
        if (!resolvesFrom(path, importer, name)) missing.push(`${importer}: ${name}`);
      }
    }
  }
  if (missing.length === 0) return { kind: 'whole' };
  return {
    kind: 'broken',
    missing: missing.slice(0, MAX_NAMED),
    total,
    unresolved: missing.length,
  };
}

/** Says what a broken install is in a sentence, for a note or a card. */
export function describeBroken(
  health: Extract<InstallHealth, { readonly kind: 'broken' }>,
): string {
  const more = health.unresolved - health.missing.length;
  const named = health.missing.join(', ') + (more > 0 ? ` and ${String(more)} more` : '');
  return `${String(health.unresolved)} of ${String(health.total)} dependencies the lockfile names do not resolve in the copy's node_modules (${named})`;
}

/**
 * Whether the copy's `node_modules/.modules.yaml` names a pnpm other than `version`, the one about
 * to run (null when unknown): such an install is one pnpm decides to remove (`node_modules/.pnpm`),
 * which the gate's sandbox stops part way. The file's `storeDir` is not compared: each sandboxed run
 * has its own store under its temp dir, so even a copy the daemon made names a store that is gone.
 * Reads one file; no program from the repository runs.
 */
export function madeByAnotherPnpm(
  root: string,
  version: string | null,
  packageDir: string = ROOT_PACKAGE,
): boolean {
  if (version === null) return false;
  let parsed: unknown;
  try {
    const text = readModulesRecord(root, packageDir);
    if (text === null) return false;
    parsed = parseAllDocuments(text).at(0)?.toJS();
  } catch {
    return false;
  }
  if (typeof parsed !== 'object' || parsed === null) return false;
  const { packageManager } = parsed as Record<string, unknown>;
  return typeof packageManager === 'string' && packageManager !== `pnpm@${version}`;
}

/**
 * Removes the copy's root `node_modules`, so the install that follows starts as the first one of a
 * copy did, which worked. A link is removed, never followed. The workspace packages' own
 * `node_modules` hold only links into the root one, which the install makes again. The event loop
 * never waits on it: a project's install is as large as the project makes it.
 */
export async function removeBrokenInstall(path: string): Promise<void> {
  await rm(join(path, 'node_modules'), { recursive: true, force: true });
}
