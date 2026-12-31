import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  cutWhole,
  AppCommandIntent,
  CommandRunPlace,
  copySignInCommand,
  folderCommand,
  PageRoute,
  routeUrl,
  AppUrl,
  type PermissionRuleDto,
  type ProjectDto,
  visibleLine,
} from '@10db/contracts';
import type { Listener } from '../folders';
import { realOrSelf, strayWorkingDir, type CopyNameOf, type CopyStacks } from '../sandbox';
import type { GateResult, GateRunner } from '../verify';
import { SignInError, type PageCamera } from './camera';
import type { CommandRecorder } from './command-runs';
import type { TaskCopy } from './copy-task';
import { APP_NOT_HELD_PROBLEM, loginOutputTail } from './sign-in-output';
import { browserDir, writeStorageState, type StorageState } from './storage-state';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10, §13: signing the
// browser for pictures in. The builder's dev login command runs under the gate's sandbox, through the
// unslotted gate runner as a worktree's install does, with no project id, so it never turns the
// project's Docker on. Its output holds a sign-in token, so its log lies under the data directory,
// made 0600 before the command writes it, and is deleted once read; the address is never logged.

const DEV_LOGIN_TIMEOUT_MS = 60_000;

/** The roots a file path printed by a command starts with; an app's route seldom does. */
const FILE_PATH =
  /^\/(Users|home|tmp|private|var|opt|etc|usr|Volumes|Library|System|Applications|root|nix)(\/|$)/;

/**
 * The address the dev login printed: its last line that is a route on the app (not a file path) or
 * an absolute http(s) URL on the app's own origin; null when it printed none.
 */
export function parseLoginUrl(appUrl: AppUrl, output: string): string | null {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  let fallback: string | null = null;
  for (const line of lines.reverse()) {
    if (PageRoute.safeParse(line).success) {
      // A path a tool printed to its own files is no page of the app. One with a query can still be a
      // route such as `/home/login?token=…`, taken only when no other line gives an address.
      if (FILE_PATH.test(line)) {
        if (line.includes('?')) fallback ??= line;
        continue;
      }
      return routeUrl(appUrl, line);
    }
    let url: URL;
    try {
      url = new URL(line);
    } catch {
      continue;
    }
    if (url.origin === appUrl) return url.href;
  }
  return fallback === null ? null : routeUrl(appUrl, fallback);
}

/**
 * The origin of the last address on this Mac the dev login printed, on another origin than the app's, when it
 * printed no address on the app: the app it signs in to instead. Only a loopback origin is named, never the
 * path, which holds the token; a token-like name under `.localhost` is masked where the sentence is shown.
 */
function otherLoginOrigin(appUrl: AppUrl, output: string): string | null {
  for (const line of output.split('\n').reverse()) {
    let url: URL;
    try {
      url = new URL(line.trim());
    } catch {
      continue;
    }
    if (url.origin !== appUrl && AppUrl.safeParse(url.origin).success) return url.origin;
  }
  return null;
}

export type SignInProject = Pick<
  ProjectDto,
  | 'id'
  | 'repoPath'
  | 'sandboxLoopback'
  | 'sandboxDocker'
  | 'appUrl'
  | 'devLoginCommand'
  | 'repoFile'
> & {
  /** Names the project in a sentence that is about it. */
  readonly name?: string | undefined;
};

