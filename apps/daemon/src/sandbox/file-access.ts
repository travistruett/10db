import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  foldPathCase,
  hasGitPart,
  isOverLongPath,
  OVER_LONG_PATH_REFUSAL,
  PathResolutionError,
  realPathOf,
  stringField,
  type FileAccessJudge,
  resolvedOrNull,
} from '../guard';
import { globPatternBases } from './glob-bases';
import { isOpenBaseSecretName, type OpenReads } from './open-reads';
import { isEqualOrUnder, pathsEqual } from './protected-reads';
import { secretPatternCloses } from './read-patterns';

export interface FileAccessContext {
  readonly checkout: string;
  readonly home: string;
  readonly protectedReads: readonly string[];
  /**
   * The secret files by real path, and everything under one that is a directory; unlike protected reads,
   * a search over their directory is not refused.
   */
  readonly secretFiles?: readonly string[];
  /**
   * Secret patterns (`secretPatternEntry`): the npmrc holders of every toolchain version below a base
   * that opens by read pattern, a version installed after the session started among them. Closed as
   * `secretFiles` are.
   */
  readonly secretPatterns?: readonly string[];
  /**
   * The checkout's secret files a Read may open once the builder allows it on a card, where a person
   * is in the session (a pass), as in Claude Code. Each is also in `secretFiles`, so a search over one
   * and every other tool stay refused. A Grep, Glob or LS of a folder outside the checkout that holds
   * one asks the builder on the same card, read list or not (`reachesSecretOnCard`).
   */
  readonly secretsOnCard?: readonly string[];
  readonly readList: readonly string[];
  /**
   * An attended chat's open read set (`openReadsFor`). Present, the context reads the Mac as the chat's
   * commands do, but for the secrets, credential stores and closed regions it names. Absent: a lane's closed
   * base.
   */
  readonly openReads?: OpenReads;
  /** The system documentation this context reads without asking: `SYSTEM_DOC_ROOTS` for a lane. */
  readonly systemDocRoots?: readonly string[];
  /**
   * The pictures pasted into the lane's task's thread, which the data directory holds: a file in it
   * is read, though the directory sits in a protected path. A search of it is not.
   */
  readonly filesDir?: string;
  /** Claude Code's config directory, where it keeps each session's tool results. */
  readonly configDir: string;
  /** The id Claude Code knows the session by; null until a start or resume names it. */
  readonly providerSessionId: string | null;
  /**
   * The roots of every sandbox's temp dirs and files, and this session's own temp dir. Everything
   * else in them is another session's or server's, or a file that holds a sandbox, so it is protected.
   */
  readonly sandboxTemp: { readonly roots: readonly string[]; readonly own: string };
  /**
   * Where the daemon makes every lane's copy. A path at or under it that is not in `checkout` is
   * never right (a lane builds paths from its own copy), so it is refused, not asked about.
   */
  readonly worktreeRoot?: string;
  /**
   * The folders a session's setup opened read-only (`LaneSession.setup.reads`), real paths each judged
   * by `setupReadRefusal`, which never opens one that holds a protected path.
   */
  readonly setupReads?: readonly string[];
}

/**
 * `contains-protected` is a directory-scoped read of a path that has a protected path under it.
 * `outside-copy` is a path in the worktrees folder that is not in the lane's own copy.
 */
export type ReadAccess =
  | 'inside'
  | 'allowed'
  | 'protected'
  | 'contains-protected'
  | 'outside-copy'
  | 'ask';

/** The refusal for a read of `path`, a path in the worktrees folder outside the lane's copy. */
export function outsideCopyRefusal(path: string, ctx: FileAccessContext): string {
  return `${path} is in the worktrees folder but outside this lane's copy. The copy is ${ctx.checkout}; build paths from it (or use relative paths), never from the worktrees folder.`;
}

/** Whether real path `real` is at or under the worktrees folder and not in the lane's own copy. */
export function isOutsideCopy(
  real: string,
  ctx: Pick<FileAccessContext, 'checkout' | 'worktreeRoot'>,
): boolean {
  const under = (root: string) => spellings(root).some((dir) => isEqualOrUnder(real, dir));
  return ctx.worktreeRoot !== undefined && under(ctx.worktreeRoot) && !under(ctx.checkout);
}

