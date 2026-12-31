import { existsSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import {
  AppPhase,
  AppTargetKind,
  HoldFor,
  copyStartCommand,
  hasCopySignIn,
  PullRequestState,
  ScreenTheme,
  VerifyThrough,
  AppOpenHow,
  type AppExpect,
  type AppOpenDto,
  type AppResourcesDto,
  type AppTarget,
  type TaskPreviewLeft,
  AppUrl,
  type AppVerdict,
  type CopyId,
  type CopyName,
  type CopyProfile,
  type ProjectDto,
  type PassId,
  type ProjectId,
  StopRefusal,
  type WorkstreamId,
  type AppAnswer,
  type AppBudgetAsk,
  AppStartChoice,
  type RunningApp,
  appPortOf,
  errorText,
} from '@10db/contracts';
import { copyAppPort, copyContainers, realOrSelf } from '../sandbox';
import type { Timer } from '../clock';
import type { MemoryReading, ProcessSnapshot } from '../load';
import { postNotice } from '../inbox';
import { withDraftFile } from '../project-file';
import {
  getBatch,
  getLocalCopy,
  getPass,
  getProject,
  getReviewLink,
  getTask,
  latestWorkstreamOf,
  setAppSetting,
} from '@10db/db';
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
  forgetParked,
  wakeCopyStack,
  copyJournalKey,
  type CopyJournal,
  type CopyOwner,
  type DeliveryContext,
} from '../delivery';
import type { PassAdmitted, PassStart, PreviewLedger } from '../preview';
import {
  copyOfPass,
  copyOfTask,
  forgetCopyStorageState,
  writeStorageState,
  passOfTask,
  APP_NOT_HELD_PROBLEM,
  refusedCamera,
  firstRoutedPage,
  loginOutputTail,
  maskedProse,
  runCopyApp,
  runDevLogin,
  runSetupAction,
  signIn,
  trackedEnvFilesAt,
  type PageCamera,
  type Shot,
  type SignInDeps,
  type SignInResult,
  type StorageState,
  type TaskCopy,
} from '../pictures';
import { idleDue, idleStopNotice, BEAT_GRACE_MS } from './app-idle';
import { leftServers } from './left-server';
import {
  measureApps,
  observePeak,
  openWindow,
  readAppCost,
  SAMPLE_EVERY_MS,
  withPeak,
  writeAppCost,
  type PeakWindow,
} from './app-meter';
import {
  AdmissionKind,
  admitStart,
  copyBudgetBytes,
  expectedBytes,
  NOT_STARTED,
  PRESSURE_CRITICAL,
  type StoppableApp,
} from './budget-rule';
import { batchBusy, busyLaneCount } from './batch-busy';
import { cutCopy, retireCut, type CutDeps } from './copy-cut';
import { copyDocker, standingContainers, stillStanding } from './copy-docker';
import { isKeptShare } from './share-copy';
import { retireJournalled, shareJournals, sweepJournals } from './sweep';
import { capturePublisher, publisherStillHeld, type PublisherProof } from './publisher-proof';

// One daemon service runs the app of every copy that is not a pass's: a task's, a scratch copy's, an onboarding
// proof's, a review link's. Holds of one copy share one start; a copy the runtime made is cut at a commit and journalled, and a
// standing lane copy is only run in. A pass's task is held on the pass's own app, which the pass starts and
// stops. The registry, leases and times live in memory; the journals are the only record, and the start-up sweep
// retires what a dead daemon left, save the copy of a live share.

/** How often the memory is read for a start that waits on it: the 30 s samples are too far apart for someone watching. */
const LOOK_EVERY_MS = 5_000;

/** Why a builder's start waits, and the way to end the wait without the room. */
export interface AppWait {
  readonly ask: AppBudgetAsk;
  /** Starts it with the room there is, unless the Mac is critically short of memory. */
  readonly startAnyway: () => void;
}

export interface HoldOptions {
  readonly through: VerifyThrough;
  readonly holdFor: HoldFor;
  /** The run this hold is for; not counted against the lane reserve. */
  readonly forRun: WorkstreamId | null;
  readonly answer?: { readonly choice: AppStartChoice; readonly stops: AppTarget | null };
  readonly onPhase?: (phase: AppPhase) => void;
  /** Told when a builder's start begins to wait for room, and again when the reason or the choices change. */
  readonly onWait?: (wait: AppWait) => void;
  /** The live log of the start and of the setup action, as `copy-app`'s `onLog` tells it. */
  readonly onLog?: (path: string) => void;
  /** Told once the copy a hold runs in exists, a made copy only: the hold may fail after it. */
  readonly onPlaced?: (copy: RetiredCopy) => void;
}

/** The profile without its sign-in, for a proof that was handed another sign-in command. */
function withoutSignIn(profile: CopyProfile): CopyProfile {
  const { signIn: _signIn, ...rest } = profile;
  return rest;
}

/** A copy the runtime made and removed: what a check of what it left behind needs. */
export interface RetiredCopy {
  readonly folder: string;
  readonly port: number;
  readonly copyId: CopyId;
  readonly copyName: CopyName;
  /** The compose stack its teardown left up, which 10db then removed; absent when it left none. */
  readonly leftStack?: string;
}

export interface AppLease {
  readonly appUrl: AppUrl;
  readonly copy: TaskCopy;
  readonly port: number;
  /** The ledger naming what was started for the app, by the runtime or by the app's pass; null where neither. */
  readonly ledgerPath: string | null;
  readonly verdict: AppVerdict;
  /** Whether the check's browser is signed in; false for a project with no dev login. */
  readonly signedIn: boolean;
  /** What the check's sign-in left in its browser; null when it is not signed in. */
  readonly session: StorageState | null;
  /** The first page's shot, for a hold through the picture; null otherwise. */
  readonly shot: Shot | null;
  /** The check failed at a command the sandbox refused Docker. */
  readonly dockerRefused?: true;
  /** Fresh proof of the exact Compose publisher captured for this launch; absent for other app starts. */
  readonly holdsPublisher?: () => Promise<boolean>;
  /** The launch explicitly used or exposed Compose, but its publication did not pass exact verification. */
  readonly publisherRefused?: true;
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
      /** The start failed at a command the sandbox refused Docker. */
      readonly dockerRefused?: true;
      /** The start was not let in: it does not fit in memory now. */
      readonly noRoom?: true;
    };

export interface AppRuntime {
  hold(target: AppTarget, options: HoldOptions, signal: AbortSignal): Promise<AppHeld>;
  /**
   * Waits until a `HoldFor.Work` start of the target would be let in; false when `signal` or a stop ends the wait
   * first. It looks again each time an app stops, a lease ends or the memory is read again, and stops, reserves and leases
   * nothing: the hold that follows decides for real.
   */
  untilRoom(target: AppTarget, forRun: WorkstreamId | null, signal: AbortSignal): Promise<boolean>;
  open(
    target: AppTarget,
    how: AppOpenHow,
    signal: AbortSignal,
    answer?: AppAnswer,
    watch?: Pick<HoldOptions, 'onPhase' | 'onLog'>,
  ): Promise<AppOpenDto>;
  /** A Preview window or the builder shows the copy's app now. */
  seen(copyId: CopyId): void;
  /** A lane started or ended: holds that wait for memory look again. */
  lanesChanged(): void;
  /** Whether a hold for the target waits for memory to start. */
  waiting(target: AppTarget): boolean;
  /**
   * Lets a pass's app start in, or says why not: the pass's own app is run by the pass, but it takes memory
   * from the same budget. A fit reserves its expected bytes until `releasePass`; `onWait` is called once when
   * the builder chose to wait.
   */
  admitPass(start: PassStart, signal: AbortSignal, onWait: () => void): Promise<PassAdmitted>;
  /** A pass's app stopped: its reserved bytes are free. */
  releasePass(passId: PassId): void;
  resources(): AppResourcesDto;
  /** What starting the target's app is expected to take; starts nothing. */
  expect(target: AppTarget): AppExpect;
  /** Where the copy's app answers while it runs; null otherwise. */
  appUrlOf(copyId: CopyId): AppUrl | null;
  /** Where the target's app answers while it runs, in whichever copy the runtime has for it; null otherwise. */
  runningAt(target: AppTarget): AppUrl | null;
  /**
   * What answers where the target's app last ran, now that it is stopped; null when nothing does. It is asked afresh
   * each time, since a server can come up or restart itself after the stop. 10db could not prove it the app's, so it
   * signalled nothing. A container's app is not named: a standing copy's containers keep running.
   */
  left(target: AppTarget): Promise<TaskPreviewLeft | null>;
  /** Whether the builder may stop the target's app now, their own Preview of it aside: `stop` with `unshown`. */
  mayStop(target: AppTarget): boolean;
  /** Stops the copy's app, waits out its holds, refuses new ones until `resume`. */
  quiesce(copyId: CopyId): Promise<void>;
  resume(copyId: CopyId): void;
  /**
   * Stops the target's app and answers why not when it may not be; null when it stopped or none runs. `unshown`
   * says the builder put its Preview away with the same press, so a window's last beat does not hold it.
   */
  stop(target: AppTarget, options?: { readonly unshown: boolean }): Promise<StopRefusal | null>;
  /** Tears a made copy down and removes it; null when none was registered or its removal was cut short. */
  retire(target: AppTarget): Promise<RetiredCopy | null>;
  /** The compose stack that stood before the target's copy and runs from it now; null for none, or when unknown. */
  takenStack(target: AppTarget): Promise<string | null>;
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
  /** The ledger of a pass's app while it answers, which the pass started; null otherwise. */
  readonly passLedger: (passId: PassId) => string | null;
  /** The Mac's and the container engine's memory as last read; absent, nothing is known and starts are admitted. */
  readonly memory: () => MemoryReading | null;
  /** Reads that memory again now, so a start is not refused or kept waiting on an old reading. */
  readonly readMemory: () => Promise<void>;
  /** The machine's processes, for measuring what each app uses. */
  readonly processes: ProcessSnapshot;
  /** What the given containers use together; absent, containers are not measured. */
  readonly containerMemory: (
    containers: readonly { readonly socket: string; readonly id: string }[],
  ) => Promise<number>;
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
  readonly session: StorageState | null;
  readonly shot: Shot | null;
  readonly dockerRefused?: true;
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
  journal: CopyJournal | null;
  /** A pass copy's own app, which the runtime holds but never starts or stops. */
  readonly external: AppUrl | null;
  /** The pass that runs the external app: the entry is shared by its tasks, so no one target names it. */
  readonly passId: PassId | null;
  readonly port: number;
  state: EntryState;
  appUrl: AppUrl | null;
  /** Where the app last ran, or was told to, from the end of a run to the next that comes up; null before one. */
  lastUrl: AppUrl | null;
  starting: Promise<AppStart> | null;
  abort: AbortController;
  waiting: number;
  leases: number;
  drained: (() => void)[];
  ledger: PreviewLedger | null;
  /** The Compose publisher captured by this launch; never discovered by a later lease. */
  publisher: PublisherProof | null;
  /** The launch named or exposed Compose but did not prove one exact publisher. */
  publisherRefused: boolean;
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
  onLog: ((path: string) => void) | undefined;
  /** Whether the setup action has run in this cut copy; it runs once per cut. */
  setupDone: boolean;
  /** Whether what the setup left standing is still to be noted, before the app starts. */
  noteDue: boolean;
  /** The leaders of the process groups its start left. */
  groups: number[];
  /** What it uses, as last measured; null before the first sample. */
  bytes: number | null;
  /** The part of `bytes` its containers hold, as last measured. */
  containerBytes: number;
  /** What its containers still hold after its app was stopped without parking them. */
  residual: number;
  /** What its start is expected to use, counted until it is measured. */
  reserved: number;
  /** The peak since its start, while the start's window is open. */
  peak: PeakWindow | null;
  /** When a Preview window last showed it; null if none did. */
  shownAt: number | null;
  /** Holds waiting for memory to start it. */
  admitWaits: number;
}

