import { totalmem } from 'node:os';
import {
  AppPhase,
  AppTargetKind,
  HoldFor,
  copyStartCommand,
  ScreenTheme,
  VerifyThrough,
  type AppOpenDto,
  type AppOpenHow,
  type AppResourcesDto,
  type AppTarget,
  type AppUrl,
  type AppVerdict,
  type CopyId,
  type ProjectDto,
  type ProjectId,
  StopRefusal,
  type WorkstreamId,
  type AppBudgetAsk,
  type AppStartChoice,
} from '@10db/contracts';
import { copyAppPort } from '../sandbox';
import { getBatch, getLocalCopy, getProject, getTask, latestWorkstreamOf } from '@10db/db';
import {
  AppStartWhy,
  blocksStart,
  createAppVerifier,
  VerifyStoppedError,
  verdictSentence,
  type AppStart,
} from '../app-verify';
import {
  stopCopyStack,
  wakeCopyStack,
  type CopyJournal,
  type CopyOwner,
  type DeliveryContext,
} from '../delivery';
import type { PreviewLedger } from '../preview';
import {
  copyOfTask,
  firstRoutedPage,
  loginOutputTail,
  maskedProse,
  runCopyApp,
  runDevLogin,
  signIn,
  type PageCamera,
  type Shot,
  type SignInDeps,
  type TaskCopy,
} from '../pictures';
import { batchBusy } from './batch-busy';
import { cutCopy, retireCut, type CutDeps } from './copy-cut';
import { sweepJournals } from './sweep';

// One daemon service runs the app of every copy that is not a pass's: a task's, a scratch copy's, an onboarding
// proof's. Holds of one copy share one start; a copy the runtime made is cut at a commit and journalled, and a
// standing lane copy is only run in. The registry, leases and times live in memory; the journals are the only
// record, and the start-up sweep retires what a dead daemon left.

export interface HoldOptions {
  readonly through: VerifyThrough;
  readonly holdFor: HoldFor;
  /** The run this hold is for; not counted against the lane reserve. */
  readonly forRun: WorkstreamId | null;
  readonly answer?: { readonly choice: AppStartChoice; readonly stops: AppTarget | null };
  readonly onPhase?: (phase: AppPhase) => void;
}

export interface AppLease {
  readonly appUrl: AppUrl;
  readonly copy: TaskCopy;
  readonly port: number;
  readonly verdict: AppVerdict;
  /** Whether the check's browser is signed in; false for a project with no dev login. */
  readonly signedIn: boolean;
  /** The first page's shot, for a hold through the picture; null otherwise. */
  readonly shot: Shot | null;
  release(): void;
}

export type AppHeld =
  | { readonly ok: true; readonly lease: AppLease }
  | {
      readonly ok: false;
      readonly verdict: AppVerdict | null;
      readonly problem: string;
      /** What the builder is asked when the start does not fit; null while every start is admitted. */
      readonly ask: AppBudgetAsk | null;
      /** Set when the copy itself could not be made; the output is what it printed. */
      readonly copyProblem: boolean;
      readonly output: string;
    };

export interface AppRuntime {
  hold(target: AppTarget, options: HoldOptions, signal: AbortSignal): Promise<AppHeld>;
  open(target: AppTarget, how: AppOpenHow, signal: AbortSignal): Promise<AppOpenDto>;
  seen(copyId: CopyId): void;
  resources(): AppResourcesDto;
  /** Where the copy's app answers while it runs; null otherwise. */
  appUrlOf(copyId: CopyId): AppUrl | null;
  /** Stops the copy's app, waits out its holds, refuses new ones until `resume`. */
  quiesce(copyId: CopyId): Promise<void>;
  resume(copyId: CopyId): void;
  stop(target: AppTarget): Promise<void>;
  retire(target: AppTarget): Promise<void>;
  /** Retires every copy a daemon that stopped part way left journalled. */
  sweep(): Promise<void>;
  stopAll(): void;
}