/** `git-internal` is any repository's git state: a path with a `.git` part, as written or on a real path, at any depth. */
/** `unresolvable` is a path that no single real path can be named for (a link loop, `..` past a missing part, a part that cannot be examined). */
/** `sandbox-temp` is under the sandbox temp root but outside this session's own temp dir. */
export type WriteAccess =
  | 'ok'
  | 'git-internal'
  | 'claude-protected'
  | 'sandbox-temp'
  | 'unresolvable';

const CLAUDE_PROTECTED_IN_CHECKOUT = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.mcp.json',
];
const CLAUDE_PROTECTED_DIRECTORIES = [
  '.claude/hooks',
  '.claude/skills',
  '.claude/agents',
  '.claude/commands',
  '.vscode',
  '.idea',
];
const CLAUDE_PROTECTED_IN_HOME = [
  '.zshrc',
  '.zprofile',
  '.bashrc',
  '.bash_profile',
  '.profile',
  '.gitconfig',
];

/** The checkout's Claude-protected paths under `checkout`: files by exact path, directories with their trees. */
export function claudeProtectedPaths(checkout: string): { files: string[]; directories: string[] } {
  return {
    files: CLAUDE_PROTECTED_IN_CHECKOUT.map((path) => join(checkout, path)),
    directories: CLAUDE_PROTECTED_DIRECTORIES.map((path) => join(checkout, path)),
  };
}

/**
 * What a project's notes folder keeps closed to a session: git state, whose hooks run with git, and what an
 * agent or an editor loads from a folder the builder opens. No commit or review shows the builder what was
 * written there, so each is closed whole, where a checkout protects some names in it.
 */
const CLOSED_IN_NOTES = ['.git', '.claude', '.codex', '.mcp.json', '.vscode', '.idea'];

/** The name a notes folder keeps closed that is a part of `path`, at any depth and as the file system folds it. */
export function closedNotesPart(path: string): string | null {
  const parts = path.split(sep).map(foldPathCase);
  return CLOSED_IN_NOTES.find((name) => parts.includes(name)) ?? null;
}

/** Those names at the top of `folder`, for its commands: a sandbox profile's plain paths reach no deeper. */
export function closedNotesPaths(folder: string): string[] {
  return CLOSED_IN_NOTES.map((name) => join(folder, name));
}