export interface SignInDeps {
  /** The unslotted gate runner, as a worktree's install uses. */
  readonly gate: GateRunner;
  readonly camera: Pick<PageCamera, 'signIn'>;
  readonly dataDir: string;
  /** Epoch milliseconds, naming the log. */
  readonly now: () => number;
  readonly sessionEnv: () => Readonly<Record<string, string>>;
  readonly rules: (
    project: SignInProject,
  ) => readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  readonly checkouts: () => readonly string[];
  /** Whether anything answers at an address: `preview/`'s probe, given in so the modules form no cycle. */
  readonly answers: (appUrl: string) => Promise<boolean>;
  /**
   * Every TCP listener of this Mac with its working directory; rejects when that can't be read. `daemon/`'s reading,
   * given in so the modules form no cycle.
   */
  readonly listeners: () => Promise<readonly Listener[]>;
  /** Keeps how a command went, for Settings. */
  readonly ran?: CommandRecorder;
  /** The compose stacks a profile starts, as the engine lists them. */
  readonly stacks: CopyStacks;
  /** A copy's readable name, which its compose project takes. */
  readonly copyName: CopyNameOf;
  /** The status a page answers with; null when nothing answers. `preview/`'s probe, given in so the modules form no cycle. */
  readonly statusAt: (
    appUrl: string,
    route: string,
    signal?: AbortSignal,
  ) => Promise<number | null>;
}

/**
 * Where a sign-in stopped: before the command ran, in the command, in the command's address being on another
 * app than this one (`origin`), or in the browser opening its address.
 */
export const SignInStep = {
  Setup: 'setup',
  Command: 'command',
  Origin: 'origin',
  Browser: 'browser',
} as const;
export type SignInStep = (typeof SignInStep)[keyof typeof SignInStep];

export type SignInResult =
  | { readonly ok: true; readonly state: StorageState }
  | {
      readonly ok: false;
      readonly problem: string;
      readonly step: SignInStep;
      /** The command's exit code; null when it did not run to an end. */
      readonly exitCode: number | null;
      /** The last lines the command printed, masked; empty when it printed none. */
      readonly output: string;
      /** The sandbox refused the command Docker: the machine's setting, not the project's command. */
      readonly dockerRefused?: true;
    };

type SignInFailure = Extract<SignInResult, { readonly ok: false }>;

const failed = (
  step: SignInStep,
  problem: string,
  run: { readonly exitCode: number | null; readonly output: string } = {
    exitCode: null,
    output: '',
  },
): SignInFailure => ({ ok: false, problem, step, ...run });

const NEEDS_DOCKER = 'The dev login needs Docker: turn on Allow Docker in Settings › Sandbox';

/** What went wrong with a dev login's run, in the status line's words; null for one that passed. */
export function devLoginProblem(
  result: Pick<GateResult, 'exitCode' | 'timedOut' | 'aborted' | 'dockerRefused'>,
): string | null {
  if (result.dockerRefused === true) return NEEDS_DOCKER;
  if (result.timedOut)
    return `The dev login command did not finish in ${String(DEV_LOGIN_TIMEOUT_MS / 1000)} seconds`;
  if (result.aborted) return 'The dev login was stopped';
  if (result.exitCode !== 0)
    return `The dev login command failed (exit ${String(result.exitCode)})`;
  return null;
}

/**
 * Where a picture is taken: the project's shared app, or a separate copy's own app, whose dev login
 * runs in the copy's folder with the copy's id so it signs in to the copy's databases.
 */
export interface PictureSite {
  /** A copy's Compose publisher belongs to one launch, not to every session with this copy id. */
  readonly held?: () => Promise<boolean>;
  readonly appUrl: AppUrl;
  readonly copy: TaskCopy | null;
}

/** What running a dev login leads to: the address it printed to sign in at, or why it did not. */
export type LoginRun = { readonly ok: true; readonly url: string } | SignInFailure;

/**
 * Runs the project's dev login and reads the sign-in address it printed. The command is told the address
 * it signs in on (`TENDB_APP_URL`, `PORT`) and where it runs (`TENDB_PLACE`; `TENDB_COPY_ID` names the copy and is unset outside one).
 * The address carries a token: it is handed to the caller and never logged.
 */