export interface AppRuntimeDeps {
  readonly delivery: DeliveryContext;
  readonly dataDir: string;
  readonly signIn: SignInDeps;
  readonly camera: Pick<PageCamera, 'shoot'>;
  readonly daemonPort: () => number;
  /** Remembers what a start leaves running; null where processes can't be watched. */
  readonly openLedger: () => PreviewLedger | null;
}

const EntryState = {
  Idle: 'idle',
  Starting: 'starting',
  Running: 'running',
  Stopped: 'stopped',
} as const;
type EntryState = (typeof EntryState)[keyof typeof EntryState];

interface Verified {
  readonly through: VerifyThrough;
  readonly verdict: AppVerdict;
  readonly signedIn: boolean;
  readonly shot: Shot | null;
}

/** One copy's app: what runs in it, who holds it, and what was last found of it. */
interface Entry {
  readonly copyId: CopyId;
  readonly projectId: ProjectId;
  readonly key: string;
  readonly target: AppTarget;
  readonly owner: CopyOwner;
  readonly copy: TaskCopy;
  /** The journal of a copy the runtime made; null for a standing lane copy or a pass's. */
  readonly journal: CopyJournal | null;
  /** A pass copy's own app, which the runtime holds but never starts or stops. */
  readonly external: AppUrl | null;
  readonly port: number;
  state: EntryState;
  appUrl: AppUrl | null;
  starting: Promise<AppStart> | null;
  abort: AbortController;
  waiting: number;
  leases: number;
  drained: (() => void)[];
  ledger: PreviewLedger | null;
  release: (() => Promise<void>) | undefined;
  /** Whether the start command has run, so a retirement tears down what it made. */
  everStarted: boolean;
  /** Whether its containers may be recorded as stopped. */
  parked: boolean;
  verified: Verified | null;
  verifying: Promise<unknown>;
  lastSeen: number;
  openedIn: AppOpenHow | null;
  onPhase: ((phase: AppPhase) => void) | undefined;
}

interface Placed {
  readonly entry: Entry;
}
interface Unplaced {
  readonly problem: string;
  readonly output: string;
  readonly copyProblem: boolean;
}

const unplaced = (problem: string, output = '', copyProblem = false): Unplaced => ({
  problem,
  output,
  copyProblem,
});

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const NO_APP = "The project's copies serve no app";
const REMOVING = 'The copy is being removed, so it has no app to run';
const STOPPED_RUNTIME = '10db stopped before the app was ready';

/** Which of two checks reaches further. */
const reaches = (done: VerifyThrough, wanted: VerifyThrough): boolean =>
  done === VerifyThrough.Picture || wanted === VerifyThrough.App;

