import { lstatSync, readdirSync, type Dirent } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  expandReadPattern,
  isEqualOrUnder,
  listingDir,
  OpenReadsScope,
  parseReadPattern,
  realOrSelf,
  type LaneSandboxSpec,
} from '../sandbox';

/**
 * What a path may do. On one path the map keeps deny over write over read; across paths Codex
 * applies the most specific entry.
 */
type Access = 'read' | 'write' | 'deny';
const STRICTNESS: Readonly<Record<Access, number>> = { read: 0, write: 1, deny: 2 };

/** Codex's own base grant, which `denyRead: ['/']` becomes: what a command needs to start. */
const MINIMAL = ':minimal';

/** Codex's grant of the whole file system, which an open chat's `machine` scope holds the name denies over. */
const ROOT = ':root';

/**
 * Whether a read names an `.env*` or `.dev.vars*` file. Codex's deny glob beats a more specific `read`
 * (live-checked), so such a read, a template's, would open nothing and is left out.
 */
const isNameDenied = (path: string): boolean => /^\.(env|dev\.vars)/i.test(basename(path));

/** A pattern the profile holds for Claude Code's sandbox, such as a listing grant; Codex has no match. */
const isPattern = (path: string): boolean => path.includes('*') || path.includes('[');

function entriesOf(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * The entries a listed dir needs in Codex, which takes a glob only to deny. The Claude profile lets a
 * command list such a dir (mise's `installs` and each tool dir in it, which mise lists on every
 * command, and a shim fails without) and read each file directly in it, and nothing else in it that no
 * read grants, and each dir directly in it as a listing too. Codex gets the dir as a `read` and a
 * `deny` on each entry under it that the Claude profile keeps closed, as it is now: a dir in a listed
 * dir stays listable with its unread entries denied, a deeper dir that holds no read is denied whole,
 * and a link is skipped, since Codex would apply its entry to the target, which its own entries judge.
 * What appears under the dir after the session starts is readable to Codex, where the Claude profile
 * opens only what its read patterns match; the deny globs (`LaneSandboxSpec.secretPatterns`) keep a
 * later version's npmrcs closed (live-checked), and what lies in its `etc` by `<glob>/*`.
 */
function listedDirEntries(
  dir: string,
  listed: ReadonlySet<string>,
  opened: readonly string[],
): [string, Access][] {
  const holdsRead = (path: string): boolean =>
    listed.has(path) || [...listed, ...opened].some((other) => isEqualOrUnder(other, path));
  const walk = (at: string, isListed: boolean): [string, Access][] =>
    entriesOf(at).flatMap((entry): [string, Access][] => {
      const path = join(at, entry.name);
      if (entry.isSymbolicLink() || opened.some((root) => isEqualOrUnder(path, root))) return [];
      if (entry.isDirectory() && (isListed || holdsRead(path))) return walk(path, listed.has(path));
      if (isListed) return [];
      return [[path, 'deny']];
    });
  return [[dir, 'read'], ...walk(dir, true)];
}

/**
 * A secret pattern as Codex's deny glob. Codex takes a class in a deny glob and matches it against a
 * path made after the session starts (live-checked). Each letter of the names after the last `*`
 * becomes a class of both cases (`[Ee][Tt][Cc]`), since the file system folds case; the base stays as
 * written.
 */
function caseFoldedGlob(entry: string): string {
  const segments = entry.split('/');
  const last = segments.findLastIndex((segment) => segment === '*' || segment === '**');
  return segments
    .map((segment, at) =>
      at <= last
        ? segment
        : segment.replace(/[A-Za-z]/g, (char) => `[${char.toUpperCase()}${char.toLowerCase()}]`),
    )
    .join('/');
}

/**
 * The deny globs for a secret pattern: the pattern itself and what lies in a dir it matches. Codex
 * anchors a deny glob, so a glob that names a dir closes only that path and not what lies under it
 * (live-checked); `<glob>/*` closes each entry in it. The `/*` form awaits its live run. For a file the
 * second glob matches nothing.
 */
function secretGlobs(entry: string): string[] {
  const glob = caseFoldedGlob(entry);
  return [glob, `${glob}/*`];
}

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * True for a link whose real path no other read entry grants. Claude's sandbox opens only the link
 * (`/tmp`, `/var`, `/etc`), where Codex follows it and grants the whole target tree.
 */
function opensMoreThanItself(path: string, grants: readonly string[]): boolean {
  if (!isLink(path)) return false;
  const real = realOrSelf(path);
  // Another link grants nothing here: it would open the same tree.
  return !grants.some(
    (other) => other !== path && !isLink(other) && isEqualOrUnder(real, realOrSelf(other)),
  );
}

/**
 * The lane profile's file system as Codex's `permissions.lane.filesystem`. Two entries on one path
 * keep the stricter. A `denyWrite` under a writable path narrows it to `read`; anywhere else it gets
 * no entry, so the path stays closed under `:minimal`, where a `read` entry would open it.
 *
 * Entries are keyed by real path, so a link and its target are one entry. Codex's sandbox matches real
 * paths anyway, and it repeats every read and deny entry in the rules for its temp dirs: a list with
 * each alias of each toolchain install outgrows macOS's sandbox compiler, and then no command runs.
 * Every comparison between entries is made on real paths too, so a link can't carry a grant into a
 * denied tree. A `denyWrite` that is a link also keeps an entry on its own path, which sits under the
 * writable root and would otherwise stay writable, so a lane could swap the link: `read` when the lane
 * may already read its target, else `deny`.
 */
function filesystemOf(sandbox: LaneSandboxSpec): Record<string, Access> {
  const { allowWrite, denyRead, denyWrite } = sandbox.settings.filesystem;
  // An open chat in `machine` scope has no `/` deny: the whole Mac reads but what the denies name.
  const machine = sandbox.openReads?.scope === OpenReadsScope.Machine;
  const allowRead = machine
    ? sandbox.settings.filesystem.allowRead.filter((path) => !isNameDenied(path))
    : sandbox.settings.filesystem.allowRead;
  const entries = new Map<string, Access>();
  const put = (key: string, access: Access): void => {
    const held = entries.get(key);
    if (held === undefined || STRICTNESS[access] > STRICTNESS[held]) entries.set(key, access);
  };
  const grant = (path: string, access: Access): void => {
    put(realOrSelf(path), access);
  };
  const denyRoots = denyRead.filter((root) => root !== '/');
  const realDenyRoots = denyRoots.map(realOrSelf);
  // Codex takes no read pattern, so a toolchain read pattern opens what it matches now, as paths.
  const reads = allowRead.flatMap((entry) => {
    if (!isPattern(entry)) return [entry];
    const pattern = listingDir(entry) === null ? parseReadPattern(entry) : null;
    return pattern === null ? [] : expandReadPattern(pattern);
  });
  const grants = [...reads, sandbox.checkout, ...allowWrite].filter((path) => !isPattern(path));
  for (const path of reads) {
    if (opensMoreThanItself(path, grants)) continue;
    // A link whose target is in a denied tree the link itself is not in would reopen that tree.
    const real = realOrSelf(path);
    const reopens = denyRoots.some(
      (root) => isEqualOrUnder(real, realOrSelf(root)) && !isEqualOrUnder(path, root),
    );
    if (reopens) continue;
    grant(path, 'read');
  }
  const writable = [sandbox.checkout, ...allowWrite];
  const realWritable = writable.map(realOrSelf);
  for (const path of writable) grant(path, 'write');
  // Codex makes an existing `.agents` read-only inside a writable root unless an entry names it; a
  // Claude lane writes it, so the checkout's own `.agents` is granted (`.git`, `.codex`, `.aws` stay
  // protected). A link or a denyWrite over it (a read-only lane) gets nothing.
  const agentsDir = join(sandbox.checkout, '.agents');
  if (
    isRealDirectory(agentsDir) &&
    !denyWrite.some(
      (path) =>
        isEqualOrUnder(agentsDir, path) ||
        isEqualOrUnder(join(realOrSelf(sandbox.checkout), '.agents'), realOrSelf(path)),
    )
  )
    grant(agentsDir, 'write');
  for (const path of denyRead) {
    if (path === '/') continue;
    // A name glob (`ENV_NAME_DENIES`) is no path: it goes out as the deny globs.
    if (machine && isPattern(path)) for (const glob of secretGlobs(path)) put(glob, 'deny');
    else grant(path, 'deny');
  }
  // A toolchain version installed after the session starts lies under a listed dir's `read`; these
  // keep its npmrcs closed (live-checked) and its `etc` with what lies in it, by `<glob>/*`.
  for (const entry of sandbox.secretPatterns)
    for (const glob of secretGlobs(entry)) put(glob, 'deny');
  const listed = new Set(
    allowRead.flatMap((pattern) => {
      const dir = listingDir(pattern);
      if (dir === null) return [];
      const real = realOrSelf(dir);
      // A listed dir in a denied tree stays closed, as a read there would reopen the tree.
      return realDenyRoots.some((root) => isEqualOrUnder(real, root)) ? [] : [real];
    }),
  );
  const opened = [...entries].flatMap(([key, access]) => (access === 'deny' ? [] : [key]));
  for (const dir of listed)
    for (const [path, access] of listedDirEntries(dir, listed, opened)) put(path, access);
  /**
   * Narrows a writable path to read: never a path outside the writable roots, and never a deny. Under
   * a denied root a new `read` entry would open the path, so only an entry that already writes is
   * narrowed there (a read-only session's checkout under 10db's data dir).
   */
  const narrow = (key: string, roots: readonly string[], denied: readonly string[]): void => {
    if (!roots.some((root) => isEqualOrUnder(key, root))) return;
    const held = entries.get(key);
    if (held === 'deny') return;
    if (held !== 'write' && denied.some((root) => isEqualOrUnder(key, root))) return;
    entries.set(key, 'read');
  };
  /** Whether the lane may read `real`, by real path: the most specific entry over it decides. */
  const readable = (real: string): boolean => {
    let decides: [string, Access] | null = null;
    for (const [key, access] of entries)
      if (isEqualOrUnder(real, key) && (decides === null || isEqualOrUnder(key, decides[0])))
        decides = [key, access];
    return decides !== null && decides[1] !== 'deny';
  };
  for (const path of denyWrite) {
    const real = realOrSelf(path);
    // The link itself, not what it points to: its name under its dir's real path.
    const own = join(realOrSelf(dirname(path)), basename(path));
    if (isLink(path) && realWritable.some((root) => isEqualOrUnder(own, root))) {
      // Codex follows a link entry, so a link's own entry is what its target gets: a read of a denied
      // or unread target would open it, so such a link is denied instead.
      if (realDenyRoots.some((root) => isEqualOrUnder(real, root)) || !readable(real))
        put(own, 'deny');
      else narrow(own, realWritable, realDenyRoots);
    } else narrow(path, writable, denyRoots);
    narrow(real, realWritable, realDenyRoots);
  }
  return {
    [MINIMAL]: 'read',
    ...(machine ? { [ROOT]: 'read' as const } : {}),
    ...Object.fromEntries(entries),
  };
}

/**
 * How many entries `permissions.lane.filesystem` holds for `sandbox`: logged at thread start, since a list
 * that outgrows macOS's sandbox compiler runs no command.
 */
export function laneFilesystemEntries(sandbox: LaneSandboxSpec): number {
  return Object.keys(filesystemOf(sandbox)).length;
}

/**
 * The lane profile as Codex's `permissions.lane`. An empty host list still sends `enabled: true`,
 * which blocks every host without cutting DNS, as `enabled: false` would. The profile's Mach lookups
 * have no Codex match and are left out.
 */
export function lanePermissions(sandbox: LaneSandboxSpec): Record<string, unknown> {
  const { network } = sandbox.settings;
  return {
    lane: {
      filesystem: filesystemOf(sandbox),
      network: {
        enabled: true,
        mode: 'full',
        domains: Object.fromEntries(network.allowedDomains.map((host) => [host, 'allow'])),
        allow_local_binding: network.allowLocalBinding === true,
        unix_sockets: Object.fromEntries(network.allowUnixSockets.map((path) => [path, 'allow'])),
      },
    },
  };
}

/**
 * The profile of an explore conversation that has no lane sandbox: the checkout read, its secret files denied
 * as the lane's own profile denies them, nothing written, and every host blocked. Its guard hook refuses every
 * command such a session asks for, so Codex only reads.
 */
export function readOnlyPermissions(
  checkout: string,
  secretFiles: readonly string[],
): Record<string, unknown> {
  return {
    lane: {
      filesystem: {
        [MINIMAL]: 'read',
        [realOrSelf(checkout)]: 'read',
        ...Object.fromEntries(secretFiles.map((file) => [realOrSelf(file), 'deny'])),
      },
      network: {
        enabled: true,
        mode: 'full',
        domains: {},
        allow_local_binding: false,
        unix_sockets: {},
      },
    },
  };
}

/**
 * The profile of a one-shot question: nothing but Codex's base grant, read-only over the empty folder it
 * starts in, and no network, so a command that ever ran would reach nothing.
 */
export function noToolPermissions(emptyFolder: string): Record<string, unknown> {
  return {
    lane: {
      filesystem: { [MINIMAL]: 'read', [realOrSelf(emptyFolder)]: 'read' },
      network: { enabled: false },
    },
  };
}
