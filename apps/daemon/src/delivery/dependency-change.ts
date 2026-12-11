import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { BatchId, ProjectDto } from '@10db/contracts';
import { getBatch, getProject } from '@10db/db';
import { readRepoConfigFileIn } from '../sessions';
import { batchBaseRef } from './base-ref';
import type { BaseUpdates } from './base-update';
import type { DeliveryContext } from './context';
import {
  checkInstall,
  describeBroken,
  PNPM_LOCKFILE,
  pnpmPackageDirs,
  ROOT_PACKAGE,
} from './install-health';
import { noticeRepaired, noticeUnbuilt, recordInstall } from './installed-lockfile';
import { raiseInstallHostCards } from './worktree-dependencies';

/** What installing a lane's dependency change came to. */
export type DependencyChange =
  /** The manifests are resolved, the lockfiles are written and every package resolves; `changed` is what to commit. */
  | {
      readonly kind: 'installed';
      readonly changed: readonly string[];
      readonly logPath: string;
      /** Changed manifests no lockfile covers, which nothing was installed for. */
      readonly uncovered: readonly string[];
    }
  /** Nothing ran: the change is not one 10db installs, and `reason` says what to do. */
  | { readonly kind: 'refused'; readonly reason: string }
  /** The install ran and did not leave a working copy; `summary` is the end of its output or what is missing. */
  | { readonly kind: 'failed'; readonly summary: string; readonly logPath: string | null }
  /** Shutdown or a cancel stopped it. */
  | { readonly kind: 'aborted' };

