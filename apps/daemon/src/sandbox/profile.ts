import { lstatSync, realpathSync } from 'node:fs';
import { posix } from 'node:path';
import { z } from 'zod';
import { ENV_NAME_DENIES, OpenReadsScope, withRealSpellings, type OpenReads } from './open-reads';
import { isEqualOrUnder, pathsEqual } from './protected-reads';
import { parseReadPattern, readPatternReaches } from './read-patterns';
import { realOrSelf } from './real-or-self';

/** Read-only system locations every toolchain needs, including the root links into `/private`. */
export const SYSTEM_READS = [
  '/usr',
  '/bin',
  '/sbin',
  '/System',
  '/Library',
  '/private/etc',
  '/private/var/db',
  '/private/var/run',
  '/private/var/select',
  '/dev',
  '/opt/homebrew',
  '/Applications/Xcode.app',
  '/tmp',
  '/var',
  '/etc',
] as const;

/**
 * An invalid profile. `field` names the profile field; the message says what is wrong for the
 * builder, naming the path, host or variable name at fault (never a variable's value).
 */
export class SandboxProfileError extends Error {
  override readonly name = 'SandboxProfileError';
  readonly field: string;

  constructor(field: string, problem: string) {
    super(problem);
    this.field = field;
  }
}

/** The value a validation issue is about, when it is text. */
const shown = (input: unknown): string => (typeof input === 'string' ? input : '');

// Claude Code drops the whole sandbox, without an error, on a value it can't parse, so a path
// carries no pattern characters and a domain is a plain host or a `*.` wildcard.
const sandboxPath = z
  .string()
  .refine(
    (path) =>
      path.startsWith('/') &&
      !path.startsWith('//') &&
      path === posix.normalize(path) &&
      (path === '/' || !path.endsWith('/')),
    {
      error: (issue) =>
        `a path can't be used in the sandbox profile: ${shown(issue.input)} (not a normalized absolute path)`,
      abort: true,
    },
  )
  .refine((path) => !/[*?[\]{}\\\n]/.test(path), {
    error: (issue) =>
      `a path can't be used in the sandbox profile: ${shown(issue.input)} (glob characters, \`\\\` or a newline)`,
  });

/**
 * The patterns that open a directory's listing and nothing in it. Seatbelt allows `ls D` for an
 * exact match of D, but srt renders a plain path as a subtree and only a pattern as an exact match.
 * So the dir is spelled with its last character as a one-character set (`/h/install[s]`), and its
 * children, each only as a name, as `/h/installs/*`. Claude Code and srt both take these (measured),
 * and a version dir that appears later stays closed, as it matches neither.
 */
const LISTING_SET = /^(.*)\[([^\n])\]$/s;
const LISTING_CHILDREN = /^(.*)\/\*$/s;

/** The dir a listing pattern opens, or null when `pattern` is not exactly what a grant below emits. */
export function listingDir(pattern: string): string | null {
  const set = LISTING_SET.exec(pattern);
  const dir = set === null ? LISTING_CHILDREN.exec(pattern)?.[1] : `${set[1] ?? ''}${set[2] ?? ''}`;
  if (dir === undefined || dir === '' || dir === '/' || !isSandboxPath(dir)) return null;
  return pattern === listingGrant(dir) || pattern === childListingGrant(dir) ? dir : null;
}

/** A dir to spell as a listing, or a refusal when the profile can't hold its name. */
function listedDir(dir: string): string {
  if (dir === '/' || !isSandboxPath(dir))
    throw new SandboxProfileError(
      'toolchainPatterns',
      `a toolchain dir can't be listed in the sandbox profile: ${dir} (not a plain absolute path below the root)`,
    );
  return dir;
}

/** The pattern that lets a command list `dir` itself, and read nothing in it. */
export function listingGrant(dir: string): string {
  const named = listedDir(dir);
  return `${named.slice(0, -1)}[${named.slice(-1)}]`;
}

/** The pattern that lets a command see each child of `dir` as a name, and read none of them. */
export function childListingGrant(dir: string): string {
  return `${listedDir(dir)}/*`;
}

/** A read entry: a plain path, one of the listing patterns, or a read pattern. */
const sandboxReadEntry = z.string().superRefine((entry, ctx) => {
  if (listingDir(entry) !== null || parseReadPattern(entry) !== null) return;
  const parsed = sandboxPath.safeParse(entry);
  if (parsed.success) return;
  for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: issue.message });
});

