import { existsSync, realpathSync, type Dirent } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import type { PermissionRuleDto, ProjectDto } from '@10db/contracts';
import { pinnedToolsRoot } from '../environment';
import { foldPathCase, isEnvTemplateName, isSecretFileName } from '../guard';
import { listDirectory, type ListDirectory } from './directory-listings';
import { MISE_SYSTEM_DIRS } from './mise-config';
import { isSandboxDomain, isSandboxPath, SandboxProfileError } from './profile';
import { isEqualOrUnder, protectedReads } from './protected-reads';
import { toolchainAccess, type ToolchainAccess } from './toolchain-reads';

/** What every sandbox of one project is built from, whatever runs in it: a lane's Bash or the gate. */
export interface ProjectAccess {
  /** The checkout's real path. */
  readonly checkout: string;
  /** The checkout's `.env*` files but templates, and the real paths of its `.env*` links. */
  readonly checkoutSecrets: readonly string[];
  readonly protectedReads: readonly string[];
  readonly toolchain: ToolchainAccess;
  /** The hosts the project's stored rules allow. */
  readonly hosts: readonly string[];
  /** The read paths the project's stored rules allow. */
  readonly readList: readonly string[];
  /** A linked worktree's common dir, which its read-only git reads; empty in an ordinary checkout. */
  readonly gitReads: readonly string[];
  /**
   * Git state no sandboxed process may write: the checkout's git dir, its common dir and
   * `<checkout>/.git`, and those of every other registered checkout.
   */
  readonly gitState: readonly string[];
  /**
   * Every other registered checkout that isn't this one's ancestor, read-only as a whole: one nested
   * in this checkout would otherwise be writable here. An ancestor stays out, or this checkout would
   * be read-only too; the profile never opens it for writing anyway.
   */
  readonly otherCheckouts: readonly string[];
  /**
   * The folder of the pinned agent copies, as written and resolved. No sandboxed process may write it,
   * even where a checkout holds the data dir it lives in, so a command can't change the Claude Code or
   * Codex a later session runs.
   */
  readonly pinnedTools: readonly string[];
  /** Every registered checkout and every root a lane can write, as written and resolved. */
  readonly writableRoots: readonly string[];
  /**
   * Every root 10db keeps sandboxes' temp dirs and files in, closed to every sandbox's reads and
   * writes but for its own temp dir and files there.
   */
  readonly sandboxRoots: readonly string[];
}

export interface ProjectAccessDeps {
  readonly home: string;
  readonly dataDir: string;
  /** The config dir of the login shell's own Claude Code sign-in, when it isn't the default. */
  readonly loginConfigDir: string | null;
  /**
   * The login shell's own `CODEX_HOME`, a personal ChatGPT login, when it isn't `~/.codex`: a protected
   * read like that one. None by default.
   */
  readonly loginCodexHome?: string | null;
  /** Where sandbox temp dirs are made: PATH entries in it are dropped like a checkout's. */
  readonly tmpRoot: string;
  /** Where ChatGPT lanes' temp dirs are made: lane-written and closed, as the temp root is. */
  readonly codexLaneTempRoot?: string;
  /** Where sealed files, env files and process ledgers are made: closed to every sandbox. */
  readonly filesRoot: string;
  /**
   * The other roots lanes write, which count as the temp root does for PATH entries and srt: the
   * system temp dirs Codex's base policy opens to every ChatGPT lane. None by default.
   */
  readonly laneWritableRoots?: readonly string[];
  /** The checkout's git dir and common dir, from `git/`. */
  readonly gitDirs: (
    repoPath: string,
  ) => Promise<{ readonly gitDir: string; readonly commonDir: string }>;
  /** The install prefixes probed for node; tests pass their own. */
  readonly systemPrefixes?: readonly string[];
  /** Lists a directory for the checkout's secret walk: one that remembers, for a session; a plain read by default. */
  readonly listDirectory?: ListDirectory;
}

export interface ProjectAccessInput {
  readonly project: Pick<ProjectDto, 'repoPath'>;
  /** The env the sandboxed commands' toolchain is read from. */
  readonly env: Readonly<Record<string, string>>;
  /** The project's (and a lane's workstream's) stored permission rules. */
  readonly rules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  /** Config dirs of the accounts in play, denied with the login's own. */
  readonly configDirs: readonly string[];
  /**
   * Every project's checkout. A sandboxed process can write its own, so a PATH entry inside any of
   * them is dropped before the toolchain is read: no project can change another's profile.
   */
  readonly checkouts: readonly string[];
  /** The project's folder is one of 10db's own, not a repository: no git dirs are read for it. */
  readonly repository?: false;
}

