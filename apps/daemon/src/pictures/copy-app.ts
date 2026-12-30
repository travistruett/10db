import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AppCommandIntent,
  AppUrl,
  CommandRunPlace,
  appPortOf,
  copyStartCommand,
  fillProjectFileUrl,
  isDaemonAddress,
  type ProjectDto,
} from '@10db/contracts';
import { copyAppPort, systemCommandLines, systemProcessTable } from '../sandbox';
import type { RunningCommand } from '../verify';
import { copyStackProblem } from './copy-stack-ready';
import type { TaskCopy } from './copy-task';
import { processesFrom, servesAlone } from './foreground-server';
import type { SignInDeps, SignInProject } from './sign-in';
import { loginOutputTail } from './sign-in-output';
import { browserDir } from './storage-state';

// A separate copy's own app: the project's start command (`copyStartCommand`), run in the copy's folder under the gate's
// sandbox with the copy's id, starts the copy's app when it is not running and prints its address last.
// Pictures of the copy's work are then taken there, before it lands. Its output may name the copy's
// databases, so its log is kept as a dev login's is: 0600 under the data directory, removed once read.

/**
 * The longest a copy's app may take to come up and print its address. A command may rebuild a database
 * template for the copy's migrations first, which takes minutes.
 */
const COPY_APP_TIMEOUT_MS = 20 * 60_000;

/** The most of its last output line a timed-out command's problem quotes. */
const LAST_LINE_CHARS = 200;

/** How long a copy's app has to answer at the address it was told, when its command printed none. */
const COPY_APP_ANSWER_MS = 180_000;
const COPY_APP_PROBE_EVERY_MS = 1_000;
/** How long an address the command printed has to answer: it said the app is there, so past this it is believed. */
const COPY_APP_NAMED_ANSWER_MS = 30_000;
/**
 * How many looks in a row must find a running command's server alone, and how far apart: between two steps of a
 * script (a migration, then a seed) there is a moment when only the server it backgrounded runs.
 */
const SERVES_ALONE_LOOKS = 3;
const SERVES_ALONE_EVERY_MS = 250;
/**
 * A look reads every process and socket of the Mac, and a command that is never alone is looked at until it runs out
 * of time: past the first minute that something answers, the looks that found it busy are further apart.
 */
const SERVES_ALONE_OFTEN_MS = 60_000;
const SERVES_ALONE_LATER_EVERY_MS = 5_000;

/** How the builder's failure words name the command, by where it comes from. */
const FROM_SETTINGS = 'The App Start Command, run in a copy,';
const FROM_FILE = 'The app command in 10db.json, run in a copy,';
const FROM_PROFILE = 'The copy profile in 10db.json, run in a copy,';

/** What running the start command in a copy needs of its project. */
export type CopyAppProject = SignInProject & Pick<ProjectDto, 'appStartCommand' | 'copiesRunApp'>;

export type CopyAppResult =
  | {
      readonly ok: true;
      readonly appUrl: AppUrl;
      /** Milliseconds from running the command to reading the address it printed: the stack's start-to-ready time. */
      readonly readyMs: number;
      /** Everything the command printed, unmasked: a reader shows only what it masks. */
      readonly printed: string;
      /**
       * Only for a run given `app.onSpawn`: removes the run's sandbox temp dir, which the app it left
       * running still uses. Call it once those processes are ended.
       */
      readonly release?: () => Promise<void>;
    }
  | {
      readonly ok: false;
      /** A sentence saying what went wrong, by itself. */
      readonly problem: string;
      readonly output: string;
      /** The command ran out of time; its output ends with the line it was on. */
      readonly timedOut?: true;
      /** The sandbox refused the command Docker: the machine's setting, not the project's command. */
      readonly dockerRefused?: true;
      /** As on success: set when the run left processes up that the caller must end first. */
      readonly release?: () => Promise<void>;
    };

/** The loopback origin the command's last non-empty line names; null when it names none. */
export function printedAddress(output: string): AppUrl | null {
  const last = output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .at(-1);
  if (last === undefined) return null;
  // An origin printed with its root slash (`http://127.0.0.1:9100/`) is that origin; any other path is refused.
  const parsed = AppUrl.safeParse(
    last.endsWith('/') && !last.endsWith('//') ? last.slice(0, -1) : last,
  );
  return parsed.success ? parsed.data : null;
}

/** Whether `url` answers within `waitMs`, or before the run is stopped. */
async function answersInTime(
  deps: SignInDeps,
  url: AppUrl,
  signal: AbortSignal,
  waitMs: number,
): Promise<boolean> {
  const deadline = deps.now() + waitMs;
  while (!signal.aborted) {
    if (await deps.answers(url)) return true;
    if (deps.now() >= deadline) return false;
    // A stop ends the wait at once; the loop's own check then answers.
    await delay(COPY_APP_PROBE_EVERY_MS, undefined, { signal }).catch(() => undefined);
  }
  return false;
}