/** Refuses a read that is not a plain path: only `toolchainPatterns` may hold a pattern. */
function refusePatterns(reads: readonly string[]): void {
  reads.forEach((path, index) => {
    const parsed = sandboxPath.safeParse(path);
    if (!parsed.success)
      throw new SandboxProfileError(
        `filesystem.allowRead.${String(index)}`,
        parsed.error.issues[0]?.message ?? "the sandbox profile can't be built",
      );
  });
}
const sandboxDomain = z.string().regex(/^(\*\.)?[a-z0-9.-]+$/, {
  error: (issue) =>
    `a host can't be used in the sandbox profile: ${shown(issue.input)} (not a lower-case host or *. wildcard)`,
});
const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, {
  error: (issue) => `an env name can't be used in the sandbox profile: ${shown(issue.input)}`,
});

/** True for a value every path field of the profile accepts. */
export function isSandboxPath(value: string): boolean {
  return sandboxPath.safeParse(value).success;
}

/** True for a value `network.allowedDomains` accepts. */
export function isSandboxDomain(value: string): boolean {
  return sandboxDomain.safeParse(value).success;
}

/** A plain name in a secret pattern: no glob character. */
const SECRET_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * Whether `entry` spells a secret pattern (`secretPatternEntry`): a plain absolute base, then one or more
 * whole-segment `*`, then plain names (`/h/.local/share/mise/installs/node/<*>/etc`).
 */
function isSecretPatternSpelling(entry: string): boolean {
  const segments = entry.split('/');
  const first = segments.indexOf('*');
  if (first < 2 || segments[0] !== '') return false;
  let at = first;
  while (segments[at] === '*') at += 1;
  const base = segments.slice(0, first).join('/');
  const names = segments.slice(at);
  return (
    sandboxPath.safeParse(base).success &&
    names.length > 0 &&
    names.every((name) => SECRET_NAME.test(name) && name !== '.' && name !== '..')
  );
}

function isNameDeny(entry: string): boolean {
  return ENV_NAME_DENIES.some((deny) => deny === entry);
}

/**
 * A `denyRead` entry: a plain path, or, in an open chat's profile only, one of `ENV_NAME_DENIES` or a
 * toolchain secret pattern. No other glob: Claude Code drops the whole sandbox on a value it can't parse, so
 * only the spellings proven on the pinned binary pass.
 */
const denyReadEntry = z.string().superRefine((entry, ctx) => {
  if (isNameDeny(entry) || isSecretPatternSpelling(entry)) return;
  const parsed = sandboxPath.safeParse(entry);
  if (parsed.success) return;
  for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: issue.message });
});

/** The settings Claude Code's sandbox takes, with the SDK's field names. */
const LaneSandboxSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  failIfUnavailable: z.boolean(),
  allowUnsandboxedCommands: z.boolean(),
  allowAppleEvents: z.boolean(),
  autoAllowBashIfSandboxed: z.boolean(),
  filesystem: z.strictObject({
    denyRead: z.array(denyReadEntry),
    allowRead: z.array(sandboxReadEntry),
    allowWrite: z.array(sandboxPath),
    denyWrite: z.array(sandboxPath),
    /** srt's alone (`patches/`): Claude Code's sandbox has no such field, and no lane sets it. */
    allowWriteWithinDeny: z.array(sandboxPath).optional(),
  }),
  network: z.strictObject({
    allowedDomains: z.array(sandboxDomain),
    allowLocalBinding: z.boolean().optional(),
    allowMachLookup: z.array(z.string().min(1)),
    allowUnixSockets: z.array(sandboxPath),
  }),
  credentials: z.strictObject({
    envVars: z.array(z.strictObject({ name: envName, mode: z.literal('deny') })),
  }),
});
export type LaneSandboxSettings = z.infer<typeof LaneSandboxSettingsSchema>;

