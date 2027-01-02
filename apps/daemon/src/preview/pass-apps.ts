import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AppUrl,
  AreaRole,
  copyStartCommand,
  EventType,
  folderCommand,
  PassCopyState,
  PassCopyWaitKind,
  PassNoticeKind,
  PassState,
  ScreenTheme,
  VerifyStep,
  VerifyThrough,
  type AppAnswer,
  type AppBudgetAsk,
  type AppVerdict,
  type CopyId,
  type PassCopyWait,
  type PassId,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  clearPassNotice,
  getPass,
  getPassProgress,
  getProject,
  listPassTasks,
  passCopyFacts,
  patchPassCopy,
  patchProject,
  setPassNotice,
} from '@10db/db';
import {
  AppStartWhy,
  createAppVerifier,
  VerifyStoppedError,
  type AppStart,
  type AppVerifier,
} from '../app-verify';
import type { Clock, Timer } from '../clock';
import { passAppProject } from '../project-file';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { areaMatches } from '../guard';
import { postNotice } from '../inbox';
import type { LoadGuard } from '../load';
import type { Logger } from '../log';
import {
  firstRoutedPage,
  forgetCopyStorageState,
  loginOutputTail,
  maskedProse,
  runCopyApp,
  runSetupAction,
  signIn,
  trackedEnvFiles,
  type PageCamera,
  type SignInDeps,
} from '../pictures';
import type { GateResult, GateRunner } from '../verify';
import { composeFilesOf, composeHoldsWeb } from './compose-web';
import { freePort as anyFreePort } from './free-port';
import { maskedLogTail, maskedTail } from './log-tail';
import { openPreviewLedger, type PreviewLedger, type PreviewLedgers } from './preview-ledger';
import { exitedWithin, NO_TIMEOUT_MS } from './preview-process';
import { statusAt as defaultStatusAt } from './probe';
import {
  AGAIN_AFTER_MS,
  CHECK_AGAIN_AFTER_MS,
  RESTART_WINDOW_MS,
  RESTARTS_IN_WINDOW,
  restartsLeft,
} from './restart-budget';
import { Framework, inferServeCommand, webPackageOf } from './serve-command';
import { readServePackages } from './serve-inputs';

// A pass's app runs in the pass's own copy, on a port 10db picks, one per pass (spec §5): the project's
// copy app command (started), else a command that keeps running and serves on `PORT` (served). It is
// up when the pass's first page route answers below 500; the sign-in and the first page are the pass's
// `verify`, which leaves the copy ready whatever it finds. Its processes are in a ledger, an exit while
// wanted is started again within a budget, and the pass's header says only what needs a look.

/** The header's one notice about the app; a later one replaces it. */
const NOTICE_ID = 'preview-server';
/** The pass's notice while 10db restarts for an update; the app's start clears it once it answers. */
const UPDATING =
  "10db is updating, which restarts the Workbench copy's app; it is back in about a minute.";
/** The output lines a stopped app's notice keeps. */
const TAIL_LINES = 20;
/** How many looks at a 500 make a served app a stack that needs its setup. */
const SERVER_ERROR_LOOKS = 3;
/** The most a compose file read for the stack rule weighs. */
const MAX_COMPOSE_BYTES = 256 * 1024;

export interface PassAppTiming {
  /** How long a started app may take to answer a page below 500. */
  readonly healthWithinMs: number;
  /** How often a starting app's page is looked at. */
  readonly probeEveryMs: number;
  /** The pause before an app that exited is started again. */
  readonly restartAfterMs: number;
  /** How long a stopped app may take to exit before its tree is ended without it. */
  readonly stopWithinMs: number;
}

const DEFAULT_TIMING: PassAppTiming = {
  healthWithinMs: 3 * 60_000,
  probeEveryMs: 2_000,
  restartAfterMs: 2_000,
  stopWithinMs: 10_000,
};

/** How a pass's app came up: answering at `appUrl` (null: the project shows no app), or why not. */
export type PassAppUp =
  | { readonly up: true; readonly appUrl: AppUrl | null }
  | {
      readonly up: false;
      /** The served app came up but its pages need a stack, or the repository shows one. */
      readonly stack: boolean;
      readonly problem: string;
      readonly tried: readonly string[];
      readonly tail: string;
      /** The start does not fit in memory: what the builder is asked (the copy waits meanwhile). */
      readonly ask?: AppBudgetAsk;
      /** The 10db.json setup action failed, so the app was never started. */
      readonly setupAction?: true;
      /** The app was run and did not come up: what it needs may only be late, so another start may work. */
      readonly ran?: true;
    };

/** What a pass's app asks of the copy apps' memory budget before it starts (the app runtime's). */
export interface PassStart {
  readonly passId: PassId;
  readonly projectId: ProjectId;
  /** The pass's copy folder, which says whether its app brings containers. */
  readonly folder: string;
  readonly answer?: AppAnswer;
}

export type PassAdmitted =
  | { readonly ok: true }
  | { readonly ok: false; readonly problem: string; readonly ask: AppBudgetAsk | null };

export interface PassBudget {
  /** Lets the start in, or says why not; `onWait` is called once when the builder chose to wait. */
  admitPass(start: PassStart, signal: AbortSignal, onWait: () => void): Promise<PassAdmitted>;
  /** The pass's app stopped: what it reserved is free. */
  releasePass(passId: PassId): void;
}

export interface PassApps {
  /**
   * Starts the pass's app when it isn't running and waits until it answers or fails; `appUrl` null: no app.
   * A start that does not fit in memory is `up: false` with an `ask`, and an `answer` replies to it.
   */
  ensure(passId: PassId, signal: AbortSignal, answer?: AppAnswer): Promise<PassAppUp>;
  /** Runs the steps after the app in the pass's chain; writes a verdict on every exit unless superseded. */
  verify(passId: PassId, signal: AbortSignal): Promise<AppVerdict | null>;
  restart(passId: PassId): Promise<void>;
  stop(passId: PassId): Promise<void>;
  /** The pass's app address while it answers. */
  address(passId: PassId): AppUrl | null;
  /**
   * The pass's note (`copyNote`), then the last lines its app command has printed so far, masked; with no
   * note, empty when no command is running for the pass or it has printed nothing.
   */
  copyLog(passId: PassId): Promise<string>;
  /** Sets what `copyLog` says above the command's output, such as a file the cut left out; null clears it. */
  copyNote(passId: PassId, note: string | null): void;
}

