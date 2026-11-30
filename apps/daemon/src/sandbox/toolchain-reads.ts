import { lstatSync, readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { miseDirs, miseKeyFiles } from './mise-config';
import { childListingGrant, isSandboxPath, listingGrant, SandboxProfileError } from './profile';
import { isEqualOrUnder, pathsEqual } from './protected-reads';
import {
  foldNameCase,
  isPrefixText,
  isSetChar,
  readPatternEntry,
  readPatternReaches,
  secretPatternEntry,
  type ReadPattern,
  type SecretPattern,
} from './read-patterns';

/** Home dirs too broad to open whole or to treat as a toolchain's home. */
const BROAD_UNDER_HOME = [
  ['.config'],
  ['.local'],
  ['.local', 'share'],
  ['.local', 'state'],
  ['.cache'],
  ['Library'],
  ['Library', 'Application Support'],
  ['Library', 'Caches'],
  ['Documents'],
  ['Desktop'],
  ['Downloads'],
] as const;

/**
 * Where a version manager keeps its installs: `<installs>/<tool>/<version>`, or with `installs` null
 * a home that opens whole (rustup's toolchains hold no registry config).
 */
interface Layout {
  /** The manager's home, as the builder's environment names it. */
  readonly home: (home: string, env: Readonly<Record<string, string>>) => string;
  readonly installs: readonly string[] | null;
  /**
   * True when the manager lists its installs dirs itself (mise scans `installs` and each tool's dir
   * on every command, shims included, and reads each tool's backend record). The `installs` dir and
   * each tool dir then open for listing only, by exact-match pattern, and every entry of a tool dir
   * opens as itself (`<installs>/*\/*`): a version dir lists, an alias link reads as a link, the
   * backend record reads.
   */
  readonly listsInstalls: boolean;
  /** Paths in the manager's home that its commands and shims read, opened whole when present. */
  readonly open: readonly (readonly string[])[];
}

/** An absolute dir a variable names, else `fallback` under home. */
function homeFrom(variable: string, fallback: readonly string[]) {
  return (home: string, env: Readonly<Record<string, string>>): string => {
    const value = env[variable] ?? '';
    return value !== '' && isAbsolute(value) ? resolve(value) : join(home, ...fallback);
  };
}

const LAYOUTS: readonly Layout[] = [
  {
    home: (home, env) => miseDirs(home, env).data,
    installs: ['installs'],
    listsInstalls: true,
    open: [['shims']],
  },
  {
    home: homeFrom('NVM_DIR', ['.nvm']),
    installs: ['versions'],
    listsInstalls: false,
    open: [['nvm.sh'], ['alias']],
  },
  {
    home: homeFrom('VOLTA_HOME', ['.volta']),
    installs: ['tools', 'image'],
    listsInstalls: false,
    open: [['bin'], ['tools', 'user'], ['layout.v4'], ['layout.v3']],
  },
  {
    home: homeFrom('RUSTUP_HOME', ['.rustup']),
    installs: null,
    listsInstalls: false,
    open: [[]],
  },
];

/**
 * The real install prefixes outside home: each one's npmrc files are always denied, and each direct
 * child holding `bin/node` has its own denied. Never a temp or other lane-writable dir.
 */
export const SYSTEM_NODE_PREFIXES = ['/usr', '/usr/local', '/opt/homebrew', '/opt/local'] as const;

/** A node install's dir that holds its global config, which can hold a registry token. */
const NEVER_OPENED = 'etc';
/** cargo's files that can hold a registry token or name a program to run. */
const CARGO_SECRETS = ['credentials', 'credentials.toml', 'config', 'config.toml'] as const;

/** A path under `home` (never `home` itself) that is no protected read and holds none. */
function safeUnderHome(path: string, home: string, protectedReads: readonly string[]): boolean {
  return (
    !pathsEqual(path, home) &&
    isEqualOrUnder(path, home) &&
    !protectedReads.some((root) => isEqualOrUnder(path, root) || isEqualOrUnder(root, path))
  );
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function listOrEmpty(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isDirectoryEntry(dir: string, entry: Dirent): boolean {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try {
    return statSync(join(dir, entry.name)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The real path of `path`, or, when it doesn't exist, the real path of its nearest existing ancestor
 * with the rest appended: how the kernel would resolve it once it exists.
 */
function realOrNearest(path: string): string {
  const real = realOrNull(path);
  if (real !== null) return real;
  const parent = dirname(path);
  return parent === path ? path : join(realOrNearest(parent), basename(path));
}

/** True for a path a lane can write: inside a checkout or the lane temp root, by spelling or real path. */
type Untrusted = (path: string) => boolean;

/** A path and, when it differs, its real path: the kernel judges the real one. */
function bothSpellings(path: string): string[] {
  const real = realOrNull(path);
  return real === null || real === path ? [path] : [path, real];
}

/** The npmrc files a node prefix keeps: its global config and npm's builtin one. */
function npmrcsOf(prefix: string): string[] {
  return [join(prefix, 'etc', 'npmrc'), join(prefix, 'lib', 'node_modules', 'npm', 'npmrc')];
}

/** The top-level names of a node prefix that hold an npmrc (`etc`, `lib`): no version pattern matches one. */
const NPMRC_HOLDERS = [...new Set(npmrcsOf('/').map((path) => path.split('/')[1] ?? ''))];

/** What every version keeps closed, by its names below the version: `etc` whole, and each npmrc outside it. */
const VERSION_SECRETS: readonly (readonly string[])[] = [
  [NEVER_OPENED],
  ...npmrcsOf('/')
    .map((path) => path.split('/').slice(1))
    .filter((names) => names[0] !== NEVER_OPENED),
];

/** How one top-level entry of a version opens. */
type NameGrant =
  | { readonly kind: 'closed' }
  | { readonly kind: 'literal' }
  | { readonly kind: 'initial'; readonly char: string }
  | { readonly kind: 'prefix'; readonly prefix: string };

/**
 * How a version's top-level entry `name` opens: `etc` never; otherwise by the shortest start of its
 * name that no npmrc holder starts with, compared as the file system folds case, so the pattern for
 * it can match neither `etc` nor `lib` in any version (`bin` by `b`, `LICENSE` by `LIC`, `lefthook` by
 * `le`). A one-character start joins the version pattern's set; a longer one gets its own pattern. A
 * name every start of which an npmrc holder shares (`lib`) opens as itself, per version, so the deny
 * of its npmrc lies under a plain grant and wins.
 */
function nameGrant(name: string): NameGrant {
  if (foldNameCase(name) === foldNameCase(NEVER_OPENED)) return { kind: 'closed' };
  // Code points, never code units, so no start splits a character.
  const chars = Array.from(name);
  for (let length = 1; length <= chars.length; length += 1) {
    const start = chars.slice(0, length).join('');
    if (NPMRC_HOLDERS.some((holder) => foldNameCase(holder).startsWith(foldNameCase(start))))
      continue;
    if (length === 1 && isSetChar(start)) return { kind: 'initial', char: start };
    return isPrefixText(start) ? { kind: 'prefix', prefix: start } : { kind: 'literal' };
  }
  return { kind: 'literal' };
}

interface Access {
  readonly reads: string[];
  readonly secretFiles: string[];
  /** Dirs whose listing opens, and whose contents don't. */
  readonly listed: string[];
  readonly patterns: ReadPattern[];
  /** What every version below a base that opens by pattern keeps closed, a later version among them. */
  readonly secretPatterns: SecretPattern[];
}

const NO_ACCESS = (): Access => ({
  reads: [],
  secretFiles: [],
  listed: [],
  patterns: [],
  secretPatterns: [],
});

/** One version entry of a tool dir: how it is written, where it leads, and whether it is a link. */
interface Version {
  readonly written: string;
  readonly link: boolean;
}

/** Where a manager keeps its versions: `<base>/<tool>/<version>`, or `<base>/<version>` with no tool level. */
interface VersionsAt {
  readonly base: string;
  readonly toolLevels: 0 | 1;
  /** True when every entry beside the versions opens as itself by one pattern (mise's aliases and backend record). */
  readonly besideByPattern: boolean;
}

/** Whether `path` lies exactly `depth` names below `base`. */
function lies(path: string, base: string, depth: number): boolean {
  return (
    !pathsEqual(path, base) &&
    isEqualOrUnder(path, base) &&
    path.slice(base.length + 1).split('/').length === depth
  );
}

/**
 * Every entry of each version except `etc`, once per real version. A version whose real path sits at
 * the version level under the base opens by pattern (`<base>/*\/*\/[S]**` and one `<start>**` per
 * longer start, as `nameGrant` names them), so a version installed later opens the same way, with its
 * `etc` and `lib` closed. Its `lib` opens as itself. The base opens by its written path and, when that
 * differs and lies inside a granted read, by its real path. Any other version (one linked elsewhere,
 * such as rust into `~/.cargo/bin`) opens entry by entry, by its real path when that stays inside a
 * granted read. An alias link (mise's `26` and `latest` beside `26.13.0`) opens as one entry, its own
 * path, which the kernel checks before it follows the link; its contents are not spelled through it,
 * since the kernel matches the real path and a grant or deny written through the link would match
 * nothing. A version reached through a linked ancestor, whose own path is no link, opens by that
 * spelling too. A version whose real path lies outside every grant opens by one written spelling,
 * which the kernel then judges by the real path and refuses. Each real version's global and builtin
 * npmrc are denied, by the real path and by any written spelling its contents open by, whether or not
 * they exist yet (a version linked into a Homebrew keg keeps its `etc` there).
 */
function versionsAccess(at: VersionsAt, granted: readonly string[], untrusted: Untrusted): Access {
  const access = NO_ACCESS();
  const baseReal = realOrNull(at.base);
  if (baseReal === null || untrusted(at.base)) return access;
  const bases = [
    at.base,
    ...(baseReal !== at.base && granted.some((path) => isEqualOrUnder(baseReal, path))
      ? [baseReal]
      : []),
  ];
  const depth = at.toolLevels + 1;
  const toolDirs =
    at.toolLevels === 0
      ? [at.base]
      : listOrEmpty(at.base)
          .filter((tool) => isDirectoryEntry(at.base, tool))
          .map((tool) => join(at.base, tool.name));
  const byReal = new Map<string, Version[]>();
  for (const toolDir of toolDirs) {
    if (untrusted(toolDir)) continue;
    for (const version of listOrEmpty(toolDir)) {
      if (!isDirectoryEntry(toolDir, version)) continue;
      const written = join(toolDir, version.name);
      const real = realOrNull(written);
      if (real === null || untrusted(written)) continue;
      byReal.set(real, [...(byReal.get(real) ?? []), { written, link: isLink(written) }]);
    }
  }
  const initials = new Set<string>();
  const starts = new Set<string>();
  for (const [real, members] of byReal) {
    const byPattern = bases.some((base) => lies(real, base, depth));
    const realGranted = granted.some((path) => isEqualOrUnder(real, path));
    const prefixes = realGranted
      ? [
          real,
          ...members
            .filter((member) => !member.link && member.written !== real)
            .map((member) => member.written),
        ]
      : [(members.find((member) => !member.link) ?? members[0])?.written ?? real];
    if (realGranted && !at.besideByPattern)
      access.reads.push(...members.filter((member) => member.link).map((member) => member.written));
    for (const entry of listOrEmpty(real)) {
      const grant = nameGrant(entry.name);
      if (grant.kind === 'closed') continue;
      if (!byPattern || grant.kind === 'literal')
        access.reads.push(...prefixes.map((prefix) => join(prefix, entry.name)));
      else if (grant.kind === 'initial') initials.add(grant.char);
      else starts.add(grant.prefix);
    }
    access.secretFiles.push(...[...new Set([real, ...prefixes])].flatMap(npmrcsOf));
  }
  for (const base of bases) {
    if (initials.size > 0)
      access.patterns.push({
        base,
        depth,
        final: 'set',
        chars: [...initials].sort().join(''),
        deep: true,
      });
    for (const prefix of [...starts].sort())
      access.patterns.push({ base, depth, final: 'prefix', prefix });
    if (at.besideByPattern) access.patterns.push({ base, depth: at.toolLevels, final: 'any' });
    // The kernel keeps a later version's `etc` and `lib` closed, since no pattern matches them; the
    // file tools and Codex, which open by path, are told by these.
    if (initials.size > 0 || starts.size > 0 || at.besideByPattern)
      access.secretPatterns.push(...VERSION_SECRETS.map((names) => ({ base, depth, names })));
  }
  return access;
}

/**
 * What one manager's layout opens: its fixed paths, each tool's files, and its versions by
 * `versionsAccess`. A manager that lists its installs gets the listing of that dir, by its written
 * path and by its real path inside a granted read. Listing goes two levels down by the manager's own
 * layout; nothing else is walked, and what isn't listed stays closed.
 */
function layoutAccess(
  layout: Layout,
  root: string,
  granted: readonly string[],
  untrusted: Untrusted,
): Access {
  const access = NO_ACCESS();
  for (const parts of layout.open) {
    const path = join(root, ...parts);
    if (realOrNull(path) !== null && !untrusted(path)) access.reads.push(...bothSpellings(path));
  }
  if (layout.installs === null) return access;
  const installs = join(root, ...layout.installs);
  const installsReal = realOrNull(installs);
  if (layout.listsInstalls && installsReal !== null && !untrusted(installs)) {
    access.listed.push(installs);
    if (installsReal !== installs && granted.some((path) => isEqualOrUnder(installsReal, path)))
      access.listed.push(installsReal);
  }
  const versions = versionsAccess(
    { base: installs, toolLevels: 1, besideByPattern: layout.listsInstalls },
    granted,
    untrusted,
  );
  return {
    ...versions,
    reads: [...access.reads, ...versions.reads],
    listed: access.listed,
  };
}

/** A PATH entry's own files and dirs, by name. */
interface PathEntryNames {
  readonly entry: string;
  readonly files: readonly string[];
  readonly dirs: readonly string[];
}

/**
 * A PATH entry under home never opens whole: anything below it could hide a node install and its
 * npmrc. Its own files open, once the deny list is known (`pathEntryFileAccess`), and so do pnpm's own
 * installs by layout, never their `etc`: its node installs (`nodejs/<version>`) and its self-updates
 * (`.tools/<package>/<version>`). Its other subdirectories, pnpm's global packages among them, stay
 * closed, and an entry that can't be listed opens nothing.
 */
function pathEntryAccess(
  entry: string,
  granted: readonly string[],
  untrusted: Untrusted,
): Access & { readonly names: PathEntryNames } {
  const entries = listOrEmpty(entry);
  const isDir = (item: Dirent): boolean => isDirectoryEntry(entry, item);
  const names: PathEntryNames = {
    entry,
    files: entries.filter((item) => !isDir(item)).map((item) => item.name),
    dirs: entries.filter(isDir).map((item) => item.name),
  };
  const grantedHere = [...granted, entry];
  const nested = [
    versionsAccess(
      { base: join(entry, 'nodejs'), toolLevels: 0, besideByPattern: false },
      grantedHere,
      untrusted,
    ),
    versionsAccess(
      { base: join(entry, '.tools'), toolLevels: 1, besideByPattern: false },
      grantedHere,
      untrusted,
    ),
  ];
  return {
    reads: nested.flatMap((opened) => opened.reads),
    secretFiles: nested.flatMap((opened) => opened.secretFiles),
    listed: [],
    patterns: nested.flatMap((opened) => opened.patterns),
    secretPatterns: nested.flatMap((opened) => opened.secretPatterns),
    names,
  };
}

/**
 * A PATH entry's files: those starting with one character of a set open by one pattern
 * (`<entry>/[S]*`), matched exactly, so it opens no dir's contents. The set leaves out the first
 * character, in both cases, of every dir in the entry and of every name that is closed (a secret,
 * one that holds a secret, or one the profile can't hold); a later file that starts with a set
 * character opens too, and a later dir that does lists. The rest open as themselves, and every file
 * does when the set would cover fewer than two.
 */
function pathEntryFileAccess(
  names: PathEntryNames,
  closed: (path: string) => boolean,
): { reads: string[]; patterns: ReadPattern[] } {
  const blocked = new Set<string>();
  const block = (name: string): void => {
    const first = name.charAt(0);
    blocked.add(first.toLowerCase());
    blocked.add(first.toUpperCase());
  };
  names.dirs.forEach(block);
  const open: string[] = [];
  for (const name of names.files)
    if (closed(join(names.entry, name))) block(name);
    else open.push(name);
  const chars = [
    ...new Set(open.map((name) => name[0] ?? '').filter((c) => isSetChar(c) && !blocked.has(c))),
  ].sort();
  const covered = (name: string): boolean => chars.includes(name[0] ?? '');
  if (!isSandboxPath(names.entry) || open.filter(covered).length < 2)
    return { reads: open.map((name) => join(names.entry, name)), patterns: [] };
  return {
    reads: open.filter((name) => !covered(name)).map((name) => join(names.entry, name)),
    patterns: [{ base: names.entry, depth: 0, final: 'set', chars: chars.join(''), deep: false }],
  };
}

/**
 * The npmrc files of each node on the lane's PATH, under both the prefix PATH names and the real
 * prefix its binary lives in. Resolved directly, with no walk.
 */
function pathNodeNpmrcs(path: readonly string[]): string[] {
  return path.flatMap((entry) => {
    const real = realOrNull(join(entry, 'node'));
    return real === null ? [] : [dirname(entry), dirname(dirname(real))].flatMap(npmrcsOf);
  });
}

/** Each install prefix's npmrc files, and those of each direct child that holds `bin/node`. */
function systemNpmrcs(prefixes: readonly string[]): string[] {
  return prefixes.flatMap((prefix) => {
    const children = listOrEmpty(prefix)
      .filter((entry) => isDirectoryEntry(prefix, entry))
      .map((entry) => join(prefix, entry.name))
      .filter((child) => realOrNull(join(child, 'bin', 'node')) !== null);
    return [prefix, ...children].flatMap((dir) => bothSpellings(dir).flatMap(npmrcsOf));
  });
}

/** `candidate`, or a refusal when the sandbox profile can't hold its name. */
function expressible(candidate: string): string {
  if (!isSandboxPath(candidate))
    throw new SandboxProfileError(
      'toolchainReads',
      `a toolchain file that can hold a registry token has a name the sandbox profile can't hold: ${candidate}; rename or remove it`,
    );
  return candidate;
}

/**
 * The deny entries for one secret file. A missing file is denied, since it may appear later; a
 * regular file is denied; a link is denied by its path and, when it leads to a regular file, by that
 * file's real path too. A directory or other node there holds no token and is left out, so no probed
 * path can refuse a session by being a directory. A name the profile can't hold refuses the session:
 * the candidates come only from install prefixes, version-manager trees and the builder's own config
 * locations, which lanes can't write.
 */
function deniedSpellings(path: string): string[] {
  let isFile: boolean;
  let isLink: boolean;
  try {
    const stat = lstatSync(path);
    isFile = stat.isFile();
    isLink = stat.isSymbolicLink();
  } catch {
    return [expressible(path)];
  }
  if (isFile) return [expressible(path)];
  if (!isLink) return [];
  const real = realOrNull(path);
  if (real === null) return [expressible(path)];
  let leadsToFile: boolean;
  try {
    leadsToFile = statSync(real).isFile();
  } catch {
    throw new SandboxProfileError(
      'toolchainReads',
      `a toolchain file that can hold a registry token can't be checked: ${path}`,
    );
  }
  return leadsToFile ? [expressible(path), expressible(real)] : [expressible(path)];
}

export interface ToolchainAccess {
  /** What a lane may read of the toolchains, read-only. */
  readonly reads: string[];
  /**
   * Read patterns: the listing of mise's `installs` dir and its tool dirs (`listingGrant`,
   * `childListingGrant`), and the read patterns (`read-patterns.ts`) that open each version's entries
   * but `etc` and `lib`, mise's entries beside its versions, and a PATH entry's files. None reaches a
   * secret file: a version's `etc` and `lib` and their npmrcs match none of them, whatever their case.
   */
  readonly patterns: string[];
  /** Files that can hold a registry token or a key, under those reads or the install prefixes. */
  readonly secretFiles: string[];
  /**
   * Secret patterns (`secretPatternEntry`): each base whose versions open by read pattern, with its
   * versions' `etc` and npm's builtin npmrc, so a version installed after the profile was built stays
   * closed to what opens by path (the file tools and Codex). Never in srt's settings.
   */
  readonly secretPatterns: string[];
}

export interface ToolchainOptions {
  /** Dirs a lane can write (every project's checkout, the lane temp root): PATH entries in them are dropped. */
  readonly untrustedRoots?: readonly string[];
  /** The install prefixes probed for node; tests pass their own. */
  readonly systemPrefixes?: readonly string[];
}

/**
 * What a lane may read of its toolchains, and the files in reach that it may not. Reads: mise's state
 * and cache dirs (never its config dir: the lane gets its own global config), `~/.cargo/bin`, each
 * version manager's installs by its own layout (mise's `installs/<tool>/<version>`, nvm's
 * `versions/node/<version>`, volta's `tools/image/<tool>/<version>`, every entry of each version except
 * `etc`, with the files its shims read), rustup's home whole, and the own files of each PATH entry under
 * home. A home is used only when it lies under home and is neither broad nor protected; a PATH entry in
 * a lane-writable dir is dropped first, so no lane can change another's profile. Patterns: mise's
 * `installs` dir and its tool dirs, by name only (it lists them on every command), and the read
 * patterns that open versions and PATH-entry files in a few entries; one that would reach a secret
 * file refuses the session. Secret files: each
 * version's npmrcs, the npmrcs of each node on PATH and of the install prefixes, cargo's credentials and
 * config, and mise's age keys. No read equals or lies under a secret file, and none lies under another
 * read.
 */
export function toolchainAccess(
  home: string,
  env: Readonly<Record<string, string>>,
  protectedReads: readonly string[],
  options: ToolchainOptions = {},
): ToolchainAccess {
  const broad = BROAD_UNDER_HOME.map((parts) => join(home, ...parts));
  const usable = (dir: string): boolean =>
    safeUnderHome(dir, home, protectedReads) && !broad.some((path) => pathsEqual(path, dir));
  const roots = (options.untrustedRoots ?? []).flatMap((root) => [root, realOrNearest(root)]);
  const untrusted: Untrusted = (path) =>
    [path, realOrNearest(path)].some((spelling) =>
      roots.some((root) => isEqualOrUnder(spelling, root)),
    );
  const mise = miseDirs(home, env);
  // mise's config dir and global config file stay closed whatever a variable names.
  const miseConfig = [mise.config, mise.globalConfigFile].flatMap((path) => [
    path,
    realOrNearest(path),
  ]);
  const touchesMiseConfig = (path: string): boolean =>
    miseConfig.some((config) => isEqualOrUnder(path, config) || isEqualOrUnder(config, path));
  const fixed = [mise.state, ...mise.cache, join(home, '.cargo', 'bin')].filter(usable);
  const managers = LAYOUTS.flatMap((layout) => {
    const root = layout.home(home, env);
    return usable(root) && realOrNull(root) !== null && !untrusted(root) ? [{ layout, root }] : [];
  });
  const managerRoots = managers.map((manager) => manager.root);
  const granted = [...fixed, ...managerRoots];
  const reads: string[] = [...fixed];
  const secretFiles: string[] = [];
  const listed: string[] = [];
  const patterns: ReadPattern[] = [];
  const secretPatterns: SecretPattern[] = [];
  const entryNames: PathEntryNames[] = [];
  for (const { layout, root } of managers) {
    const opened = layoutAccess(layout, root, granted, untrusted);
    reads.push(...opened.reads);
    secretFiles.push(...opened.secretFiles);
    listed.push(...opened.listed);
    patterns.push(...opened.patterns);
    secretPatterns.push(...opened.secretPatterns);
  }
  const path = (env['PATH'] ?? '')
    .split(delimiter)
    .filter((entry) => entry !== '' && isAbsolute(entry))
    .map((entry) => resolve(entry))
    .filter((entry) => !untrusted(entry));
  for (const entry of path) {
    if (!usable(entry) || managerRoots.some((root) => isEqualOrUnder(entry, root))) continue;
    const opened = pathEntryAccess(entry, granted, untrusted);
    reads.push(...opened.reads);
    secretFiles.push(...opened.secretFiles);
    patterns.push(...opened.patterns);
    secretPatterns.push(...opened.secretPatterns);
    entryNames.push(opened.names);
  }
  const cargoHomes = [join(home, '.cargo'), ...(env['CARGO_HOME'] ? [env['CARGO_HOME']] : [])];
  secretFiles.push(
    ...pathNodeNpmrcs(path),
    ...systemNpmrcs(options.systemPrefixes ?? SYSTEM_NODE_PREFIXES),
    ...cargoHomes.flatMap((dir) => CARGO_SECRETS.map((name) => join(dir, name))),
    ...miseKeyFiles(mise, env),
  );
  const denied = [...new Set(secretFiles.flatMap(deniedSpellings))].sort();
  // A dir with a name the profile can't hold refuses the session, naming it, in `listingGrant`.
  const listable = (dir: string): boolean =>
    safeUnderHome(dir, home, protectedReads) && !touchesMiseConfig(dir);
  const closed = (entry: string): boolean =>
    !safeUnderHome(entry, home, protectedReads) ||
    !isSandboxPath(entry) ||
    touchesMiseConfig(entry) ||
    denied.some((secret) => isEqualOrUnder(entry, secret) || isEqualOrUnder(secret, entry));
  for (const names of entryNames) {
    const files = pathEntryFileAccess(names, closed);
    reads.push(...files.reads);
    patterns.push(...files.patterns);
  }
  const kept = [
    ...new Set(
      reads.filter(
        (entry) =>
          safeUnderHome(entry, home, protectedReads) &&
          isSandboxPath(entry) &&
          !touchesMiseConfig(entry) &&
          !denied.some((secret) => isEqualOrUnder(entry, secret)),
      ),
    ),
  ];
  // A read under another read adds nothing the kernel enforces: a subpath grant opens all of it.
  const keptReads = kept.filter(
    (entry) => !kept.some((other) => !pathsEqual(other, entry) && isEqualOrUnder(entry, other)),
  );
  const keptPatterns = patterns.filter(
    (pattern) =>
      listable(pattern.base) &&
      isSandboxPath(pattern.base) &&
      !keptReads.some((read) => isEqualOrUnder(pattern.base, read)),
  );
  for (const pattern of keptPatterns) {
    const reached = denied.find((secret) =>
      bothSpellings(secret).some((spelling) => readPatternReaches(pattern, spelling)),
    );
    if (reached !== undefined)
      throw new SandboxProfileError(
        'toolchainReads',
        `a toolchain grant, ${readPatternEntry(pattern)}, would reach ${reached}, which can hold a registry token or a key`,
      );
  }
  return {
    patterns: [
      ...new Set([
        ...[...new Set(listed.filter(listable))].flatMap((dir) => [
          listingGrant(dir),
          childListingGrant(dir),
        ]),
        ...keptPatterns.map(readPatternEntry),
      ]),
    ],
    reads: keptReads,
    secretFiles: denied,
    secretPatterns: [
      ...new Set(
        secretPatterns
          .filter((pattern) => listable(pattern.base) && isSandboxPath(pattern.base))
          .map(secretPatternEntry),
      ),
    ],
  };
}