export interface LaneProfileInput {
  /**
   * Claude Code may run a command outside the sandbox when the model asks (`dangerouslyDisableSandbox`).
   * Only an attended chat's session sets it, and its PreToolUse hook and the builder's yes decide each call.
   */
  allowUnsandboxedCommands?: boolean;
  checkout: string;
  tmpDir: string;
  home: string;
  protectedReads: readonly string[];
  /** The checkout's `.env*` files but templates, and the real paths of its `.env*` links. */
  secretFiles: readonly string[];
  /** Toolchain files that can hold a registry token or a key, from `toolchainAccess`. */
  toolchainSecrets: readonly string[];
  toolchainReads: readonly string[];
  /**
   * Toolchain dirs a command may list but not read in, as `listingGrant` and `childListingGrant` spell
   * them, and toolchain read patterns (`read-patterns.ts`). One that reaches a denied path is refused.
   */
  toolchainPatterns: readonly string[];
  allowedDomains: readonly string[];
  readList: readonly string[];
  /** Extra read-only paths, such as a linked worktree's git dirs. */
  extraReads: readonly string[];
  /** Extra writable paths, such as a linked worktree's git dirs. */
  extraWrites: readonly string[];
  /** Exact paths no command may write, even where Claude Code opens their directory for writing. */
  denyWrites: readonly string[];
  /**
   * Exact files reopened for writing inside a `denyWrites` entry, and nothing under them: each
   * must lie strictly under one. srt's alone (`patches/`), so only a profile srt runs sets it.
   */
  writeAllowsWithinDeny?: readonly string[];
  /**
   * Every root 10db keeps sandboxes' temp dirs and files in. Closed to reads but for this sandbox's
   * own temp dir and `ownFiles`, so no read list or toolchain opens another's; a profile whose
   * checkout or extra write holds one is refused.
   */
  sandboxRoots: readonly string[];
  /** This sandbox's own files in a sandbox root that its commands read, such as its env file. */
  ownFiles: readonly string[];
  /**
   * The builder's skill and plugin folders a session's setup opens read-only, each judged by
   * `setupReadRefusal` and collapsed. They open past the protected reads, never past a secret file, a
   * toolchain secret or a sandbox root, and never for writing; a deny inside one still wins in srt.
   */
  setupReads: readonly string[];
  /**
   * The `.env*` files and folders, `.git` folders and link targets found inside the setup reads.
   * Denied as `secretFiles` are, but a folder among them is never refused for lying inside a system or
   * toolchain location: it sits inside a setup folder that only this setup opens, and holds nothing a
   * lane command needs.
   */
  setupSecrets: readonly string[];
  loopback: boolean;
  /**
   * Docker engine sockets the profile lets commands connect to, from `dockerAccess`; none unless the
   * project's Docker switch is on. Codex's lane profile takes them as `unix_sockets` too.
   */
  dockerSockets?: readonly string[];
  deniedEnvNames: readonly string[];
  /** Mach services the profile opens beyond FSEvents; none for a lane's own commands. */
  machLookups?: readonly string[];
  /**
   * The folder of a 10db program the profile runs (the review door's): readable and writable past
   * a protected read that is or holds it, never past a secret file or a sandbox root, and the one
   * place besides the temp dir where a Unix socket may be bound. No lane or project run has one.
   */
  ownDir?: string;
  /**
   * An attended chat's read set (`openReadsFor`). Without it the profile is today's closed base. With it:
   * - `machine`: no `/` deny, so a command reads the Mac but what is denied (the name globs, every secret
   *   file, the credential stores, the closed regions, the protected reads and sandbox roots, every toolchain
   *   secret). `allowRead` keeps only what reopens a deny, plus the templates, so no plain allow ever sits
   *   over a sibling's `.env`.
   * - `projects`: `/` stays denied; each registered project opens, its secret files denied by path.
   */
  openReads?: OpenReads;
  /** The toolchain's secret patterns (`ToolchainAccess.secretPatterns`), denied as globs by a `machine` profile. */
  secretPatterns?: readonly string[];
}

/** A path and, when it differs and exists, its real path, so a link and its target compare alike. */
function spellings(path: string): string[] {
  try {
    const real = realpathSync(path);
    return real === path ? [path] : [path, real];
  } catch {
    return [path];
  }
}

/** A directory itself, not a link to one: a `.env*` link is listed beside the real path it leads to. */
function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A setup secret that holds what every lane command needs would leave a lane whose commands fail with
 * no reason given, so the session is refused, naming it.
 */