/** Where a pass's copy command output is read from: its running log's path, or what it printed once it returned. */
type CopyLogSource = { readonly path: string } | { readonly tail: string };

/** What the daemon holds: the pass copy's view of the apps, and the shutdown's way to end all of them. */
export interface RunningPassApps extends PassApps {
  /**
   * Stops every app and start this holds, whatever its pass's row says now: a pass that is no longer live
   * (abandoned, closed) can still have an app that was never stopped, and none may outlive the daemon.
   */
  stopAll(): Promise<void>;
  /**
   * The ledger naming the processes of the pass's app while it answers; null otherwise, and where no ledger is
   * kept. A restart opens a new one.
   */
  ledgerPath(passId: PassId): string | null;
  /** The name of the 10db.json setup action running in the pass's copy now; null while none runs. */
  setupAction(passId: PassId): string | null;
  /**
   * Tells each pass whose app answers that 10db is about to restart for an update, which stops the app;
   * the notice goes once the app answers again. `withdraw` takes it back when the install did not go
   * ahead.
   */
  announceUpdate(): void;
  withdrawUpdate(): void;
}

export interface PassAppsDeps {
  readonly gate: GateRunner;
  readonly state: StateStore;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly dataDir: string;
  readonly daemonPort: () => number;
  /** What the copy app command's run needs: the gate runner's env, rules and checkouts, and the browser. */
  readonly signIn: SignInDeps;
  /** Loads the first page for the verify. */
  readonly camera: Pick<PageCamera, 'shoot'>;
  /** The copy apps' memory budget, which a pass's app starts under. */
  readonly budget: PassBudget;
  /** Holds a page's further check while the Mac is overloaded; nothing holds it by default. */
  readonly hold?: Pick<LoadGuard, 'untilClear'>;
  /** Reads the start commit: its files, its manifests and its compose files; a copy's own commit. */
  readonly git: Pick<Git, 'filesAt' | 'fileAt' | 'head'>;
  /** Where its processes are remembered for a later start to reap; null keeps no ledger. */
  readonly ledgers?: PreviewLedgers | null;
  /** The status a page answers with, null for none; a real look by default. */
  readonly statusAt?: (appUrl: string, route: string) => Promise<number | null>;
  /** A loopback port nothing listens on, `preferred` when it is free; the system's pick by default. */
  readonly freePort?: (preferred: number | null) => Promise<number>;
  readonly timing?: Partial<PassAppTiming>;
}

/** What 10db runs for a pass, and how it says so in words. */
type Plan =
  | { readonly kind: 'none'; readonly why: 'no_app' | 'cannot_tell' }
  | { readonly kind: 'stack'; readonly tried: string }
  | { readonly kind: 'started'; readonly tried: string }
  | {
      readonly kind: 'served';
      readonly command: string;
      readonly tried: string;
      /** An inferred command that names `PORT`: saved as the project's preview command once it is healthy. */
      readonly save?: string;
    };

interface Served {
  readonly abort: AbortController;
  /** Settles once the command exited and its ledger let go. */
  readonly done: Promise<void>;
  readonly ledger: PreviewLedger | null;
  /** True for a started app: its command returned, or is the server itself, and what runs is the ledger's to end. */
  readonly kept?: true;
  /** Removes what the started app's run still used, once its processes are ended. */
  release?: () => Promise<void>;
  /** How an exit nobody asked for ended; undefined while it runs. */
  exit?: { readonly result: GateResult | null };
}

interface Entry {
  readonly passId: PassId;
  readonly projectId: ProjectId;
  readonly abort: AbortController;
  readonly folder: string;
  readonly copyId: CopyId;
  readonly port: number;
  readonly envFiles: readonly string[];
  readonly route: string;
  /** The served command; null for a started app. */
  readonly command: string | null;
  appUrl: AppUrl | null;
  /** The log the pass's app command is writing now (unmasked: read through `copyLog`); null when none runs. */
  logPath: string | null;
  /** What the command printed, masked, once it returned: the health wait that follows still shows it. */
  lastTail: string | null;
  /** The command's exits within the budget's window. */
  exits: number[];
  /** True once the app answered healthy; an exit before that is the start's to report. */
  healthy: boolean;
  served: Served | null;
}

type Health =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly stack: boolean;
      readonly reason: 'exited' | 'silent' | 'error' | 'stopped';
      readonly tail: string;
    };

const tailOf = (output: string): string =>
  loginOutputTail(output.trim().split('\n').slice(-TAIL_LINES).join('\n'));

const FRAMEWORK_WORDS: Readonly<Record<Framework, string>> = {
  [Framework.Vite]: 'Vite dev server',
  [Framework.Next]: 'Next dev server',
  [Framework.Astro]: 'Astro dev server',
  [Framework.Nuxt]: 'Nuxt dev server',
  [Framework.Webpack]: 'webpack dev server',
  [Framework.ReactScripts]: 'React dev server',
  [Framework.Other]: "project's dev script",
};

const isStopped = (signal: AbortSignal): boolean => signal.aborted;

const STOPPED_UP = { up: false, stack: false, problem: 'Stopped', tried: [], tail: '' } as const;
const STOPPED: PassAppUp = STOPPED_UP;