const NETWORK_TOOL = 'SandboxNetworkAccess';
/** Directory names the secret walk never enters: an env file under one is neither found nor openable. */
export const UNWALKED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', '.git']);
/** Listing errors that mean the directory is gone, so it can hide no secret file. */
const VANISHED: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);
/** How many directories a walk lists at once, so a large tree isn't read one answer at a time. */
const LISTED_TOGETHER = 32;

function errorCode(error: unknown): string | null {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;
}

/**
 * The paths a `.env*` entry names: the file itself, or a link and the real path it leads to. A
 * link that can't be resolved (dangling, or a loop) leads to nothing to read, so it names none.
 */
async function secretPathsOf(path: string, entry: Dirent): Promise<string[]> {
  if (!entry.isSymbolicLink()) return [path];
  try {
    return [path, await realpath(path)];
  } catch {
    return [];
  }
}

/** How a walk tells a secret file from a template by its name. */
export interface EnvNames {
  readonly secret: (name: string) => boolean;
  readonly template: (name: string) => boolean;
}

const ENV_NAMES: EnvNames = {
  secret: isSecretFileName,
  template: (name) =>
    isEnvTemplateName(name) && foldPathCase(name).startsWith(foldPathCase('.env')),
};

/**
 * A template entry: a file, or a link to another template, stays a template. A link to anything else
 * (`.env.example` -> `.env`) is a secret, the link and the real path it leads to: a sandbox resolves the
 * link, so opening the template would open its target. A link that can't be resolved names nothing.
 */
async function linkedTemplate(
  path: string,
  entry: Dirent,
  names: EnvNames,
): Promise<'template' | string[]> {
  if (!entry.isSymbolicLink()) return 'template';
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    return [];
  }
  return names.template(basename(real)) ? 'template' : [path, real];
}

/**
 * Every `.env*` file under `root` but a template, with every such link and the real path it leads to, and
 * every template that links to something but a template (`secrets`), and the `.env*` templates
 * (`templates`); `names` widens what counts, as an open chat's
 * walk adds `.dev.vars*`. Directories in `UNWALKED_DIRECTORIES` and links are not entered. The walk is
 * asynchronous, as a checkout can hold a large build tree. A directory that vanished mid-walk is skipped;
 * one that can't be listed for any other reason could hide a secret file, so the walk refuses, naming it.
 */
export async function envFilesIn(
  root: string,
  list: ListDirectory = listDirectory,
  names: EnvNames = ENV_NAMES,
): Promise<{ readonly secrets: string[]; readonly templates: string[] }> {
  const found = new Set<string>();
  const templates = new Set<string>();
  const pending = [root];
  const walk = async (dir: string): Promise<void> => {
    let entries: readonly Dirent[];
    try {
      entries = await list(dir);
    } catch (error) {
      const code = errorCode(error);
      if (code !== null && VANISHED.has(code)) return;
      throw new SandboxProfileError(
        'secretFiles',
        `a directory in the checkout can't be listed: ${relative(root, dir) || '.'}`,
      );
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!UNWALKED_DIRECTORIES.has(entry.name)) pending.push(path);
      } else if (names.secret(entry.name)) {
        for (const secret of await secretPathsOf(path, entry)) found.add(secret);
      } else if (names.template(entry.name)) {
        const linked = await linkedTemplate(path, entry, names);
        if (linked === 'template') templates.add(path);
        else for (const secret of linked) found.add(secret);
      }
    }
  };
  while (pending.length > 0) await Promise.all(pending.splice(-LISTED_TOGETHER).map(walk));
  return { secrets: [...found].sort(), templates: [...templates].sort() };
}

/** Every `.env*` file under `root` but a template, and the real path of each such link: `envFilesIn`'s secrets. */
export async function secretFilesIn(
  root: string,
  list: ListDirectory = listDirectory,
): Promise<string[]> {
  return (await envFilesIn(root, list)).secrets;
}

export function realCheckoutOf(checkout: string): string {
  try {
    return realpathSync(checkout);
  } catch {
    throw new SandboxProfileError('checkout', "the checkout can't be read");
  }
}

/** The patterns of the stored rules for `toolName` that a sandbox field can carry; others are left out. */
function storedPatterns(
  rules: ProjectAccessInput['rules'],
  toolName: string,
  accepts: (value: string) => boolean,
): string[] {
  const patterns = rules.flatMap((rule) =>
    rule.toolName === toolName && rule.pattern !== null && accepts(rule.pattern)
      ? [rule.pattern]
      : [],
  );
  return [...new Set(patterns)];
}

/** The real paths of every registered checkout but `own`; one that is gone has nothing to protect. */
function otherCheckoutsOf(own: string, checkouts: readonly string[]): string[] {
  const real = checkouts.flatMap((path) => (existsSync(path) ? [realpathSync(path)] : []));
  return [...new Set(real)].filter((path) => path !== own);
}

/**
 * `<checkout>/.git`, the git dir and the common dir of each of `others`. A checkout whose git dirs
 * can't be read now still gets its `.git` denied.
 */