interface Placed {
  readonly entry: Entry;
}
interface Unplaced {
  readonly problem: string;
  readonly output: string;
  readonly copyProblem: boolean;
}

/** A copy being made, and how many holders wait for it. */
interface Placing {
  readonly run: Promise<Placed | Unplaced>;
  readonly abort: AbortController;
  waiting: number;
}

const unplaced = (problem: string, output = '', copyProblem = false): Unplaced => ({
  problem,
  output,
  copyProblem,
});

const NO_APP = "The project's copies serve no app";
const REMOVING = 'The copy is being removed, so it has no app to run';
const LEFT_BEFORE_UP = 'Stopped before the app was up';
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
  const placing = new Map<string, Placing>();
  const cutDeps: CutDeps = {
    state: delivery.state,
    git: delivery.git,
    logger: delivery.logger,
    dependencies: delivery.dependencies,
    worktreeRoot: delivery.worktreeRoot,
    copyTeardown: delivery.copyTeardown,
    copyStacks: delivery.copyStacks,
    composeEngine: delivery.composeEngine,
    copyContainers: delivery.copyContainers,
    inbox: delivery.inbox,
    dataDir: deps.dataDir,
  };
  // The verifier records a sign-in's run itself, once, with the step it failed at.
  const unrecorded: SignInDeps = { ...deps.signIn, ran: () => undefined };
  const now = (): number => delivery.clock.now().getTime();
  const sources = {
    processes: deps.processes,
    containerBytes: async (folder: string): Promise<number> => {
      const engine = delivery.copyContainers;
      if (engine === undefined) return 0;
      const listing = await engine.list();
      return deps.containerMemory(
        copyContainers(listing.containers, [folder, realOrSelf(folder)], []),
      );
    },
  };
  /** Holds waiting for memory, woken whenever an app stops, a lease ends or the memory has been read again. */
  const changes = new Set<() => void>();
  const poke = (): void => {
    for (const wake of [...changes]) wake();
  };
  let meterTimer: Timer | null = null;
  let lookTimer: Timer | null = null;

  const keyOf = (target: AppTarget): string => {
    switch (target.kind) {
      case AppTargetKind.Pass:
        return `pass:${target.passId}`;
      case AppTargetKind.Task:
        return `task:${target.taskId}`;
      case AppTargetKind.Scratch:
        return `scratch:${target.projectId}`;
      case AppTargetKind.Share:
        return `share:${target.linkId}:${String(target.generation)}`;
      case AppTargetKind.Onboarding:
        return `onboarding:${target.projectId}:${target.sha ?? ''}:${JSON.stringify(target.commands ?? {})}:${JSON.stringify(target.file ?? {})}`;
    }
  };

  /**
   * The project as an onboarding proof runs it: the draft file's actions laid over the project's (its setup, app,
   * sign-in and teardown), then any draft command it carries. Pressing Test is the builder's own word to run the
   * start command in a copy.
   */
  const onboardingProject = (
    target: Extract<AppTarget, { kind: 'onboarding' }>,
    saved: ProjectDto,
  ): ProjectDto => {
    const commands = target.commands ?? {};
    const drafted: ProjectDto =
      target.file === undefined ? saved : withDraftFile(saved, target.file, target.profile ?? null);
    // A command handed over takes the place of what the profile would run, so the profile gives it up.
    const copy = drafted.repoFile?.copy ?? null;
    const handed =
      copy === null || commands.start !== undefined
        ? null
        : commands.signIn === undefined
          ? copy
          : withoutSignIn(copy);
    return {
      ...drafted,
      ...(drafted.repoFile == null ? {} : { repoFile: { ...drafted.repoFile, copy: handed } }),
      copiesRunApp: true,
      appStartCommand: commands.start ?? drafted.appStartCommand,
      devLoginCommand: commands.signIn ?? drafted.devLoginCommand,
      copyTeardownCommand: commands.teardown ?? drafted.copyTeardownCommand,
    };
  };

  /** The project as its app is run. */
  const runProject = (entry: Entry): ProjectDto => {
    const project = getProject(db, entry.projectId);
    return entry.target.kind === AppTargetKind.Onboarding
      ? onboardingProject(entry.target, project)
      : project;
  };

  /** The command runner an entry's commands run through: a draft proof's commands are not recorded as runs of the project's. */
  const commandDeps = (entry: Entry, recorded: boolean): SignInDeps => {
    const target = entry.target;
    const drafted = target.kind === AppTargetKind.Onboarding && target.file !== undefined;
    return recorded && !drafted ? deps.signIn : unrecorded;
  };

  /**
   * As `commandDeps`, for what runs while an app is used: its start and its sign-in. A share's is used by people
   * outside, who must not reach further through it than the app itself, so it gets none of the hosts and read
   * paths the project's rules allow. Its setup and install run before anyone can open it, and keep them.
   */
  const servingDeps = (entry: Entry, recorded: boolean): SignInDeps => {
    const run = commandDeps(entry, recorded);
    return entry.target.kind === AppTargetKind.Share ? { ...run, rules: () => [] } : run;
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
      readonly passId?: PassId | null;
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
      passId: parts.passId ?? null,
      port: parts.port,
      state: parts.external === null ? EntryState.Idle : EntryState.Running,
      appUrl: parts.external,
      lastUrl: null,
      starting: null,
      abort: new AbortController(),
      waiting: 0,
      leases: 0,
      drained: [],
      ledger: null,
      publisher: null,
      publisherRefused: false,
      release: undefined,
      everStarted: false,
      parked: false,
      verified: null,
      verifying: Promise.resolve(),
      lastSeen: now(),
      openedIn: null,
      onPhase: undefined,
      onLog: undefined,
      setupDone: false,
      noteDue: false,
      groups: [],
      bytes: null,
      containerBytes: 0,
      residual: 0,
      reserved: 0,
      peak: null,
      shownAt: null,
      admitWaits: 0,
    };
    entries.set(entry.copyId, entry);
    byKey.set(key, entry);
    return entry;
  }

  /**
   * The scratch copies cut at the project's base branch, not at the checkout's HEAD. Copies are never adopted
   * across a restart (the sweep retires them), so memory is where this lives.
   */
  const cutAtBase = new Set<CopyId>();
  const SHORT_SHA = 7;

  const forget = (entry: Entry): void => {
    entries.delete(entry.copyId);
    cutAtBase.delete(entry.copyId);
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

  /** Puts the server the start command left in a session of its own in the app's ledger, when it is provably the copy's. */
  async function adoptServer(
    entry: Entry,
    ledger: PreviewLedger | null,
    appUrl: AppUrl | null,
  ): Promise<void> {
    // Lanes and the builder work in a standing copy too, so nothing proves whose a server there is.
    if (entry.journal === null) return;
    await ledger?.adopt(async (rows, since) =>
      leftServers({
        rows,
        since,
        listeners: await deps.signIn.listeners(),
        port: appUrl === null ? entry.port : appPortOf(appUrl),
        folder: realOrSelf(entry.copy.folder),
      }),
    );
  }

  /** Whether a container serves the port, which a stop leaves to its copy's own stack. */
  async function inContainer(port: number): Promise<boolean> {
    try {
      return (await deps.signIn.stacks.stackOnPort(port)).length > 0;
    } catch {
      return false;
    }
  }

  /** Ends what the start left running and drops the record of its address. */
  async function endApp(entry: Entry): Promise<void> {
    const { ledger, release, appUrl } = entry;
    entry.ledger = null;
    entry.publisher = null;
    entry.publisherRefused = false;
    entry.release = undefined;
    entry.appUrl = entry.external;
    entry.verified = null;
    entry.groups = [];
    entry.bytes = null;
    entry.reserved = 0;
    entry.peak = null;
    if (entry.external !== null) return;
    // A start that was ended part way may have left a server at the address it was told.
    if (entry.everStarted)
      entry.lastUrl =
        appUrl ?? entry.lastUrl ?? AppUrl.parse(`http://127.0.0.1:${String(entry.port)}`);
    try {
      // A server can start to listen after the start last looked. A daemon on its way out has no time to ask.
      if (!stopping.signal.aborted) await adoptServer(entry, ledger, appUrl);
      await ledger?.end();
      // The run's temp dir goes only once nothing it started is left running.
      if (ledger?.pending() !== true) await release?.();
    } catch (error) {
      delivery.logger.warn(
        { copyId: entry.copyId, err: errorText(error) },
        'a copy app was not ended',
      );
    }
  }

  /** Stops the copy's app and, when asked, its containers; the copy itself stays. */
  async function stopApp(entry: Entry, park: boolean): Promise<void> {
    if (entry.external !== null) return;
    entry.abort.abort();
    // The containers of a standing lane copy keep running, and keep counting against the budget.
    const left = entry.owner.kind === 'batch' ? entry.containerBytes : 0;
    await endApp(entry);
    entry.residual = left;
    entry.containerBytes = 0;
    // A standing lane copy's containers are its batch's: a lane may start in them at any moment, and nothing wakes
    // them for it, so only the app's own processes end. A copy the runtime made is parked and woken by its holds.
    if (park && entry.everStarted && entry.owner.kind === 'copy') {
      await stopCopyStack(delivery, entry.owner, entry.copy.folder, () => entry.leases > 0);
      entry.parked = true;
    }
    entry.state = EntryState.Stopped;
    entry.starting = null;
    entry.abort = new AbortController();
    poke();
  }

  const drain = (entry: Entry): Promise<void> =>
    entry.leases === 0
      ? Promise.resolve()
      : new Promise((resolve) => {
          entry.drained.push(resolve);
        });

  /**
   * Whether a started app still answers. One slow answer on a busy Mac is not an app that ended, and ending it
   * would take it from everyone using it; an app that did end refuses each look at once.
   */
  async function stillAnswers(appUrl: AppUrl): Promise<boolean> {
    for (let looks = 0; looks < 3; looks += 1) if (await deps.signIn.answers(appUrl)) return true;
    return false;
  }

  /**
   * Waits for work several holders share. It is ended once the last of them has gone; one that goes earlier is
   * answered at once with `gone`, since the others keep the work going.
   */
  async function waitShared<T>(
    shared: { waiting: number },
    work: Promise<T>,
    signal: AbortSignal,
    { end, gone }: { readonly end: () => void; readonly gone: T },
  ): Promise<T> {
    shared.waiting += 1;
    let left = false;
    const leave = (): void => {
      if (left) return;
      left = true;
      shared.waiting -= 1;
      if (shared.waiting === 0) end();
    };
    const { promise: early, resolve } = Promise.withResolvers<T>();
    const onAbort = (): void => {
      leave();
      if (shared.waiting > 0) resolve(gone);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    try {
      return await Promise.race([work, early]);
    } finally {
      signal.removeEventListener('abort', onAbort);
      leave();
    }
  }

  /** Starts the entry's app once, or answers with the address it already has. */
  async function ensureStarted(
    entry: Entry,
    project: ProjectDto,
    signal: AbortSignal,
  ): Promise<AppStart> {
    if (entry.external !== null) return { up: true, appUrl: entry.external };
    if (entry.state === EntryState.Running && entry.appUrl !== null) {
      if (await stillAnswers(entry.appUrl)) return { up: true, appUrl: entry.appUrl };
      // Ended from outside: it starts again.
      await endApp(entry);
      entry.state = EntryState.Stopped;
    }
    entry.starting ??= begin(entry, project).finally(() => {
      entry.starting = null;
      // A start that every holder left was aborted: the next one gets a signal of its own.
      if (entry.abort.signal.aborted) entry.abort = new AbortController();
    });
    const { starting } = entry;
    return await waitShared(entry, starting, signal, {
      end: () => {
        if (entry.starting === starting) entry.abort.abort();
      },
      gone: { up: false, why: AppStartWhy.Error, problem: LEFT_BEFORE_UP, tail: '' },
    });
  }

  /**
   * Notes whether the next daemon runs a share's app again in this copy: yes once its app has come up, no once its
   * removal begins, since a copy that could not be removed holds what Start Over was to drop.
   */
  function keepShare(journal: CopyJournal | null, ready: boolean): void {
    if (journal?.share == null) return;
    const noted: CopyJournal = { ...journal, share: { ...journal.share, ready } };
    delivery.state.write((w) => {
      setAppSetting(w, copyJournalKey(journal.copyId), noted);
    });
  }

  /**
   * Notes on a proof's journal what stands, before the copy's first command and again before its app starts, so
   * its teardown leaves that alone. The first note is written before anything runs, so a daemon that dies never
   * leaves a copy that ran something with nothing noted.
   */
  async function noteStanding(entry: Entry, signal: AbortSignal): Promise<void> {
    const { journal } = entry;
    if (journal === null || journal.standing === null) return;
    const standing = entry.everStarted
      ? await stillStanding(delivery.copyContainers, journal.standing, journal.path)
      : await standingContainers(delivery.copyContainers);
    // A start that was stopped meanwhile may have had its copy removed, journal and all: nothing is written back.
    if (signal.aborted) return;
    const noted: CopyJournal = { ...journal, standing };
    delivery.state.write((w) => {
      setAppSetting(w, copyJournalKey(journal.copyId), noted);
    });
    entry.journal = noted;
  }

  async function begin(entry: Entry, project: ProjectDto): Promise<AppStart> {
    const { signal } = entry.abort;
    entry.state = EntryState.Starting;
    entry.publisher = null;
    entry.publisherRefused = false;
    // Its containers count again through the start's reservation and samples, not as what a stop left running.
    entry.residual = 0;
    const warm = entry.parked;
    const began = now();
    try {
      if (entry.parked) {
        await wakeCopyStack(delivery, entry.owner, signal);
        entry.parked = false;
      }
      if (copyStartCommand(project) === null) {
        entry.onPhase?.(AppPhase.Start);
        entry.state = EntryState.Stopped;
        return { up: false, why: AppStartWhy.Error, problem: NO_APP, tail: '' };
      }
      // The copy's tracked `.env*` files, which its own commands may read (Compose reads the root `.env`).
      const envFiles = await trackedEnvFilesAt(
        delivery.git,
        entry.copy.folder,
        // A standing copy has no cut commit: its own HEAD (`trackedEnvFilesAt` says why that is safe).
        entry.journal?.sha ?? 'HEAD',
        entry.copy.folder,
      );
      const stopped = (): AppStart => {
        entry.state = EntryState.Stopped;
        return { up: false, why: AppStartWhy.Error, problem: STOPPED_RUNTIME, tail: '' };
      };
      // A stop that crosses a note leaves it unwritten: nothing more runs in the copy, so the next hold notes again.
      if (!entry.everStarted) {
        await noteStanding(entry, signal);
        if (signal.aborted) return stopped();
      }
      const setup = project.repoFile?.actions.setup;
      // A made copy is set up once per cut, before its app first starts in it.
      if (entry.journal !== null && setup !== undefined && !entry.setupDone) {
        entry.onPhase?.(AppPhase.Setup);
        // What the setup started (a database, a stack) is torn down with the copy even when the setup fails.
        entry.everStarted = true;
        const ran = await runSetupAction(
          commandDeps(entry, true),
          project,
          setup,
          entry.copy,
          signal,
          {
            port: entry.port,
            envFiles,
            ...(entry.onLog === undefined ? {} : { onLog: entry.onLog }),
          },
        );
        if (!ran.ok) {
          entry.state = EntryState.Stopped;
          return {
            up: false,
            why: AppStartWhy.Error,
            problem: ran.problem,
            tail: ran.output,
            ...(ran.dockerRefused ? { dockerRefused: ran.dockerRefused } : {}),
          };
        }
        // Done before the note: a stop that crosses the note must not have the next hold set the copy up again.
        entry.setupDone = true;
        entry.noteDue = true;
      }
      if (entry.noteDue) {
        await noteStanding(entry, signal);
        if (signal.aborted) return stopped();
        entry.noteDue = false;
      }
      entry.onPhase?.(AppPhase.Start);
      const ledger = deps.openLedger();
      entry.ledger = ledger;
      entry.everStarted = true;
      const result = await runCopyApp(
        servingDeps(entry, true),
        project,
        entry.copy,
        deps.daemonPort(),
        signal,
        {
          port: entry.port,
          envFiles,
          ...(entry.onLog === undefined ? {} : { onLog: entry.onLog }),
          // Left running only when something can end it.
          ...(ledger === null
            ? {}
            : {
                onSpawn: (pid: number) => {
                  entry.groups.push(pid);
                  void ledger.track(pid);
                },
              }),
        },
      );
      entry.release = result.release;
      if (result.ok) {
        // What the command left running is asked for at once, by `holdsPort` and a lane's browser.
        await ledger?.look();
        await adoptServer(entry, ledger, result.appUrl);
        const capture: Awaited<ReturnType<typeof capturePublisher>> =
          (entry.target.kind === AppTargetKind.Task || entry.target.kind === AppTargetKind.Share) &&
          project.sandboxDocker
            ? await capturePublisher(deps.signIn.stacks, {
                copyId: entry.copyId,
                copyName: deps.signIn.copyName(entry.copyId),
                folder: entry.copy.folder,
                port: entry.port,
                appUrl: result.appUrl,
                profile: project.repoFile?.copy ?? null,
              })
            : { kind: 'none' };
        // A stop may cross the engine reads. It owns the result: a late capture cannot reopen the entry.
        if (signal.aborted || stopping.signal.aborted) {
          await endApp(entry);
          return stopped();
        }
        entry.publisher = capture.kind === 'held' ? capture.proof : null;
        entry.publisherRefused = capture.kind === 'refused';
        entry.state = EntryState.Running;
        entry.appUrl = result.appUrl;
        entry.lastUrl = null;
        keepShare(entry.journal, true);
        entry.peak = openWindow(now(), warm, now() - began);
        ensureMeter();
        return { up: true, appUrl: result.appUrl };
      }
      await endApp(entry);
      entry.state = EntryState.Stopped;
      return {
        up: false,
        why: result.timedOut === true ? AppStartWhy.Silent : AppStartWhy.Exited,
        problem: result.problem,
        tail: result.output,
        ...(result.dockerRefused ? { dockerRefused: result.dockerRefused } : {}),
      };
    } catch (error) {
      await endApp(entry);
      entry.state = EntryState.Stopped;
      return { up: false, why: AppStartWhy.Error, problem: errorText(error), tail: '' };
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
    signal: AbortSignal,
    onPhase: ((phase: AppPhase) => void) | undefined,
  ): Promise<Placed | Unplaced> {
    onPhase?.(AppPhase.Cut);
    const made = await cutCopy(cutDeps, {
      project,
      title,
      sha,
      signal,
      ...(target.kind === AppTargetKind.Share
        ? { share: { linkId: target.linkId, generation: target.generation } }
        : {}),
      proof: target.kind === AppTargetKind.Onboarding,
    });
    if (!made.ok) {
      await retireCut(cutDeps, made.journal, { tearDown: false, signal: stopping.signal }).catch(
        (error: unknown) => {
          delivery.logger.warn(
            { copyId: made.journal.copyId, err: errorText(error) },
            'a copy that could not be cut was not removed',
          );
        },
      );
      return unplaced(made.problem, made.output, true);
    }
    return { entry: madeEntry(target, key, made.journal) };
  }

  const madeEntry = (target: AppTarget, key: string, journal: CopyJournal): Entry =>
    newEntry(target, key, {
      copyId: journal.copyId,
      projectId: journal.projectId,
      owner: { kind: 'copy', copyId: journal.copyId },
      folder: journal.path,
      journal,
      external: null,
      port: journal.port,
    });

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
    // A pass's page is shown in the pass's own app, wherever that answers now; it never cuts or starts a second.
    const inPass = passOfTask(db, target.taskId);
    const standing = copyOfTask(db, target.taskId);
    // A pass's app may be served by the project's preview, with no command a copy starts one with.
    if (copyStartCommand(project) === null && (inPass === null || standing === null))
      return unplaced(NO_APP);
    if (inPass !== null && standing === null)
      return unplaced('The app for the open pages is not up yet');
    const existing = byKey.get(key);
    if (standing !== null) {
      const owner = batchOwner(target);
      if (existing !== undefined && existing.copyId !== standing.copyId) {
        // A copy the task now has of its own gives the made one's place.
        if (existing.journal !== null && !(await replaceIfFree(existing)))
          return { entry: existing };
        if (existing.journal === null) await unlink(existing, key);
      }
      let known = entries.get(standing.copyId);
      if (known !== undefined && known.external !== standing.appUrl) {
        entries.delete(known.copyId);
        if (byKey.get(known.key) === known) byKey.delete(known.key);
        known = undefined;
      }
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
          passId: inPass,
          port: copyAppPort(standing.copyId),
        }),
      };
    }
    const tip = await branchTipOf(target, project);
    if (existing !== undefined) {
      if (existing.journal === null) await unlink(existing, key);
      else if (tip === null || tip === existing.journal.sha || !(await replaceIfFree(existing)))
        return { entry: existing };
    }
    if (tip === null) return unplaced('The task has no branch of its own to run now');
    return cut(target, key, project, tip, getTask(db, target.taskId).title, signal, onPhase);
  }

  /** The commit a ref names, or null when it names none. */
  async function commitIfAny(repo: string, ref: string): Promise<string | null> {
    try {
      return await delivery.git.commitAt(repo, ref);
    } catch {
      return null;
    }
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
    // A branch pushed from elsewhere is run from its remote-tracking ref.
    const pushed =
      batch.branch === null
        ? null
        : await commitIfAny(project.repoPath, `refs/remotes/origin/${batch.branch}`);
    if (pushed !== null) return pushed;
    // A landed task's branch goes with its copy: it is cut at the commit it landed as, else at its base's tip.
    const landed = getLocalCopy(db, batchId)?.candidate ?? null;
    if (landed !== null) return landed;
    // Before its pull request merges the base has none of its work: running that would pass for the task's own.
    const waits = batch.pr !== null && batch.pr.state !== PullRequestState.Merged;
    return waits ? null : delivery.git.branchTip(project.repoPath, batch.baseBranch);
  }

  async function placeMade(
    target: Extract<AppTarget, { kind: 'scratch' | 'onboarding' }>,
    key: string,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const saved = getProject(db, target.projectId);
    const project: ProjectDto =
      target.kind === AppTargetKind.Onboarding ? onboardingProject(target, saved) : saved;
    if (copyStartCommand(project) === null && target.kind === AppTargetKind.Onboarding)
      return unplaced('The project has no app start command');
    if (copyStartCommand(project) === null) return unplaced(NO_APP);
    const head = await delivery.git.head(saved.repoPath);
    // Scratch is the project at its base branch, not at whatever the checkout has open.
    const base =
      target.kind === AppTargetKind.Scratch
        ? await delivery.git.branchTip(saved.repoPath, saved.baseBranch)
        : null;
    const sha = target.kind === AppTargetKind.Onboarding ? (target.sha ?? head) : (base ?? head);
    const existing = byKey.get(key);
    if (existing !== undefined) {
      // A proof is never served by an earlier copy: its setup, start and sign-in are what it proves.
      const moved = target.kind === AppTargetKind.Onboarding || existing.journal?.sha !== sha;
      if (!moved || !(await replaceIfFree(existing))) return { entry: existing };
    }
    const made = await cut(
      target,
      key,
      project,
      sha,
      target.kind === AppTargetKind.Onboarding ? 'command test' : 'scratch app',
      signal,
      onPhase,
    );
    if (base !== null && 'entry' in made) cutAtBase.add(made.entry.copyId);
    return made;
  }

  /**
   * A share runs at its review commit for as long as its link stands: in the copy an earlier daemon left, with
   * what the reviewers did in it, else in one cut for it.
   */
  async function placeShare(
    target: Extract<AppTarget, { kind: 'share' }>,
    key: string,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const project = getProject(db, target.projectId);
    if (copyStartCommand(project) === null) return unplaced(NO_APP);
    const existing = byKey.get(key);
    if (existing !== undefined) return { entry: existing };
    const left = shareJournals(delivery, target).find(
      (journal) =>
        journal.sha === target.sha && !leaving.has(journal.copyId) && isKeptShare(db, journal),
    );
    if (left !== undefined) {
      const entry = madeEntry(target, key, left);
      entry.setupDone = true;
      entry.everStarted = true;
      // Its containers may have been stopped to make room; waking none is nothing.
      entry.parked = true;
      return { entry };
    }
    return cut(target, key, project, target.sha, 'shared app', signal, onPhase);
  }

  function place(
    target: AppTarget,
    signal: AbortSignal,
    onPhase: HoldOptions['onPhase'],
  ): Promise<Placed | Unplaced> {
    const key = keyOf(target);
    const cutting = placing.get(key) ?? placeOnce(target, key, onPhase);
    return waitShared(cutting, cutting.run, signal, {
      end: () => {
        if (placing.get(key) === cutting) cutting.abort.abort();
      },
      gone: unplaced(LEFT_BEFORE_UP),
    });
  }

  /** Makes the target's copy for every holder that asks while it is being made. */
  function placeOnce(target: AppTarget, key: string, onPhase: HoldOptions['onPhase']): Placing {
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, stopping.signal]);
    const run = (async (): Promise<Placed | Unplaced> => {
      switch (target.kind) {
        case AppTargetKind.Pass:
          return unplaced('The app for the open pages is run by the UI Workbench');
        case AppTargetKind.Task:
          return await placeTask(target, key, signal, onPhase);
        case AppTargetKind.Scratch:
        case AppTargetKind.Onboarding:
          return await placeMade(target, key, signal, onPhase);
        case AppTargetKind.Share:
          return await placeShare(target, key, signal, onPhase);
      }
    })().finally(() => {
      placing.delete(key);
    });
    const cutting: Placing = { run, abort, waiting: 0 };
    placing.set(key, cutting);
    return cutting;
  }

  // ---- memory: what the apps use, the budget, and stopping the idle ----

  type Acquired =
    | {
        readonly ok: true;
        readonly entry: Entry;
        readonly held: Verified | null;
        readonly appUrl: AppUrl;
      }
    | Extract<AppHeld, { ok: false }>;

  const fail = (
    problem: string,
    verdict: AppVerdict | null = null,
    output = '',
    copyProblem = false,
  ): Extract<Acquired, { ok: false }> => ({
    ok: false,
    verdict,
    problem,
    output,
    copyProblem,
    ask: null,
  });

  /** A refusal for memory alone, told apart from every other so a caller may wait for room. */
  const noRoom = (sentence: string | null): Extract<Acquired, { ok: false }> => ({
    ...fail(sentence ?? 'No room'),
    noRoom: true,
  });

  const runsApp = (entry: Entry): boolean => entry.external === null;

  /** Writes the start's peak into the project's cost once its window has run out, or its app has stopped. */
  function keepPeak(entry: Entry): void {
    const { peak } = entry;
    entry.peak = null;
    if (peak === null || (peak.processBytes === 0 && peak.containerBytes === 0)) return;
    try {
      const cost = withPeak(readAppCost(db, entry.projectId), peak);
      delivery.state.write((w) => {
        writeAppCost(w, entry.projectId, cost);
      });
    } catch (error) {
      delivery.logger.warn(
        { copyId: entry.copyId, err: errorText(error) },
        'an app cost was not kept',
      );
    }
  }

  const composedAt = (folder: string): boolean =>
    ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'].some((name) =>
      existsSync(join(folder, name)),
    );
  const composed = (entry: Entry): boolean => composedAt(entry.copy.folder);
  /** What each pass's app was expected to take when it was let in. */
  const passReserved = new Map<PassId, number>();

  /** What the entry counts for against the budget: its measured use, else what its start was expected to take. */
  const usedBy = (entry: Entry): number =>
    entry.residual +
    (entry.peak === null
      ? (entry.bytes ?? entry.reserved)
      : Math.max(entry.bytes ?? 0, entry.reserved));

  function refusalOf(entry: Entry, unshown = false): StopRefusal | null {
    if (entry.leases > 0)
      return entry.target.kind === AppTargetKind.Share ? StopRefusal.Share : StopRefusal.Leased;
    if (!unshown && entry.shownAt !== null && now() - entry.shownAt < BEAT_GRACE_MS)
      return StopRefusal.Preview;
    if (entry.owner.kind === 'batch' && batchBusy(db, entry.owner.batchId))
      return StopRefusal.LiveRun;
    return null;
  }

  /** What the builder calls the copy: its task, else its copy's name. */
  const labelOf = (entry: Entry): string => {
    const { target } = entry;
    if (target.kind === AppTargetKind.Task) return getTask(db, target.taskId).title;
    if (target.kind === AppTargetKind.Scratch) {
      const project = getProject(db, target.projectId);
      if (cutAtBase.has(entry.copyId)) return `${project.name} at ${project.baseBranch}`;
      // With no local base branch the copy is cut at HEAD: say that, not the branch it was not cut at.
      const cutSha = entry.journal?.sha;
      const sha = cutSha == null ? '' : ` (${cutSha.slice(0, SHORT_SHA)})`;
      return `${project.name} at HEAD${sha}`;
    }
    if (target.kind === AppTargetKind.Share) {
      const { name } = getProject(db, target.projectId);
      const link = getReviewLink(db, target.linkId);
      return link === null ? `${name}, shared` : `${name}, shared with ${link.name}`;
    }
    return entry.journal?.copyName ?? 'a copy';
  };

  /** A pass's app is run by the pass: it is listed with the rest, and is stopped by ending the pass. */
  const passApps = (): RunningApp[] =>
    [...passReserved].flatMap(([passId, reserved]) => {
      const copy = copyOfPass(db, passId);
      return copy === null
        ? []
        : [
            {
              target: { kind: AppTargetKind.Pass, passId },
              copyId: copy.copyId,
              projectId: getPass(db, passId).projectId,
              label: getPass(db, passId).name,
              bytes: reserved,
              idleMs: 0,
              openedIn: null,
              refusesStop: StopRefusal.Pass,
            },
          ];
    });

  /** The target as it is shown: an onboarding proof's draft commands stay out of every answer. */
  const shownTarget = (target: AppTarget): AppTarget =>
    target.kind === AppTargetKind.Onboarding
      ? { kind: target.kind, projectId: target.projectId }
      : target;

  const runningApp = (entry: Entry): RunningApp => ({
    target: shownTarget(entry.target),
    copyId: entry.copyId,
    projectId: entry.projectId,
    label: labelOf(entry),
    bytes: entry.bytes,
    idleMs: Math.max(0, now() - entry.lastSeen),
    openedIn: entry.openedIn,
    refusesStop: refusalOf(entry),
  });

  const runningApps = (): RunningApp[] =>
    [...entries.values()]
      .filter((entry) => runsApp(entry) && entry.state === EntryState.Running)
      .map(runningApp);

  /** The running apps as admission reads them, each counting only what stopping it frees: a lane copy's containers stay up. */
  const stoppableApps = (): StoppableApp[] =>
    [...entries.values()]
      .filter((entry) => runsApp(entry) && entry.state === EntryState.Running)
      .map((entry) => {
        const app = runningApp(entry);
        return {
          ...app,
          bytes:
            entry.bytes !== null && entry.owner.kind === 'batch'
              ? entry.bytes - entry.containerBytes
              : app.bytes,
          engineBytes: entry.owner.kind === 'copy' ? entry.containerBytes : 0,
        };
      });

  const inUseBytes = (): number =>
    [...entries.values()].filter(runsApp).reduce((sum, entry) => sum + usedBy(entry), 0) +
    [...passReserved.values()].reduce((sum, bytes) => sum + bytes, 0);

  /** Measures every running app, keeps the peaks, stops what no one looked at, and wakes the holds that wait. */
  async function sample(): Promise<void> {
    const live = [...entries.values()].filter(
      (entry) => runsApp(entry) && entry.state === EntryState.Running,
    );
    if (live.length > 0) {
      const found = await measureApps(
        sources,
        new Map(live.map((entry) => [entry, { groups: entry.groups, folder: entry.copy.folder }])),
      );
      for (const [entry, taken] of found) {
        if (entry.state !== EntryState.Running) continue;
        entry.bytes = taken.processBytes + taken.containerBytes;
        entry.containerBytes = taken.containerBytes;
        if (entry.peak === null) {
          entry.reserved = 0;
          continue;
        }
        const seen = observePeak(entry.peak, taken, now());
        entry.peak = seen.window;
        if (seen.over) {
          keepPeak(entry);
          entry.reserved = 0;
        }
      }
      for (const entry of live) {
        if (entry.state !== EntryState.Running || !idleDue(runningApp(entry))) continue;
        await stopIdle(entry);
      }
    }
    poke();
  }

  /** Stops an app no one looked at, parking its containers, and leaves one notice. */
  async function stopIdle(entry: Entry): Promise<void> {
    const label = labelOf(entry);
    await stopApp(entry, true);
    delivery.logger.info({ copyId: entry.copyId }, 'a copy app no one looked at was stopped');
    try {
      delivery.state.write((w) => {
        postNotice(
          w,
          idleStopNotice({
            projectId: entry.projectId,
            taskId: entry.target.kind === AppTargetKind.Task ? entry.target.taskId : null,
            copyId: entry.copyId,
            label,
          }),
        );
      });
    } catch (error) {
      delivery.logger.warn({ copyId: entry.copyId, err: errorText(error) }, 'a stop was not noted');
    }
  }

  /** Samples now and then for as long as an app runs. */
  function ensureMeter(): void {
    if (meterTimer !== null || stopping.signal.aborted) return;
    meterTimer = delivery.clock.setTimeout(() => {
      meterTimer = null;
      sample()
        .catch((error: unknown) => {
          delivery.logger.warn({ err: errorText(error) }, 'the copy apps were not measured');
        })
        .finally(() => {
          if (
            changes.size > 0 ||
            [...entries.values()].some(
              (entry) => runsApp(entry) && entry.state !== EntryState.Stopped,
            )
          )
            ensureMeter();
        });
    }, SAMPLE_EVERY_MS);
  }

  /** Reads the memory again; a read that fails leaves the last one standing. */
  async function look(): Promise<void> {
    try {
      await deps.readMemory();
    } catch (error) {
      delivery.logger.warn({ err: errorText(error) }, 'the memory could not be read again');
    }
  }

  /** Reads the memory before a start, for no longer than the start is wanted: Docker may be slow to answer. */
  async function lookFor(signals: readonly AbortSignal[]): Promise<void> {
    const ended = AbortSignal.any([...signals]);
    if (ended.aborted) return;
    let leave = (): void => undefined;
    const left = new Promise<void>((resolve) => {
      leave = resolve;
    });
    ended.addEventListener('abort', leave, { once: true });
    try {
      await Promise.race([look(), left]);
    } finally {
      ended.removeEventListener('abort', leave);
    }
  }

  /** Reads the memory again soon, for as long as a start waits on it. */
  function ensureLook(): void {
    if (lookTimer !== null || stopping.signal.aborted) return;
    lookTimer = delivery.clock.setTimeout(() => {
      void look().finally(() => {
        lookTimer = null;
        poke();
      });
    }, LOOK_EVERY_MS);
  }

  /** Whether the entry's app has to be started, which is what takes memory. */
  const needsStart = (entry: Entry): boolean =>
    runsApp(entry) &&
    entry.starting === null &&
    !(entry.state === EntryState.Running && entry.appUrl !== null);

  /**
   * Lets a start in, or says why not. A start that fits reserves what it is expected to use at once, so two
   * holds cannot both take the same room. A builder who does not fit is asked, and the answer comes back with
   * the next hold; a wait re-checks whenever an app stops, a lease ends or the memory has been read again. The
   * memory is read afresh first: the last sample may have missed what took or freed it since.
   */
  async function admit(
    entry: Entry,
    options: HoldOptions,
    signal: AbortSignal,
  ): Promise<Extract<Acquired, { ok: false }> | null> {
    const need = expectedBytes(readAppCost(db, entry.projectId), entry.parked, composed(entry));
    const total = totalmem();
    const lifetime = entry.abort.signal;
    let choice = options.answer?.choice;
    let stops = options.answer?.stops ?? null;
    let waited = false;
    let told = '';
    const wish = { anyway: choice === AppStartChoice.StartAnyway };
    const startAnyway = (): void => {
      wish.anyway = true;
      poke();
    };
    let freed = 0;
    let lastRead: number | null | undefined;
    // Read as a call: each may change while this waits.
    const over = (): Extract<Acquired, { ok: false }> | null =>
      stopping.signal.aborted
        ? fail(STOPPED_RUNTIME)
        : lifetime.aborted || quiet.has(entry.copyId)
          ? fail(REMOVING)
          : signal.aborted
            ? fail(STOPPED_RUNTIME)
            : null;
    if (!needsStart(entry)) return null;
    await lookFor([signal, lifetime, stopping.signal]);
    try {
      for (;;) {
        const ended = over();
        if (ended !== null) return ended;
        // A start that no longer has to be made (another hold brought the app up) needs no room.
        if (!needsStart(entry)) return null;
        const memory = deps.memory();
        // A new reading already includes what was stopped, so what was added to the old one is dropped.
        if (memory?.engineFreeBytes !== lastRead) {
          lastRead = memory?.engineFreeBytes;
          freed = 0;
        }
        const mine = stoppableApps().filter((app) => app.copyId !== entry.copyId);
        const decision = admitStart({
          needBytes: need.bytes,
          needContainerBytes: need.containerBytes,
          inUseBytes: inUseBytes() - usedBy(entry),
          budgetBytes: copyBudgetBytes({
            totalBytes: total,
            otherBusyLanes: busyLaneCount(db, options.forRun),
          }),
          pressure: memory?.pressure ?? null,
          // The engine's reading is the last sample: what stops since have freed is added to it.
          engineFreeBytes: memory?.engineFreeBytes == null ? null : memory.engineFreeBytes + freed,
          engineTotalBytes: memory?.engineTotalBytes ?? null,
          floorBytes: memory?.floorBytes ?? 0,
          running: mine,
          holdFor: options.holdFor,
        });
        // Cancel is the builder's alone and ends the hold whatever else is true.
        if (choice === AppStartChoice.Cancel)
          return fail(`${NOT_STARTED}${decision.sentence ?? 'it does not fit in memory'}`);
        if (
          decision.kind === AdmissionKind.Start ||
          (wish.anyway && memory?.pressure !== PRESSURE_CRITICAL)
        ) {
          entry.reserved = need.bytes;
          return null;
        }
        if (decision.kind === AdmissionKind.Skip) return noRoom(decision.sentence);
        if (decision.kind === AdmissionKind.StopThenStart) {
          const before = inUseBytes();
          for (const target of decision.stops) freed += await stopForRoom(target);
          // What was stopped is not what it was thought to be: the start does not fit after all.
          if (inUseBytes() >= before) return noRoom(decision.sentence);
          continue;
        }
        if (choice === AppStartChoice.StopIdlest || choice === AppStartChoice.StopApp) {
          if (stops !== null) freed += await stopForRoom(stops);
          choice = undefined;
          stops = null;
          continue;
        }
        if (choice !== AppStartChoice.Wait)
          return { ...fail(decision.sentence ?? ''), ask: decision.ask };
        if (!waited) {
          waited = true;
          entry.admitWaits += 1;
        }
        options.onPhase?.(AppPhase.Wait);
        const { ask } = decision;
        const says = ask === null ? '' : JSON.stringify([ask.sentence, ask.options]);
        if (ask !== null && says !== told) {
          told = says;
          options.onWait?.({ ask, startAnyway });
        }
        await untilChange([signal, lifetime, stopping.signal]);
      }
    } finally {
      if (waited) entry.admitWaits -= 1;
    }
  }

  /** The wait of a start: until an app stops, a lease ends, the memory is read again or the start is ended. */
  function untilChange(signals: readonly AbortSignal[]): Promise<void> {
    // The meter measures the apps that run, and the look reads the memory they share.
    ensureMeter();
    ensureLook();
    return new Promise<void>((resolve) => {
      const wake = (): void => {
        changes.delete(wake);
        for (const one of signals) one.removeEventListener('abort', wake);
        resolve();
      };
      changes.add(wake);
      for (const one of signals) one.addEventListener('abort', wake, { once: true });
    });
  }

  async function admitPass(
    start: PassStart,
    signal: AbortSignal,
    onWait: () => void,
  ): Promise<PassAdmitted> {
    const need = expectedBytes(readAppCost(db, start.projectId), false, composedAt(start.folder));
    const total = totalmem();
    let choice = start.answer?.choice;
    let stops = start.answer?.stops ?? null;
    let waited = false;
    let freed = 0;
    let lastRead: number | null | undefined;
    await lookFor([signal, stopping.signal]);
    for (;;) {
      if (signal.aborted || stopping.signal.aborted)
        return { ok: false, problem: STOPPED_RUNTIME, ask: null };
      const memory = deps.memory();
      if (memory?.engineFreeBytes !== lastRead) {
        lastRead = memory?.engineFreeBytes;
        freed = 0;
      }
      const decision = admitStart({
        needBytes: need.bytes,
        needContainerBytes: need.containerBytes,
        inUseBytes: inUseBytes() - (passReserved.get(start.passId) ?? 0),
        budgetBytes: copyBudgetBytes({
          totalBytes: total,
          otherBusyLanes: busyLaneCount(db, null),
        }),
        pressure: memory?.pressure ?? null,
        engineFreeBytes: memory?.engineFreeBytes == null ? null : memory.engineFreeBytes + freed,
        engineTotalBytes: memory?.engineTotalBytes ?? null,
        floorBytes: memory?.floorBytes ?? 0,
        running: stoppableApps(),
        holdFor: HoldFor.Builder,
      });
      if (choice === AppStartChoice.Cancel)
        return {
          ok: false,
          problem: `${NOT_STARTED}${decision.sentence ?? 'it does not fit in memory'}`,
          ask: null,
        };
      if (
        decision.kind === AdmissionKind.Start ||
        (choice === AppStartChoice.StartAnyway && memory?.pressure !== PRESSURE_CRITICAL)
      ) {
        passReserved.set(start.passId, need.bytes);
        return { ok: true };
      }
      if (choice === AppStartChoice.StopIdlest || choice === AppStartChoice.StopApp) {
        if (stops !== null) freed += await stopForRoom(stops);
        choice = undefined;
        stops = null;
        continue;
      }
      if (choice !== AppStartChoice.Wait)
        return { ok: false, problem: decision.sentence ?? '', ask: decision.ask };
      if (!waited) {
        waited = true;
        onWait();
      }
      await untilChange([signal, stopping.signal]);
    }
  }

  /** Stops another copy's app to make room, unless something has since claimed it. */
  /** Returns the engine room it made: the containers of a copy the runtime made and parked. */
  async function stopForRoom(target: AppTarget): Promise<number> {
    // The answer names the app as it was shown, which leaves out an onboarding proof's draft commands.
    const shown = JSON.stringify(target);
    const other =
      entryOf(target) ??
      [...entries.values()].find((one) => JSON.stringify(shownTarget(one.target)) === shown);
    if (other === undefined || other.state !== EntryState.Running || refusalOf(other) !== null)
      return 0;
    const room = other.owner.kind === 'copy' ? other.containerBytes : 0;
    await stopApp(other, true);
    return room;
  }

  // ---- holds ----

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
      return fail(errorText(error), null, '', true);
    }
    if ('problem' in placed) return fail(placed.problem, null, placed.output, placed.copyProblem);
    const { entry } = placed;
    if (quiet.has(entry.copyId)) return fail(REMOVING);
    entry.leases += 1;
    // A holder that watches nothing leaves whoever watches the start under way to it.
    if (options.onPhase !== undefined || entry.starting === null) {
      entry.onPhase = options.onPhase;
      entry.onLog = options.onLog;
    }
    if (entry.journal !== null)
      options.onPlaced?.({
        folder: entry.copy.folder,
        port: entry.port,
        copyId: entry.copyId,
        copyName: entry.journal.copyName,
      });
    let kept = false;
    try {
      const project = runProject(entry);
      if (needsStart(entry)) {
        const refused = await admit(entry, options, signal);
        if (refused !== null) return refused;
      }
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
        return {
          ...fail(verdictSentence(verdict), verdict, verdict.tail),
          ...(outcome.dockerRefused ? { dockerRefused: outcome.dockerRefused } : {}),
        };
      }
      if (entry.appUrl === null) return fail(STOPPED_RUNTIME);
      kept = true;
      return { ok: true, entry, held: outcome, appUrl: entry.appUrl };
    } finally {
      if (!kept) {
        // A start that never began leaves nothing running, so it reserves nothing.
        if (entry.starting === null && entry.state !== EntryState.Running) entry.reserved = 0;
        releaseLease(entry);
      }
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
        (entry.external !== null || (await stillAnswers(entry.appUrl)))
      )
        return last;
      let session: StorageState | null = null;
      let operationHeld: (() => Promise<boolean>) | undefined;
      let operationProofRead = false;
      const heldFor = (appUrl: AppUrl): (() => Promise<boolean>) | undefined => {
        if (!operationProofRead) {
          operationHeld = operationPublisherCheck(entry, appUrl);
          operationProofRead = true;
        }
        return operationHeld;
      };
      const saved = getProject(db, entry.projectId);
      const verifier = createAppVerifier({
        project: () => project,
        signIn: async (signInProject, abortSignal, site) => {
          entry.onPhase?.(AppPhase.SignIn);
          const held = heldFor(site.appUrl);
          if (held !== undefined && !(await held())) return publisherRefusal();
          const guardedSite = { ...site, ...(held === undefined ? {} : { held }) };
          const result = await signIn(
            servingDeps(entry, false),
            signInProject,
            abortSignal,
            guardedSite,
          );
          session = result.ok ? result.state : null;
          return result;
        },
        shoot: async ({ appUrl, route, storageState, signal: abortSignal }) => {
          const held = heldFor(appUrl);
          const input = {
            appUrl,
            route,
            viewport: project.screens.viewports[0] ?? { width: 1440, height: 900 },
            theme: project.screens.themes[0] ?? ScreenTheme.Default,
            storageState,
            devUi: null,
            signal: abortSignal,
            ...(held === undefined ? {} : { held }),
          };
          if (held !== undefined && !(await held()))
            return refusedCamera(APP_NOT_HELD_PROBLEM).shoot(input);
          return deps.camera.shoot(input);
        },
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
          session,
          shot: outcome.shot,
          ...(outcome.dockerRefused ? { dockerRefused: outcome.dockerRefused } : {}),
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
    poke();
    if (entry.leases === 0) {
      const waiting = entry.drained;
      entry.drained = [];
      for (const resolve of waiting) resolve();
    }
  }

  const publisherRefusal = (): SignInResult => ({
    ok: false,
    problem: APP_NOT_HELD_PROBLEM,
    step: 'browser',
    exitCode: null,
    output: '',
  });

  /** One operation's live check of the captured launch. Once it fails, that operation never regains proof. */
  function publisherCheck(
    entry: Entry,
    appUrl: AppUrl,
    ended: () => boolean,
  ): (() => Promise<boolean>) | undefined {
    const publisher = entry.publisher;
    if (publisher === null) return undefined;
    let lost = false;
    const sameLaunch = (): boolean => {
      try {
        return (
          !lost &&
          !ended() &&
          entry.state === EntryState.Running &&
          entry.publisher === publisher &&
          entry.appUrl === appUrl &&
          entry.appUrl === publisher.appUrl &&
          getProject(db, entry.projectId).sandboxDocker
        );
      } catch {
        return false;
      }
    };
    return async (): Promise<boolean> => {
      // Permissions, lease lifetime and a concurrent proof can all change during the engine reads.
      if (
        !sameLaunch() ||
        !(await publisherStillHeld(deps.signIn.stacks, publisher)) ||
        !sameLaunch()
      )
        lost = true;
      return !lost;
    };
  }

  /** A refused Compose launch is a negative proof; an ordinary host app has no Compose check. */
  function operationPublisherCheck(
    entry: Entry,
    appUrl: AppUrl,
  ): (() => Promise<boolean>) | undefined {
    return entry.publisherRefused
      ? () => Promise.resolve(false)
      : publisherCheck(entry, appUrl, () => false);
  }

  const leaseOf = (acquired: Extract<Acquired, { ok: true }>, verdict: AppVerdict): AppLease => {
    const { entry } = acquired;
    const publisher = entry.publisher;
    let released = false;
    const holdsPublisher = publisherCheck(entry, acquired.appUrl, () => released);
    return {
      appUrl: acquired.appUrl,
      copy: entry.copy,
      port: entry.port,
      // A pass's ledger is read at each lease: a restart of its app opens a new one.
      ledgerPath:
        entry.ledger?.file ?? (entry.passId === null ? null : deps.passLedger(entry.passId)),
      verdict,
      signedIn: acquired.held?.session != null,
      session: acquired.held?.session ?? null,
      shot: acquired.held?.shot ?? null,
      ...(acquired.held?.dockerRefused ? { dockerRefused: acquired.held.dockerRefused } : {}),
      ...(publisher === null || holdsPublisher === undefined ? {} : { holdsPublisher }),
      ...(entry.publisherRefused ? { publisherRefused: true } : {}),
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
    if (!acquired.ok) return acquired;
    const verdict = acquired.held?.verdict;
    if (verdict === undefined) {
      releaseLease(acquired.entry);
      return fail(STOPPED_RUNTIME);
    }
    return { ok: true, lease: leaseOf(acquired, verdict) };
  }

  /** The project whose app the target is; null for a pass's, which its pass runs. */
  const projectIdOf = (target: AppTarget): ProjectId | null =>
    target.kind === AppTargetKind.Task
      ? getTask(db, target.taskId).projectId
      : target.kind === AppTargetKind.Pass
        ? null
        : target.projectId;

  /** `admit`'s rule run dry for a target: what its start is expected to take, and what would be decided now. */
  function dryAdmission(
    target: AppTarget,
    projectId: ProjectId,
    holdFor: HoldFor,
    forRun: WorkstreamId | null,
  ) {
    const entry = entryOf(target);
    const project = getProject(db, projectId);
    const cost = readAppCost(db, projectId);
    const warm = entry?.parked ?? false;
    const need = expectedBytes(
      cost,
      warm,
      composedAt(entry?.copy.folder ?? copyOfTarget(target)?.folder ?? project.repoPath),
    );
    const total = totalmem();
    const memory = deps.memory();
    const decision = admitStart({
      needBytes: need.bytes,
      needContainerBytes: need.containerBytes,
      inUseBytes: inUseBytes() - (entry === undefined ? 0 : usedBy(entry)),
      budgetBytes: copyBudgetBytes({
        totalBytes: total,
        otherBusyLanes: busyLaneCount(db, forRun),
      }),
      pressure: memory?.pressure ?? null,
      engineFreeBytes: memory?.engineFreeBytes ?? null,
      engineTotalBytes: memory?.engineTotalBytes ?? null,
      floorBytes: memory?.floorBytes ?? 0,
      running: stoppableApps().filter((app) => app.copyId !== entry?.copyId),
      holdFor,
    });
    return { cost, warm, need, decision };
  }

  async function untilRoom(
    target: AppTarget,
    forRun: WorkstreamId | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    // Read as a call: each may change while this waits.
    const ended = (): boolean => signal.aborted || stopping.signal.aborted;
    while (!ended()) {
      await untilChange([signal, stopping.signal]);
      if (ended()) break;
      const projectId = projectIdOf(target);
      if (projectId === null) break;
      const entry = entryOf(target);
      // Another hold may have brought the app up: then no start has to be made.
      if (entry !== undefined && !needsStart(entry)) return true;
      const { kind } = dryAdmission(target, projectId, HoldFor.Work, forRun).decision;
      if (kind === AdmissionKind.Start || kind === AdmissionKind.StopThenStart) return true;
    }
    return false;
  }

  /** What starting the target's app is expected to take. */
  function expectOf(target: AppTarget): AppExpect {
    const projectId = projectIdOf(target);
    if (projectId === null) return { bytes: 0, ms: null, sentence: '' };
    const { cost, warm, need } = dryAdmission(target, projectId, HoldFor.Builder, null);
    const ms = warm ? (cost?.warmMs ?? cost?.coldMs ?? null) : (cost?.coldMs ?? null);
    const parts = [`About ${(need.bytes / 1e9).toFixed(1)} GB`];
    if (ms !== null) parts.push(`about ${String(Math.max(1, Math.round(ms / 1000)))} s`);
    if (!need.measured) parts.push('estimate');
    return { bytes: need.bytes, ms, sentence: parts.join(' · ') };
  }

  /** The standing copy a task runs in, if it has one. */
  const copyOfTarget = (target: AppTarget): { readonly folder: string } | null =>
    target.kind === AppTargetKind.Task ? copyOfTask(db, target.taskId) : null;

  async function open(
    target: AppTarget,
    how: AppOpenHow,
    signal: AbortSignal,
    answer?: AppAnswer,
    watch?: Pick<HoldOptions, 'onPhase' | 'onLog'>,
  ): Promise<AppOpenDto> {
    const acquired = await acquire(
      target,
      {
        through: VerifyThrough.App,
        holdFor: HoldFor.Builder,
        forRun: null,
        ...(answer === undefined ? {} : { answer }),
        ...watch,
      },
      signal,
      false,
    );
    if (!acquired.ok)
      return {
        ok: false,
        problem: acquired.problem,
        ask: acquired.ask,
        output: acquired.output,
      };
    const { entry, appUrl } = acquired;
    try {
      entry.openedIn = how;
      entry.lastSeen = now();
      // A Preview is about to show the app, so Stop is refused from now, not from the first beat.
      if (how === AppOpenHow.Preview) entry.shownAt = entry.lastSeen;
      const project = runProject(entry);
      const plain = new URL('/', appUrl).href;
      const base = { copyId: entry.copyId } as const;
      const held = operationPublisherCheck(entry, appUrl);
      // The desktop Preview loads the copy's cookie file even for a signed-out result.
      if (how === AppOpenHow.Preview && held !== undefined)
        forgetCopyStorageState(deps.dataDir, project.id, entry.copyId);
      if (!hasCopySignIn(project))
        return { ok: true, url: plain, signedIn: false, signedOutBecause: null, ...base };
      if (held !== undefined && !(await held()))
        return {
          ok: true,
          url: plain,
          signedIn: false,
          signedOutBecause: APP_NOT_HELD_PROBLEM,
          ...base,
        };
      watch?.onPhase?.(AppPhase.SignIn);
      const guardedSite = {
        appUrl,
        copy: entry.copy,
        ...(held === undefined ? {} : { held }),
      };
      if (how === AppOpenHow.Preview) {
        // A Preview window signs in by its copy's own cookie file, which a sign-in writes: no address is opened.
        const result = await signIn(commandDeps(entry, false), project, signal, guardedSite);
        if (result.ok && held !== undefined) {
          // Only an explicit Preview hands this launch's fresh session to the desktop.
          if (!(await held()) || signal.aborted)
            return {
              ok: true,
              url: plain,
              signedIn: false,
              signedOutBecause: APP_NOT_HELD_PROBLEM,
              ...base,
            };
          writeStorageState(deps.dataDir, project.id, result.state, entry.copyId);
        }
        return result.ok
          ? { ok: true, url: plain, signedIn: true, signedOutBecause: null, ...base }
          : {
              ok: true,
              url: plain,
              signedIn: false,
              signedOutBecause: maskedProse(result.problem),
              ...base,
            };
      }
      // A dev login that fails still leaves the app to open, as the builder's own sign-in.
      const login = await runDevLogin(commandDeps(entry, true), project, signal, guardedSite);
      const stillHeld = held === undefined || (await held());
      return login.ok && stillHeld && !signal.aborted
        ? { ok: true, url: login.url, signedIn: true, signedOutBecause: null, ...base }
        : {
            ok: true,
            url: plain,
            signedIn: false,
            signedOutBecause: login.ok ? APP_NOT_HELD_PROBLEM : maskedProse(login.problem),
            ...base,
          };
    } finally {
      releaseLease(entry);
    }
  }

  // ---- stopping and retiring ----

  /** The entry a target is served by now, if one is registered. */
  const entryOf = (target: AppTarget): Entry | undefined => byKey.get(keyOf(target));

  async function retireEntry(entry: Entry): Promise<RetiredCopy | null> {
    hush(entry.copyId);
    try {
      entry.abort.abort();
      await drain(entry);
      await stopApp(entry, false);
      if (entry.journal === null) {
        forget(entry);
        return null;
      }
      const { journal } = entry;
      keepShare(journal, false);
      const left: { stack?: string } = {};
      const result = await retireCut(cutDeps, journal, {
        tearDown: entry.everStarted,
        signal: stopping.signal,
        onLeftStack: (stack) => {
          left.stack = stack;
        },
        ...(entry.parked
          ? {
              parked: {
                forget: (ids: readonly string[]) => forgetParked(delivery, entry.owner, ids),
                // A teardown may run a command inside the containers a stop parked.
                wake: () => wakeCopyStack(delivery, entry.owner, stopping.signal),
              },
            }
          : {}),
        // A draft's teardown is not a run of the project's own.
        recorded: !(
          entry.target.kind === AppTargetKind.Onboarding && entry.target.file !== undefined
        ),
      }).catch((error: unknown) => {
        // A share is made again in a copy of its own, whatever became of this one; its journal names it to the sweep.
        if (entry.target.kind === AppTargetKind.Share) forget(entry);
        throw error;
      });
      // An aborted teardown means the daemon is stopping: the next start's sweep retires the copy.
      if (result === 'aborted') return null;
      // A kept copy's entry is dead too, and the sweep skips a copy that still has one.
      forget(entry);
      if (result === 'kept') return null;
      return {
        folder: journal.path,
        port: journal.port,
        copyId: journal.copyId,
        copyName: journal.copyName,
        ...(left.stack === undefined ? {} : { leftStack: left.stack }),
      };
    } finally {
      unhush(entry.copyId);
    }
  }

  /** Copies only their journal names that are being removed now, so none is removed twice at once or run again. */
  const leaving = new Map<CopyId, ReturnType<typeof retireJournalled>>();

  function retireLeft(journal: CopyJournal): ReturnType<typeof retireJournalled> {
    const under = leaving.get(journal.copyId);
    if (under !== undefined) return under;
    keepShare(journal, false);
    const run = retireJournalled(delivery, cutDeps, journal, stopping.signal).finally(() => {
      leaving.delete(journal.copyId);
    });
    leaving.set(journal.copyId, run);
    return run;
  }

  return {
    hold,
    untilRoom,
    open,
    lanesChanged: poke,
    seen(copyId) {
      const entry = entries.get(copyId);
      if (entry === undefined) return;
      entry.lastSeen = now();
      entry.shownAt = entry.lastSeen;
    },
    waiting(target) {
      return (entryOf(target)?.admitWaits ?? 0) > 0;
    },
    admitPass,
    releasePass(passId) {
      if (passReserved.delete(passId)) poke();
    },
    resources() {
      const total = totalmem();
      return {
        apps: [...runningApps(), ...passApps()],
        inUseBytes: inUseBytes(),
        budgetBytes: copyBudgetBytes({
          totalBytes: total,
          otherBusyLanes: busyLaneCount(db, null),
        }),
      };
    },
    expect: expectOf,
    appUrlOf(copyId) {
      const entry = entries.get(copyId);
      return entry?.state === EntryState.Running ? entry.appUrl : null;
    },
    runningAt(target) {
      const entry = entryOf(target);
      return entry?.state === EntryState.Running ? entry.appUrl : null;
    },
    async left(target) {
      const entry = entryOf(target);
      // While a start is under way, what answers there may be the app itself.
      if (entry === undefined || entry.state === EntryState.Running) return null;
      if (entry.state === EntryState.Starting) return null;
      const url = entry.lastUrl;
      if (url === null || !(await stillAnswers(url))) return null;
      const port = appPortOf(url);
      if (await inContainer(port)) return null;
      const by = (await deps.signIn.listeners().catch(() => [])).find((one) => one.port === port);
      return { url, by: by === undefined ? null : `${by.command} (pid ${String(by.pid)})` };
    },
    mayStop(target) {
      const entry = entryOf(target);
      return entry !== undefined && refusalOf(entry, true) === null;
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
    async stop(target, options) {
      const entry = entryOf(target);
      if (entry === undefined) return null;
      const refusal = refusalOf(entry, options?.unshown);
      if (refusal !== null) return refusal;
      if (options?.unshown === true) entry.shownAt = null;
      await stopApp(entry, true);
      return null;
    },
    async takenStack(target) {
      const journal = entryOf(target)?.journal;
      if (journal == null) return null;
      const docker = await copyDocker(delivery.copyContainers, journal);
      return docker.kind === 'taken' ? docker.project : null;
    },
    async retire(target) {
      const entry = entryOf(target);
      if (entry !== undefined) return await retireEntry(entry);
      // A share's copy may be an earlier daemon's that nothing has held since.
      if (target.kind === AppTargetKind.Share)
        for (const journal of shareJournals(delivery, target)) await retireLeft(journal);
      return null;
    },
    sweep: () =>
      sweepJournals({
        delivery,
        signal: stopping.signal,
        live: (copyId) => entries.has(copyId),
        retire: retireLeft,
      }),
    stopAll() {
      stopping.abort();
      meterTimer?.cancel();
      meterTimer = null;
      lookTimer?.cancel();
      lookTimer = null;
      poke();
      for (const entry of entries.values()) {
        entry.abort.abort();
        if (entry.external === null) void endApp(entry);
      }
    },
  };
}