function refuseSetupSecretsOverNeeds(secrets: readonly string[], needed: readonly string[]): void {
  const neededSpellings = [...SYSTEM_READS, ...needed.flatMap(spellings)];
  for (const secret of secrets) {
    const held = neededSpellings.find((path) => isEqualOrUnder(path, secret));
    if (held !== undefined)
      throw new SandboxProfileError(
        'setupSecrets',
        `a .env* or .git entry in an opened setup folder leads to ${secret}, which holds ${held} that every lane command needs; remove the link or point it at a file`,
      );
  }
}

/**
 * A `.env*` link to a directory denies the directory. Denying one that holds what lane commands
 * read, or one inside a toolchain or system location, would leave a lane whose commands fail with no
 * reason given, so the session is refused, naming the link's target. The checkout, the toolchains and
 * the lane's own paths compare by both their spelling and their real path. The system reads compare as
 * written: `/tmp`, `/var` and `/etc` reopen only their links, not what lies under `/private`.
 */
function refuseSecretsOverNeeds(
  secrets: readonly string[],
  needed: readonly string[],
  toolchains: readonly string[],
): void {
  const neededSpellings = [...SYSTEM_READS, ...needed.flatMap(spellings)];
  const rootSpellings = [...SYSTEM_READS, ...toolchains.flatMap(spellings)];
  for (const secret of secrets) {
    const held = neededSpellings.find((path) => isEqualOrUnder(path, secret));
    if (held !== undefined)
      throw new SandboxProfileError(
        'secretFiles',
        `a .env* link in the checkout leads to ${secret}, which holds ${held} that every lane command needs; remove the link or point it at a file`,
      );
    if (!isDirectory(secret)) continue;
    const inside = rootSpellings.find((root) => isEqualOrUnder(secret, root));
    if (inside !== undefined)
      throw new SandboxProfileError(
        'secretFiles',
        `a .env* link in the checkout leads to ${secret}, a directory inside ${inside} that lane commands read; remove the link or point it at a file`,
      );
  }
}

/**
 * A writable path at or over a sandbox root would let the lane write every other sandbox's temp dirs
 * and files there, and would hold the deny that closes them, so the session is refused, naming both.
 */
function refuseWritesOverSandboxRoots(
  writable: readonly string[],
  sandboxRoots: readonly string[],
): void {
  for (const path of writable.flatMap(spellings)) {
    const held = sandboxRoots.flatMap(spellings).find((root) => isEqualOrUnder(root, path));
    if (held !== undefined)
      throw new SandboxProfileError(
        'sandboxRoots',
        `${path} holds ${held}, where 10db keeps every sandbox's temp dirs and files; a lane may never write there, so register a project that doesn't hold it`,
      );
  }
}

/**
 * A toolchain secret that holds what lane commands read would leave a lane that fails with no reason
 * given. `toolchainAccess` already keeps such paths out of the toolchain reads, so this can only meet
 * the checkout, the temp dir or an extra read, and refuses the session naming both.
 */
function refuseToolchainSecretsOverNeeds(
  secrets: readonly string[],
  needed: readonly string[],
): void {
  const neededSpellings = needed.flatMap(spellings);
  for (const secret of secrets) {
    const held = neededSpellings.find((path) => isEqualOrUnder(path, secret));
    if (held !== undefined)
      throw new SandboxProfileError(
        'toolchainSecrets',
        `a toolchain file that can hold a registry token, ${secret}, holds ${held} that every lane command needs; move it`,
      );
  }
}

/**
 * srt re-emits a literal deny after the allows only when it lies under a plain grant, so a read
 * pattern that reaches a denied path, or anything under one, would open it: the session is refused,
 * naming both. Paths compare as the file system folds case, by written and real spelling.
 */
function refuseReadPatternsOverDenied(
  patterns: readonly string[],
  denied: readonly string[],
): void {
  const deniedSpellings = denied.flatMap(spellings);
  for (const entry of patterns) {
    // A listing is kept or dropped by its dir alone.
    if (listingDir(entry) !== null) continue;
    const pattern = parseReadPattern(entry);
    if (pattern === null) continue;
    const reached = deniedSpellings.find((path) => readPatternReaches(pattern, path));
    if (reached !== undefined)
      throw new SandboxProfileError(
        'toolchainPatterns',
        `a toolchain grant, ${entry}, would reach ${reached}, which the sandbox keeps closed`,
      );
  }
}

/** Whether a readable path is, or holds, a sandbox root. */
function holdsSandboxRoot(path: string, sandboxRoots: readonly string[]): boolean {
  return sandboxRoots.some((root) => isEqualOrUnder(root, path));
}