/** `path` with a leading `~` made `home`, as Claude Code's file tools read it. */
export function expandHome(path: string, home: string): string {
  if (path === '~') return home;
  return path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

function plainPath(path: string, ctx: FileAccessContext): string {
  return resolve(ctx.checkout, expandHome(path, ctx.home));
}

/**
 * The real path of a tool input's path. Only a missing tail is resolved without the file system;
 * anything else that stops the resolution (a part that cannot be examined, a part that is not a
 * directory, a `..` past a missing part, a link loop) throws a `PathResolutionError`.
 */
function strictRealPath(p: string): string {
  try {
    return realPathOf(p);
  } catch (error) {
    if (error instanceof PathResolutionError) throw error;
    throw new PathResolutionError(`${p} cannot be examined`, { cause: error });
  }
}

/**
 * A tool input's path as the tool reads it from `cwd`, the hook's working directory: a relative path
 * (not `~`, which is the home directory) is joined to it, not collapsed, since `..` after a link means
 * something. Claude Code carries a Bash call's `cd` into the next call, and Grep, Glob and LS resolve a
 * relative path from there, so after one the lane's copy is no longer the base. With no `cwd`, or one
 * that is not absolute, the path is left for the context's checkout to resolve. The guard's judge and
 * the permission broker both judge a read through `readAccess`, so they share this base.
 */
export function fromDirectory(path: string, cwd: string | undefined): string {
  if (cwd === undefined || !isAbsolute(cwd) || isAbsolute(path)) return path;
  if (path === '~' || path.startsWith('~/')) return path;
  return cwd.endsWith(sep) ? `${cwd}${path}` : `${cwd}${sep}${path}`;
}

/**
 * The real paths a tool input could name: the text read lexically, and as the kernel reads it.
 * Throws a `PathResolutionError` when either reading has no single real path.
 */
function candidates(path: string, ctx: FileAccessContext): string[] {
  const lexical = strictRealPath(plainPath(path, ctx));
  const raw = expandHome(path, ctx.home);
  const kernel = strictRealPath(isAbsolute(raw) ? raw : `${ctx.checkout}${sep}${raw}`);
  return pathsEqual(kernel, lexical) ? [lexical] : [lexical, kernel];
}

/** Both spellings of a root: as given and with its links resolved. */
function spellings(root: string): string[] {
  const real = resolvedOrNull(root);
  return real === null || real === root ? [root] : [root, real];
}

/** True only for a file inside the task's own pictures directory, on a real path. */
function isUnderOwnFiles(realPath: string, filesDir: string): boolean {
  return spellings(filesDir).some((dir) => realPath !== dir && isEqualOrUnder(realPath, dir));
}

/**
 * True only for a file under this session's own `tool-results` directory in Claude Code's config:
 * `<configDir>/projects/<slug>/<providerSessionId>/tool-results/<file>`.
 */
function isOwnToolResult(realPath: string, ctx: FileAccessContext): boolean {
  if (ctx.providerSessionId === null) return false;
  const sessionId = foldPathCase(ctx.providerSessionId);
  for (const config of spellings(ctx.configDir)) {
    const projects = foldPathCase(join(config, 'projects'));
    const folded = foldPathCase(realPath);
    if (!folded.startsWith(`${projects}/`)) continue;
    const parts = folded.slice(projects.length + 1).split('/');
    const [slug, id, tool, ...rest] = parts;
    if (slug && id === sessionId && tool === 'tool-results' && rest.some((p) => p !== '')) {
      return true;
    }
  }
  return false;
}

/** Whether every file `spelled` could name is one of the session's own saved tool results. */
export function namesOwnToolResult(spelled: string, ctx: FileAccessContext): boolean {
  return candidates(spelled, ctx).every((real) => isOwnToolResult(real, ctx));
}

/**
 * Claude Code's name for a working dir's project: every character but an ASCII letter or digit made
 * `-`. A name it would shorten and hash (over 200 characters) is not derived; such a session's task
 * output is asked about.
 */
const CLAUDE_SLUG_MAX = 200;
function claudeProjectSlug(dir: string): string | null {
  const slug = dir.replace(/[^a-zA-Z0-9]/g, '-');
  return slug.length > CLAUDE_SLUG_MAX ? null : slug;
}

/**
 * The session's own Claude Code task output directories, by exact derivation:
 * `<own temp dir>/claude-<this process's uid>/<slug of the checkout>/<providerSessionId>/tasks`, for
 * each spelling of the temp dir and the checkout. Only those: a lane can make a lookalike under its
 * own temp dir (another uid, another slug), but a lookalike holds only what the lane wrote itself.
 */
function ownTaskDirs(ctx: FileAccessContext): string[] {
  const uid = process.getuid?.();
  if (ctx.providerSessionId === null || uid === undefined) return [];
  const slugs = spellings(ctx.checkout)
    .map(claudeProjectSlug)
    .filter((slug): slug is string => slug !== null);
  return spellings(ctx.sandboxTemp.own).flatMap((own) =>
    slugs.map((slug) =>
      foldPathCase(join(own, `claude-${String(uid)}`, slug, ctx.providerSessionId ?? '', 'tasks')),
    ),
  );
}

/** True only for a file directly in this session's own task output directory. It need not exist yet. */
function isOwnTaskOutput(realPath: string, ctx: FileAccessContext): boolean {
  const folded = foldPathCase(realPath);
  return ownTaskDirs(ctx).some((dir) => {
    if (!folded.startsWith(`${dir}/`)) return false;
    const file = folded.slice(dir.length + 1);
    return file !== '' && !file.includes('/');
  });
}

/**
 * The system's own read-only documentation. System Integrity Protection keeps these directories
 * read-only and they hold no user data, so a lane reads them without a card. Only reads: nothing
 * here widens what a lane may write (a write is judged by `judgeWrite` and the guard). A lane opts
 * in through `FileAccessContext.systemDocRoots`; a Shape session does not, so it stays confined.
 *
 * A `*` segment stands for exactly one path segment (an SDK's name). The Command Line Tools' and the
 * Xcode app's SDK headers and man pages are read-only system files like the rest.
 */
const XCODE_MACOS_SDKS =
  '/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs';
export const SYSTEM_DOC_ROOTS: readonly string[] = [
  '/usr/share/man',
  '/usr/share/info',
  '/usr/share/doc',
  '/Library/Developer/CommandLineTools/SDKs/*/usr/include',
  '/Library/Developer/CommandLineTools/SDKs/*/usr/share/man',
  `${XCODE_MACOS_SDKS}/*/usr/include`,
  `${XCODE_MACOS_SDKS}/*/usr/share/man`,
];

/** True when real path `real` is at or under `root`, whose `*` segments each match one path segment. */
function isUnderDocRoot(real: string, root: string): boolean {
  const star = root.indexOf('/*');
  if (star === -1) return spellings(root).some((dir) => isEqualOrUnder(real, dir));
  const pattern = root.slice(star + 1).split('/');
  return spellings(root.slice(0, star)).some((fixed) => {
    const base = foldPathCase(fixed);
    const folded = foldPathCase(real);
    if (!folded.startsWith(`${base}/`)) return false;
    const parts = folded.slice(base.length + 1).split('/');
    return (
      parts.length >= pattern.length &&
      pattern.every(
        (want, i) => parts[i] !== '' && (want === '*' || parts[i] === foldPathCase(want)),
      )
    );
  });
}

const READ_STRICTNESS: Record<ReadAccess, number> = {
  inside: 0,
  allowed: 1,
  ask: 2,
  protected: 3,
  'contains-protected': 3,
  'outside-copy': 3,
};

/** Whether `real` is, or is under, one of the checkout's secrets a card may open (`secretsOnCard`). */
export function isSecretOnCard(real: string, ctx: FileAccessContext): boolean {
  return (ctx.secretsOnCard ?? []).some(
    (file) =>
      isEqualOrUnder(real, file) &&
      spellings(ctx.checkout).some((root) => isEqualOrUnder(file, root)),
  );
}

/**
 * Whether a read tool at `real` reaches one of the checkout's secrets a card may open (`secretsOnCard`):
 * `real` is the secret, under it, or a folder that holds it.
 */
export function reachesSecretOnCard(real: string, ctx: FileAccessContext): boolean {
  return (ctx.secretsOnCard ?? []).some(
    (file) =>
      (isEqualOrUnder(real, file) || isEqualOrUnder(file, real)) &&
      spellings(ctx.checkout).some((root) => isEqualOrUnder(file, root)),
  );
}

/** Whether `real` is at or under a folder on the context's read list. */
export function isOnReadList(real: string, ctx: FileAccessContext): boolean {
  return ctx.readList.flatMap(spellings).some((root) => isEqualOrUnder(real, root));
}

/** Whether any part of `path` is a secret file's name (`isOpenBaseSecretName`). */
function hasSecretName(path: string): boolean {
  return path.split(sep).some((part) => part !== '' && isOpenBaseSecretName(part));
}

/** On the open base, what no tool reads whatever lies around it: a secret's name, a credential store, a listed secret. */
function isClosedOnOpenBase(real: string, reads: OpenReads): boolean {
  return (
    hasSecretName(real) ||
    [...reads.credentialStores, ...reads.secretFiles].some((path) => isEqualOrUnder(real, path))
  );
}

/** Whether `real` is a secret file or pattern the context lists, or under one. */
function isListedSecret(real: string, ctx: FileAccessContext): boolean {
  return (
    (ctx.secretFiles ?? []).some((file) => isEqualOrUnder(real, file)) ||
    (ctx.secretPatterns ?? []).some((entry) => secretPatternCloses(entry, real))
  );
}

/**
 * Whether a protected read of `real` reads a secret, which an unattended lane lists under the limit:
 * a listed secret, and on the open base a secret's name or a credential store too.
 */
function isSecretPath(real: string, ctx: FileAccessContext): boolean {
  return (
    isListedSecret(real, ctx) ||
    (ctx.openReads !== undefined && isClosedOnOpenBase(real, ctx.openReads))
  );
}

function judgeRead(real: string, ctx: FileAccessContext, tree: boolean): ReadAccess {
  if (ctx.openReads !== undefined && isClosedOnOpenBase(real, ctx.openReads)) return 'protected';
  const access = judgeClosedBaseRead(real, ctx, tree);
  if (ctx.openReads === undefined) return access;
  const closed = ctx.openReads.closedRegions.some((region) => isEqualOrUnder(real, region));
  // A listing of a closed region is a question too, though names are otherwise listed freely.
  if (closed && tree && access === 'contains-protected') return 'ask';
  // The open base reads the Mac: only a closed region stays a question.
  // A checkout secret a card may open stays a question.
  const onCard = isSecretOnCard(real, ctx) || reachesSecretOnCard(real, ctx);
  return access === 'ask' && !closed && !onCard ? 'allowed' : access;
}

function judgeClosedBaseRead(real: string, ctx: FileAccessContext, tree: boolean): ReadAccess {
  if (isOwnToolResult(real, ctx)) return 'allowed';
  if (!tree && ctx.filesDir !== undefined && isUnderOwnFiles(real, ctx.filesDir)) return 'allowed';
  // A secret may be a directory (a `.env` folder, or a `.env` link's target): its whole tree is closed,
  // but for a Read of the checkout's own secret where the builder is there to allow it.
  if (!tree && isSecretOnCard(real, ctx)) return 'ask';
  if (isListedSecret(real, ctx)) return 'protected';
  if ((ctx.setupReads ?? []).some((read) => isEqualOrUnder(real, read))) {
    // A search of an opened folder that holds a secret file would read it: search a narrower one.
    if (tree && (ctx.secretFiles ?? []).some((file) => isEqualOrUnder(file, real)))
      return 'contains-protected';
    return 'allowed';
  }
  const ownTemp = spellings(ctx.sandboxTemp.own).some((dir) => isEqualOrUnder(real, dir));
  const roots = [...ctx.protectedReads, ...(ownTemp ? [] : ctx.sandboxTemp.roots)].flatMap(
    spellings,
  );
  if (roots.some((root) => isEqualOrUnder(real, root))) return 'protected';
  if (tree && roots.some((root) => isEqualOrUnder(root, real))) return 'contains-protected';
  if (spellings(ctx.checkout).some((root) => isEqualOrUnder(real, root))) return 'inside';
  if (isOwnTaskOutput(real, ctx)) return 'allowed';
  if (isOutsideCopy(real, ctx)) return 'outside-copy';
  // A folder above the checkout that holds its secret is asked about each time, on the secret's card:
  // no folder on the read list, and so no rule the builder stored for it, opens it to a search.
  if (reachesSecretOnCard(real, ctx)) return 'ask';
  if (isOnReadList(real, ctx)) return 'allowed';
  if ((ctx.systemDocRoots ?? []).some((root) => isUnderDocRoot(real, root))) return 'allowed';
  return 'ask';
}

/**
 * Judges a path a file tool would read, on the real path it names. A path with `..` after a link
 * is judged both ways and the stricter verdict wins; one that cannot be resolved exactly is
 * `protected`. With `tree` set the path is searched or listed as a directory, so one that holds a
 * protected path is refused too.
 */
export function readAccess(
  spelled: string,
  ctx: FileAccessContext,
  tree = false,
  cwd?: string,
): { access: ReadAccess; realPath: string } {
  const path = fromDirectory(spelled, cwd);
  // A link named `.env` is a secret by its name, whatever it leads to.
  if (ctx.openReads !== undefined && hasSecretName(plainPath(path, ctx))) {
    return { access: 'protected', realPath: plainPath(path, ctx) };
  }
  let best: { access: ReadAccess; realPath: string } | null = null;
  let reals: string[];
  try {
    reals = candidates(path, ctx);
  } catch (error) {
    if (error instanceof PathResolutionError) {
      return { access: 'protected', realPath: plainPath(path, ctx) };
    }
    throw error;
  }
  for (const real of reals) {
    const access = judgeRead(real, ctx, tree);
    if (best === null || READ_STRICTNESS[access] > READ_STRICTNESS[best.access]) {
      best = { access, realPath: real };
    }
  }
  return best ?? { access: 'ask', realPath: plainPath(path, ctx) };
}

/** The paths a read-side tool would open, as the tool's input spells them. */
export function readPathsOf(toolName: string, input: unknown): string[] {
  switch (toolName) {
    case 'Read': {
      const file = stringField(input, 'file_path');
      return file === null ? [] : [file];
    }
    case 'Grep':
    case 'LS':
      return [stringField(input, 'path') ?? '.'];
    case 'Glob': {
      const base = stringField(input, 'path') ?? '.';
      return [base, ...globPatternBases(stringField(input, 'pattern') ?? '', base)];
    }
    default:
      return [];
  }
}

/** Where a plain path would land if no link redirected it, with the checkout's own links resolved. */
function withoutLinks(plain: string, ctx: FileAccessContext): string {
  const realCheckout = resolvedOrNull(ctx.checkout);
  const rel = relative(ctx.checkout, plain);
  const inside = rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  return realCheckout !== null && inside ? join(realCheckout, rel) : plain;
}

function isClaudeProtected(real: string, ctx: FileAccessContext): boolean {
  for (const root of spellings(ctx.checkout)) {
    if (CLAUDE_PROTECTED_IN_CHECKOUT.some((p) => pathsEqual(real, join(root, p)))) return true;
    if (CLAUDE_PROTECTED_DIRECTORIES.some((p) => isEqualOrUnder(real, join(root, p)))) return true;
  }
  return spellings(ctx.home).some((home) =>
    CLAUDE_PROTECTED_IN_HOME.some((name) => pathsEqual(real, join(home, name))),
  );
}

const WRITE_STRICTNESS: Record<WriteAccess, number> = {
  ok: 0,
  'claude-protected': 2,
  'git-internal': 4,
  'sandbox-temp': 4,
  unresolvable: 4,
};

function judgeWrite(real: string, ctx: FileAccessContext): WriteAccess {
  // Any repository's git state, the checkout's or a nested one's, at any depth: its hooks, config
  // and gitfile run code when the daemon or the builder runs git, outside the sandbox.
  if (hasGitPart(real)) return 'git-internal';
  // Other sessions' temp dirs and the process ledgers are there: a ledger a lane wrote would name
  // what the next daemon start signals.
  const ownTemp = spellings(ctx.sandboxTemp.own).some((dir) => isEqualOrUnder(real, dir));
  const inRoot = ctx.sandboxTemp.roots
    .flatMap(spellings)
    .some((root) => isEqualOrUnder(real, root));
  if (!ownTemp && inRoot) return 'sandbox-temp';
  return isClaudeProtected(real, ctx) ? 'claude-protected' : 'ok';
}

/**
 * Judges a path a file tool would write, on the real path it names. A path with `..` after a link
 * is judged both ways and the stricter verdict wins; a Claude-protected reading reached through a
 * link outranks one that is not, since that is the one the judge refuses. A path with a `.git` part
 * as written is git state too, even where that `.git` is a link to a folder of another name.
 */
export function writeAccess(
  path: string,
  ctx: FileAccessContext,
): { access: WriteAccess; realPath: string; viaLink: boolean } {
  const plain = plainPath(path, ctx);
  if (hasGitPart(plain)) return { access: 'git-internal', realPath: plain, viaLink: false };
  const baseline = withoutLinks(plain, ctx);
  let best: { access: WriteAccess; realPath: string; viaLink: boolean; rank: number } | null = null;
  let reals: string[];
  try {
    reals = candidates(path, ctx);
  } catch (error) {
    if (error instanceof PathResolutionError) {
      return { access: 'unresolvable', realPath: plainPath(path, ctx), viaLink: false };
    }
    throw error;
  }
  for (const real of reals) {
    const access = judgeWrite(real, ctx);
    const viaLink = !pathsEqual(real, baseline);
    const rank = WRITE_STRICTNESS[access] + (access === 'claude-protected' && viaLink ? 1 : 0);
    if (best === null || rank > best.rank) best = { access, realPath: real, viaLink, rank };
  }
  if (best === null) return { access: 'ok', realPath: plainPath(path, ctx), viaLink: false };
  return { access: best.access, realPath: best.realPath, viaLink: best.viaLink };
}

/**
 * The guard's file-access judge for one lane or chat: protected reads are refused by real path, and an
 * edit of any `.git` folder or gitfile, nested ones included, as written or by real path.
 */
export function fileAccessJudge(ctx: FileAccessContext): FileAccessJudge {
  return {
    read(toolName, input, cwd) {
      let path = toolName;
      try {
        for (path of readPathsOf(toolName, input)) {
          if (isOverLongPath(path)) return { refuse: OVER_LONG_PATH_REFUSAL };
          const { access, realPath } = readAccess(path, ctx, toolName !== 'Read', cwd);
          if (access === 'protected') {
            const refuse = `${path} is a protected path; 10db never lets a lane read it.`;
            return isSecretPath(realPath, ctx) ? { refuse, secret: true } : { refuse };
          }
          if (access === 'contains-protected') {
            return {
              refuse: `${path} contains protected paths; 10db never lets a lane search or list it.`,
            };
          }
          if (access === 'outside-copy') return { refuse: outsideCopyRefusal(path, ctx) };
        }
        return 'ok';
      } catch {
        return { refuse: refusalFor(path) };
      }
    },
    readAsk(toolName, input, cwd) {
      try {
        for (const path of readPathsOf(toolName, input)) {
          const { access, realPath } = readAccess(path, ctx, toolName !== 'Read', cwd);
          if (access === 'ask') {
            return reachesSecretOnCard(realPath, ctx)
              ? {
                  reason: `${path} holds the project's secrets, so the builder is asked before it is read.`,
                  secret: true,
                }
              : { reason: `${path} is outside the paths a lane may read without asking.` };
          }
        }
        return null;
      } catch {
        return { reason: `${toolName} could not be judged.` };
      }
    },
    writeAsk(path) {
      try {
        return writeAccess(path, ctx).access === 'claude-protected'
          ? `${path} is a Claude Code configuration path.`
          : null;
      } catch {
        return `${path} could not be judged.`;
      }
    },
    write(path) {
      if (isOverLongPath(path)) return { refuse: OVER_LONG_PATH_REFUSAL };
      try {
        const result = writeAccess(path, ctx);
        if (result.access === 'git-internal') {
          return {
            refuse: `${path} is git state (a .git folder or gitfile); an edit never writes it. Use the commit tool.`,
          };
        }
        if (result.access === 'sandbox-temp') {
          return {
            refuse: `${path} is in one of 10db's sandbox roots, outside this session's temp dir; 10db never lets a lane write there.`,
          };
        }
        if (result.access === 'unresolvable') {
          return { refuse: `${path} cannot be resolved to one real path; 10db refuses it.` };
        }
        if (result.access === 'claude-protected' && result.viaLink) {
          return { refuse: `Edit ${result.realPath} by its own path, not through a link.` };
        }
        return 'ok';
      } catch {
        return { refuse: refusalFor(path) };
      }
    },
  };
}

/** An unexpected failure while judging is a refusal, never an error thrown into the hook. */
function refusalFor(path: string): string {
  return `${path} could not be judged; 10db refuses it.`;
}