export function createPassApps(deps: PassAppsDeps): RunningPassApps {
  const { db } = deps.state;
  const timing = { ...DEFAULT_TIMING, ...deps.timing };
  const statusAt = deps.statusAt ?? defaultStatusAt;
  const pick = deps.freePort ?? anyFreePort;
  const log = deps.logger;
  const entries = new Map<PassId, Entry>();
  /** What the 10db.json setup action prints, or printed when it failed, by pass. */
  const setupLogs = new Map<PassId, CopyLogSource>();
  /** What the cut said of each pass's copy, masked; kept apart because a command's output replaces `setupLogs`. */
  const copyNotes = new Map<PassId, string>();
  /**
   * The 10db.json setup actions that ran to the end in each pass's copy, by pass and command, so a
   * restart of the app does not run one again in this daemon run.
   */
  const setupsDone = new Set<string>();
  /** The name of the 10db.json setup action each pass's copy is running now. */
  const setupsRunning = new Map<PassId, string>();
  /** Startup, restart and verification always resolve the same saved choice for this pass. */
  const projectOf = (passId: PassId, projectId: ProjectId): ProjectDto =>
    passAppProject(db, passId, getProject(db, projectId));
  /** One start, restart or stop of a pass at a time. */
  const chains = new Map<PassId, Promise<unknown>>();
  /** What each pass's starts in the chain run under, so a stop ends them before it waits its turn. */
  const wanted = new Map<PassId, Set<AbortController>>();
  const now = (): number => deps.clock.now().getTime();
  /** The starts in a row that left each pass's app down, and the next one's timer while one is booked. */
  const tries = new Map<PassId, { readonly failed: number; readonly next: Timer | null }>();
  /** Set at shutdown: a start that ends after it books nothing. */
  let closing = false;
  /** The check of each pass's app that runs now: a newer one ends the older, which then writes nothing. */
  const verifies = new Map<PassId, AbortController>();
  /** The further check of each pass whose first page failed, from when it is booked until it begins. */
  const rechecks = new Map<PassId, AbortController>();
  // The verifier records the dev login's run itself, once, with the step it failed at.
  const unrecorded: SignInDeps = { ...deps.signIn, ran: () => undefined };
  const verifierFor = (project: ProjectDto): AppVerifier =>
    createAppVerifier({
      project: (projectId) => (projectId === project.id ? project : getProject(db, projectId)),
      signIn: (signInProject, signal, site) => signIn(unrecorded, signInProject, signal, site),
      shoot: ({ appUrl, route, storageState, signal }) =>
        deps.camera.shoot({
          appUrl,
          route,
          viewport: project.screens.viewports[0] ?? { width: 1440, height: 900 },
          theme: project.screens.themes[0] ?? ScreenTheme.Default,
          storageState,
          devUi: null,
          signal,
        }),
      head: (folder) => deps.git.head(folder),
      now: () => deps.clock.now(),
      tail: loginOutputTail,
      prose: maskedProse,
      ...(deps.signIn.ran === undefined ? {} : { ran: deps.signIn.ran }),
    });

  function inChain<T>(passId: PassId, work: () => Promise<T>): Promise<T> {
    const run = (chains.get(passId) ?? Promise.resolve()).then(work, work);
    chains.set(
      passId,
      run.catch(() => undefined),
    );
    return run;
  }

  // The header notice.

  function notice(passId: PassId, kind: PassNoticeKind, text: string): void {
    const current = getPassProgress(db, passId).notices.find((n) => n.id === NOTICE_ID);
    if (current?.kind === kind && current.text === text) return;
    deps.state.write((ctx) => {
      setPassNotice(ctx, passId, {
        id: NOTICE_ID,
        kind,
        text,
        sendable: false,
        cardId: null,
        at: ctx.now,
      });
    });
  }

  function clearNotice(passId: PassId): void {
    if (!getPassProgress(db, passId).notices.some((n) => n.id === NOTICE_ID)) return;
    deps.state.write((ctx) => clearPassNotice(ctx, passId, NOTICE_ID));
  }

  /** Writes what the pass's copy waits for (null: nothing) and tells clients, when it changed. */
  function setWait(passId: PassId, wait: PassCopyWait | null): void {
    const current = getPass(db, passId).copy.wait;
    if (
      current === null
        ? wait === null
        : wait !== null &&
          current.kind === wait.kind &&
          current.since === wait.since &&
          JSON.stringify(current.ask) === JSON.stringify(wait.ask)
    )
      return;
    deps.state.write((ctx) => {
      const changed = patchPassCopy(ctx, passId, { wait });
      ctx.emit({
        type: EventType.PassChanged,
        entityType: 'pass',
        entityId: passId,
        data: { projectId: changed.projectId, copyState: changed.copy.state },
      });
    });
  }

  /** Waits for room in the copy apps' memory; a start that does not fit leaves its ask in the pass's copy. */
  async function admitted(
    passId: PassId,
    project: ProjectDto,
    folder: string,
    signal: AbortSignal,
    answer: AppAnswer | undefined,
  ): Promise<Extract<PassAppUp, { up: false }> | null> {
    const since = (): string => deps.clock.now().toISOString();
    const room = await deps.budget.admitPass(
      {
        passId,
        projectId: project.id,
        folder,
        ...(answer === undefined ? {} : { answer }),
      },
      signal,
      () => {
        setWait(passId, { kind: PassCopyWaitKind.Memory, since: since(), ask: null });
      },
    );
    if (room.ok) {
      setWait(passId, null);
      return null;
    }
    if (isStopped(signal)) return STOPPED_UP;
    if (room.ask !== null) {
      setWait(passId, { kind: PassCopyWaitKind.Memory, since: since(), ask: room.ask });
      return {
        up: false,
        stack: false,
        problem: room.ask.sentence,
        tried: [],
        tail: '',
        ask: room.ask,
      };
    }
    setWait(passId, null);
    return { up: false, stack: false, problem: room.problem, tried: [], tail: '' };
  }

  // Stopping.

  async function end(served: Served | null): Promise<void> {
    if (served === null) return;
    served.abort.abort();
    const exited = await exitedWithin(served.done, timing.stopWithinMs);
    // A descendant in a group of its own can hold the output open: the ledger ends the tree it saw.
    if (!exited || served.kept === true) await served.ledger?.end();
    // The run's temp dir goes only once nothing it started is left running.
    if (served.ledger?.pending() !== true)
      await served.release?.().catch((error: unknown) => {
        log.warn({ err: error }, 'a pass app run could not remove its temp dir');
      });
  }

  async function drop(passId: PassId): Promise<void> {
    const entry = entries.get(passId);
    if (entry === undefined) return;
    entries.delete(passId);
    entry.abort.abort();
    await end(entry.served);
    deps.budget.releasePass(passId);
    log.info({ passId }, 'a pass app was stopped');
  }

  function openLedger(passId: PassId): PreviewLedger | null {
    return deps.ledgers
      ? openPreviewLedger(deps.ledgers, (failure, error) => {
          log.warn({ passId, failure, err: error }, 'a pass app ledger failed');
        })
      : null;
  }

  // What to run.

  /**
   * Saves the command a served copy ran, once it was healthy, as the project's preview command, with one
   * Activity line; the value it replaces is in the line's body, behind Show More, so nothing is lost.
   */
  function saveServeCommand(project: ProjectDto, command: string): void {
    if (project.previewCommand === command) return;
    const before =
      project.previewCommand === null
        ? 'The project had no preview command.'
        : `The preview command it replaced: ${project.previewCommand}`;
    deps.state.write((ctx) => {
      if (getProject(ctx.tx, project.id).previewCommand !== project.previewCommand) return;
      patchProject(ctx, project.id, { previewCommand: command });
      postNotice(ctx, {
        projectId: project.id,
        taskId: null,
        key: `preview-command-set:${project.id}`,
        tone: 'info',
        line: '10db set the preview command so each copy serves on its own port',
        body: `${project.name}'s preview command now takes its port from PORT, so every Workbench copy can serve its own app.\n${before}`,
      });
    });
  }

  async function planOf(
    project: ProjectDto,
    pageAreas: ProjectDto['areas'],
    startSha: string,
    files: readonly string[],
  ): Promise<Plan> {
    if (copyStartCommand(project) !== null)
      return { kind: 'started', tried: "Ran the project's app start command in the copy" };
    if (project.appUrl === null) return { kind: 'none', why: 'no_app' };
    const packages = await readServePackages(deps.git, project.repoPath, startSha);
    const pageFiles = files.filter((file) =>
      pageAreas.some((area) => area.globs.some((glob) => areaMatches(file, glob))),
    );
    const web = webPackageOf(packages, pageFiles, project.previewCommand);
    if (web !== null) {
      const composes: { path: string; text: string }[] = [];
      for (const path of composeFilesOf(files)) {
        const read = await deps.git
          .fileAt(project.repoPath, startSha, path, MAX_COMPOSE_BYTES)
          .catch(() => null);
        if (read?.kind === 'file') composes.push({ path, text: read.text });
      }
      if (composeHoldsWeb(composes, web.dir))
        return {
          kind: 'stack',
          tried: "Read the repository's compose files, which run the web package in a container",
        };
    }
    if (project.previewCommand !== null && /\bPORT\b/.test(project.previewCommand))
      return {
        kind: 'served',
        command: project.previewCommand,
        tried: "Ran the project's preview command on its own port",
      };
    const inferred = web === null ? null : inferServeCommand(web, project.previewCommand);
    if (inferred !== null) {
      return {
        kind: 'served',
        command: inferred.command,
        tried: `Ran the ${FRAMEWORK_WORDS[inferred.framework]} on its own`,
        ...(inferred.namesPort ? { save: inferred.command } : {}),
      };
    }
    if (project.previewCommand !== null)
      return {
        kind: 'served',
        command: project.previewCommand,
        tried: "Ran the project's preview command with a port of its own",
      };
    return { kind: 'none', why: 'cannot_tell' };
  }

  function sayNoApp(project: ProjectDto, passId: PassId): void {
    log.info({ passId }, 'a pass has no app to run in its copy');
    deps.state.write((ctx) => {
      postNotice(ctx, {
        projectId: project.id,
        taskId: null,
        key: `pass-no-app:${passId}`,
        tone: 'info',
        line: `10db couldn't tell how to run ${project.name}'s app in a copy, so the open pages have no preview or pictures`,
        body: `${project.name} has an app address, but no preview command and no web package with a dev script, so 10db started no app in the Workbench copy.`,
      });
    });
  }

  // Starting and watching.

  /** Runs `command` in the entry's copy under the gate's sandbox, on the entry's port. */
  function launch(entry: Entry, command: string): Served {
    // Read now, so a relaunch runs under the switches as they stand.
    const project = projectOf(entry.passId, entry.projectId);
    const abort = new AbortController();
    const ledger = openLedger(entry.passId);
    let settle: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const served: Served = { abort, done, ledger };
    const logPath = join(deps.dataDir, 'preview', `pass-${entry.passId}.log`);
    entry.logPath = logPath;
    const finish = async (result: GateResult | null): Promise<void> => {
      await ledger?.end();
      if (!abort.signal.aborted) served.exit = { result };
      settle();
      if (entry.served === served) onExit(entry, served);
    };
    deps.gate
      .run({
        // No project id: 10db never turns the project's Docker on for the app's run.
        project: {
          repoPath: entry.folder,
          sandboxLoopback: project.sandboxLoopback,
          sandboxDocker: project.sandboxDocker,
        },
        command,
        logPath,
        timeoutMs: NO_TIMEOUT_MS,
        env: deps.signIn.sessionEnv(),
        rules: deps.signIn.rules(project),
        checkouts: deps.signIn.checkouts(),
        copyId: entry.copyId,
        appPort: entry.port,
        dotEnvReadable: entry.envFiles,
        signal: abort.signal,
        onSpawn: (pid) => {
          void ledger?.track(pid);
        },
      })
      .then(finish, (error: unknown) => {
        log.error({ passId: entry.passId, err: error }, 'a pass app could not run');
        return finish(null);
      });
    return served;
  }

  /** An exit nobody asked for, once the app was healthy: started again, or left with its notice. */
  function onExit(entry: Entry, served: Served): void {
    if (!entry.healthy || entry.abort.signal.aborted || entries.get(entry.passId) !== entry) return;
    const at = now();
    entry.exits = [...entry.exits, at].filter((exited) => at - exited <= RESTART_WINDOW_MS);
    log.warn({ passId: entry.passId }, 'a pass app exited');
    const { command } = entry;
    if (restartsLeft(entry.exits, at) && command !== null) {
      // A real timer on purpose: it paces a real child process.
      setTimeout(() => {
        if (entries.get(entry.passId) !== entry || entry.abort.signal.aborted) return;
        notice(entry.passId, PassNoticeKind.PreviewStarting, 'Starting the preview.');
        const again = launch(entry, command);
        entry.served = again;
        void clearWhenAnswering(entry, again);
      }, timing.restartAfterMs);
      return;
    }
    entry.healthy = false;
    // Nothing of it runs any more; a later start is let in again.
    deps.budget.releasePass(entry.passId);
    const result = served.exit?.result;
    const tail = result === undefined || result === null ? '' : tailOf(result.tail);
    notice(
      entry.passId,
      PassNoticeKind.PreviewStopped,
      `The preview stopped: it exited ${String(RESTARTS_IN_WINDOW + 1)} times in 10 minutes.${tail === '' ? '' : `\n${tail}`}`,
    );
  }

  /** Looks at the app until it answers again, then clears the notice; says so when that is slow. */
  async function clearWhenAnswering(entry: Entry, served: Served): Promise<void> {
    const startedAt = now();
    let late = false;
    for (;;) {
      // A real timer on purpose: it paces a real child process.
      await delay(timing.probeEveryMs);
      if (entry.served !== served || served.abort.signal.aborted || entry.abort.signal.aborted)
        return;
      if (entry.appUrl !== null && (await statusAt(entry.appUrl, entry.route)) !== null) {
        entry.healthy = true;
        clearNotice(entry.passId);
        // The app answers again: what lies after it is checked again.
        verify(entry.passId, entry.abort.signal).catch((error: unknown) => {
          log.warn({ passId: entry.passId, err: error }, 'a pass check could not run');
        });
        return;
      }
      if (!late && now() - startedAt > timing.healthWithinMs) {
        late = true;
        notice(
          entry.passId,
          PassNoticeKind.PreviewStarting,
          'The preview runs, but nothing answers yet.',
        );
      }
    }
  }

  /** Looks at the first page route until it answers below 500. */
  async function waitHealthy(
    entry: Entry,
    project: ProjectDto,
    appUrl: AppUrl,
    signal: AbortSignal,
  ): Promise<Health> {
    const deadline = now() + timing.healthWithinMs;
    let serverErrors = 0;
    for (;;) {
      if (signal.aborted) return { ok: false, stack: false, reason: 'stopped', tail: '' };
      const status = await statusAt(appUrl, entry.route);
      if (status !== null && status < 500) return { ok: true };
      serverErrors = status === null ? 0 : serverErrors + 1;
      if (serverErrors >= SERVER_ERROR_LOOKS)
        return { ok: false, stack: true, reason: 'error', tail: '' };
      const exit = entry.served?.exit;
      if (exit !== undefined) {
        const { result } = exit;
        return {
          ok: false,
          stack: folderCommand(project.appStartCommand) !== null,
          reason: 'exited',
          tail: result === null ? '' : tailOf(result.tail),
        };
      }
      if (now() >= deadline)
        return {
          ok: false,
          stack: folderCommand(project.appStartCommand) !== null,
          reason: 'silent',
          tail: '',
        };
      // A real timer on purpose: it paces a real child process.
      await delay(timing.probeEveryMs);
    }
  }

  /** The plain words a failed start gives, never the command. */
  function problemOf(project: ProjectDto, health: Extract<Health, { ok: false }>): string {
    switch (health.reason) {
      case 'error':
        return `${project.name}'s app answers with an error on its first page`;
      case 'exited':
        return `${project.name}'s app stopped before it answered`;
      case 'stopped':
        return 'Stopped';
      case 'silent':
        return `${project.name}'s app didn't answer in ${String(Math.round(timing.healthWithinMs / 60_000))} minutes`;
    }
  }

  /** The project's areas the pass's pages name, so its first page route is the one the pass is about. */
  function passAreas(passId: PassId, project: ProjectDto): ProjectDto['areas'] {
    const named = new Set(listPassTasks(db, passId).flatMap((task) => task.areas));
    return project.areas.filter((area) => named.has(area.name));
  }

  /** Tells clients the pass's view changed where its row did not: its setup action began or ended. */
  function sayChanged(passId: PassId): void {
    try {
      deps.state.write((ctx) => {
        const pass = getPass(ctx.tx, passId);
        ctx.emit({
          type: EventType.PassChanged,
          entityType: 'pass',
          entityId: passId,
          data: { projectId: pass.projectId, copyState: pass.copy.state },
        });
      });
    } catch (error) {
      // The setup action's own result stands whether or not clients were told.
      log.warn({ passId, err: error }, "a pass's setup action was not announced");
    }
  }

  /**
   * Runs the 10db.json setup action in the pass's copy before its app, once per command in this daemon
   * run: answers null when it ran to the end (or already had), else the failed start. It is told the
   * port the app will be, so both read one `PORT` and one app address. Its log is the copy's live log
   * while it runs, and its output stays there when it fails.
   */
  async function setupOnce(
    passId: PassId,
    project: ProjectDto,
    setup: NonNullable<NonNullable<ProjectDto['repoFile']>['actions']['setup']>,
    folder: string,
    copy: { readonly copyId: CopyId; readonly port: number },
    signal: AbortSignal,
  ): Promise<PassAppUp | null> {
    const key = `${passId}\n${setup.command}`;
    if (setupsDone.has(key)) return null;
    setupsRunning.set(passId, setup.name);
    sayChanged(passId);
    let ran: Awaited<ReturnType<typeof runSetupAction>>;
    try {
      ran = await runSetupAction(
        deps.signIn,
        project,
        setup,
        { copyId: copy.copyId, folder, appUrl: null },
        signal,
        {
          port: copy.port,
          onLog: (path) => {
            setupLogs.set(passId, { path });
          },
        },
      );
    } finally {
      setupsRunning.delete(passId);
      sayChanged(passId);
    }
    if (ran.ok) {
      setupsDone.add(key);
      setupLogs.delete(passId);
      return null;
    }
    if (isStopped(signal)) return STOPPED;
    setupLogs.set(passId, { tail: maskedTail(ran.output) });
    // The repository's own file is wrong, which no setup session may change.
    return {
      up: false,
      stack: false,
      problem: ran.problem,
      tried: [],
      tail: ran.output,
      setupAction: true,
    };
  }

  async function start(
    passId: PassId,
    signal: AbortSignal,
    answer: AppAnswer | undefined,
  ): Promise<PassAppUp> {
    const pass = getPass(db, passId);
    const project = projectOf(passId, pass.projectId);
    const facts = passCopyFacts(db, passId);
    const folder = pass.copy.folder;
    if (folder === null || facts.copyId === null)
      return {
        up: false,
        stack: false,
        problem: `${project.name}'s copy has no folder to run its app in`,
        tried: [],
        tail: '',
      };
    /** Picks the pass's port and writes it to its copy; null when the start was stopped meanwhile. */
    const claimPort = async (): Promise<number | null> => {
      const picked = await pick(facts.appPort);
      // Read as a call: the wait above may have run past a stop.
      if (isStopped(signal)) return null;
      deps.state.write((ctx) => {
        patchPassCopy(ctx, passId, { appPort: picked });
      });
      return picked;
    };
    // The setup action is told the port the app is started on after it, so the port is picked first.
    let claimed: number | null = null;
    const setup = project.repoFile?.actions.setup;
    if (setup !== undefined) {
      claimed = await claimPort();
      if (claimed === null) return STOPPED;
      const copy = { copyId: facts.copyId, port: claimed };
      const ran = await setupOnce(passId, project, setup, folder, copy, signal);
      if (ran !== null) return ran;
    }
    const files = await deps.git.filesAt(project.repoPath, pass.startSha).catch(() => []);
    const plan = await planOf(
      project,
      // Only the pass's page areas choose the web package (spec §5.2); a pass of one has none.
      passAreas(passId, project).filter((area) => area.role === AreaRole.Page),
      pass.startSha,
      files,
    );
    if (signal.aborted) return STOPPED;
    if (plan.kind === 'none') {
      if (plan.why === 'cannot_tell') sayNoApp(project, passId);
      return { up: true, appUrl: null };
    }
    if (plan.kind === 'stack')
      return {
        up: false,
        stack: true,
        problem: `${project.name}'s app needs more than its web server to show its pages`,
        tried: [plan.tried],
        tail: '',
      };
    claimed ??= await claimPort();
    if (claimed === null) return STOPPED;
    const port = claimed;
    const refused = await admitted(passId, project, folder, signal, answer);
    if (refused !== null) return refused;
    // What 10db.json names is the repository's to change: a setup session can't hand another command for
    // it, so a failure of the file's own app (or its copy profile) fails the pass here, with what it printed.
    const fileApp =
      plan.kind === 'started' &&
      (project.repoFile?.actions.app !== undefined || project.repoFile?.copy != null);
    const entry: Entry = {
      passId,
      projectId: project.id,
      abort: new AbortController(),
      folder,
      copyId: facts.copyId,
      port,
      envFiles: trackedEnvFiles(files, folder),
      route: firstRoutedPage({ areas: passAreas(passId, project) }),
      command: plan.kind === 'served' ? plan.command : null,
      appUrl: null,
      logPath: null,
      lastTail: null,
      exits: [],
      healthy: false,
      served: null,
    };
    entries.set(passId, entry);
    const stopped = AbortSignal.any([signal, entry.abort.signal]);
    let appUrl: AppUrl;
    if (plan.kind === 'started') {
      // What the command leaves running is this pass's: its group is in a ledger from the spawn, so a
      // stop, a retry, the retire and shutdown end it, and a daemon that dies leaves it for the next start.
      const ledger = openLedger(passId);
      const kept: Served = {
        abort: new AbortController(),
        done: Promise.resolve(),
        ledger,
        kept: true,
      };
      entry.served = kept;
      const ran = await runCopyApp(
        deps.signIn,
        project,
        { copyId: entry.copyId, folder, appUrl: null },
        deps.daemonPort(),
        stopped,
        {
          port,
          envFiles: entry.envFiles,
          onLog: (path: string) => {
            entry.logPath = path;
          },
          // Kept only when a ledger can end it.
          ...(ledger === null
            ? {}
            : {
                onSpawn: (pid: number) => {
                  void ledger.track(pid);
                },
              }),
        },
      );
      if (ran.release !== undefined) kept.release = ran.release;
      // The run removed its log; what it printed stays for the card until the entry is dropped.
      entry.logPath = null;
      if (ran.ok) entry.lastTail = maskedTail(ran.printed);
      if (!ran.ok) {
        // Read before the drop, which aborts this start's own signal too.
        const ended = stopped.aborted;
        await drop(passId);
        if (ended) return STOPPED;
        return {
          up: false,
          // A command that only ran out of time is slow, not wrong: a Work It Out repair would rewrite it for
          // nothing, so the pass fails here and Try Again runs it again.
          stack: ran.timedOut !== true && !fileApp,
          problem: ran.problem,
          tried: [plan.tried],
          tail: ran.output,
          ran: true,
        };
      }
      appUrl = ran.appUrl;
    } else {
      appUrl = AppUrl.parse(`http://127.0.0.1:${String(port)}`);
      entry.served = launch(entry, plan.command);
    }
    entry.appUrl = appUrl;
    const health = await waitHealthy(entry, project, appUrl, stopped);
    if (!health.ok) {
      // A start ended by a stop or a newer start says nothing of the app; what it began ends with it.
      const ended = stopped.aborted;
      if (entries.get(passId) === entry) await drop(passId);
      if (ended) return STOPPED;
      return {
        up: false,
        stack: health.stack && !fileApp,
        problem: problemOf(project, health),
        tried: [plan.tried],
        tail: health.tail,
        ran: true,
      };
    }
    if (stopped.aborted) {
      if (entries.get(passId) === entry) await drop(passId);
      return STOPPED;
    }
    entry.healthy = true;
    if (plan.kind === 'served' && plan.save !== undefined) saveServeCommand(project, plan.save);
    // A restarted daemon may leave the app on another port: clients are told the new address. A copy
    // that was ready says its app answers again either way, so a picture asked while it was down (a
    // page's before) is asked again now.
    if (facts.everReady)
      deps.state.write((ctx) => {
        const changed =
          pass.copy.appUrl === appUrl
            ? getPass(ctx.tx, passId)
            : patchPassCopy(ctx, passId, { appUrl });
        ctx.emit({
          type: EventType.PassChanged,
          entityType: 'pass',
          entityId: passId,
          data: { projectId: changed.projectId, copyState: changed.copy.state },
        });
      });
    clearNotice(passId);
    log.info({ passId, port }, 'a pass app answers');
    return { up: true, appUrl };
  }

  /** The pass's app answers, was stopped, or is started by hand: nothing counts against it, or is booked. */
  function forgetTries(passId: PassId): void {
    tries.get(passId)?.next?.cancel();
    tries.delete(passId);
  }

  /**
   * Books the next start of an app that did not come up; false once it has had them all. One that is booked
   * stays as it is: another caller's failure meanwhile takes none of the tries.
   */
  function bookNextTry(passId: PassId): boolean {
    const earlier = tries.get(passId);
    if (earlier?.next != null) return true;
    const failed = (earlier?.failed ?? 0) + 1;
    const after = AGAIN_AFTER_MS[failed - 1];
    if (after === undefined || closing) return false;
    const next = deps.clock.setTimeout(() => {
      tries.set(passId, { failed, next: null });
      startAgain(passId, false).catch((error: unknown) => {
        log.warn({ passId, err: error }, 'a pass app could not be tried again');
      });
    }, after);
    tries.set(passId, { failed, next });
    return true;
  }

  /**
   * Starts the app of a pass whose copy is ready, a running one ended first when `fresh` and else left as it is.
   * Once it answers, what lies after it is checked again: the last check may have found the app down.
   */
  async function startAgain(passId: PassId, fresh: boolean): Promise<void> {
    const { state, copy } = getPass(db, passId);
    if (state !== PassState.Open || copy.state !== PassCopyState.Ready) return;
    const { until, release } = register(passId, new AbortController().signal);
    try {
      const up = await inChain(passId, async () => {
        if (fresh) {
          await drop(passId);
          clearNotice(passId);
        } else if (entries.get(passId)?.healthy === true) return null;
        return bringUp(passId, until);
      });
      if (up?.up === true && !until.aborted) await verify(passId, until);
    } finally {
      release();
    }
  }

  function dropRecheck(passId: PassId): void {
    rechecks.get(passId)?.abort();
    rechecks.delete(passId);
  }

  /**
   * Books another check of a first page that failed: a busy Mac or a database that is still coming up fails it
   * for a moment, and its verdict would stay until the builder pressed Recheck Page. False once it has had them
   * all. Any other check of the pass takes its place.
   */
  function bookRecheck(passId: PassId, had: number, verdict: AppVerdict): boolean {
    const after = CHECK_AGAIN_AFTER_MS[had];
    if (after === undefined || closing) return false;
    const own = new AbortController();
    const timer = deps.clock.setTimeout(() => {
      recheck(passId, own, had + 1, verdict).catch((error: unknown) => {
        log.warn({ passId, err: error }, 'a pass page could not be checked again');
      });
    }, after);
    own.signal.addEventListener(
      'abort',
      () => {
        timer.cancel();
      },
      { once: true },
    );
    rechecks.set(passId, own);
    return true;
  }

  async function recheck(
    passId: PassId,
    own: AbortController,
    had: number,
    verdict: AppVerdict,
  ): Promise<void> {
    await deps.hold?.untilClear(own.signal);
    if (own.signal.aborted) return;
    rechecks.delete(passId);
    const { state, copy } = getPass(db, passId);
    if (state !== PassState.Open || copy.state !== PassCopyState.Ready) return;
    // An app that went down since is checked once it is up again: its verdict stops promising this check.
    if (entries.get(passId)?.healthy !== true) {
      if (copy.verdict?.at === verdict.at) writeVerdict(passId, verdict);
      return;
    }
    const { until, release } = register(passId, new AbortController().signal);
    try {
      await check(passId, until, had);
    } finally {
      release();
    }
  }

  /** Ends every start of the pass and its running app at once, without waiting for the chain. */
  function endNow(passId: PassId): void {
    forgetTries(passId);
    dropRecheck(passId);
    for (const own of wanted.get(passId) ?? []) own.abort();
    entries.get(passId)?.abort.abort();
  }

  /** Registers a start of the pass that a stop ends; `release` once it has finished. */
  function register(
    passId: PassId,
    signal: AbortSignal,
  ): { until: AbortSignal; release: () => void } {
    const own = new AbortController();
    const set = wanted.get(passId) ?? new Set<AbortController>();
    set.add(own);
    wanted.set(passId, set);
    return {
      until: AbortSignal.any([signal, own.signal]),
      release() {
        set.delete(own);
        if (set.size === 0 && wanted.get(passId) === set) wanted.delete(passId);
      },
    };
  }

  /** Brings the app up unless it is, and says in the header why not once the copy has been ready. */
  async function bringUp(
    passId: PassId,
    until: AbortSignal,
    answer?: AppAnswer,
  ): Promise<PassAppUp> {
    if (until.aborted) return STOPPED;
    const earlier = entries.get(passId);
    if (earlier?.healthy === true) return { up: true as const, appUrl: earlier.appUrl };
    await drop(passId);
    let up: PassAppUp;
    try {
      up = await start(passId, until, answer);
    } catch (error) {
      // An app that never started holds no memory.
      deps.budget.releasePass(passId);
      throw error;
    }
    if (up.up) {
      forgetTries(passId);
      return up;
    }
    // Once the copy has been ready, nothing writes its state again: a failure is the header's notice, and
    // a start that waits for memory is the header's ask. An app that came up before and ran now may only miss
    // what comes up late (Docker and a database after an update or a login), so it is tried again; a start that
    // was refused, such as the builder's Cancel of a memory ask, is not.
    if (
      up !== STOPPED &&
      up.ask === undefined &&
      !isStopped(until) &&
      passCopyFacts(db, passId).everReady
    ) {
      const again = up.ran === true && bookNextTry(passId) ? ' Trying again shortly.' : '';
      notice(
        passId,
        PassNoticeKind.PreviewStopped,
        `The preview stopped: ${up.problem}.${again}${up.tail === '' ? '' : `\n${up.tail}`}`,
      );
    }
    return up;
  }

  /** What an app that did not come up says to the verifier. */
  function startOf(up: PassAppUp): AppStart {
    if (up.up && up.appUrl !== null) return { up: true, appUrl: up.appUrl };
    const failed = up.up ? null : up;
    return {
      up: false,
      why: AppStartWhy.Error,
      problem: failed?.problem ?? 'The Workbench copy has no app to check',
      tail: failed?.tail ?? '',
    };
  }

  /** Writes the verdict of a check that is still the pass's current one, and tells clients. */
  function writeVerdict(passId: PassId, verdict: AppVerdict): void {
    deps.state.write((ctx) => {
      const changed = patchPassCopy(ctx, passId, { verdict });
      ctx.emit({
        type: EventType.PassChanged,
        entityType: 'pass',
        entityId: passId,
        data: { projectId: changed.projectId, copyState: changed.copy.state },
      });
    });
  }

  function verify(passId: PassId, signal: AbortSignal): Promise<AppVerdict | null> {
    return check(passId, signal, 0);
  }

  /** One check of the pass's app, sign-in and first page; `had` is how many it booked itself led to this one. */
  async function check(
    passId: PassId,
    signal: AbortSignal,
    had: number,
  ): Promise<AppVerdict | null> {
    dropRecheck(passId);
    verifies.get(passId)?.abort();
    const mine = new AbortController();
    verifies.set(passId, mine);
    const until = AbortSignal.any([signal, mine.signal]);
    const current = (): boolean => verifies.get(passId) === mine;
    const began = now();
    const pass = getPass(db, passId);
    let route: AppVerdict['route'] = null;
    const stoppedAt = (problem: string): AppVerdict => ({
      failed: route === null ? VerifyStep.AppStart : VerifyStep.Picture,
      problem: maskedProse(problem),
      exitCode: null,
      tail: '',
      route,
      elapsedMs: Math.max(0, now() - began),
      sha: null,
      at: deps.clock.now().toISOString(),
    });
    try {
      const project = projectOf(passId, pass.projectId);
      const folder = pass.copy.folder;
      const { copyId } = passCopyFacts(db, passId);
      if (folder === null || copyId === null)
        return settle(stoppedAt('There is no Workbench copy to check.'));
      route = firstRoutedPage({ areas: passAreas(passId, project) });
      const sha = await deps.git.head(folder).catch(() => null);
      // A project with no app to show has nothing after the app to check.
      if (project.appUrl === null && copyStartCommand(project) === null)
        return settle({
          failed: null,
          problem: null,
          exitCode: null,
          tail: '',
          route: null,
          elapsedMs: 0,
          sha,
          at: deps.clock.now().toISOString(),
        });
      const asked = { ask: false };
      const outcome = await verifierFor(project).verify(
        {
          projectId: project.id,
          copy: {
            copyId,
            folder,
            appUrl: null,
          },
          folder,
          route,
          through: VerifyThrough.Picture,
          start: async (startSignal) => {
            const up = await ensure(passId, startSignal);
            if (!up.up && up.ask !== undefined) asked.ask = true;
            return startOf(up);
          },
        },
        until,
      );
      // An app that waits for the builder's answer about memory has no verdict yet: the header asks.
      if (asked.ask) return null;
      return settle(outcome.verdict);
    } catch (error) {
      if (error instanceof VerifyStoppedError || until.aborted) return null;
      log.warn(
        { passId, err: error instanceof Error ? error.message : String(error) },
        'a pass check threw',
      );
      return settle(
        stoppedAt(`The check stopped: ${error instanceof Error ? error.message : String(error)}`),
      );
    } finally {
      if (current()) verifies.delete(passId);
    }

    function settle(verdict: AppVerdict): AppVerdict | null {
      if (!current() || until.aborted) return null;
      // A sign-in that failed is not checked again: each failure counts towards its repair.
      const again =
        (verdict.failed === VerifyStep.PageFailed || verdict.failed === VerifyStep.Picture) &&
        bookRecheck(passId, had, verdict);
      const said =
        again && verdict.problem !== null
          ? {
              ...verdict,
              problem: `${verdict.problem.replace(/\.$/, '')}. Checking again shortly.`,
            }
          : verdict;
      writeVerdict(passId, said);
      return said;
    }
  }

  function ensure(passId: PassId, signal: AbortSignal, answer?: AppAnswer): Promise<PassAppUp> {
    const { until, release } = register(passId, signal);
    return inChain(passId, () => bringUp(passId, until, answer)).finally(release);
  }

  function stop(passId: PassId): Promise<void> {
    endNow(passId);
    return inChain(passId, async () => {
      await drop(passId);
      clearNotice(passId);
      setWait(passId, null);
      // A copy that is going has no use for its sign-in: it is the copy's own and was kept for its app.
      const pass = getPass(db, passId);
      const { copyId } = passCopyFacts(db, passId);
      if (
        copyId !== null &&
        (pass.copy.state === PassCopyState.Retiring || pass.copy.state === PassCopyState.Gone)
      ) {
        forgetCopyStorageState(deps.dataDir, pass.projectId, copyId);
      }
    });
  }

  /** The masked last lines the pass's command or setup action has printed; empty when there are none. */
  function printedFor(passId: PassId): Promise<string> {
    const entry = entries.get(passId);
    if (entry?.logPath != null) return maskedLogTail(entry.logPath);
    if (entry?.lastTail != null) return Promise.resolve(entry.lastTail);
    const setup = setupLogs.get(passId);
    if (setup === undefined) return Promise.resolve('');
    return 'path' in setup ? maskedLogTail(setup.path) : Promise.resolve(setup.tail);
  }

  return {
    ensure,
    verify,
    async restart(passId) {
      forgetTries(passId);
      await startAgain(passId, true);
    },
    stop,
    async stopAll() {
      closing = true;
      const held = new Set([
        ...entries.keys(),
        ...wanted.keys(),
        ...chains.keys(),
        ...tries.keys(),
        ...rechecks.keys(),
      ]);
      await Promise.all([...held].map((passId) => stop(passId)));
    },
    address(passId) {
      const entry = entries.get(passId);
      return entry?.healthy === true ? entry.appUrl : null;
    },
    ledgerPath(passId) {
      const entry = entries.get(passId);
      return entry?.healthy === true ? (entry.served?.ledger?.file ?? null) : null;
    },
    async copyLog(passId) {
      const printed = await printedFor(passId);
      return [copyNotes.get(passId) ?? '', printed].filter((part) => part !== '').join('\n');
    },
    copyNote(passId, note) {
      if (note === null) copyNotes.delete(passId);
      else copyNotes.set(passId, maskedTail(note));
    },
    setupAction: (passId) => setupsRunning.get(passId) ?? null,
    announceUpdate() {
      for (const [passId, entry] of entries)
        if (entry.healthy) notice(passId, PassNoticeKind.PreviewStarting, UPDATING);
    },
    withdrawUpdate() {
      for (const passId of entries.keys()) {
        const current = getPassProgress(db, passId).notices.find((n) => n.id === NOTICE_ID);
        if (current?.text === UPDATING) clearNotice(passId);
      }
    },
  };
}