/**
 * Whether a command that has not exited is itself the app at `url`: a dev server in the foreground, which answers
 * there and is all the command runs. Looked at until it is, or the command exits or is ended.
 */
async function servesInForeground(
  deps: SignInDeps,
  url: AppUrl,
  { pid, inSandbox, over }: RunningCommand,
): Promise<boolean> {
  const port = appPortOf(url);
  let firstLookAt: number | null = null;
  const alone = async (): Promise<boolean> => {
    if (!(await deps.answers(url))) return false;
    firstLookAt ??= deps.now();
    try {
      const listeners = await deps.listeners();
      const rows = await systemProcessTable();
      const shells = inSandbox
        ? rows.filter((row) => row.ppid === pid).map((row) => row.pid)
        : [pid];
      const commandLines = await systemCommandLines([...processesFrom(rows, shells)]);
      return servesAlone({ rows, commandLines, listeners, port, shells });
    } catch {
      // A reading that failed shows nothing; the next look takes its own.
      return false;
    }
  };
  const nextLookIn = (looks: number): number => {
    if (looks > 0) return SERVES_ALONE_EVERY_MS;
    return firstLookAt !== null && deps.now() - firstLookAt >= SERVES_ALONE_OFTEN_MS
      ? SERVES_ALONE_LATER_EVERY_MS
      : COPY_APP_PROBE_EVERY_MS;
  };
  for (let looks = 0; !over.aborted;) {
    looks = (await alone()) ? looks + 1 : 0;
    if (looks === SERVES_ALONE_LOOKS) return true;
    await delay(nextLookIn(looks), undefined, { signal: over }).catch(() => undefined);
  }
  return false;
}

/** A pass's copy app: the port 10db picked, and the copy's env files tracked at its start, opened for reading. */
export interface CopyAppServing {
  readonly port: number;
  readonly envFiles: readonly string[];
  /**
   * Given, the command's processes stay up after it exits 0 (a started app outlives its command) or while it
   * serves the app itself, and this is told their process group's leader so the caller can end them; the caller
   * then owns them.
   */
  readonly onSpawn?: (pid: number) => void;
  /**
   * Told the path of the run's output log once it exists, while the command runs; the log is removed when
   * the run ends. Its content is unmasked: a reader shows only what it masks.
   */
  readonly onLog?: (path: string) => void;
}

/**
 * Runs the project's start command in the copy and finds where the app answers. The command gets
 * `PORT` and the app address set to that port: `app`'s for a pass's copy, with its env files open for
 * reading, and the copy's own (`copyAppPort`) for a local or pull-request copy. A command that picks
 * its own port says where it answers on its last line; one that prints no address is taken to serve on
 * the one it was told. Either way it is up once something answers there. A command that doesn't return, being
 * the app's server itself, is up once it answers at the address it was told and runs nothing else.
 */
export async function runCopyApp(
  deps: SignInDeps,
  project: CopyAppProject,
  copy: TaskCopy,
  daemonPort: number,
  signal: AbortSignal,
  app?: CopyAppServing,
): Promise<CopyAppResult> {
  const command = copyStartCommand(project);
  if (command === null)
    return {
      ok: false,
      problem: 'The project has no App Start Command that runs in copies',
      output: '',
    };
  const result = await startCopyApp(deps, project, command, copy, daemonPort, signal, app);
  if (!signal.aborted)
    deps.ran?.(project.id, AppCommandIntent.Start, command, {
      ok: result.ok,
      where: CommandRunPlace.Copy,
      problem: result.ok ? null : result.problem,
      output: result.ok ? '' : result.output,
      appUrl: project.appUrl,
    });
  return result;
}