/**
 * The read-list entries that are, or hold, a sandbox root. Such an entry opens none of the root and is
 * left out of a profile, as is any built-in read that holds one: srt applies a deny that lies inside a
 * directory it opens after every grant, so the sandbox's own files there would close.
 */
export function readListOverSandboxRoots(
  readList: readonly string[],
  sandboxRoots: readonly string[],
): string[] {
  return readList.filter((path) => holdsSandboxRoot(path, sandboxRoots));
}

/**
 * The spellings a grant opens. Seatbelt matches real paths, and both sandbox runtimes keep a grant
 * that is itself a link as written, so on macOS a granted link (`/tmp`, a mise alias) opens only the
 * link, never what lies under its target. A path under a linked ancestor opens by its real path too.
 * Elsewhere a granted link may bind its target (bwrap follows it), so it reaches the target as well.
 */
function grantSpellings(path: string): string[] {
  return process.platform === 'darwin' && isLink(path) ? [path] : spellings(path);
}

/** Whether `path` is itself a symbolic link. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The toolchain secrets some grant reaches: one that is, or lies under, an opened path, or that is a
 * listed dir or a child of one, by its written or real spelling. The rest lie outside every grant,
 * where the `/` deny already closes them, so listing them adds nothing the kernel enforces. Claude
 * Code's file tools keep the whole list in their own deny rules.
 */