export async function runDevLogin(
  deps: SignInDeps,
  project: SignInProject,
  signal: AbortSignal,
  site?: PictureSite,
): Promise<LoginRun> {
  const appUrl = site?.appUrl ?? project.appUrl;
  const copy = site?.copy ?? null;
  const devLoginCommand =
    copy === null ? folderCommand(project.devLoginCommand) : copySignInCommand(project);
  if (appUrl === null) return failed(SignInStep.Setup, 'The project has no app address');
  if (devLoginCommand === null)
    return failed(SignInStep.Setup, 'The project has no dev login command');
  const dir = browserDir(deps.dataDir, project.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logPath = join(dir, `login-${String(deps.now())}.log`);
  // Made before the command runs, so the runner's write keeps this mode.
  closeSync(openSync(logPath, 'wx', 0o600));
  let url: string | null;
  let printed: string;
  try {
    const result = await deps.gate.run({
      project: {
        repoPath: copy?.folder ?? project.repoPath,
        sandboxLoopback: project.sandboxLoopback,
        sandboxDocker: project.sandboxDocker,
      },
      command: devLoginCommand,
      logPath,
      timeoutMs: DEV_LOGIN_TIMEOUT_MS,
      env: deps.sessionEnv(),
      rules: deps.rules(project),
      checkouts: deps.checkouts(),
      copyId: copy?.copyId ?? null,
      appUrl,
      signal,
    });
    const problem = devLoginProblem(result);
    if (problem !== null) {
      const failure = failed(SignInStep.Command, problem, {
        exitCode: result.timedOut || result.aborted ? null : result.exitCode,
        output: loginOutputTail(result.tail),
      });
      return result.dockerRefused === true ? { ...failure, dockerRefused: true } : failure;
    }
    printed = readFileSync(logPath, 'utf8');
    url = parseLoginUrl(appUrl, printed);
  } finally {
    rmSync(logPath, { force: true });
  }
  const elsewhere = url === null ? otherLoginOrigin(appUrl, printed) : null;
  if (url === null)
    return failed(
      elsewhere === null ? SignInStep.Command : SignInStep.Origin,
      elsewhere === null
        ? `The dev login command printed no address on ${appUrl}`
        : `The dev login command printed an address on ${elsewhere}, not on ${appUrl}: it signs in to another app than this one`,
      {
        exitCode: 0,
        output: loginOutputTail(printed),
      },
    );
  return { ok: true, url };
}

/**
 * Runs the project's dev login and opens what it printed; keeps the storage state it leads to. A run
 * that got as far as the command says how it went: passed only once the browser is signed in.
 */
export async function signIn(
  deps: SignInDeps,
  project: SignInProject,
  signal: AbortSignal,
  site?: PictureSite,
): Promise<SignInResult> {
  const first = await signInOnce(deps, project, signal, site);
  const result = first.ok || site?.copy ? first : await withStrayCheckout(deps, project, first);
  const command = site?.copy ? copySignInCommand(project) : project.devLoginCommand;
  if (command !== null && !signal.aborted && (result.ok || result.step !== SignInStep.Setup))
    deps.ran?.(project.id, AppCommandIntent.SignIn, command, {
      ok: result.ok,
      where: site?.copy ? CommandRunPlace.Copy : CommandRunPlace.Folder,
      problem: result.ok ? null : result.problem,
      output: result.ok ? '' : result.output,
      appUrl: project.appUrl,
    });
  return result;
}

/** The longest folder a stray-checkout sentence names. */
const STRAY_PATH_CHARS = 120;

/**
 * A failed sign-in at the shared app, when the stack answering its port runs files from another checkout
 * than the builder's folder: the sentence says so, since that is why the sign-in can't work.
 */
async function withStrayCheckout(
  deps: SignInDeps,
  project: SignInProject,
  failure: SignInFailure,
): Promise<SignInFailure> {
  if (project.appUrl === null) return failure;
  const port = Number(new URL(project.appUrl).port);
  if (!Number.isInteger(port) || port <= 0) return failure;
  try {
    const stray = strayWorkingDir(await deps.stacks.stackOnPort(port), [
      project.repoPath,
      realOrSelf(project.repoPath),
    ]);
    if (stray === null) return failure;
    const shown = stray.length > STRAY_PATH_CHARS ? `${cutWhole(stray, STRAY_PATH_CHARS)}…` : stray;
    return {
      ...failure,
      problem: visibleLine(
        `${project.name ?? 'The project'}'s shared app runs files from ${shown}${existsSync(stray) ? '' : ', a folder that is gone'}, not your folder; start it again from your folder`,
      ),
    };
  } catch {
    return failure;
  }
}

async function signInOnce(
  deps: SignInDeps,
  project: SignInProject,
  signal: AbortSignal,
  site?: PictureSite,
): Promise<SignInResult> {
  const result = await exchangeLogin(deps, project, signal, site, site?.held);
  if (result.ok && site?.held === undefined)
    writeStorageState(deps.dataDir, project.id, result.state, site?.copy?.copyId ?? null);
  return result;
}

/**
 * Runs the dev login and opens what it printed in the camera, giving the storage state it leads to.
 * Nothing is kept and nothing is recorded: a caller that keeps the state writes it itself.
 */
export async function exchangeLogin(
  deps: Omit<SignInDeps, 'ran'>,
  project: SignInProject,
  signal: AbortSignal,
  site?: PictureSite,
  holdsPublisher?: () => Promise<boolean>,
): Promise<SignInResult> {
  const appUrl = site?.appUrl ?? project.appUrl;
  if (site?.held !== undefined && !(await site.held().catch(() => false)))
    return failed(SignInStep.Setup, APP_NOT_HELD_PROBLEM);
  const login = await runDevLogin(deps, project, signal, site);
  if (!login.ok) return login;
  // The command's address carries a credential. Proof from before the command never authorizes opening it.
  if (holdsPublisher !== undefined && !(await holdsPublisher().catch(() => false))) {
    return failed(SignInStep.Browser, APP_NOT_HELD_PROBLEM, { exitCode: 0, output: '' });
  }
  const { url } = login;
  if (appUrl === null) return failed(SignInStep.Setup, 'The project has no app address');
  let state: StorageState;
  try {
    state = await deps.camera.signIn({
      appUrl,
      url,
      signal,
      ...(holdsPublisher === undefined ? {} : { held: holdsPublisher }),
    });
  } catch (error) {
    // The camera's message may carry the address, and with it the token: only its reason is kept.
    const reason = error instanceof SignInError && error.reason !== null ? `: ${error.reason}` : '';
    return failed(
      SignInStep.Browser,
      `The browser could not sign in at the address the dev login printed${reason}`,
      { exitCode: 0, output: '' },
    );
  }
  // The browser state contains the app's session. It is returned only to the launch still holding its publisher.
  if (holdsPublisher !== undefined && !(await holdsPublisher().catch(() => false))) {
    return failed(SignInStep.Browser, APP_NOT_HELD_PROBLEM, { exitCode: 0, output: '' });
  }
  // A run the project's change aborted holds a state for another address or command: none is kept.
  if (signal.aborted) {
    return failed(SignInStep.Browser, 'The dev login was stopped', { exitCode: 0, output: '' });
  }
  return { ok: true, state };
}

/**
 * At start-up: removes the dev login and setup-action logs a stopped daemon left; they can hold
 * sign-in tokens.
 */
export function sweepLoginLogs(dataDir: string): number {
  const root = join(dataDir, 'browser');
  if (!existsSync(root)) return 0;
  let removed = 0;
  for (const project of readdirSync(root, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    for (const name of readdirSync(join(root, project.name)))
      if (/^(login|copy-app|copy-setup)-\d+\.log$/.test(name)) {
        rmSync(join(root, project.name, name), { force: true });
        removed += 1;
      }
  }
  return removed;
}