async function startCopyApp(
  deps: SignInDeps,
  project: CopyAppProject,
  command: string,
  copy: TaskCopy,
  daemonPort: number,
  signal: AbortSignal,
  app?: CopyAppServing,
): Promise<CopyAppResult> {
  const startedAt = deps.now();
  const fileApp = project.repoFile?.actions.app;
  const profile = project.repoFile?.copy ?? null;
  const inCopy =
    profile !== null ? FROM_PROFILE : fileApp === undefined ? FROM_SETTINGS : FROM_FILE;
  const dir = browserDir(deps.dataDir, project.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logPath = join(dir, `copy-app-${String(deps.now())}.log`);
  // Made before the command runs, so the runner's write keeps this mode.
  closeSync(openSync(logPath, 'wx', 0o600));
  app?.onLog?.(logPath);
  const port = app?.port ?? copyAppPort(copy.copyId);
  const told = AppUrl.parse(
    fileApp?.url === undefined || profile !== null
      ? `http://127.0.0.1:${String(port)}`
      : fillProjectFileUrl(fileApp.url, { port, copyId: copy.copyId }),
  );
  let printed: string;
  let stillRunning = false;
  let release: (() => Promise<void>) | undefined;
  // Kept for every failure after the run: a command that swallows a refusal fails later, at its address.
  let refusal: { readonly dockerRefused?: true } = {};
  try {
    const result = await deps.gate.run({
      project: {
        repoPath: copy.folder,
        sandboxLoopback: project.sandboxLoopback,
        sandboxDocker: project.sandboxDocker,
      },
      command,
      logPath,
      timeoutMs: COPY_APP_TIMEOUT_MS,
      env: deps.sessionEnv(),
      rules: deps.rules(project),
      checkouts: deps.checkouts(),
      copyId: copy.copyId,
      // Every copy's app is told its port and address, so one saved command serves a pass's copy and a
      // lane's: a pass's is the port 10db picked, with its tracked env files readable, a lane's its own.
      appPort: port,
      ...(app === undefined ? {} : { dotEnvReadable: app.envFiles }),
      ...(app?.onSpawn === undefined
        ? {}
        : {
            onSpawn: app.onSpawn,
            keepProcesses: true,
            // A profile's stack is Docker's to run, so its command never serves the app itself.
            ...(profile === null
              ? { cameUp: (running: RunningCommand) => servesInForeground(deps, told, running) }
              : {}),
          }),
      signal,
    });
    release = result.release;
    stillRunning = result.stillRunning === true;
    if (result.dockerRefused === true) refusal = { dockerRefused: true };
    if (result.timedOut) {
      const output = loginOutputTail(result.tail);
      const last = output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .at(-1);
      return {
        ok: false,
        problem: `${inCopy} ran out of time after ${String(COPY_APP_TIMEOUT_MS / 60_000)} minutes${last === undefined ? '' : ` while: ${last.slice(0, LAST_LINE_CHARS)}`}`,
        output,
        timedOut: true,
        ...refusal,
        ...(release === undefined ? {} : { release }),
      };
    }
    if (result.aborted) return { ok: false, problem: `${inCopy} was stopped`, output: '' };
    if (profile !== null && result.dockerRefused === true)
      return {
        ok: false,
        problem: `${inCopy} needs Docker: turn on Allow Docker in Settings › Sandbox`,
        output: '',
        ...refusal,
      };
    if (result.exitCode !== 0)
      return {
        ok: false,
        problem: `${inCopy} failed (exit ${String(result.exitCode)})`,
        output: loginOutputTail(result.tail),
        ...refusal,
      };
    try {
      printed = readFileSync(logPath, 'utf8');
    } catch {
      return {
        ok: false,
        problem: `What ${inCopy.replace('The', 'the')} printed could not be read`,
        output: '',
        ...refusal,
        ...(release === undefined ? {} : { release }),
      };
    }
  } finally {
    rmSync(logPath, { force: true });
  }
  // An answer 10db refuses is a failed start: the caller ends the group it tracked, then releases the temp dir.
  const kept = release === undefined ? {} : { release };
  const refused = (problem: string, output: string): CopyAppResult => ({
    ok: false,
    problem,
    output,
    ...refusal,
    ...kept,
  });
  // A profile's stack publishes on the port 10db picked, so a printed line says nothing; nor does the last line so
  // far of a server that was found at the address it was told.
  const named = profile === null && !stillRunning ? printedAddress(printed) : null;
  const appUrl = named ?? told;
  if (isDaemonAddress(appUrl, daemonPort)) return refused(`${inCopy} named 10db's own port`, '');
  // The shared app is not the copy's: its pictures would show the builder's folder, not the copy.
  if (appUrl === project.appUrl)
    return refused(`${inCopy} printed the project's own app address`, '');
  if (profile !== null) {
    const problem = await copyStackProblem(
      deps,
      profile,
      copy,
      port,
      appUrl,
      startedAt + COPY_APP_TIMEOUT_MS,
      signal,
    );
    if (problem !== null) return refused(problem, loginOutputTail(printed));
  } else if (named !== null) {
    // A command can print its address before the server it left running listens there: a caller that was told
    // the app is up would find nothing. A page slower than the wait is no failure.
    await answersInTime(deps, appUrl, signal, COPY_APP_NAMED_ANSWER_MS);
    if (signal.aborted) return refused(`${inCopy} was stopped`, loginOutputTail(printed));
  } else if (!(await answersInTime(deps, appUrl, signal, COPY_APP_ANSWER_MS)))
    return refused(
      signal.aborted
        ? `${inCopy} was stopped`
        : `${inCopy} printed no address, and nothing answered at ${appUrl} within ${String(COPY_APP_ANSWER_MS / 1000)} seconds`,
      loginOutputTail(printed),
    );
  return {
    ok: true,
    appUrl,
    readyMs: Math.max(0, deps.now() - startedAt),
    printed,
    ...kept,
  };
}