export interface DependencyChanges {
  /**
   * Installs the dependency change a lane made in its copy's manifests. The lane cannot run pnpm
   * itself (its sandbox has no store lock and no registry), and no one else should have to: the
   * daemon runs the install under the gate sandbox, with scripts and the pnpmfile off, resolving
   * what the manifests say and writing the lockfile, in each folder whose lockfile covers a manifest
   * the lane changed. It runs as a gate does, in the batch's turn.
   * `decisions/2026-11-03-a-lane-installs-through-the-daemon.md`.
   */
  install(batchId: BatchId, signal: AbortSignal): Promise<DependencyChange>;
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

/** `1.2.3`, with an optional pre-release and build part. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** References that are not a version range: a package of the workspace, a catalog entry, a path. */
const REFERENCE = /^(?:workspace:|catalog:|link:|file:|npm:)/;

/** The pinned form of a specifier: an exact version, or a reference. `npm:` aliases must pin their version too. */
function pinned(specifier: string): boolean {
  if (specifier.startsWith('npm:')) {
    const at = specifier.lastIndexOf('@');
    return at > 4 && EXACT_VERSION.test(specifier.slice(at + 1));
  }
  return EXACT_VERSION.test(specifier) || REFERENCE.test(specifier);
}

/** A manifest past this is not read for its pins. */
const MAX_MANIFEST = 1024 * 1024;

type Manifest = Partial<Record<(typeof DEPENDENCY_FIELDS)[number], Record<string, unknown>>>;

function parseManifest(text: string | null): Manifest {
  if (text === null) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/** The files whose change says which pnpm project a lane's dependency change is in. */
const PROJECT_FILES: ReadonlySet<string> = new Set(['package.json', WORKSPACE_FILE, PNPM_LOCKFILE]);

/** Whether `dir` of the copy is there with no link anywhere in its path. */
function realFolder(root: string, dir: string): boolean {
  try {
    return realpathSync(join(root, dir)) === join(realpathSync(root), dir);
  } catch {
    return false;
  }
}

/**
 * The folder of the copy whose pnpm lockfile covers `file`, or null when none does: the workspace's
 * folder above it when that holds the workspace's shared lockfile, else the nearest folder above it
 * that holds one. A folder reached through a link is never the answer: a lane can point one out of
 * its copy, and an install's start over removes that folder's `node_modules` outside any sandbox.
 */
function lockfileOwner(root: string, file: string): string | null {
  const above: string[] = [];
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (realFolder(root, dir)) above.push(dir);
    if (dir === ROOT_PACKAGE) break;
  }
  const holds = (name: string) => (dir: string) => existsSync(join(root, dir, name));
  const locked = holds(PNPM_LOCKFILE);
  const workspace = above.find(holds(WORKSPACE_FILE));
  if (workspace !== undefined && locked(workspace)) return workspace;
  return above.find(locked) ?? null;
}

/**
 * The pnpm packages of the copy to install for the files a lane touched, and the touched project
 * files no lockfile covers. With no project file among them, every pnpm package of the copy.
 */
function packagesToInstall(
  root: string,
  touched: readonly string[],
): { readonly packageDirs: readonly string[]; readonly uncovered: readonly string[] } {
  const files = touched.filter(
    (file) => PROJECT_FILES.has(basename(file)) && !file.split('/').includes('node_modules'),
  );
  if (files.length === 0) return { packageDirs: pnpmPackageDirs(root), uncovered: [] };
  const owners = new Set<string>();
  const uncovered: string[] = [];
  for (const file of files) {
    const owner = lockfileOwner(root, file);
    if (owner === null) uncovered.push(file);
    else owners.add(owner);
  }
  return { packageDirs: [...owners].sort(), uncovered };
}

/** Why nothing was installed: no lockfile covers what the lane touched, or there is none at all. */
function nothingToInstall(uncovered: readonly string[]): DependencyChange {
  return {
    kind: 'refused',
    reason:
      uncovered.length === 0
        ? 'This project has no pnpm lockfile, so 10db has nothing to install.'
        : `No pnpm-lock.yaml in or above their folders covers ${uncovered.join(', ')}, so 10db installed nothing. If the dependency belongs in a package a pnpm-lock.yaml covers, change that package.json and call install_dependencies again with a new opId; otherwise ask the builder with ask_human to add it.`,
  };
}

/** What installing one pnpm package of a copy came to. */
type PackageInstall =
  | { readonly kind: 'installed'; readonly logPath: string }
  | Exclude<DependencyChange, { readonly kind: 'installed' }>;

export function createDependencyChanges(
  ctx: DeliveryContext,
  updates: Pick<BaseUpdates, 'gate'>,
): DependencyChanges {
  const db = ctx.state.db;

  /** The files the lane changed in its copy, committed or not, sorted. */
  async function touchedFiles(
    path: string,
    base: string | null,
    baseRef: string,
  ): Promise<string[]> {
    const touched = new Set([
      ...(base === null ? [] : await ctx.git.changedFilesSince(path, base, baseRef)),
      ...(await ctx.git.changedPaths(path)),
    ]);
    return [...touched].sort();
  }

  /** The specifiers a lane added or changed in its manifests that are not pinned, as `file: name (spec)`. */
  async function unpinned(
    path: string,
    base: string | null,
    touched: readonly string[],
  ): Promise<string[]> {
    const found: string[] = [];
    for (const file of touched) {
      if (file !== 'package.json' && !file.endsWith('/package.json')) continue;
      let now: string | null;
      try {
        now = readRepoConfigFileIn(path, file, MAX_MANIFEST);
      } catch {
        // Unreadable, a link or behind one: nothing to pin.
        continue;
      }
      // Deleted: nothing to pin.
      if (now === null) continue;
      const atBase = base === null ? null : await ctx.git.fileAt(path, base, file, MAX_MANIFEST);
      const was = parseManifest(atBase?.kind === 'file' ? atBase.text : null);
      const after = parseManifest(now);
      for (const field of DEPENDENCY_FIELDS) {
        for (const [name, specifier] of Object.entries(after[field] ?? {})) {
          if (was[field]?.[name] === specifier) continue;
          if (typeof specifier !== 'string' || !pinned(specifier))
            found.push(
              `${file}: ${name} (${typeof specifier === 'string' ? specifier : 'not a string'})`,
            );
        }
      }
    }
    return found;
  }

  /** Installs the pnpm package at `packageDir` of the copy and checks that its packages resolve. */
  async function installPackage(
    batchId: BatchId,
    project: ProjectDto,
    path: string,
    packageDir: string,
    signal: AbortSignal,
  ): Promise<PackageInstall> {
    const atRoot = packageDir === ROOT_PACKAGE;
    const where = atRoot ? '' : `In ${packageDir}: `;
    const installed = await ctx.dependencies.refresh({
      owner: { kind: 'batch', id: batchId },
      project,
      path,
      signal,
      mode: 'update',
      // A dependency change is an install by definition, whatever the seed left.
      seeded: false,
      packageDir,
    });
    // The install on record is the root lockfile's, which the copy's gates compare against.
    if (atRoot) await recordInstall(ctx, batchId, path, installed);
    else if (installed.kind === 'installed' && installed.startedOver)
      noticeUnbuilt(ctx, batchId, join(path, packageDir));
    switch (installed.kind) {
      case 'aborted':
        return { kind: 'aborted' };
      case 'skipped':
        return { kind: 'refused', reason: `${where}there is no pnpm lockfile to install from.` };
      case 'failed':
        await raiseInstallHostCards(ctx, project.id, installed);
        return {
          kind: 'failed',
          summary: installed.timedOut
            ? `${where}The install timed out.`
            : `${where}The install failed (exit ${String(installed.exitCode)}): ${installed.tail}`,
          logPath: installed.logPath,
        };
      case 'installed': {
        const health = checkInstall(path, packageDir);
        if (health.kind === 'broken')
          return {
            kind: 'failed',
            summary: `${where}The install ran, but ${describeBroken(health)}.`,
            logPath: installed.logPath,
          };
        if (!atRoot && installed.leftBroken !== undefined)
          noticeRepaired(ctx, batchId, installed.leftBroken);
        return { kind: 'installed', logPath: installed.logPath };
      }
    }
  }

  async function run(batchId: BatchId, signal: AbortSignal): Promise<DependencyChange> {
    const batch = getBatch(db, batchId);
    const path = batch.worktreePath;
    if (path === null)
      return {
        kind: 'refused',
        reason:
          'This task works in the builder’s own checkout, which 10db never installs into. Ask the builder with ask_human to add the dependency, or have the task started in a copy of its own.',
      };
    const touched = await touchedFiles(path, batch.baseSha, batchBaseRef(db, batchId));
    const pins = await unpinned(path, batch.baseSha, touched);
    if (pins.length > 0)
      return {
        kind: 'refused',
        reason: `Dependencies are pinned exactly, with no range. Change ${pins.join('; ')} to the exact version (for example 1.2.3), then call install_dependencies again.`,
      };
    const project = getProject(db, batch.projectId);
    const { packageDirs, uncovered } = packagesToInstall(path, touched);
    let logPath: string | null = null;
    for (const packageDir of packageDirs) {
      const result = await installPackage(batch.id, project, path, packageDir, signal);
      if (result.kind !== 'installed') return result;
      logPath = result.logPath;
    }
    if (logPath === null) return nothingToInstall(uncovered);
    const changed = await ctx.git.changedPaths(path);
    return { kind: 'installed', changed, logPath, uncovered };
  }

  return {
    async install(batchId, signal) {
      const done = await updates.gate(batchId, signal, () => run(batchId, signal));
      return done ?? { kind: 'aborted' };
    },
  };
}