export function createAppRuntime(deps: AppRuntimeDeps): AppRuntime {
  const { delivery } = deps;
  const db = delivery.state.db;
  const stopping = new AbortController();
  const entries = new Map<CopyId, Entry>();
  /** The entry each target is served by, a made copy's or a standing copy's. */
  const byKey = new Map<string, Entry>();
  /** Copies delivery is removing: no hold is granted until `resume`. */
  const quiet = new Map<CopyId, number>();
  const hush = (copyId: CopyId): void => {
    quiet.set(copyId, (quiet.get(copyId) ?? 0) + 1);
  };
  const unhush = (copyId: CopyId): void => {
    const left = (quiet.get(copyId) ?? 0) - 1;
    if (left > 0) quiet.set(copyId, left);
    else quiet.delete(copyId);
  };
  /** Placements under way, so two holds of one target cut one copy. */
  const placing = new Map<string, Promise<Placed | Unplaced>>();
  const cutDeps: CutDeps = {
    state: delivery.state,
    git: delivery.git,
    logger: delivery.logger,
    dependencies: delivery.dependencies,
    worktreeRoot: delivery.worktreeRoot,
    copyTeardown: delivery.copyTeardown,
    dataDir: deps.dataDir,
  };
  // The verifier records a sign-in's run itself, once, with the step it failed at.
  const unrecorded: SignInDeps = { ...deps.signIn, ran: () => undefined };
  const now = (): number => delivery.clock.now().getTime();

  const keyOf = (target: AppTarget): string => {
    switch (target.kind) {
      case AppTargetKind.Pass:
        return `pass:${target.passId}`;
      case AppTargetKind.Task:
        return `task:${target.taskId}`;
      case AppTargetKind.Scratch:
        return `scratch:${target.projectId}`;
      case AppTargetKind.Onboarding:
        return `onboarding:${target.projectId}:${target.sha ?? ''}:${JSON.stringify(target.commands ?? {})}`;
    }
  };

  /** The project as its app is run: an onboarding proof runs the draft commands it carries. */
  const runProject = (entry: Entry): ProjectDto => {
    const project = getProject(db, entry.projectId);
    if (entry.target.kind !== AppTargetKind.Onboarding) return project;
    const commands = entry.target.commands ?? {};
    // Pressing Test is the builder's own word to run the start command in a copy.
    return {
      ...project,
      copiesRunApp: true,
      appStartCommand: commands.start ?? project.appStartCommand,
      devLoginCommand: commands.signIn ?? project.devLoginCommand,
    };
  };

  function newEntry(
    target: AppTarget,
    key: string,
    parts: {
      readonly copyId: CopyId;
      readonly projectId: ProjectId;
      readonly owner: CopyOwner;
      readonly folder: string;
      readonly journal: CopyJournal | null;
      readonly external: AppUrl | null;
      readonly port: number;
    },
  ): Entry {
    const entry: Entry = {
      copyId: parts.copyId,
      projectId: parts.projectId,
      key,
      target,
      owner: parts.owner,
      copy: { copyId: parts.copyId, folder: parts.folder, appUrl: parts.external },
      journal: parts.journal,
      external: parts.external,
      port: parts.port,
      state: parts.external === null ? EntryState.Idle : EntryState.Running,
      appUrl: parts.external,
      starting: null,
      abort: new AbortController(),
      waiting: 0,
      leases: 0,
      drained: [],
      ledger: null,
      release: undefined,
      everStarted: false,
      parked: false,
      verified: null,
      verifying: Promise.resolve(),
      lastSeen: now(),
      openedIn: null,
      onPhase: undefined,
    };
    entries.set(entry.copyId, entry);
    byKey.set(key, entry);
    return entry;
  }

  const forget = (entry: Entry): void => {
    entries.delete(entry.copyId);
    for (const [key, held] of byKey) if (held === entry) byKey.delete(key);
  };

  /**
   * Takes `key` off a standing copy's entry. The entry goes, its app stopped first, only once no other task's key
   * and no lease uses it: a batch's tasks share one copy.
   */
  async function unlink(entry: Entry, key: string): Promise<void> {
    if (byKey.get(key) === entry) byKey.delete(key);
    if (entry.leases > 0 || [...byKey.values()].includes(entry)) return;
    await stopApp(entry, false);
    // A task may have joined the entry while its app was stopping.
    if (entry.leases > 0 || [...byKey.values()].includes(entry)) return;
    entries.delete(entry.copyId);
  }

  /** Ends what the start left running and drops the record of its address. */
  async function endApp(entry: Entry): Promise<void> {
    const { ledger, release } = entry;
    entry.ledger = null;
    entry.release = undefined;
    entry.appUrl = entry.external;
    entry.verified = null;
    if (entry.external !== null) return;
    try {
      await ledger?.end();
      // The run's temp dir goes only once nothing it started is left running.
      if (ledger?.pending() !== true) await release?.();
    } catch (error) {
      delivery.logger.warn({ copyId: entry.copyId, err: words(error) }, 'a copy app was not ended');
    }
  }

  /** Stops the copy's app and, when asked, its containers; the copy itself stays. */
  async function stopApp(entry: Entry, park: boolean): Promise<void> {
    if (entry.external !== null) return;
    entry.abort.abort();
    await endApp(entry);
    if (park && entry.everStarted) {
      await stopCopyStack(delivery, entry.owner, entry.copy.folder);
      entry.parked = true;
    }
    entry.state = EntryState.Stopped;
    entry.starting = null;
    entry.abort = new AbortController();
  }

  const drain = (entry: Entry): Promise<void> =>
    entry.leases === 0
      ? Promise.resolve()
      : new Promise((resolve) => {
          entry.drained.push(resolve);
        });

  /** Starts the entry's app once, or answers with the address it already has. */
  async function ensureStarted(
    entry: Entry,
    project: ProjectDto,
    signal: AbortSignal,
  ): Promise<AppStart> {
    if (entry.external !== null) return { up: true, appUrl: entry.external };
    if (entry.state === EntryState.Running && entry.appUrl !== null) {
      if (await deps.signIn.answers(entry.appUrl)) return { up: true, appUrl: entry.appUrl };
      // Ended from outside: it starts again.
      await endApp(entry);
      entry.state = EntryState.Stopped;
    }
    entry.starting ??= begin(entry, project).finally(() => {
      entry.starting = null;
      // A start that every holder left was aborted: the next one gets a signal of its own.
      if (entry.abort.signal.aborted) entry.abort = new AbortController();
    });
    const starting = entry.starting;
    // The start is aborted only once every hold waiting for it has gone.
    entry.waiting += 1;
    let left = false;
    const leave = (): void => {
      if (left) return;
      left = true;
      entry.waiting -= 1;
      if (entry.waiting === 0 && entry.starting === starting) entry.abort.abort();
    };
    signal.addEventListener('abort', leave, { once: true });
    try {
      return await starting;
    } finally {
      signal.removeEventListener('abort', leave);
      leave();
    }
  }

  async function begin(entry: Entry, project: ProjectDto): Promise<AppStart> {
    const { signal } = entry.abort;
    entry.state = EntryState.Starting;
    try {
      if (entry.parked) {
        await wakeCopyStack(delivery, entry.owner, signal);
        entry.parked = false;
      }
      entry.onPhase?.(AppPhase.Start);
      if (copyStartCommand(project) === null) {
        entry.state = EntryState.Stopped;
        return { up: false, why: AppStartWhy.Error, problem: NO_APP, tail: '' };
      }
      const ledger = deps.openLedger();
      entry.ledger = ledger;
      entry.everStarted = true;
      const result = await runCopyApp(deps.signIn, project, entry.copy, deps.daemonPort(), signal, {
        port: entry.port,
        envFiles: [],
        // Left running only when something can end it.
        ...(ledger === null
          ? {}
          : {
              onSpawn: (pid: number) => {
                void ledger.track(pid);
              },
            }),
      });
      entry.release = result.release;
      if (result.ok) {
        entry.state = EntryState.Running;
        entry.appUrl = result.appUrl;
        return { up: true, appUrl: result.appUrl };
      }
      await endApp(entry);
      entry.state = EntryState.Stopped;
      return {
        up: false,
        why: result.timedOut === true ? AppStartWhy.Silent : AppStartWhy.Exited,
        problem: result.problem,
        tail: result.output,
      };
    } catch (error) {
      await endApp(entry);
      entry.state = EntryState.Stopped;
      return { up: false, why: AppStartWhy.Error, problem: words(error), tail: '' };
    }
  }

  // ---- placement: which copy a target's app runs in ----

  const batchOwner = (taskId: AppTarget & { kind: 'task' }): CopyOwner | null => {
    const batchId = latestWorkstreamOf(db, taskId.taskId)?.batchId ?? null;
    return batchId === null ? null : { kind: 'batch', batchId };
  };

  /** Cuts a copy for the target at `sha` and registers its entry. */
  async function cut(
    target: AppTarget,
    key: string,
    project: ProjectDto,
    sha: string,
    title: string,
    teardownCommand: string | null,
    signal: AbortSignal,
    onPhase: ((phase: AppPhase) => void) | undefined,
  ): Promise<Placed | Unplaced> {
    onPhase?.(AppPhase.Cut);
    const made = await cutCopy(cutDeps, { project, title, sha, teardownCommand, signal });
    if (!made.ok) {
      await retireCut(cutDeps, made.journal, { tearDown: false, signal: stopping.signal }).catch(
        (error: unknown) => {
          delivery.logger.warn(
            { copyId: made.journal.copyId, err: words(error) },
            'a copy that could not be cut was not removed',
          );
        },
      );
      return unplaced(made.problem, made.output, true);
    }
    const { journal } = made;
    return {
      entry: newEntry(target, key, {
        copyId: journal.copyId,
        projectId: project.id,
        owner: { kind: 'copy', copyId: journal.copyId },
        folder: journal.path,
        journal,
        external: null,
        port: journal.port,
      }),
    };
  }

  /** Retires a made copy when no hold has it; a held one is served as it is. */
  async function replaceIfFree(old: Entry): Promise<boolean> {
    if (old.leases > 0) return false;
    await retireEntry(old);
    return true;
  }

  async function placeTask(
    target: Extract<AppTarget, { kind: 'task' }>,
    key: string,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const project = getProject(db, getTask(db, target.taskId).projectId);
    if (copyStartCommand(project) === null) return unplaced(NO_APP);
    const standing = copyOfTask(db, target.taskId);
    const existing = byKey.get(key);
    if (standing !== null) {
      const owner = batchOwner(target);
      if (existing !== undefined && existing.copyId !== standing.copyId) {
        // A copy the task now has of its own gives the made one's place.
        if (existing.journal !== null && !(await replaceIfFree(existing)))
          return { entry: existing };
        if (existing.journal === null) await unlink(existing, key);
      }
      const known = entries.get(standing.copyId);
      if (known !== undefined) {
        byKey.set(key, known);
        return { entry: known };
      }
      if (owner === null) return unplaced('The task has no batch to run in');
      return {
        entry: newEntry(target, key, {
          copyId: standing.copyId,
          projectId: project.id,
          owner,
          folder: standing.folder,
          journal: null,
          external: standing.appUrl,
          port: copyPort(standing.copyId),
        }),
      };
    }
    const tip = await branchTipOf(target, project);
    if (existing !== undefined) {
      if (existing.journal === null) await unlink(existing, key);
      else if (tip === null || tip === existing.journal.sha || !(await replaceIfFree(existing)))
        return { entry: existing };
    }
    if (tip === null) return unplaced('The task has no work of its own to run yet');
    return cut(
      target,
      key,
      project,
      tip,
      getTask(db, target.taskId).title,
      project.copyTeardownCommand,
      signal,
      onPhase,
    );
  }

  async function branchTipOf(
    target: Extract<AppTarget, { kind: 'task' }>,
    project: ProjectDto,
  ): Promise<string | null> {
    const batchId = latestWorkstreamOf(db, target.taskId)?.batchId ?? null;
    if (batchId === null) return null;
    const batch = getBatch(db, batchId);
    const tip =
      batch.branch === null ? null : await delivery.git.branchTip(project.repoPath, batch.branch);
    if (tip !== null) return tip;
    // A landed task's branch goes with its copy: it is cut at the commit it landed as, else at its base's tip.
    const landed = getLocalCopy(db, batchId)?.candidate ?? null;
    return landed ?? delivery.git.branchTip(project.repoPath, batch.baseBranch);
  }

  async function placeMade(
    target: Extract<AppTarget, { kind: 'scratch' | 'onboarding' }>,
    key: string,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const saved = getProject(db, target.projectId);
    const commands = target.kind === AppTargetKind.Onboarding ? (target.commands ?? {}) : {};
    const project: ProjectDto =
      target.kind === AppTargetKind.Onboarding
        ? { ...saved, copiesRunApp: true, appStartCommand: commands.start ?? saved.appStartCommand }
        : saved;
    if (project.appStartCommand === null && target.kind === AppTargetKind.Onboarding)
      return unplaced('The project has no app start command');
    if (copyStartCommand(project) === null) return unplaced(NO_APP);
    const head = await delivery.git.head(saved.repoPath);
    const sha = target.kind === AppTargetKind.Onboarding ? (target.sha ?? head) : head;
    const existing = byKey.get(key);
    if (existing !== undefined) {
      const moved = target.kind === AppTargetKind.Scratch && existing.journal?.sha !== sha;
      if (!moved || !(await replaceIfFree(existing))) return { entry: existing };
    }
    return cut(
      target,
      key,
      project,
      sha,
      target.kind === AppTargetKind.Onboarding ? 'command test' : 'scratch app',
      commands.teardown ?? saved.copyTeardownCommand,
      signal,
      onPhase,
    );
  }

  function place(
    target: AppTarget,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const key = keyOf(target);
    const under = placing.get(key);
    if (under !== undefined) return under;
    const run = (async (): Promise<Placed | Unplaced> => {
      switch (target.kind) {
        case AppTargetKind.Pass:
          return unplaced("A pass's app is its pass's to run");
        case AppTargetKind.Task:
          return await placeTask(target, key, signal, onPhase);
        case AppTargetKind.Scratch:
        case AppTargetKind.Onboarding:
          return await placeMade(target, key, signal, onPhase);
      }
    })().finally(() => {
      placing.delete(key);
    });
    placing.set(key, run);
    return run;
  }

  // ---- holds ----

  type Acquired =
    | {
        readonly ok: true;
        readonly entry: Entry;
        readonly held: Verified | null;
        readonly appUrl: AppUrl;
      }
    | {
        readonly ok: false;
        readonly verdict: AppVerdict | null;
        readonly problem: string;
        readonly output: string;
        readonly copyProblem: boolean;
      };

  const fail = (
    problem: string,
    verdict: AppVerdict | null = null,
    output = '',
    copyProblem = false,
  ): Acquired => ({ ok: false, verdict, problem, output, copyProblem });

  async function acquire(
    target: AppTarget,
    options: HoldOptions,
    signal: AbortSignal,
    verify: boolean,
  ): Promise<Acquired> {
    if (stopping.signal.aborted) return fail(STOPPED_RUNTIME);
    let placed: Placed | Unplaced;
    try {
      placed = await place(target, signal, options.onPhase);
    } catch (error) {
      return fail(words(error), null, '', true);
    }
    if ('problem' in placed) return fail(placed.problem, null, placed.output, placed.copyProblem);
    const { entry } = placed;
    if (quiet.has(entry.copyId)) return fail(REMOVING);
    entry.leases += 1;
    entry.onPhase = options.onPhase;
    let kept = false;
    try {
      const project = runProject(entry);
      if (!verify) {
        const start = await ensureStarted(entry, project, signal);
        if (!start.up) return fail(maskedProse(start.problem), null, loginOutputTail(start.tail));
        kept = true;
        return { ok: true, entry, held: null, appUrl: start.appUrl };
      }
      const outcome = await verified(entry, project, options, signal);
      if (outcome === null) return fail(STOPPED_RUNTIME);
      const { verdict } = outcome;
      if (verdict.failed !== null && blocksStart(verdict.failed)) {
        await stopApp(entry, false);
        return fail(verdictSentence(verdict), verdict, verdict.tail);
      }
      if (entry.appUrl === null) return fail(STOPPED_RUNTIME);
      kept = true;
      return { ok: true, entry, held: outcome, appUrl: entry.appUrl };
    } finally {
      if (!kept) releaseLease(entry);
    }
  }

  /** The check of the entry's app, reused while the app stands and the last check reached as far. */
  async function verified(
    entry: Entry,
    project: ProjectDto,
    options: HoldOptions,
    signal: AbortSignal,
  ): Promise<Verified | null> {
    const run = async (): Promise<Verified | null> => {
      const last = entry.verified;
      if (
        last !== null &&
        last.verdict.failed === null &&
        entry.state === EntryState.Running &&
        reaches(last.through, options.through) &&
        entry.appUrl !== null &&
        (entry.external !== null || (await deps.signIn.answers(entry.appUrl)))
      )
        return last;
      let signedIn = false;
      const saved = getProject(db, entry.projectId);
      const verifier = createAppVerifier({
        project: () => project,
        signIn: async (signInProject, abortSignal, site) => {
          entry.onPhase?.(AppPhase.SignIn);
          const result = await signIn(unrecorded, signInProject, abortSignal, site);
          signedIn = result.ok;
          return result;
        },
        shoot: ({ appUrl, route, storageState, signal: abortSignal }) =>
          deps.camera.shoot({
            appUrl,
            route,
            viewport: project.screens.viewports[0] ?? { width: 1440, height: 900 },
            theme: project.screens.themes[0] ?? ScreenTheme.Default,
            storageState,
            devUi: null,
            signal: abortSignal,
          }),
        head: (folder) => delivery.git.head(folder),
        now: () => delivery.clock.now(),
        tail: loginOutputTail,
        prose: maskedProse,
        ...(deps.signIn.ran === undefined ? {} : { ran: deps.signIn.ran }),
      });
      try {
        const outcome = await verifier.verify(
          {
            projectId: entry.projectId,
            copy: entry.copy,
            folder: entry.copy.folder,
            route: firstRoutedPage(project),
            through: options.through,
            start: (abortSignal) => ensureStarted(entry, project, abortSignal),
            // A draft sign-in is not the saved one: its run is not recorded.
            ...(project.devLoginCommand !== saved.devLoginCommand &&
            project.devLoginCommand !== null
              ? { devLoginCommand: project.devLoginCommand }
              : {}),
          },
          signal,
        );
        const found: Verified = {
          through: options.through,
          verdict: outcome.verdict,
          signedIn,
          shot: outcome.shot,
        };
        entry.verified = outcome.verdict.failed === null ? found : null;
        return found;
      } catch (error) {
        if (error instanceof VerifyStoppedError) return null;
        throw error;
      }
    };
    // One check of a copy at a time: a second holder waits for the first and reuses its answer.
    const mine = entry.verifying.then(run, run);
    entry.verifying = mine.catch(() => undefined);
    return mine;
  }

  function releaseLease(entry: Entry): void {
    entry.leases = Math.max(0, entry.leases - 1);
    entry.lastSeen = now();
    if (entry.leases === 0) {
      const waiting = entry.drained;
      entry.drained = [];
      for (const resolve of waiting) resolve();
    }
  }

  const leaseOf = (acquired: Extract<Acquired, { ok: true }>, verdict: AppVerdict): AppLease => {
    const { entry } = acquired;
    let released = false;
    return {
      appUrl: acquired.appUrl,
      copy: entry.copy,
      port: entry.port,
      verdict,
      signedIn: acquired.held?.signedIn ?? false,
      shot: acquired.held?.shot ?? null,
      release: () => {
        if (released) return;
        released = true;
        releaseLease(entry);
      },
    };
  };

  async function hold(
    target: AppTarget,
    options: HoldOptions,
    signal: AbortSignal,
  ): Promise<AppHeld> {
    const acquired = await acquire(target, options, signal, true);
    if (!acquired.ok)
      return {
        ok: false,
        verdict: acquired.verdict,
        problem: acquired.problem,
        ask: null,
        copyProblem: acquired.copyProblem,
        output: acquired.output,
      };
    const verdict = acquired.held?.verdict;
    if (verdict === undefined) {
      releaseLease(acquired.entry);
      return {
        ok: false,
        verdict: null,
        problem: STOPPED_RUNTIME,
        ask: null,
        copyProblem: false,
        output: '',
      };
    }
    return { ok: true, lease: leaseOf(acquired, verdict) };
  }

  async function open(
    target: AppTarget,
    how: AppOpenHow,
    signal: AbortSignal,
  ): Promise<AppOpenDto> {
    const acquired = await acquire(
      target,
      { through: VerifyThrough.App, holdFor: HoldFor.Builder, forRun: null },
      signal,
      false,
    );
    if (!acquired.ok) return { ok: false, problem: acquired.problem, ask: null };
    const { entry, appUrl } = acquired;
    try {
      entry.openedIn = how;
      entry.lastSeen = now();
      const project = runProject(entry);
      const plain = new URL('/', appUrl).href;
      const base = { copyId: entry.copyId, notesTo: null } as const;
      if (project.devLoginCommand === null)
        return { ok: true, url: plain, signedIn: false, signedOutBecause: null, ...base };
      // A dev login that fails still leaves the app to open, as the builder's own sign-in.
      const login = await runDevLogin(deps.signIn, project, signal, {
        appUrl,
        copy: entry.copy,
      });
      return login.ok
        ? { ok: true, url: login.url, signedIn: true, signedOutBecause: null, ...base }
        : {
            ok: true,
            url: plain,
            signedIn: false,
            signedOutBecause: maskedProse(login.problem),
            ...base,
          };
    } finally {
      releaseLease(entry);
    }
  }

  // ---- stopping and retiring ----

  /** The entry a target is served by now, if one is registered. */
  const entryOf = (target: AppTarget): Entry | undefined => byKey.get(keyOf(target));

  async function retireEntry(entry: Entry): Promise<void> {
    hush(entry.copyId);
    try {
      entry.abort.abort();
      await drain(entry);
      await stopApp(entry, false);
      if (entry.journal === null) {
        forget(entry);
        return;
      }
      // A teardown may run a command inside the containers a stop parked.
      if (entry.parked) await wakeCopyStack(delivery, entry.owner, stopping.signal);
      const result = await retireCut(cutDeps, entry.journal, {
        tearDown: entry.everStarted,
        signal: stopping.signal,
      });
      if (result === 'removed') forget(entry);
    } finally {
      unhush(entry.copyId);
    }
  }

  function refusalOf(entry: Entry): StopRefusal | null {
    if (entry.leases > 0) return StopRefusal.Leased;
    if (entry.owner.kind === 'batch' && batchBusy(db, entry.owner.batchId))
      return StopRefusal.LiveRun;
    return null;
  }

  function copyPort(copyId: CopyId): number {
    return copyAppPort(copyId);
  }

  return {
    hold,
    open,
    seen(copyId) {
      const entry = entries.get(copyId);
      if (entry !== undefined) entry.lastSeen = now();
    },
    resources() {
      const total = totalmem();
      return {
        apps: [...entries.values()]
          .filter((entry) => entry.state === EntryState.Running && entry.external === null)
          .map((entry) => ({
            target: entry.target,
            copyId: entry.copyId,
            label: entry.journal?.copyName ?? entry.copyId,
            bytes: null,
            idleMs: Math.max(0, now() - entry.lastSeen),
            openedIn: entry.openedIn,
            refusesStop: refusalOf(entry),
          })),
        inUseBytes: 0,
        budgetBytes: Math.floor(total / 2),
        totalBytes: total,
      };
    },
    appUrlOf(copyId) {
      const entry = entries.get(copyId);
      return entry?.state === EntryState.Running ? entry.appUrl : null;
    },
    async quiesce(copyId) {
      hush(copyId);
      const entry = entries.get(copyId);
      if (entry === undefined) return;
      // A start under way is ended; holds that are checking wait their turn out. Its containers are left to the
      // retirement that asked: its teardown may run inside them, and its removal takes them down.
      entry.abort.abort();
      await drain(entry);
      await stopApp(entry, false);
    },
    resume(copyId) {
      unhush(copyId);
    },
    async stop(target) {
      const entry = entryOf(target);
      if (entry === undefined || refusalOf(entry) !== null) return;
      await stopApp(entry, true);
    },
    async retire(target) {
      const entry = entryOf(target);
      if (entry !== undefined) await retireEntry(entry);
    },
    sweep: () =>
      sweepJournals({
        delivery,
        cutDeps,
        signal: stopping.signal,
        live: (copyId) => entries.has(copyId),
      }),
    stopAll() {
      stopping.abort();
      for (const entry of entries.values()) {
        entry.abort.abort();
        if (entry.external === null) void endApp(entry);
      }
    },
  };
}
