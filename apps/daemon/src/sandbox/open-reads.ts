import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { foldPathCase, isEnvTemplateName, isSecretFileName } from '../guard';
import type { ListDirectory } from './directory-listings';
import { envFilesIn, type EnvNames } from './project-access';
import { SandboxProfileError } from './profile';
import { isEqualOrUnder } from './protected-reads';
import { realOrSelf } from './real-or-self';

/**
 * How much of the Mac an attended chat's commands read. `machine`: all of it but what the profile denies,
 * which needs a sandbox that takes the name glob. `projects`: the registered projects only.
 */
export const OpenReadsScope = { Machine: 'machine', Projects: 'projects' } as const;
export type OpenReadsScope = (typeof OpenReadsScope)[keyof typeof OpenReadsScope];

/** srt's denies of every secret name, and what lies under one, anywhere on the Mac. */
export const ENV_NAME_DENIES = ['/**/.env*', '/**/.dev.vars*'] as const;

const DEV_VARS = foldPathCase('.dev.vars');

/** `isSecretFileName`, or a `.dev.vars*` name that isn't a template. */
export function isOpenBaseSecretName(name: string): boolean {
  return (
    isSecretFileName(name) || (foldPathCase(name).startsWith(DEV_VARS) && !isEnvTemplateName(name))
  );
}

/** The names the open base's walk tells apart: `.env*` and `.dev.vars*` secrets, and their templates. */
const OPEN_BASE_NAMES: EnvNames = {
  secret: isOpenBaseSecretName,
  template: (name) => {
    const folded = foldPathCase(name);
    return (
      isEnvTemplateName(name) &&
      (folded.startsWith(foldPathCase('.env')) || folded.startsWith(DEV_VARS))
    );
  },
};

export interface OpenReads {
  readonly scope: OpenReadsScope;
  /** Each registered project's `repoPath`, real; never a worktree. */
  readonly projects: readonly string[];
  /** Every `.env*` and `.dev.vars*` file found in each project, and the real path each such link leads to. */
  readonly secretFiles: readonly string[];
  /** Credential stores that exist now: closed to every tool, never carded. */
  readonly credentialStores: readonly string[];
  /** `~/Library` and `/Volumes`: closed, but a stored Read rule reopens a folder in one. */
  readonly closedRegions: readonly string[];
  /** This checkout's templates, reopened to commands as single files. */
  readonly templates: readonly string[];
}

export type OpenReadsResult =
  | { readonly kind: 'open'; readonly reads: OpenReads }
  | { readonly kind: 'closed'; readonly why: string };

/**
 * `paths` and the real path of each, which Seatbelt matches: a dotfile or a folder that is a link (a dotfiles
 * repo's) is denied by its target too, and a path under a linked ancestor by where it really lies. A path that
 * doesn't exist yet resolves through its nearest existing ancestor.
 */
export function withRealSpellings(paths: readonly string[]): string[] {
  return [...new Set(paths.flatMap((path) => [path, realOrSelf(path)]))];
}

/**
 * The places under `home` that hold a credential: keys and cloud logins, shell history and rc files (which
 * export tokens), Cloudflare's wrangler state, and the token files of CLIs. Each is closed to every tool of
 * an open chat because reading it reads a secret. Cargo credentials and age keys are not here: they are
 * already `toolchainAccess` secrets. A store the session's own reads name (`.docker/config.json` in a
 * Docker-on chat, read by `dockerAccess`) is left out of the denies by `forSession`.
 */
export function credentialStores(home: string): string[] {
  const keysAndCloud = [
    '.ssh',
    '.gnupg',
    '.aws',
    '.azure',
    '.config/gcloud',
    '.kube',
    '.config/gh',
    '.config/op',
    '.password-store',
  ];
  const shell = [
    '.zsh_history',
    '.zsh_sessions',
    '.bash_history',
    '.histfile',
    '.zshrc',
    '.zshenv',
    '.zprofile',
    '.profile',
    '.bashrc',
    '.bash_profile',
    '.local/share/fish',
    '.config/fish',
    '.python_history',
    '.node_repl_history',
    '.psql_history',
    '.mysql_history',
    '.lesshst',
    '.viminfo',
  ];
  // `Library/Preferences/.wrangler` lies in a closed region.
  const cloudflare = ['.wrangler', '.config/.wrangler'];
  // `.docker/config.json` is the file, not `.docker`: a Docker-on chat reads `.docker/buildx`.
  const cliTokens = [
    '.config/configstore',
    '.config/mise',
    '.pgpass',
    '.my.cnf',
    '.config/rclone',
    '.fly',
    '.config/stripe',
    '.pulumi',
    '.netlify',
    '.m2/settings.xml',
    '.gradle/gradle.properties',
    '.bundle/config',
    '.composer/auth.json',
    '.netrc',
    '.npmrc',
    '.pypirc',
    '.git-credentials',
    '.config/git/credentials',
    '.docker/config.json',
    '.gem/credentials',
    '.vault-token',
    '.terraform.d/credentials.tfrc.json',
    '.supabase',
    '.config/doctl',
    '.config/github-copilot',
    '.config/hub',
    '.railway',
    '.yarnrc.yml',
    '.terraformrc',
    '.sentryclirc',
    '.cache/huggingface/token',
    '.kaggle',
    '.boto',
    '.s3cfg',
    '.zlogin',
    '.bash_login',
  ];
  return [...keysAndCloud, ...shell, ...cloudflare, ...cliTokens].map((path) => join(home, path));
}

