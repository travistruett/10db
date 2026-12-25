import { lstatSync, opendirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLaneTempDirName, removeLaneTempDir } from './temp-dir';

/**
 * What 10db seals: the lane env file, a gate's settings, a repo MCP server's settings, env file,
 * refusal preload and refusal log, and a builder's MCP server's env file.
 */
const SEALED_FILE = /^10db-(?:env|gate|mcp|ymcp)-[0-9a-f]{12}\.(?:json|sh|cjs|log)$/;
/** A session's setup dir (`createSetupDir`) or secret reads dir (`createSecretReadsDir`), in the files root. */
const SETUP_DIR = /^10db-(?:setup|read)-[0-9a-f]{12}$/;
/** A running daemon's mark in a sandbox root, named by its pid. */
const DAEMON_MARK = /^10db-daemon-([1-9][0-9]*)$/;
export interface SweepReport {
  readonly removed: number;
  readonly failed: number;
  /** A live daemon whose mark kept the sweep from running, or null. */
  readonly sharedWith: number | null;
}

export interface TempRootClaim extends SweepReport {
  /** Removes this daemon's mark. Run it once every session and gate has ended. */
  release(): void;
}

/** The name of the mark a running daemon keeps in a sandbox root. */
export const daemonMarkName = (pid: number): string => `10db-daemon-${String(pid)}`;

/** Whether `pid` names a running process, this user's or another's. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

/** Each name in `root`, read a few at a time; none past a listing that fails. */
function* namesIn(root: string): Generator<string> {
  let dir;
  try {
    dir = opendirSync(root);
  } catch {
    return;
  }
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) yield entry.name;
  } catch {
    // A listing that fails part way ends there.
  } finally {
    dir.closeSync();
  }
}

/** The entry's kind when this user owns it, never following a link; null otherwise. */
function ownedKind(path: string, uid: number): 'dir' | 'file' | 'other' | null {
  try {
    const stat = lstatSync(path);
    if (stat.uid !== uid) return null;
    if (stat.isDirectory()) return 'dir';
    return stat.isFile() ? 'file' : 'other';
  } catch {
    return null;
  }
}

/** A root a claim sweeps: a lane temp root (lanes write it), or the files root (no lane writes it, and it alone holds setup dirs). */
type SweptRoot = 'temp' | 'files';

/**
 * The kind a stale entry called `name` has in a root of `where`, by 10db's exact names there alone;
 * null for any other name. A sandbox root's ledgers are left for the reap that stops what they name.
 */
function staleKind(name: string, where: SweptRoot): 'dir' | 'setup' | 'file' | null {
  if (isLaneTempDirName(name)) return 'dir';
  // A lane could make a folder of that name in its own temp root: only the files root's is 10db's.
  if (where === 'files' && SETUP_DIR.test(name)) return 'setup';
  return SEALED_FILE.test(name) ? 'file' : null;
}

/**
 * The live daemon whose mark is in `root`, if one `counts`; marks of daemons that are not running,
 * and one naming this daemon's own pid (a dead one's, reused), are removed. Only this user's plain
 * files with the mark's exact name are read, and no other name is looked at.
 */
function markedBy(
  marks: Iterable<string>,
  root: string,
  uid: number,
  counts: (pid: number) => boolean,
): number | null {
  let sharedWith: number | null = null;
  for (const name of marks) {
    const marked = Number(DAEMON_MARK.exec(name)?.[1]);
    if (!Number.isInteger(marked) || ownedKind(join(root, name), uid) !== 'file') continue;
    if (marked !== process.pid && processAlive(marked)) {
      if (counts(marked)) sharedWith = marked;
    } else {
      rmSync(join(root, name), { force: true });
    }
  }
  return sharedWith;
}

/**
 * Takes a sandbox root for a starting daemon, before any session or gate starts: removes the temp
 * dirs and sealed files a crashed daemon left there, then marks the root as in use by `pid`. Every
 * such entry is stale, unless another live daemon (one with another data dir) has marked the root:
 * its sessions may be running, so nothing is removed. Only this user's entries with 10db's exact
 * names are touched, by their own kind: a link is never followed or removed. Its process ledgers
 * stay for `reapLaneProcessLedgers`, which stops what they name.
 */
export function claimSandboxTempRoot(
  root: string,
  pid: number = process.pid,
  where: SweptRoot = 'temp',
  /** Paths a live takeover still uses: left alone though no session of this daemon owns them. */
  keep: ReadonlySet<string> = new Set(),
): TempRootClaim {
  const uid = process.getuid?.();
  let removed = 0;
  let failed = 0;
  let sharedWith: number | null = null;
  if (uid !== undefined) {
    sharedWith = markedBy(namesIn(root), root, uid, (marked) => marked !== pid);
    const stale =
      sharedWith === null
        ? [...namesIn(root)].flatMap((name) => {
            const kind = staleKind(name, where);
            const path = join(root, name);
            if (keep.has(path)) return [];
            const owned = ownedKind(path, uid);
            return kind !== null && (owned === kind || (kind === 'setup' && owned === 'dir'))
              ? [{ path, kind }]
              : [];
          })
        : [];
    // Both removals wait on the tree, which is why this runs at start, before the watchdog does.
    for (const entry of stale) {
      try {
        // oxlint-disable-next-line 10db/no-sync-tree-removal -- at start, before the watchdog runs
        if (entry.kind === 'dir') removeLaneTempDir(entry.path, root);
        // No lane writes a setup dir, and removing it never follows the links it holds.
        // oxlint-disable-next-line 10db/no-sync-tree-removal -- at start, before the watchdog runs
        else if (entry.kind === 'setup') rmSync(entry.path, { recursive: true, force: true });
        else rmSync(entry.path, { force: true });
        removed += 1;
      } catch {
        failed += 1;
      }
    }
  }
  const mark = join(root, daemonMarkName(pid));
  let marked = false;
  try {
    writeFileSync(mark, '', { flag: 'wx', mode: 0o400 });
    marked = true;
  } catch {
    // An unwritable root: the sessions will fail to make their temp dirs there and say why.
  }
  return {
    removed,
    failed,
    sharedWith,
    release() {
      if (marked) rmSync(mark, { force: true });
    },
  };
}

/** Claims each lane temp root and the files root (see `claimSandboxTempRoot`); `release` removes every mark. */
export function claimSandboxRoots(
  roots: { readonly temps: readonly string[]; readonly files: string },
  pid: number = process.pid,
  keep: ReadonlySet<string> = new Set(),
): TempRootClaim {
  const claims = [
    ...roots.temps.map((root) => claimSandboxTempRoot(root, pid, 'temp', keep)),
    claimSandboxTempRoot(roots.files, pid, 'files'),
  ];
  return {
    removed: claims.reduce((sum, claim) => sum + claim.removed, 0),
    failed: claims.reduce((sum, claim) => sum + claim.failed, 0),
    sharedWith: claims.find((claim) => claim.sharedWith !== null)?.sharedWith ?? null,
    release() {
      for (const claim of claims) claim.release();
    },
  };
}