async function otherCheckoutsGitState(
  others: readonly string[],
  gitDirs: ProjectAccessDeps['gitDirs'],
): Promise<string[]> {
  const denies = await Promise.all(
    others.map(async (other) => {
      const dirs = await gitDirs(other).catch(() => null);
      return [join(other, '.git'), ...(dirs ? [dirs.gitDir, dirs.commonDir] : [])];
    }),
  );
  return denies.flat();
}

/** The temp root and every other root a lane writes. */
export function laneRootsOf(
  deps: Pick<ProjectAccessDeps, 'tmpRoot' | 'codexLaneTempRoot' | 'laneWritableRoots'>,
): string[] {
  return [
    deps.tmpRoot,
    ...(deps.codexLaneTempRoot === undefined ? [] : [deps.codexLaneTempRoot]),
    ...(deps.laneWritableRoots ?? []),
  ];
}

/** Every root 10db keeps sandboxes' temp dirs and files in: see `ProjectAccess.sandboxRoots`. */
export function sandboxRootsOf(
  deps: Pick<ProjectAccessDeps, 'tmpRoot' | 'codexLaneTempRoot' | 'filesRoot'>,
): string[] {
  return [
    deps.tmpRoot,
    ...(deps.codexLaneTempRoot === undefined ? [] : [deps.codexLaneTempRoot]),
    deps.filesRoot,
  ];
}

/** A path as written and, when it exists and differs, its real path. */
function realAndWritten(path: string): string[] {
  try {
    return [...new Set([path, realpathSync(path)])];
  } catch {
    return [path];
  }
}

/** Every registered checkout and every root a lane writes, as written and resolved: what a project can write. */
export function projectWritableRoots(
  checkouts: readonly string[],
  laneRoots: readonly string[],
): string[] {
  return [...checkouts, ...laneRoots].flatMap((path) => {
    try {
      return [path, realpathSync(path)];
    } catch {
      return [path];
    }
  });
}

/** Reads what one project's sandboxes are built from; nothing is created. */
export async function projectAccess(
  deps: ProjectAccessDeps,
  input: ProjectAccessInput,
): Promise<ProjectAccess> {
  const checkout = realCheckoutOf(input.project.repoPath);
  const checkoutSecrets = await secretFilesIn(checkout, deps.listDirectory);
  // A folder that is not a repository has no git dirs of its own; `<checkout>/.git` is still denied.
  const { gitDir, commonDir } =
    input.repository === false
      ? { gitDir: join(checkout, '.git'), commonDir: join(checkout, '.git') }
      : await deps.gitDirs(checkout);
  const linkedWorktree = !isEqualOrUnder(commonDir, checkout);
  const others = otherCheckoutsOf(checkout, input.checkouts);
  const otherGitState = await otherCheckoutsGitState(others, deps.gitDirs);
  const protectedList = [
    ...protectedReads({
      home: deps.home,
      dataDir: deps.dataDir,
      configDirs: [
        ...input.configDirs,
        ...(deps.loginConfigDir === null ? [] : [deps.loginConfigDir]),
        ...(deps.loginCodexHome === undefined || deps.loginCodexHome === null
          ? []
          : [deps.loginCodexHome]),
      ],
    }),
    ...MISE_SYSTEM_DIRS,
  ];
  const untrustedRoots = projectWritableRoots(input.checkouts, laneRootsOf(deps));
  const toolchain = toolchainAccess(deps.home, input.env, protectedList, {
    untrustedRoots,
    ...(deps.systemPrefixes === undefined ? {} : { systemPrefixes: deps.systemPrefixes }),
  });
  return {
    checkout,
    checkoutSecrets,
    protectedReads: protectedList,
    toolchain,
    hosts: storedPatterns(input.rules, NETWORK_TOOL, isSandboxDomain),
    readList: storedPatterns(input.rules, 'Read', isSandboxPath),
    gitReads: linkedWorktree ? [commonDir] : [],
    // Only the daemon writes git state, so a sandboxed process can't move HEAD or a ref, stage, or
    // plant config, hooks, alternates or attributes: the git dir and the common dir are read-only to
    // it, and so is `<checkout>/.git`, file or directory, wherever the git dir lies, so a gitfile
    // can't be swapped to point elsewhere. Every other registered checkout's are denied too: one
    // nested in this checkout would otherwise be writable here, and the daemon's git trusts a git
    // dir under any of them.
    gitState: [...new Set([join(checkout, '.git'), gitDir, commonDir, ...otherGitState])],
    otherCheckouts: others.filter((other) => !isEqualOrUnder(checkout, other)),
    pinnedTools: realAndWritten(pinnedToolsRoot(deps.dataDir)),
    writableRoots: untrustedRoots,
    sandboxRoots: sandboxRootsOf(deps),
  };
}