/**
 * `<home>/Library` and `/Volumes`: app data (Claude, Slack, editors, browser profiles, containers, Safari,
 * cookies) and mounted disks and backups are closed whole. A stored Read rule reopens a folder in one.
 */
export function closedRegions(home: string): string[] {
  return [join(home, 'Library'), '/Volumes'];
}

function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The secret entries that name the link which leads to `target`, for the note. */
function linkTo(target: string, secrets: readonly string[]): string {
  const link = secrets.find(
    (path) =>
      path !== target && isOpenBaseSecretName(basename(path)) && realOrSelf(path) === target,
  );
  return link ?? target;
}

/**
 * What an open chat's commands may not read, found at session start: every secret file in each registered
 * project and in the session's own checkout (a branch chat's worktree is no project), each link's real
 * target, this checkout's templates, and the credential stores and closed regions that exist. A project
 * folder that can't be listed, or a link that leads to or over something a session needs, gives `closed`,
 * naming the cause, and the session runs on the closed base.
 */
export async function openReadsFor(input: {
  readonly checkout: string;
  readonly projects: readonly string[];
  readonly home: string;
  readonly scope: OpenReadsScope;
  /** The home, every registered checkout, the temp dir and the extra reads: a link target may hold none. */
  readonly needed: readonly string[];
  /** Lists a directory for the walks; a plain read by default. */
  readonly list?: ListDirectory;
}): Promise<OpenReadsResult> {
  const checkout = realOr(input.checkout);
  const projects = [...new Set(input.projects.map(realOr))];
  const secrets = new Set<string>();
  let templates: string[] = [];
  // The roots are walked together: the start waits for the slowest project, not the sum.
  const roots = [...new Set([...projects, checkout])];
  const walks = await Promise.all(
    roots.map(async (root) => {
      try {
        return { root, found: await envFilesIn(root, input.list, OPEN_BASE_NAMES) };
      } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        return { root, why: `${root}: ${said.split(': ').at(-1) ?? said} can't be listed` };
      }
    }),
  );
  for (const walk of walks) {
    if ('why' in walk) return { kind: 'closed', why: walk.why };
    for (const path of walk.found.secrets) secrets.add(path);
    if (walk.root === checkout) templates = walk.found.templates;
  }
  const all = [...secrets].sort();
  const needed = input.needed.flatMap((path) => [...new Set([path, realOr(path)])]);
  for (const secret of all) {
    const held = needed.find((path) => isEqualOrUnder(path, secret));
    if (held !== undefined)
      return {
        kind: 'closed',
        why: `${linkTo(secret, all)} leads to ${secret}, which holds ${held}`,
      };
  }
  return {
    kind: 'open',
    reads: {
      scope: input.scope,
      projects,
      secretFiles: all,
      // Denied whether or not each exists yet: a store made mid-session (a first `aws configure`) stays closed.
      credentialStores: withRealSpellings(credentialStores(input.home)),
      closedRegions: withRealSpellings(closedRegions(input.home)),
      templates,
    },
  };
}

/**
 * Walks each project in the background, one after another, so `list` already remembers them when a chat
 * starts. A project that can't be listed is left to the chat's start, which says so. `signal` ends the walk.
 */
export async function warmOpenReads(
  projects: readonly string[],
  list: ListDirectory,
  signal: AbortSignal,
): Promise<void> {
  const listing: ListDirectory = async (dir) => {
    signal.throwIfAborted();
    return list(dir);
  };
  for (const root of new Set(projects.map(realOr))) {
    if (signal.aborted) return;
    try {
      await envFilesIn(root, listing, OPEN_BASE_NAMES);
    } catch (error) {
      if (!(error instanceof SandboxProfileError)) throw error;
    }
  }
}

/**
 * `reads`, plus the secret files found under each of `grants` that a profile keeps open, and less the
 * credential stores the session's own `reads` name. A grant a plain allow would sit over is walked, so
 * its `.env*` files are denied by path whatever a glob does. In `machine` scope only a grant strictly
 * inside one of `regions` (a closed region or protected read) is kept, so only those are walked.
 * A folder that can't be listed refuses with a `SandboxProfileError`.
 */
export async function withGrantedSecrets(
  reads: OpenReads,
  input: {
    readonly grants: readonly string[];
    readonly regions: readonly string[];
    readonly reads: readonly string[];
    /** Lists a directory for the walks; a plain read by default. */
    readonly list?: ListDirectory;
  },
): Promise<OpenReads> {
  const kept =
    reads.scope === OpenReadsScope.Machine
      ? input.grants.filter((grant) =>
          input.regions.some((region) => isEqualOrUnder(grant, region) && grant !== region),
        )
      : input.grants;
  const secrets = new Set(reads.secretFiles);
  for (const grant of new Set(kept)) {
    try {
      for (const path of (await envFilesIn(grant, input.list, OPEN_BASE_NAMES)).secrets)
        secrets.add(path);
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      throw new SandboxProfileError(
        'secretFiles',
        `${grant}: ${said.split(': ').at(-1) ?? said} can't be listed`,
      );
    }
  }
  // Compared by real path on both sides, so a store's real-path twin goes with it (a linked ~/.docker).
  const named = withRealSpellings(input.reads);
  return {
    ...reads,
    secretFiles: [...secrets].sort(),
    credentialStores: reads.credentialStores.filter(
      (store) =>
        !named.some(
          (read) => isEqualOrUnder(read, store) || isEqualOrUnder(read, realOrSelf(store)),
        ),
    ),
  };
}
