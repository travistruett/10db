import { lstatSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  COPY_ID_VARIABLE,
  COPY_NAME_VARIABLE,
  EventType,
  TaskStatus,
  StepRole,
  withCopyBranch,
  WorkstreamState,
  type CannotSetUpCopyInput,
  type AppUrl,
  type PassDto,
  type PassId,
  type ProjectDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getBatch,
  getPass,
  getProject,
  getTask,
  insertCopySetupTask,
  latestWorkstreamOf,
  openCopySetupTasks,
  passCopyFacts,
  patchPassCopy,
  patchProject,
  setTaskStatus,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import { projectAtCheckout, type CopyTeardown } from '../delivery';
import type { StateStore } from '../events';
import type { Git } from '../git';
import { isSecretFileName } from '../guard';
import { CardTier, postNotice } from '../inbox';
import type { Logger } from '../log';
import {
  firstRoutedPage,
  forgetCopyStorageState,
  runCopyApp,
  type SignedInLoadAt,
  type SignInDeps,
} from '../pictures';
import {
  appStatusAt,
  freePort,
  maskedTail,
  openPreviewLedger,
  type CopyLogSource,
  type PreviewLedgers,
} from '../preview';
import type { Runner } from '../runner';
import { insertPlannedWorkstream, planForStart } from '../team';
import { copySetupTask, SETUP_BUDGET_MS } from './brief';
import { restoreCopyToStart, seededByTheCut } from './restore';
import { chargeSetupClock, SETUP_CLOCK_START, type SetupClock } from './setup-clock';
import { ranCommands, type RanCommand } from './session-calls';
import { cannotWords, type HandedSetup, type SetupHandOver } from './tools';

// The seam between a pass's copy and the session that works out how to start a stack project's app in it
// (spec §5.3). `run` makes the setup task, runs its lane in the pass's copy, and, whatever the lane did, puts
// the copy back to its start; handed commands are saved only after 10db has started the app itself with
// them in that fresh copy.

export interface CopySetupStart {
  readonly failure: { readonly problem: string; readonly tail: string } | null;
}

export type CopySetupOutcome =
  | { readonly kind: 'saved' }
  | {
      readonly kind: 'cannot';
      readonly problem: string;
      readonly tried: readonly string[];
      /** The last lines of 10db's own failed run of the handed commands, masked. */
      readonly tail?: string;
    }
  | { readonly kind: 'stopped' };

export interface CopySetup {
  run(passId: PassId, start: CopySetupStart, signal: AbortSignal): Promise<CopySetupOutcome>;
  /**
   * Drops what an earlier setup session left in the pass's copy, as `run` does first: the session ends, the last
   * clean teardown it ran is run, and the copy goes back to its start. Safe to repeat; a copy with no session
   * left only has its files restored.
   */
  abandon(passId: PassId): Promise<void>;
}

export interface CopySetupDeps {
  readonly state: StateStore;
  readonly git: Pick<Git, 'restoreCopy' | 'ignoredDirectories' | 'filesAt'>;
  readonly runner: Pick<Runner, 'cancel'>;
  readonly teardown: CopyTeardown;
  /** What the app command's run needs: the gate runner's env, rules and checkouts. */
  readonly signIn: SignInDeps;
  /** Signs in at the checked copy's own app with its dev login, or the handed one, and loads a page. */
  readonly signedInLoad: SignedInLoadAt;
  readonly daemonPort: () => number;
  /** Asks the scheduler to look at its queue. */
  readonly onWorkQueued: () => void;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * Whether the lane waits at a hold on new sessions (an overloaded Mac, an update's drain): it has begun
   * nothing, so the time is not charged to the setup's budget. Never when absent.
   */
  readonly waitsAtHold?: (id: WorkstreamId) => boolean;
  /** The status a page answers with, null for none; a real look by default. */
  readonly statusAt?: (appUrl: string, route: string) => Promise<number | null>;
  readonly freePort?: (preferred: number | null) => Promise<number>;
  /** Where the app a check starts is remembered, so it is ended and a dead daemon's is reaped; null keeps none. */
  readonly ledgers?: PreviewLedgers | null;
  /**
   * Where 10db's own run of the handed app command writes its output (null: none now), so the pass's copy log
   * shows it during the check. A path is read as the command prints; a tail is what it printed once it returned.
   */
  readonly copyLog?: (passId: PassId, log: CopyLogSource | null) => void;
  /** Waits `ms` unless `signal` aborts first; a timer by default. */
  readonly pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly timing?: Partial<CopySetupTiming>;
}

export interface CopySetupTiming {
  /** How long the session may work. */
  readonly budgetMs: number;
  /** How often the lane's state and calls are looked at. */
  readonly watchEveryMs: number;
  /** How long 10db's own run of the handed app command may take to answer. */
  readonly healthWithinMs: number;
  readonly probeEveryMs: number;
}

const DEFAULT_TIMING: CopySetupTiming = {
  budgetMs: SETUP_BUDGET_MS,
  watchEveryMs: 2_000,
  healthWithinMs: 3 * 60_000,
  probeEveryMs: 1_000,
};

/** How a session ended. */
type Ended =
  | { readonly kind: 'saved'; readonly input: HandedSetup }
  | { readonly kind: 'cannot'; readonly input: CannotSetUpCopyInput }
  | { readonly kind: 'spent' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'stopped' };

/** A lane state that has stopped working on its own: finished, waiting on a person, failed or stopped. */
const LANE_OVER: readonly WorkstreamState[] = [
  WorkstreamState.Verifying,
  WorkstreamState.Done,
  WorkstreamState.WaitingHuman,
  WorkstreamState.Held,
  WorkstreamState.Failed,
  WorkstreamState.Cancelled,
];

/** The build tools whose targets read the copy's variables from the environment. */
const TARGET_RUNNERS = /^(make|npm|pnpm|yarn|just|task)\b/;

/** A command that reads the copy's id or its readable name. */
const NAMES_THE_COPY = new RegExp(`\\b(${COPY_ID_VARIABLE}|${COPY_NAME_VARIABLE})\\b`);

/**
 * A command that undoes what the app command made: one that names the copy's id or name and says it takes
 * something down, or a make, npm, pnpm, yarn, just or task target whose name says it takes down a copy
 * (`copy-teardown`, `copy:down`), which reads them from env. A plain `make down` is the builder's own stack's
 * target and is never replayed: 10db runs a teardown again after the session and at Discard, unjudged.
 */
export function looksLikeTeardown(command: string): boolean {
  if (
    NAMES_THE_COPY.test(command) &&
    /\b(down|teardown|destroy|clean|rm|stop|drop|remove)\b/i.test(command)
  )
    return true;
  return (
    TARGET_RUNNERS.test(command.trim()) &&
    /\bcopy[-:_]?(teardown|down|destroy)\b|\b(teardown|down|destroy)[-:_]copy\b/i.test(command)
  );
}

const realPause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    // A real timer on purpose: it paces a real child process and a real lane.
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** Whether the session handed over another command than the one `10db.json` names for the same thing. */
const differsFromFile = (
  action: { readonly command: string } | undefined,
  handed: string | null,
): boolean => action !== undefined && handed !== null && handed.trim() !== action.command.trim();

/** Read as a call: the awaits between two looks may have run past a stop. */
const isStopped = (signal: AbortSignal): boolean => signal.aborted;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createCopySetup(deps: CopySetupDeps): CopySetup & SetupHandOver {
  const db: DbReader = deps.state.db;
  const timing: CopySetupTiming = { ...DEFAULT_TIMING, ...deps.timing };
  const pause = deps.pause ?? realPause;
  const pick = deps.freePort ?? freePort;
  const statusAt = deps.statusAt ?? appStatusAt;
  /** The sessions in flight: what each one's tool call ends it with. */
  const sessions = new Map<TaskId, (ended: Ended) => void>();

  function end(taskId: TaskId, ended: Ended): boolean {
    const finish = sessions.get(taskId);
    if (finish === undefined) return false;
    finish(ended);
    return true;
  }

  /** Stops the task's lane and removes the task, whatever the lane was doing. */
  async function dropTask(taskId: TaskId): Promise<void> {
    const ws = latestWorkstreamOf(db, taskId);
    if (ws !== undefined)
      await deps.runner.cancel(ws.id).catch((error: unknown) => {
        deps.logger.warn({ taskId, err: errorText(error) }, 'a setup lane was not stopped');
      });
    deps.state.write((w) => {
      setTaskStatus(w, taskId, TaskStatus.Cancelled);
    });
  }

  /** Waits for the session to end: by a tool, a spent budget, the lane ending, or a stop. */
  async function sessionEnded(taskId: TaskId, signal: AbortSignal): Promise<Ended> {
    const over = new AbortController();
    const handed = new Promise<Ended>((resolve) => {
      sessions.set(taskId, resolve);
    });
    // The budget is the session's own time: only while its lane runs (`setup-clock.ts`).
    let used: SetupClock = SETUP_CLOCK_START;
    const watch = (async (): Promise<Ended> => {
      for (;;) {
        await pause(timing.watchEveryMs, over.signal);
        if (over.signal.aborted) return { kind: 'stopped' };
        const ws = latestWorkstreamOf(db, taskId);
        const running =
          ws !== undefined &&
          ws.state !== WorkstreamState.Queued &&
          deps.waitsAtHold?.(ws.id) !== true;
        used = chargeSetupClock(used, deps.clock.now().getTime(), running);
        if (used.usedMs > timing.budgetMs) return { kind: 'spent' };
        if (ws !== undefined && LANE_OVER.includes(ws.state)) return { kind: 'ended' };
      }
    })();
    const stopped = Promise.withResolvers<Ended>();
    const onAbort = (): void => {
      stopped.resolve({ kind: 'stopped' });
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([handed, watch, stopped.promise]);
    } finally {
      over.abort();
      signal.removeEventListener('abort', onAbort);
      sessions.delete(taskId);
    }
  }

  /** The tracked `.env*` files of the copy that are still plain files there, which the app may read. */
  async function envFilesOf(repoPath: string, startSha: string, folder: string): Promise<string[]> {
    const files = await deps.git.filesAt(repoPath, startSha).catch(() => []);
    return files.filter((file) => {
      if (!isSecretFileName(basename(file))) return false;
      try {
        return lstatSync(join(folder, file)).isFile();
      } catch {
        return false;
      }
    });
  }

  async function runTeardown(passId: PassId, command: string, signal: AbortSignal): Promise<void> {
    const pass = getPass(db, passId);
    const folder = pass.copy.folder;
    const copyId = passCopyFacts(db, passId).copyId;
    if (folder === null || copyId === null) return;
    const result = await deps.teardown
      .run({
        project: projectAtCheckout(getProject(db, pass.projectId), folder),
        batchId: pass.batchId,
        copyId,
        command,
        appPort: passCopyFacts(db, passId).appPort,
        signal,
      })
      .catch((error: unknown) => {
        deps.logger.warn({ passId, err: errorText(error) }, 'a setup teardown did not run');
        return null;
      });
    if (result !== null && result.exitCode !== 0)
      deps.logger.warn({ passId, exitCode: result.exitCode }, 'a setup teardown exited non-zero');
  }

  /** Looks at the first page until it answers below 500, or the time is up. */
  async function answers(appUrl: AppUrl, route: string, signal: AbortSignal): Promise<boolean> {
    const deadline = deps.clock.now().getTime() + timing.healthWithinMs;
    for (;;) {
      if (signal.aborted) return false;
      const status = await statusAt(appUrl, route);
      if (status !== null && status < 500) return true;
      if (deps.clock.now().getTime() >= deadline) return false;
      await pause(timing.probeEveryMs, signal);
    }
  }

  /** The last run of the session that exited 0 and reads as a teardown. */
  function lastCleanTeardown(ran: readonly RanCommand[]): string | null {
    return ran.findLast((r) => r.exitCode === 0 && looksLikeTeardown(r.command))?.command ?? null;
  }

  /** Pins `command` as the pass's teardown when none is pinned: a Discard then drops what the tries left. */
  function pinTeardown(passId: PassId, command: string, sha: string): void {
    if (passCopyFacts(db, passId).teardownCommand !== null) return;
    deps.state.write((w) => {
      patchPassCopy(w, passId, { teardownCommand: command, teardownSha: sha });
    });
  }

  /**
   * Puts a pass's copy back to its start. What the cut makes is worked out from the project's checkout and the
   * start commit, never from the copy a session wrote in: the only directories a restore keeps.
   */
  async function restorerOf(
    pass: PassDto,
    project: ProjectDto,
    folder: string,
    branch: string,
  ): Promise<() => Promise<void>> {
    const seeded = await seededByTheCut(deps.git, {
      main: project.repoPath,
      startSha: pass.startSha,
      seedNames: project.worktreeSeed,
    });
    return () =>
      restoreCopyToStart(deps.git, { copy: folder, branch, start: pass.startSha, seeded });
  }

  /**
   * A session an earlier run left (a restart, a stop) is not resumed: its lane and task go, what its tries
   * started is taken down. Answers whether there was one, so the copy is put back.
   */
  async function dropEarlier(passId: PassId, signal: AbortSignal): Promise<boolean> {
    const earlier = openCopySetupTasks(db, passId);
    if (earlier.length === 0) return false;
    const startSha = getPass(db, passId).startSha;
    for (const taskId of earlier) {
      end(taskId, { kind: 'stopped' });
      await dropTask(taskId);
      const left = lastCleanTeardown(ranCommands(db, taskId));
      if (left !== null) {
        pinTeardown(passId, left, startSha);
        await runTeardown(passId, left, signal);
      }
    }
    return true;
  }

  async function abandon(passId: PassId): Promise<void> {
    const pass = getPass(db, passId);
    const project = getProject(db, pass.projectId);
    const folder = pass.copy.folder;
    const branch = getBatch(db, pass.batchId).branch;
    if (folder === null || branch === null || passCopyFacts(db, passId).copyId === null) return;
    const restore = await restorerOf(pass, project, folder, branch);
    await dropEarlier(passId, new AbortController().signal);
    await restore();
  }

  async function run(
    passId: PassId,
    start: CopySetupStart,
    signal: AbortSignal,
  ): Promise<CopySetupOutcome> {
    const pass = getPass(db, passId);
    const project = getProject(db, pass.projectId);
    const folder = pass.copy.folder;
    const facts = passCopyFacts(db, passId);
    const cannot = (problem: string, tried: readonly string[] = []): CopySetupOutcome => ({
      kind: 'cannot',
      problem,
      tried,
    });
    if (folder === null || facts.copyId === null)
      return cannot(`${project.name}'s copy has no folder to set up`);
    const branch = getBatch(db, pass.batchId).branch;
    if (branch === null) return cannot(`${project.name}'s copy has no branch to set up`);
    const restore = await restorerOf(pass, project, folder, branch);
    if (await dropEarlier(passId, signal)) await restore();
    if (signal.aborted) return { kind: 'stopped' };

    const port = await pick(facts.appPort);
    deps.state.write((w) => {
      patchPassCopy(w, passId, { appPort: port });
    });
    const task = copySetupTask({
      project,
      port,
      failure: start.failure,
    });
    if (task === null) return cannot(`${project.name} has no area for a setup session to work in`);
    const made = deps.state.write((w) => {
      // The failure is in the session's brief now; the pass stops showing it as the copy's state.
      const changed = patchPassCopy(w, passId, { problem: null, tail: null });
      w.emit({
        type: EventType.PassChanged,
        entityType: 'pass',
        entityId: passId,
        data: { projectId: changed.projectId, copyState: changed.copy.state },
      });
      const row = insertCopySetupTask(w, project.id, passId, task);
      const plan = planForStart(w.tx, row.id);
      // One implement step: no reviewer or plan session runs in the copy beside it.
      const steps = plan.steps.filter((step) => step.role === StepRole.Implement);
      insertPlannedWorkstream(
        w,
        row.id,
        { ...plan, steps: steps.length > 0 ? steps : plan.steps.slice(0, 1) },
        pass.batchId,
      );
      return row.id;
    });
    deps.onWorkQueued();
    deps.logger.info({ passId, taskId: made }, 'copy setup session started');

    const ended = await sessionEnded(made, signal);
    // Read before the lane is dropped: what it ran is what the outcome is decided from.
    const ran = ranCommands(db, made);
    await dropTask(made);

    const handed = ended.kind === 'saved' ? ended.input : null;
    const lastTeardown = handed?.teardownCommand ?? lastCleanTeardown(ran);
    // Pinned before anything else can stop the run, so a Discard takes down what the tries started.
    if (lastTeardown !== null) pinTeardown(passId, lastTeardown, pass.startSha);
    if (ended.kind === 'stopped') return { kind: 'stopped' };
    if (lastTeardown !== null) await runTeardown(passId, lastTeardown, signal);
    if (isStopped(signal)) return { kind: 'stopped' };
    await restore();

    if (ended.kind === 'saved') return check(passId, ended.input, restore, signal);
    return cannot(...wordsOf(ended, ran, project.name));
  }

  /** What the builder reads when the session didn't hand anything over. */
  function wordsOf(
    ended: Exclude<Ended, { kind: 'saved' | 'stopped' }>,
    ran: readonly RanCommand[],
    name: string,
  ): [string, string[]] {
    if (ended.kind === 'cannot') {
      const words = cannotWords(ended.input, ran);
      return [words.problem, words.tried];
    }
    if (ended.kind === 'spent')
      return [`The setup session ran out of time before ${name}'s app started in a copy`, []];
    return [
      `The setup session ended before it worked out how to start ${name}'s app in a copy`,
      [],
    ];
  }

  /** 10db's own run of the handed app command in the fresh copy; saves the commands only when it answers. */
  async function check(
    passId: PassId,
    handed: HandedSetup,
    restore: () => Promise<void>,
    signal: AbortSignal,
  ): Promise<CopySetupOutcome> {
    const pass = getPass(db, passId);
    const project = getProject(db, pass.projectId);
    const facts = passCopyFacts(db, passId);
    const folder = pass.copy.folder;
    if (folder === null || facts.copyId === null || facts.appPort === null)
      return {
        kind: 'cannot',
        problem: `${project.name}'s copy has no folder to check`,
        tried: [],
      };
    // A command `10db.json` names would shadow whatever was saved beside it, so another one is changed there.
    const file = project.repoFile?.actions;
    // A copy profile starts the copy's app and, when it names one, signs in, whatever is handed.
    const profile = project.repoFile?.copy ?? null;
    const shadowed = [
      ...(profile !== null || differsFromFile(file?.app, handed.appCommand) ? ['app'] : []),
      ...((profile?.signIn !== undefined && handed.copyDevLoginCommand !== null) ||
      differsFromFile(file?.signIn, handed.copyDevLoginCommand)
        ? ['sign-in']
        : []),
    ];
    if (shadowed.length > 0)
      return {
        kind: 'cannot',
        problem: `${project.name}'s ${shadowed.join(' and ')} command comes from 10db.json, so 10db saved nothing: change it in 10db.json`,
        tried: [],
      };
    // The app the check starts is the check's: it is ended before the copy is taken down or the pass starts it.
    const ledger = deps.ledgers
      ? openPreviewLedger(deps.ledgers, (failure, error) => {
          deps.logger.warn(
            { passId, failure, err: errorText(error) },
            'a setup check ledger failed',
          );
        })
      : null;
    let release: (() => Promise<void>) | undefined;
    const endApp = async (): Promise<void> => {
      await ledger?.end();
      // Only once nothing is left running that still uses the run's temp dir.
      if (ledger?.pending() !== true) {
        const done = release;
        release = undefined;
        await done?.().catch(() => undefined);
      }
    };
    const unhealthy = async (why: string, tail: string): Promise<CopySetupOutcome> => {
      await endApp();
      await runTeardown(passId, handed.teardownCommand, signal);
      if (isStopped(signal)) return { kind: 'stopped' };
      await restore();
      return {
        kind: 'cannot',
        problem: `The commands the setup worked out didn't start ${project.name}'s app in a fresh copy: ${why}`,
        tried: ['10db ran what the setup worked out in a freshly restored copy'],
        tail,
      };
    };
    try {
      const ran = await runCopyApp(
        deps.signIn,
        {
          ...project,
          appStartCommand: handed.appCommand,
          copiesRunApp: true,
          // What is handed is what runs: no profile stands in for it.
          ...(project.repoFile == null ? {} : { repoFile: { ...project.repoFile, copy: null } }),
        },
        { copyId: facts.copyId, folder, appUrl: null },
        deps.daemonPort(),
        signal,
        {
          port: facts.appPort,
          envFiles: await envFilesOf(project.repoPath, pass.startSha, folder),
          onLog: (path: string) => {
            deps.copyLog?.(passId, { path });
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
      release = ran.release;
      // The run removed its log; what it printed stays readable until the check ends.
      deps.copyLog?.(passId, ran.ok ? { tail: maskedTail(ran.printed) } : null);
      if (isStopped(signal)) return { kind: 'stopped' };
      if (!ran.ok) return await unhealthy(ran.problem, ran.output);
      const route = firstRoutedPage(project);
      const up = await answers(ran.appUrl, route, signal);
      if (!up)
        return isStopped(signal)
          ? { kind: 'stopped' }
          : await unhealthy("the app didn't answer", '');
      // A copy whose dev login can't sign in there shows the builder only a sign-in page. Only the copy is
      // signed in to: a handed dev login runs where the session ran it, never in the builder's folder.
      if (project.devLoginCommand !== null) {
        const site = {
          appUrl: ran.appUrl,
          copy: { copyId: facts.copyId, folder, appUrl: ran.appUrl },
        };
        const load = await deps.signedInLoad(
          project.id,
          site,
          route,
          signal,
          handed.copyDevLoginCommand ?? undefined,
        );
        if (isStopped(signal)) return { kind: 'stopped' };
        if (load.outcome === 'lands_on_sign_in') {
          // The copy keeps no sign-in a dev login that isn't saved made.
          forgetCopyStorageState(deps.signIn.dataDir, project.id, facts.copyId);
          return await unhealthy(`the dev login didn't sign in there: ${load.problem}`, '');
        }
      }
    } finally {
      deps.copyLog?.(passId, null);
      await endApp();
    }

    const keepsTeardown = project.copyTeardownCommand !== null;
    const savesApp = file?.app === undefined && project.repoFile?.copy == null;
    // A copy dev login stands in for the project's only where the project signs in at all.
    const copyDevLogin =
      project.devLoginCommand === null ||
      file?.signIn !== undefined ||
      project.repoFile?.copy?.signIn !== undefined
        ? null
        : handed.copyDevLoginCommand;
    const saved = [
      ...(savesApp ? ['how to start the app in a copy'] : []),
      ...(keepsTeardown ? [] : ['how to take it down']),
    ];
    deps.state.write((w) => {
      patchProject(w, project.id, {
        ...(savesApp
          ? { appStartCommand: withCopyBranch(project.appStartCommand, handed.appCommand) }
          : {}),
        copiesRunApp: true,
        ...(keepsTeardown ? {} : { copyTeardownCommand: handed.teardownCommand }),
        ...(copyDevLogin === null
          ? {}
          : { devLoginCommand: withCopyBranch(project.devLoginCommand, copyDevLogin) }),
      });
      if (saved.length === 0 && copyDevLogin === null) return;
      postNotice(w, {
        tier: CardTier.Notice,
        projectId: project.id,
        taskId: null,
        key: `copy-setup-saved:${project.id}`,
        tone: 'info',
        line: `10db worked out how to start ${project.name}'s app in a copy and saved it`,
        body: `${saved.length === 0 ? '' : `Saved to ${project.name}'s settings: ${saved.join(', ')}.`}${copyDevLogin === null ? '' : ' The dev login command now signs in to a copy’s own app when it runs in one, and as before in your folder.'}`,
      });
    });
    deps.logger.info({ passId }, 'copy setup saved');
    return { kind: 'saved' };
  }

  return {
    run,
    abandon,
    commands: (taskId) => ranCommands(db, taskId),
    current: (taskId) => getProject(db, getTask(db, taskId).projectId),
    save: (taskId, handed) => end(taskId, { kind: 'saved', input: handed }),
    cannot: (taskId, input) => end(taskId, { kind: 'cannot', input }),
  };
}