function toolchainSecretsInReach(
  secrets: readonly string[],
  grants: { readonly opened: readonly string[]; readonly listed: readonly string[] },
): string[] {
  const opened = grants.opened.flatMap(grantSpellings);
  const listed = grants.listed.flatMap(grantSpellings);
  return secrets.filter((secret) =>
    [secret, realOrSelf(secret)].some(
      (spelling) =>
        opened.some((path) => isEqualOrUnder(spelling, path)) ||
        listed.some((dir) => pathsEqual(spelling, dir) || pathsEqual(posix.dirname(spelling), dir)),
    ),
  );
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * Whether srt's deny of `path` lands on `real`: the two are one spelling, or differ only by macOS's
 * `/private` prefix, which srt resolves. srt writes a deny through any other linked ancestor as given,
 * and Seatbelt matches real paths, so such an entry closes nothing and can't stand for what lies under it.
 */
function writtenAsSrtResolves(path: string, real: string): boolean {
  return pathsEqual(path, real) || pathsEqual(posix.join('/private', path), real);
}

/**
 * `denyWrite` with each entry dropped that lies under another's real path, since srt denies a subpath
 * and the covering entry already closes it. An entry stays when either is a link or doesn't resolve,
 * when the covering entry is written through a link srt leaves unresolved, or when a writable path is
 * or lies under the covering entry, or the covering entry lies inside a writable root: Codex keys a
 * link by its own path and narrows a deny inside a writable root, so there the two entries can differ.
 * Two spellings of one tree (`/tmp/x`, `/private/tmp/x`) both stay: a string-keyed consumer may not
 * resolve the link. The covered entry is compared by its parent's real path and its own name, as Codex
 * keys it. A cover inside a writable root costs entries in a session on a main checkout with many
 * worktrees (each `<checkout>/.git/worktrees/<name>` stays listed); that is accepted over relying on
 * Codex's narrowing.
 */
function denyWritesOnce(denyWrites: readonly string[], writable: readonly string[]): string[] {
  const realWritable = writable.flatMap((path) => realOrNull(path) ?? []);
  const covering = denyWrites.flatMap((path) => {
    const real = isLink(path) ? null : realOrNull(path);
    return real === null ||
      !writtenAsSrtResolves(path, real) ||
      realWritable.some((root) => isEqualOrUnder(root, real) || isEqualOrUnder(real, root))
      ? []
      : [{ path, real }];
  });
  return denyWrites.filter((path) => {
    if (isLink(path) || realOrNull(path) === null) return true;
    const own = posix.join(realOrSelf(posix.dirname(path)), posix.basename(path));
    return !covering.some(
      (cover) =>
        cover.path !== path && isEqualOrUnder(own, cover.real) && !pathsEqual(own, cover.real),
    );
  });
}

/** The base a read entry opens: a listing's dir, a read pattern's base, or the path itself. */
function readBase(entry: string): string {
  return listingDir(entry) ?? parseReadPattern(entry)?.base ?? entry;
}

/**
 * The `denyRead` and `allowRead` of a profile. Closed: `/` and the denies, every read. Open, `projects`:
 * the same, with each project's reads opened (its secret files are among the denies). Open, `machine`: no
 * `/`, the name globs and the toolchain's secret patterns first, and only the reads that lie strictly inside
 * a deny (they reopen it) and the templates, as single files.
 */
function openFilesystem(input: {
  readonly openReads: OpenReads | undefined;
  readonly patterns: readonly string[];
  readonly projects: readonly string[];
  readonly denies: readonly string[];
  readonly toolchainSecrets: readonly string[];
  readonly reads: readonly string[];
}): { readonly denyRead: string[]; readonly allowRead: string[] } {
  const { openReads } = input;
  if (openReads === undefined)
    return {
      denyRead: ['/', ...input.denies, ...input.toolchainSecrets],
      allowRead: [...input.reads],
    };
  // Seatbelt matches real paths: a denied path that is a link, or lies under one, is denied by its target too.
  const denyPaths = withRealSpellings([
    ...input.denies,
    ...input.toolchainSecrets,
    ...openReads.closedRegions,
  ]);
  switch (openReads.scope) {
    case OpenReadsScope.Projects:
      return {
        denyRead: ['/', ...denyPaths],
        allowRead: [...input.reads, ...input.projects],
      };
    case OpenReadsScope.Machine: {
      const reopens = (entry: string): boolean =>
        spellings(readBase(entry)).some((path) =>
          denyPaths.some((deny) => isEqualOrUnder(path, deny) && !pathsEqual(path, deny)),
        );
      return {
        denyRead: [...ENV_NAME_DENIES, ...input.patterns, ...denyPaths],
        allowRead: [
          ...input.reads.filter(reopens),
          ...openReads.templates.filter((path) => isSandboxPath(path)),
        ],
      };
    }
  }
}

/** Builds the lane's sandbox settings from one input and validates them before they reach Claude Code. */
export function buildLaneProfile(input: LaneProfileInput): LaneSandboxSettings {
  let checkout: string;
  try {
    checkout = realpathSync(input.checkout);
  } catch {
    throw new SandboxProfileError('checkout', "the checkout can't be read");
  }
  const laneReads = [input.tmpDir, checkout, ...input.toolchainReads, ...input.extraReads];
  refuseSecretsOverNeeds(input.secretFiles, laneReads, input.toolchainReads);
  refuseSetupSecretsOverNeeds(input.setupSecrets, laneReads);
  refuseToolchainSecretsOverNeeds(input.toolchainSecrets, laneReads);
  refuseWritesOverSandboxRoots([checkout, ...input.extraWrites], input.sandboxRoots);
  const needed = [...SYSTEM_READS, ...laneReads];
  const { ownDir } = input;
  const inOwnDir = (path: string): boolean => ownDir !== undefined && isEqualOrUnder(path, ownDir);
  // A protected read that is the folder is left out. One that holds it stays, and srt's allow of
  // the folder, after the denies, reopens it; one inside it stays closed.
  const protectedReads = input.protectedReads.filter(
    (path) => ownDir === undefined || !pathsEqual(path, ownDir),
  );
  const overOwnDir =
    ownDir === undefined ? [] : protectedReads.filter((path) => isEqualOrUnder(ownDir, path));
  const { openReads } = input;
  // An open chat's own denies are never reopened by a grant: a secret file or a credential store.
  const openSecrets =
    openReads === undefined ? [] : [...openReads.secretFiles, ...openReads.credentialStores];
  const secrets = [
    ...input.secretFiles,
    ...input.setupSecrets,
    ...input.toolchainSecrets,
    ...openSecrets,
  ];
  const denied = [...protectedReads, ...secrets];
  const deniedInOwnDir = denied.filter((path) => !overOwnDir.includes(path));
  const own = [input.tmpDir, ...input.ownFiles];
  const inSandboxRoot = (path: string): boolean =>
    input.sandboxRoots.some((root) => isEqualOrUnder(path, root)) &&
    !own.some((mine) => isEqualOrUnder(path, mine));
  const isAllowed = (path: string): boolean =>
    !(inOwnDir(path) ? deniedInOwnDir : denied).some((root) => isEqualOrUnder(path, root)) &&
    !inSandboxRoot(path);
  // A built-in read is left out the same way (`/tmp` on Linux, where the roots lie under it).
  const readable = [...needed, ...input.readList]
    .filter(isAllowed)
    .filter((path) => !holdsSandboxRoot(path, input.sandboxRoots));
  // srt renders a deny that lies inside an allowed path after every allow, so a read holding a
  // protected read over the folder would close the folder again: the run is refused instead.
  for (const over of overOwnDir) {
    const holder = readable.find((path) => isEqualOrUnder(over, path));
    if (holder !== undefined)
      throw new SandboxProfileError(
        'ownDir',
        `${holder} holds ${over}, which holds ${ownDir ?? ''}: opening it would close the folder again`,
      );
  }
  const setupReads = input.setupReads.filter(
    (path) =>
      !secrets.some((secret) => isEqualOrUnder(path, secret)) &&
      !inSandboxRoot(path) &&
      !holdsSandboxRoot(path, input.sandboxRoots),
  );
  const writable = [input.tmpDir, ...input.extraWrites].filter(isAllowed);
  refusePatterns(readable);
  // A listing of a dir, or a read pattern over a base, that is or lies under a denied path opens
  // nothing the deny keeps shut.
  const listings = input.toolchainPatterns.filter((pattern) => {
    const dir = listingDir(pattern);
    if (dir !== null) return isAllowed(dir);
    const read = parseReadPattern(pattern);
    return read === null || isAllowed(read.base);
  });
  refuseReadPatternsOverDenied(listings, [...protectedReads, ...input.sandboxRoots, ...secrets]);
  const toolchainSecrets = toolchainSecretsInReach(input.toolchainSecrets, {
    opened: [...readable, ...setupReads, ...writable],
    listed: listings.flatMap((pattern) => listingDir(pattern) ?? []),
  });
  const denyWrite = denyWritesOnce([...new Set(input.denyWrites)], [checkout, ...writable]);
  const allowWriteWithinDeny = [...new Set(input.writeAllowsWithinDeny ?? [])];
  for (const path of allowWriteWithinDeny) {
    if (!denyWrite.some((deny) => isEqualOrUnder(path, deny) && !pathsEqual(path, deny)))
      throw new SandboxProfileError(
        'writeAllowsWithinDeny',
        `${path} lies under no path the profile closes to writes`,
      );
  }
  const filesystem = openFilesystem({
    openReads,
    patterns: input.secretPatterns ?? [],
    projects: (openReads?.projects ?? []).filter(
      (path) => isAllowed(path) && !holdsSandboxRoot(path, input.sandboxRoots),
    ),
    denies: [
      ...protectedReads,
      ...input.sandboxRoots,
      ...input.secretFiles,
      ...input.setupSecrets,
      ...openSecrets,
    ],
    // A machine profile lists every toolchain secret: with no `/` deny, none lies outside a grant.
    toolchainSecrets:
      openReads?.scope === OpenReadsScope.Machine ? input.toolchainSecrets : toolchainSecrets,
    reads: [...readable, ...listings, ...setupReads],
  });
  const candidate: LaneSandboxSettings = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: input.allowUnsandboxedCommands === true,
    allowAppleEvents: false,
    autoAllowBashIfSandboxed: false,
    filesystem: {
      denyRead: filesystem.denyRead,
      allowRead: filesystem.allowRead,
      allowWrite: writable,
      denyWrite,
      ...(allowWriteWithinDeny.length > 0 ? { allowWriteWithinDeny } : {}),
    },
    network: {
      allowedDomains: [...input.allowedDomains],
      ...(input.loopback ? { allowLocalBinding: true } : {}),
      allowMachLookup: ['com.apple.FSEvents', ...(input.machLookups ?? [])],
      allowUnixSockets: [
        input.tmpDir,
        ...(ownDir === undefined ? [] : [ownDir]),
        ...(input.dockerSockets ?? []),
      ],
    },
    credentials: {
      envVars: input.deniedEnvNames.map((name) => ({ name, mode: 'deny' as const })),
    },
  };
  const parsed = LaneSandboxSettingsSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SandboxProfileError(
      issue?.path.join('.') ?? 'profile',
      issue?.message ?? "the sandbox profile can't be built",
    );
  }
  return parsed.data;
}
