import {
  BuilderOwns,
  type InboxAnswer,
  type InboxItemDto,
  INSTALL_NOW_ENDS_WAIT,
  SHAPE_HOLD_WAY_OUT,
  type ProjectId,
  type SelfUpdateBlockerDto,
  type SelfUpdateNotInstalling,
  type ShapeId,
  Urgency,
  StatusKind,
  UPDATE_WAIT_STATUS_KEY,
} from '@10db/contracts';
import {
  deleteAppSetting,
  findOpenByFoldKey,
  getAppSetting,
  listProjects,
  setAppSetting,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import { GhError, GhFailure, SIGN_IN_IN_SETTINGS } from '../github';
import { cardsResolvedByEvent, resolveStaleCards, type InboxService } from '../inbox';
import type { Logger } from '../log';
import type { StatusService } from '../status';
import { GATE_TIMEOUT_CAP_MS } from '../verify';
import {
  CardTier,
  decidedByBuilder,
  decidedByRule,
  fitSentence,
  fitTitle,
  type FlagInput,
} from '../inbox';
import {
  DRAIN_HOLD_CAP_MS,
  COPY_WAIT_MAX_MS,
  drainNotBefore,
  SELF_UPDATE_INSTALLED_AT_KEY,
} from './update-window';
import {
  extendStreak,
  NO_INSTALL_BEFORE_ASKING_MS,
  SELF_UPDATE_FAILURES_KEY,
  streakAsks,
} from './update-failures';
import { carriesUrgentFix } from './urgent-fix';

/**
 * How long a drain may be held by shaping conversations alone before the builder is told. A turn
 * is Claude answering, which takes minutes at most; one that goes on past this is hung, or a run of
 * turns that keeps the update waiting while every lane is paused.
 */
export const SHAPE_HOLD_ALERT_MS = 5 * 60_000;

/**
 * How long the factory drains for an update before it installs over the steps still running, unless
 * the builder chooses Install Now sooner. Startup recovery puts each cut-off lane back first in line,
 * from its worktree as it stands, so an update never waits behind one long step while nothing else may
 * start.
 */
const DRAIN_LIMIT_MS = 10 * 60_000;
/**
 * How long past the drain limit a running gate may hold the install: a gate is stopped by its own
 * timeout, which never exceeds this, so the wait is bounded even when a gate row is left behind.
 */
const GATE_WAIT_MAX_MS = GATE_TIMEOUT_CAP_MS;
/**
 * How long after a stage found no build to install before another one looks. A stage asks GitHub
 * several things, and a build takes far longer than a check, so each check asking again would spend
 * the account's rate limit for the same answer.
 */
const UNBUILT_RECHECK_MS = 5 * 60_000;
const GATE_HOLD_STATUS_KEY = 'update-gate';
/** The card an earlier version raised for the shaping hold; one left open is withdrawn at start. */
export const SHAPE_HOLD_FOLD_KEY = 'self-update-shape-turn';
const SHAPE_HOLD_STATUS_KEY = 'update-shape-turn';
const DRAIN_STATUS_KEY = 'update-drain';

/** The answer of a failed update's card that runs the install again. */
export const TRY_AGAIN = 'Try Again';
/** The `detail` key that marks a failed update's card, so its answer is acted on. */
export const SELF_UPDATE_CARD_DETAIL = 'selfUpdateCard';

/** The commit an install that is under way was fetched for, and the head of main it was chosen for. */
export const SELF_UPDATE_APPLYING_KEY = 'self_update.applying';
/** The head of main whose update failed: 10db does not try it again until main moves on or the builder asks. */
export const SELF_UPDATE_FAILED_KEY = 'self_update.failed_commit';
/** The running commit macOS did not let an update replace: nothing installs over it until the builder asks. */
export const SELF_UPDATE_REFUSED_KEY = 'self_update.refused_over';
/**
 * The commit `make rollback-app` replaced: 10db does not install that build again by itself, nor
 * update while main's head is still that commit, until the builder touches the switch.
 */
export const SELF_UPDATE_ROLLED_BACK_KEY = 'self_update.rolled_back_from';
/** The commit an install took the app to, which the app says until the builder dismisses it. */
const SELF_UPDATE_UPDATED_TO_KEY = 'self_update.updated_to';

/** The GitHub repository (`owner/name`) the builds come from: the one the app was built for. */
export interface UpdateTarget {
  readonly repo: string;
}

/** A build fetched and checked, ready to install. */
export interface StagedBuild {
  readonly dir: string;
  /** The commit the build was made from: the newest finished build of main, not always its head. */
  readonly commit: string;
}

export type StageResult =
  | ({ readonly ok: true; readonly current: false } & StagedBuild)
  /**
   * The newest finished build of main is the one the app already runs, or the one it was told to
   * skip: nothing was fetched.
   */
  | { readonly ok: true; readonly current: true; readonly commit: string }
  | {
      readonly ok: false;
      readonly step: string;
      readonly message: string;
      /** The build the stage was told to keep is still whole in its folder. */
      readonly kept?: true;
    };

export type ApplyResult =
  | {
      readonly ok: true;
      /**
       * Settles when the detached install script exits. A script that quits the app ends this
       * daemon first, so a daemon that sees it settle is still running: the install failed before
       * the quit (the lock was held, or the app would not quit) and left the app as it was.
       */
      readonly ended: Promise<void>;
    }
  | { readonly ok: false; readonly step: string; readonly message: string };

/** What the install script wrote when it ended (scripts/release/install-app.sh --status-file). */
export interface ScriptStatus {
  readonly ok: boolean;
  readonly step: string;
  readonly message: string;
  readonly commit: string;
}

export interface SelfUpdateDeps {
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly status: Pick<StatusService, 'hold' | 'release'>;
  readonly clock: Clock;
  readonly logger: Logger;
  /** The commit this app was built from; null for a source run, which never updates itself. */
  readonly runningCommit: string | null;
  /** How often main is looked at. */
  readonly intervalMs: number;
  /**
   * The repository the app follows, fixed when it was built (build-info.json). Nothing a project,
   * a checkout or a setting says changes it.
   */
  readonly repository: string;
  /**
   * Whether the builder's switch is on: a staged build installs by itself. Off, it waits until the
   * builder asks.
   */
  automatic(): boolean;
  /** The project a card is raised under, which only places it in the Inbox; null when there is none. */
  cardProject(): ProjectId | null;
  /** The commit at the head of main on GitHub. Rejects when GitHub can't be reached. */
  headOf(repo: string): Promise<string>;
  /**
   * Whether `head` is ahead of `base`: main holds all of it and more. False for a build from another
   * branch, which is not replaced by an older main, and for a build older than the running one.
   * Rejects when GitHub can't be asked.
   */
  isAhead(repo: string, base: string, head: string): Promise<boolean>;
  /** The subject lines of the commits `head` has beyond `base`. Rejects when GitHub can't be asked. */
  commitSubjects(repo: string, base: string, head: string): Promise<readonly string[]>;
  /**
   * Fetches and checks the newest finished build of main while the app goes on running, unless that
   * is the build of `running` or of `skip` (the commit the builder rolled back from). When it is
   * the build of `keep` (the one already staged), nothing is fetched and the staged folder stays as
   * it is; the result then names that same dir and commit. A stage that fails leaves that folder
   * too, unless it had begun replacing it, and says so with `kept`.
   */
  stage(
    target: UpdateTarget,
    running: string,
    skip: string | null,
    keep: string | null,
  ): Promise<StageResult>;
  /**
   * Whether a stage, which asks GitHub, may run now, the last at `lastAt`: false while GitHub reads
   * are paused, or slowed and it is too soon. Always, when not given.
   */
  mayStage?(lastAt: number | null): boolean;
  /**
   * Kills a stage under way, with everything it started, and removes its files; settles once it is
   * gone. Leaves an install under way alone.
   */
  stopStage(): Promise<void>;
  /**
   * The marker `make rollback-app` leaves in the data directory: the commit of the app it
   * replaced. Read and cleared at startup.
   */
  readonly rollback: { read(): string | null; clear(): void };
  /** Starts the install, which quits the app, swaps it and starts it again. */
  apply(staged: StagedBuild): Promise<ApplyResult>;
  /**
   * What a restart would cut off, as a count: lanes, gates and batches in the database, and the
   * delivery jobs queued or running (a ship, a checkout return, a cleanup), which are not in it yet.
   * Work that only waits is not counted.
   */
  midSession(): number;
  /**
   * The open passes whose copy is being made, set up or started. A restart throws that work away, so the
   * drain does not start while any is, for at most `COPY_WAIT_MAX_MS`.
   */
  copiesOnTheirWay(): number;
  /**
   * The shaping conversations whose turn is under way, by name: the part of `midSession` that is no
   * lane, gate or job. A drain that only these hold has no lane to blame, so the builder is told.
   */
  shapeTurns(): readonly { readonly id: ShapeId; readonly title: string }[];
  /**
   * The gates with a process running, each named by its task or batch: part of `midSession`. A
   * restart kills a gate and its suite starts over from zero, so past the drain limit the install
   * waits for these, where it installs over lanes and sessions.
   */
  gates(): readonly { readonly label: string }[];
  /** What a restart would cut off, in words, with the running steps by name; '' when nothing runs. */
  waitsOn(): string;
  /** How long a staged build waits for an idle moment before the factory drains for it. */
  waitLimitMs(): number;
  /**
   * The factory's drain: from `begin`, nothing new starts (no lane, no session, no gate, no ship)
   * and nothing that runs is stopped; `end` lets work start again. Both are idempotent here.
   */
  readonly drain: { begin(since: Date): void; end(): void };
  /**
   * Stops new work starting (the scheduler, and a conversation's next turn, which the scheduler
   * does not start) and settles once the tick it was in has finished, so nothing begins between the
   * last check and the quit. An install at an idle moment has no drain, so this alone holds it.
   */
  pause(): Promise<void>;
  /** Lets what `pause` stopped start again. */
  resume(): void;
  /** The install script's last status file, and its removal. */
  readonly outcome: { read(): ScriptStatus | null; clear(): void };
}

export const TickResult = {
  Disabled: 'disabled',
  /** A build is staged and waits for the builder to ask for it. */
  Ready: 'ready',
  Unreachable: 'unreachable',
  Current: 'current',
  NotAhead: 'not-ahead',
  NoNewerBuild: 'no-newer-build',
  /** GitHub reads are slowed or paused, so no build was looked for, and none is staged to install. */
  Paced: 'paced',
  FailedBefore: 'failed-before',
  RolledBack: 'rolled-back',
  Working: 'working',
  Failed: 'failed',
  Busy: 'busy',
  Applying: 'applying',
  /** The update has waited past the limit (or the builder asked): new work is held until it installs. */
  Draining: 'draining',
} as const;
export type TickResult = (typeof TickResult)[keyof typeof TickResult];

export interface SelfUpdate {
  /**
   * One look at main: stage a newer build, and, with the switch on or when the builder asked, install
   * it when no task is mid-session.
   */
  tick(): Promise<TickResult>;
  /** At startup: closes the card an earlier run left, and reports how an install under way ended. */
  settle(): void;
  /**
   * At startup: closes every open failed-update card whose commit is the running one or behind it, since
   * the update it reports did take. A card ahead of the running commit stays, and so does one GitHub
   * cannot compare, until a later start.
   */
  closeInstalled(): Promise<void>;
  /** Looks again every interval until `stop`. */
  start(): void;
  /**
   * For shutdown: from the call on, a check under way touches neither the scheduler, the database
   * nor the log, and no check starts; settles once a stage under way has been killed.
   */
  stop(): Promise<void>;
  /**
   * Lets the next check try a head of main whose update failed, or the build `make rollback-app`
   * replaced.
   */
  retry(): void;
  /**
   * The builder turned the switch off: a drain ends, an earlier ask is forgotten, and the staged
   * build waits to be asked for. A check under way looks again before it installs. An install that
   * has started goes on.
   */
  stopAutomatic(): void;
  /**
   * The builder wants the update now: starts the drain at once when a build is staged and work is
   * running, and otherwise the moment one is staged. While a drain already holds new work, ends its
   * wait: the install goes over the steps still running, though not over a running gate. Tries an
   * update that failed again. Does nothing when no update is available.
   */
  installNow(): void;
  /** The builder has read that 10db updated. */
  dismissUpdated(): void;
  status(): SelfUpdateProgress;
}

/** What the builder sees of an update: that it is waiting, and whether the factory drains for it. */
export interface SelfUpdateProgress {
  readonly availableCommit: string | null;
  /** The build staged for the available update; null while none is. */
  readonly readyCommit: string | null;
  /** The builder asked for the update, and it has neither installed nor failed. */
  readonly installRequested: boolean;
  /** The running build, when an install put it there and the builder has not dismissed that. */
  readonly updatedTo: string | null;
  /** When the build was staged and began to wait for an idle moment; null with no staged build. */
  readonly waitingSince: Date | null;
  readonly draining: boolean;
  /** When new work stopped starting; null while it is not held. */
  readonly drainingSince: Date | null;
  /**
   * Why the app is not updating right now: GitHub can't be asked, or the update to main's head
   * failed. Null while nothing is wrong.
   */
  readonly problem: SelfUpdateBlockerDto | null;
  /**
   * Why the available update is not waiting to install: its update failed, the builder rolled back
   * from it, or it has no finished build newer than the running one. Null while it waits, installs
   * or none is available.
   */
  readonly notInstalling: SelfUpdateNotInstalling | null;
}

/** What a check's result says about an available update that will not install. */
const NOT_INSTALLING: Readonly<Partial<Record<TickResult, SelfUpdateNotInstalling>>> = {
  [TickResult.Failed]: 'failed',
  [TickResult.FailedBefore]: 'failed',
  [TickResult.RolledBack]: 'rolled-back',
  [TickResult.NoNewerBuild]: 'unbuilt',
};

/**
 * The install script's step at which macOS can refuse to let one app replace another (App Management).
 * No newer build gets past it, only the builder's switch in System Settings, and every try quits 10db.
 */
const REPLACE_APP_STEP = 'replace-app';

/** The install script's step that asks GitHub which release is the latest. */
const FIND_RELEASE_STEP = 'find-release';

const STEP_LABELS: Readonly<Record<string, string>> = {
  'find-commit': 'asking GitHub for the newest commit',
  [FIND_RELEASE_STEP]: 'asking GitHub for the latest release',
  'find-build': 'finding the newest build',
  'wait-for-build': 'waiting for the newest build',
  download: 'downloading the build',
  'verify-checksum': 'checking the download',
  'verify-signature': 'checking who signed the build',
  'staged-build': 'finding the downloaded build',
  stage: 'keeping the build',
  'start-install': 'starting the install',
  lock: 'taking the install lock',
  quit: 'quitting 10db',
  'backup-database': 'backing up the database',
  'zip-previous': 'keeping the previous app',
  [REPLACE_APP_STEP]: 'replacing the app',
  install: 'installing the new app',
  relaunch: 'starting 10db again',
  unknown: 'installing the new build',
};

/** The steps of a stage that come before it knows which build is newest. */
const LOOKING_STEPS: ReadonlySet<string> = new Set([
  'find-commit',
  'find-build',
  FIND_RELEASE_STEP,
]);

/** gh's words for a rate limit or a 5xx from GitHub: errors that are not about the repository. */
const GITHUB_SIDE_ERROR = /rate limit|abuse detection|\bHTTP 5\d\d\b/i;

/** gh's words for a 5xx from GitHub. */
const GITHUB_SERVER_ERROR = /\bHTTP 5\d\d\b/i;

/** gh's words for a certificate it would not trust: the network answered, so the machine is online. */
const CERTIFICATE_ERROR = /tls: failed to verify certificate|x509:/i;
/** gh's words for a connection that ended without an answer. */
const CUT_OFF = /\bEOF$/i;

/**
 * What Settings says when GitHub could not be asked, by what went wrong: gh signed out, the machine
 * offline, gh missing or hung, or an error GitHub answered with (a renamed or closed repository, a
 * rate limit, an answer that is no commit). Only the first two are about sign-in or the network.
 */
function unreachableMessage(cause: unknown): string {
  const again = '10db tries again every minute.';
  // gh with nothing on stderr leaves "failed (exit 1):"; drop the dangling colon and full stop.
  const detail = messageOf(cause)
    .trim()
    .replace(/[\s:.]+$/, '');
  if (cause instanceof GhError) {
    switch (cause.kind) {
      case GhFailure.SignedOut:
        return `gh is signed out, so 10db cannot see new builds. ${SIGN_IN_IN_SETTINGS} ${again}`;
      case GhFailure.Unreachable:
        // The network works but the certificate does not check out (a TLS-inspecting proxy, a captive
        // portal, a wrong clock): the machine is not offline, and gh's text names the cause.
        if (CERTIFICATE_ERROR.test(detail))
          return `gh could not reach GitHub securely, so 10db cannot see new builds (${detail}). Check the system clock and any proxy or VPN that inspects traffic; ${again}`;
        // A connection cut off mid-answer says nothing about being offline; quote what gh said.
        if (CUT_OFF.test(detail))
          return `gh lost its connection to GitHub, so 10db cannot see new builds (${detail}). ${again}`;
        return `This machine looks offline: gh could not reach GitHub, so 10db cannot see new builds. ${again}`;
      case GhFailure.NotInstalled:
        return `gh is not installed any more, so 10db cannot see new builds. Install it (brew install gh). ${SIGN_IN_IN_SETTINGS} ${again}`;
      case GhFailure.Timeout:
        return `GitHub gave gh no answer in time, so 10db cannot see new builds (${detail}). ${again}`;
      case GhFailure.Failed:
        // A rate limit or a server error says nothing about the repository or the account.
        if (GITHUB_SIDE_ERROR.test(detail))
          return `GitHub is limiting or failing requests, so 10db cannot see new builds: ${detail}. Nothing to fix on this machine; ${again}`;
        return `gh failed, so 10db cannot see new builds: ${detail}. If GitHub answered, check that the repository the app was built for still exists and that gh's account can read it. ${again}`;
      case GhFailure.Aborted:
        break;
    }
  }
  return `10db could not ask GitHub for new builds: ${detail || 'no reason was given'}. ${again}`;
}

const short = (commit: string): string => commit.slice(0, 12);
/** Why a failed-update card closes: the Resolved tab shows this beside it. */
const installedReason = (commit: string): string =>
  `Resolved because a later update installed: 10db ${short(commit)} is installed.`;
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What a failure is about: the head of main it was found for, and the build chosen for it. */
interface Attempt {
  readonly head: string;
  readonly commit: string;
}

/**
 * The card of a failed update. A status in Activity while 10db can still get past the failure: the next
 * commit of main installs on its own, and one install that takes closes the card. It asks the builder
 * (`asks`) once failures have repeated (`streakAsks`), and a status the builder never saw turns into the
 * ask after a day (`escalates`), unless the failure was about asking GitHub, which only GitHub's own
 * recovery fixes.
 */
function failureCard(input: {
  readonly commit: string;
  readonly running: string;
  readonly step: string;
  readonly message: string;
  readonly asks: boolean;
  readonly escalates: boolean;
  /** macOS refused the swap, so no newer build installs either. */
  readonly refused: boolean;
}): Omit<FlagInput, 'projectId' | 'workstreamId'> {
  const label = STEP_LABELS[input.step] ?? input.step;
  const options = [
    {
      label: TRY_AGAIN,
      description:
        'Installs the newest finished build now, as the updater does. If it fails again, the card says where.',
    },
  ];
  const card = {
    title: fitTitle(
      input.refused
        ? 'Updating 10db is blocked by macOS. Try again?'
        : input.asks
          ? 'Updating 10db keeps failing. Try again?'
          : `Updating 10db failed while ${label}`,
    ),
    body: [
      `10db tried to install the newest finished build (${short(input.commit)}) and failed while ${label}. The app is still running ${short(input.running)}; if it was replaced, make rollback-app puts the previous one back.`,
      input.message,
      input.asks
        ? `${input.refused ? 'It will not try again until you do.' : 'It will not try again by itself until there is a newer build.'} Try Again installs the newest finished build now; or press Update at the top right of 10db, or run make install-app.`
        : `It will not try again by itself until there is a newer build, which usually installs. If installs keep failing, or none takes for a day, this card asks you to Try Again. To try now, press Update at the top right of 10db, or run make install-app.`,
    ].join('\n\n'),
    foldKey: `self-update:${input.commit}`,
    refresh: true,
    urgency: Urgency.Normal,
    detail: { [SELF_UPDATE_CARD_DETAIL]: true },
    closesWhen: { by: 'event', when: { event: 'update_installed', commit: input.commit } },
  } as const;
  if (input.asks)
    return {
      ...card,
      tier: CardTier.Ask,
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      brief: {
        happened: fitSentence(
          input.refused
            ? 'macOS did not let 10db replace its own app.'
            : `Installing the newest build failed while ${label}, and earlier installs failed too.`,
        ),
        yours: input.refused
          ? 'Only you can allow it: turn on 10db in System Settings › Privacy & Security › App Management, then Try Again.'
          : 'Whether to try again now is yours: 10db retries only when there is a newer build.',
        did: [
          `Kept running ${short(input.running)}.`,
          input.refused
            ? 'Left the installed app as it was.'
            : 'Installs the next newer build by itself.',
        ],
        ifLeft: input.refused
          ? 'The app stays on this build.'
          : 'The app stays on this build until there is a newer one that installs.',
      },
      options,
    };
  return {
    ...card,
    tier: CardTier.Status,
    decision: decidedByRule(),
    ...(input.escalates
      ? {
          escalation: {
            afterMs: NO_INSTALL_BEFORE_ASKING_MS,
            owns: BuilderOwns.OutOfMoves,
            options,
          },
        }
      : {}),
  };
}

function isApplying(value: unknown): value is Attempt {
  return (
    typeof value === 'object' &&
    value !== null &&
    'commit' in value &&
    typeof value.commit === 'string' &&
    'head' in value &&
    typeof value.head === 'string'
  );
}

export function createSelfUpdate(deps: SelfUpdateDeps): SelfUpdate {
  const { state, inbox, logger } = deps;
  let available: string | null = null;
  let staged:
    | (StagedBuild & {
        readonly head: string;
        /** It carries a fix that does not wait for the install window. */
        readonly urgent: boolean;
        /**
         * The build for `head` failed to fetch while this older one stayed staged. `head` alone can't
         * say it: it equals main's head both when nothing moved since staging and after that failure,
         * and only the first lets the staged build install when its re-stage fails.
         */
        readonly newerFailed?: true;
      })
    | null = null;
  let working = false;
  /** From the moment the install is asked to start: the app is about to quit. */
  let applying = false;
  let timer: Timer | null = null;
  let running = false;
  /** Set by `stop`: a check still under way touches neither the database nor the log afterwards. */
  let stopped = false;
  // A function, so the checks after an await are not narrowed to the value `stopped` had before it.
  const isStopped = (): boolean => stopped;
  /** The head of main last logged as not ahead of the running build. */
  let notAheadOf: string | null = null;

  /** When the staged build began to wait for an idle moment. */
  let waitingSince: Date | null = null;
  /** When the factory began to drain for it: new work starts nothing from then on. */
  let drainingSince: Date | null = null;
  /** The builder asked for the update (Update or Install Now): it may install with the switch off. */
  let requested = false;
  const allowed = (): boolean => requested || deps.automatic();
  /** The builder chose Install Now: the wait limit has run out, whatever the clock says. */
  let forced = false;
  /** The builder chose it while new work was already held: the drain limit has run out too. */
  let cutRequested = false;
  /** When the update first waited for pass copies on their way to ready; null while none holds it. */
  let copyWaitSince: Date | null = null;

  /** When a drain was last let go at its cap: the next one waits a window from then. */
  let releasedAt: number | null = null;
  /** Whether the status line says the update waits for its window or its wait limit. */
  let waitHold = false;

  /** When a stage last ran. */
  let stagedAt: number | null = null;
  /** When a stage last found no build to install; null once the builder asks again. */
  let unbuiltAt: number | null = null;

  function lastInstallAt(): number | null {
    const stored = getAppSetting(state.db, SELF_UPDATE_INSTALLED_AT_KEY);
    return typeof stored === 'number' ? stored : null;
  }

  /** The earliest moment the factory may be drained for the staged update. */
  function drainAt(): number {
    return drainNotBefore({
      stagedAt: (waitingSince ?? deps.clock.now()).getTime(),
      waitLimitMs: deps.waitLimitMs(),
      // A fix does not wait out the window of the last install. A drain released at its cap still
      // does: the gate that held it needs the time.
      lastInstallAt: staged?.urgent === true ? null : lastInstallAt(),
      releasedAt,
    });
  }

  function releaseWaitHold(timing?: { readonly atOnce: boolean }): void {
    if (!waitHold) return;
    waitHold = false;
    deps.status.release(UPDATE_WAIT_STATUS_KEY, timing);
  }

  /** Says on the status line that the update waits for a quiet moment, and until when. */
  function holdWaitLine(until: Date): void {
    waitHold = true;
    const at = until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    deps.status.hold(UPDATE_WAIT_STATUS_KEY, {
      kind: StatusKind.UpdateHold,
      label: 'Update waiting for a quiet moment',
      line: `An update waits for a quiet moment until ${at}; then new lanes are held so it can install`,
      details: `An update to ${short(available ?? '')} installs the moment nothing is running. Until ${at} nothing is held back: its merges come in one install, and lanes keep starting. After that, new lanes, sessions, gates and ships wait until what runs has finished, for at most ${String(DRAIN_HOLD_CAP_MS / 60_000)} minutes at a time.`,
      busiest: [],
      culprits: [],
    });
  }

  /**
   * Says on the status line that new work is held, what the update waits on and how to end the wait.
   * At once, with no hysteresis: work is held from this moment, and the hold does not flap.
   */
  function holdDrainLine(): void {
    const waitsOn = deps.waitsOn();
    deps.status.hold(
      DRAIN_STATUS_KEY,
      {
        kind: StatusKind.UpdateHold,
        label: 'Update holding new work',
        line:
          waitsOn === ''
            ? 'Holding new work: an update installs at the next check.'
            : `Holding new work: an update waits for ${waitsOn} to finish. ${INSTALL_NOW_ENDS_WAIT}.`,
        details: `An update to ${short(available ?? '')} installs once what runs has finished, and no new lane, session, check or ship starts meanwhile. Running steps get up to ${String(DRAIN_LIMIT_MS / 60_000)} minutes, or until Install Now; then it installs over them, and recovery puts them first in line after the restart. A running check is not cut off.`,
        busiest: [],
        culprits: [],
      },
      { atOnce: true },
    );
  }

  function startDrain(): void {
    if (drainingSince !== null) return;
    releaseWaitHold({ atOnce: true });
    drainingSince = deps.clock.now();
    logger.info(
      {
        available,
        waitedSince: waitingSince?.toISOString() ?? null,
        waitedMs: waitingSince === null ? 0 : drainingSince.getTime() - waitingSince.getTime(),
        forced,
      },
      'an update is waiting: holding new tasks, sessions, checks and ships until it installs',
    );
    deps.drain.begin(drainingSince);
    holdDrainLine();
  }

  /**
   * Since when only shaping conversations have held the drain, and whether the status line was told
   * once they had for too long. Null while a lane, a gate or a job holds it too, or nothing does.
   */
  let shapeHold: {
    readonly since: Date;
    reported: boolean;
    /** The conversations the line names, to reword it when they change. */
    names: string;
  } | null = null;

  let gateHold: string | null = null;

  function releaseGateHold(): void {
    if (gateHold === null) return;
    gateHold = null;
    deps.status.release(GATE_HOLD_STATUS_KEY);
  }

  /**
   * Whether a running gate keeps the install from starting past the drain limit, and, if so, the
   * status line says what it waits for. A gate that outlives its own timeout stops holding.
   */
  function gateHoldsInstall(): boolean {
    holdDrainLine();
    const since = drainingSince;
    const gates = deps.gates();
    const expired =
      since !== null &&
      deps.clock.now().getTime() - since.getTime() >= DRAIN_LIMIT_MS + GATE_WAIT_MAX_MS;
    if (gates.length === 0 || expired) {
      releaseGateHold();
      return false;
    }
    const names = gates.map((gate) => gate.label).join(', ');
    if (names !== gateHold) {
      gateHold = names;
      logger.info(
        { gates: names },
        'the update would install over the steps still running but waits for a running gate: a restart would start its suite over',
      );
      deps.status.hold(GATE_HOLD_STATUS_KEY, {
        kind: StatusKind.UpdateHold,
        label: 'Update waiting on a gate',
        line: `Holding new work: an update waits for the gate of ${names}`,
        details: `An update to ${short(available ?? '')} installs over lanes and sessions after the drain limit or Install Now, but not over a gate, which a restart would kill and start again from zero. It installs once the gate of ${names} ends. Nothing new starts meanwhile, but after ${String(DRAIN_HOLD_CAP_MS / 60_000)} minutes work starts again and the update waits for a quiet moment.`,
        busiest: [],
        culprits: [],
      });
    }
    return true;
  }

  function releaseShapeHold(): void {
    if (shapeHold?.reported) deps.status.release(SHAPE_HOLD_STATUS_KEY);
    shapeHold = null;
  }

  /**
   * A drain pauses every lane, so when the only thing it waits for is a shaping conversation's turn,
   * Settings and the factory note name it, and past `SHAPE_HOLD_ALERT_MS` the status line does too: the
   * conversation is no lane, so nothing else would say why lanes are paused.
   */
  function watchShapeHold(): void {
    const turns = deps.shapeTurns();
    if (drainingSince === null || turns.length === 0 || turns.length < deps.midSession()) {
      releaseShapeHold();
      return;
    }
    const now = deps.clock.now();
    shapeHold ??= { since: now, reported: false, names: '' };
    const names = turns.map((turn) => `“${turn.title}”`).join(', ');
    if (!shapeHold.reported) {
      if (now.getTime() - shapeHold.since.getTime() < SHAPE_HOLD_ALERT_MS) return;
      logger.warn(
        { shapes: turns.map((turn) => turn.id), since: shapeHold.since.toISOString() },
        'only shaping conversations keep the update waiting, and lanes stay paused',
      );
    } else if (names === shapeHold.names) return;
    // New turns are parked during a drain, so the set only shrinks: say who still holds it.
    shapeHold.reported = true;
    shapeHold.names = names;
    deps.status.hold(SHAPE_HOLD_STATUS_KEY, {
      kind: StatusKind.UpdateHold,
      label: 'Update waiting on a shaping turn',
      line: `Holding new tasks: an update waits for ${names}`,
      details: shapeHoldDetails(names, drainingSince),
      busiest: [],
      culprits: [],
    });
  }

  function shapeHoldDetails(names: string, since: Date): string {
    return [
      `An update to ${short(available ?? '')} is installed once nothing is mid-session, and 10db has started no lane since ${since.toISOString()} so that it can. No lane, gate or job is running: the only thing it waits for is a turn in ${names}.`,
      `Claude may still be answering, or the session may be hung. ${SHAPE_HOLD_WAY_OUT} Otherwise lanes start again once the turn ends and the app has installed and restarted. ${INSTALL_NOW_ENDS_WAIT}.`,
    ].join('\n\n');
  }

  /**
   * The hold is only in memory, so a card an earlier version raised for it would say for good that
   * lanes are paused. Every project, because the one that placed the cards could change.
   */
  function closeShapeHoldCards(): void {
    for (const project of listProjects(state.db)) {
      try {
        const stale = findOpenByFoldKey(state.db, project.id, SHAPE_HOLD_FOLD_KEY);
        if (stale) inbox.resolve(stale.id, '10db restarted, so that turn is over.');
      } catch (error) {
        logger.error({ err: error }, 'could not close a shaping card left from before a restart');
      }
    }
  }

  function endDrain(): void {
    releaseShapeHold();
    releaseGateHold();
    releaseWaitHold();
    deps.status.release(DRAIN_STATUS_KEY, { atOnce: true });
    cutRequested = false;
    if (drainingSince === null) return;
    const heldMs = deps.clock.now().getTime() - drainingSince.getTime();
    drainingSince = null;
    logger.info({ heldMs }, 'the update no longer waits: lanes start again');
    deps.drain.end();
  }

  /**
   * Whether a running gate has kept the install waiting for the whole of the drain's cap: past it the
   * hold is let go instead of waiting out the gate.
   */
  function gateHoldCapped(): boolean {
    return (
      drainingSince !== null &&
      deps.gates().length > 0 &&
      deps.clock.now().getTime() - drainingSince.getTime() >= DRAIN_HOLD_CAP_MS
    );
  }

  /**
   * Work goes on: the drain ends, and the update waits for a quiet moment or for a window after now.
   * Install Now is spent, so the builder's ask does not start the drain again at once.
   */
  function releaseCappedDrain(): TickResult {
    logger.warn(
      {
        gates: deps.gates().map((gate) => gate.label),
        capMs: DRAIN_HOLD_CAP_MS,
        waitedSince: waitingSince?.toISOString() ?? null,
      },
      'the update held new work for its cap and a gate still runs: releasing the hold, and trying again at a quiet moment or the next window',
    );
    releasedAt = deps.clock.now().getTime();
    forced = false;
    endDrain();
    return TickResult.Busy;
  }

  /**
   * Main has an update, but no build of it to install yet: work starts again and nothing waits, and
   * Install Now stays asked for, so the factory drains the moment a build is staged.
   */
  function noBuildYet(): void {
    waitingSince = null;
    // The wait for a pass copy belongs to the build that was staged.
    copyWaitSince = null;
    endDrain();
  }

  /** The update is not going to install: work starts again, and the wait and the ask are forgotten. */
  function clearWaiting(): void {
    requested = false;
    forced = false;
    noBuildYet();
  }

  const failedHead = (): string | null => {
    const stored = getAppSetting(state.db, SELF_UPDATE_FAILED_KEY);
    return typeof stored === 'string' ? stored : null;
  };
  const refusedByMacOS = (): boolean =>
    deps.runningCommit !== null &&
    getAppSetting(state.db, SELF_UPDATE_REFUSED_KEY) === deps.runningCommit;
  const rolledBackFrom = (): string | null => {
    const stored = getAppSetting(state.db, SELF_UPDATE_ROLLED_BACK_KEY);
    return typeof stored === 'string' ? stored : null;
  };

  /** The failed update Settings tells the builder about, for the head of main it was found for. */
  let failure: { readonly head: string; readonly message: string } | null = null;
  /** The last check could not ask GitHub. */
  let unreachable = false;
  /** What went wrong the last time GitHub could not be asked; says which reason Settings gives. */
  let askFailure: unknown = null;
  /**
   * Why the last check that could ask found nothing to install for the available head, when it did.
   * Gone once the head changes or the builder asks again, which no check has to end for.
   */
  let notInstalling: SelfUpdateNotInstalling | null = null;
  /**
   * A check is fetching the build of a head with nothing staged yet, or waiting for GitHub to finish
   * it: the update is not waiting for an idle moment, it has nothing to install.
   */
  let fetching = false;

  function fail(runningCommit: string, attempt: Attempt, step: string, message: string): void {
    // A failure of the look at GitHub says nothing about installing, so it is no install failing again.
    const askingGitHub = LOOKING_STEPS.has(step);
    const refused = step === REPLACE_APP_STEP;
    const now = deps.clock.now().getTime();
    const asks = state.write((ctx) => {
      setAppSetting(ctx, SELF_UPDATE_FAILED_KEY, attempt.head);
      if (refused) setAppSetting(ctx, SELF_UPDATE_REFUSED_KEY, runningCommit);
      if (askingGitHub) return false;
      const streak = extendStreak(getAppSetting(ctx.tx, SELF_UPDATE_FAILURES_KEY), now);
      setAppSetting(ctx, SELF_UPDATE_FAILURES_KEY, streak);
      return refused || streakAsks(streak, now);
    });
    logger.error({ ...attempt, step, message }, 'could not update the app');
    // Whatever the Inbox does, Settings says it: with no project there is no card to carry it.
    failure = {
      head: attempt.head,
      message: `The update to ${short(attempt.commit)} failed while ${STEP_LABELS[step] ?? step}: ${message.trim().replace(/\.$/, '')}. ${refused ? 'It will not try again until you press Update.' : 'It will not try again by itself until there is a newer build; press Update to try now.'}`,
    };
    clearWaiting();
    const projectId = deps.cardProject();
    // A card needs a project to sit under; with none registered the log is all there is to say.
    if (projectId === null) return;
    inbox.flag({
      projectId,
      workstreamId: null,
      ...failureCard({
        commit: attempt.commit,
        running: runningCommit,
        step,
        message,
        asks,
        escalates: !askingGitHub,
        refused,
      }),
    });
  }

  /** Whether the build carries an urgent fix; not, when GitHub can't say, so it waits as any other. */
  async function isUrgent(runningCommit: string, commit: string): Promise<boolean> {
    try {
      return carriesUrgentFix(await deps.commitSubjects(deps.repository, runningCommit, commit));
    } catch (error) {
      if (!isStopped()) logger.warn({ err: error }, 'could not read what the staged build carries');
      return false;
    }
  }

  async function check(runningCommit: string): Promise<TickResult> {
    const target: UpdateTarget = { repo: deps.repository };
    let head: string;
    try {
      head = await deps.headOf(target.repo);
    } catch (error) {
      if (isStopped()) return TickResult.Working;
      logger.warn({ err: error }, 'could not ask GitHub for the head of main');
      askFailure = error;
      return withoutGitHub(runningCommit);
    }
    if (isStopped()) return TickResult.Working;
    if (head === runningCommit) {
      available = null;
      failure = null;
      clearWaiting();
      return TickResult.Current;
    }
    // Only a main that holds the running commit and more is an update. A build installed from
    // another branch is newer than main in its own way, and is never replaced by it.
    let ahead: boolean;
    try {
      ahead = await deps.isAhead(target.repo, runningCommit, head);
    } catch (error) {
      if (isStopped()) return TickResult.Working;
      logger.warn({ err: error }, 'could not ask GitHub how main compares with this build');
      askFailure = error;
      return withoutGitHub(runningCommit);
    }
    if (isStopped()) return TickResult.Working;
    if (!ahead) {
      available = null;
      failure = null;
      clearWaiting();
      // Once per head of main, so the log says why this build never updates by itself.
      if (notAheadOf !== head) {
        notAheadOf = head;
        logger.info(
          { running: runningCommit, main: head },
          'main is not ahead of the running build, so it is left as it is',
        );
      }
      return TickResult.NotAhead;
    }
    // Why an update is not installing is about one head of main, and a stage can take minutes.
    if (available !== head) notInstalling = null;
    available = head;
    // A failure is about one head of main: a newer head is a fresh start, unless macOS refused the swap.
    const refused = refusedByMacOS();
    if (failure !== null && failure.head !== head && !refused) failure = null;
    if (failedHead() === head || refused) {
      // After a restart the reason is gone with the process; the failed head is not.
      failure ??= {
        head,
        message: refused
          ? 'macOS did not let an earlier update replace the app. Turn on 10db in System Settings › Privacy & Security › App Management, then press Update.'
          : `An earlier update to ${short(head)} failed. It will not try again by itself until there is a newer build; press Update to try now.`,
      };
      clearWaiting();
      return TickResult.FailedBefore;
    }
    // The builder rolled back from this head: it stays rolled back until main moves on.
    if (rolledBackFrom() === head) {
      clearWaiting();
      return TickResult.RolledBack;
    }

    // The staged build is the newest finished one as of when it was fetched, not tied to the head
    // it was found for. Main's head moving asks again which build is newest, and the stage fetches
    // nothing when it is the staged one. A staged build that is not the head's own may also have a
    // newer one since: once nothing is mid-session it is about to install, so it is asked again
    // first: never an older build than main's newest, and one quit instead of two. While it only
    // waits to be asked for, it is asked about no more often than a head with no build.
    const olderThanHead = staged !== null && staged.commit !== head;
    const askAgain =
      olderThanHead &&
      (allowed()
        ? deps.midSession() === 0
        : deps.clock.now().getTime() - (stagedAt ?? 0) >= UNBUILT_RECHECK_MS);
    if (staged?.head !== head || askAgain) {
      const lookedAt = deps.clock.now().getTime();
      // Whatever the head is now: one just pushed has no finished build yet. Nothing is staged here,
      // since the stage that found no build left none.
      if (unbuiltAt !== null && lookedAt - unbuiltAt < UNBUILT_RECHECK_MS) {
        noBuildYet();
        return TickResult.NoNewerBuild;
      }
      // A staged build waits, drains and installs as it is, with its folder untouched.
      if (deps.mayStage?.(stagedAt) === false)
        return withoutGitHub(runningCommit, TickResult.Paced);
      stagedAt = lookedAt;
      unbuiltAt = null;
      const keep = staged?.commit ?? null;
      // The build the builder rolled back from is not fetched again, so a check while main's head
      // is still building costs a look at GitHub, not a download.
      const skip = rolledBackFrom();
      // With a build already staged the update is waiting, whatever the stage looks for. With none,
      // the stage is all there is: it fetches, or waits for GitHub's build, for many minutes. The
      // flag lasts until the build is staged or the check ends.
      fetching = staged === null;
      const result = await deps.stage(target, runningCommit, skip, keep);
      // The daemon stopped while the build was fetched: its database and log are closed.
      if (isStopped()) return TickResult.Working;
      if (!result.ok) {
        if (result.kept === true && staged !== null) {
          // The look itself failed, so this is GitHub being away, however far the check got.
          if (LOOKING_STEPS.has(result.step)) {
            logger.warn(
              { step: result.step, message: result.message },
              'could not look for a newer build than the staged one',
            );
            askFailure = new Error(`${STEP_LABELS[result.step] ?? result.step}: ${result.message}`);
            return withoutGitHub(runningCommit);
          }
          // Main's head is the one this build was staged for: the stage only ran again to see
          // whether a newer build had finished. The staged build was checked when it was fetched
          // and installs with no network, as with GitHub away, so a failed second look is no
          // failed update: nothing is recorded, and it stays the one to install.
          if (staged.head === head && staged.newerFailed !== true) {
            logger.warn(
              { step: result.step, message: result.message, staged: staged.commit },
              'could not fetch a newer build than the staged one again: keeping the staged one',
            );
            return installWhenIdle(runningCommit, staged);
          }
          // Main moved on and its build did not arrive. The staged one stays for the next try, as
          // the failed head's: it does not install, not even with GitHub away, and not after the
          // builder asks again and the fetch fails once more.
          staged = { ...staged, head, newerFailed: true };
        } else {
          staged = null;
          // GitHub failing the look itself, with no build confirmed kept, is GitHub being away, not
          // a failed update: nothing is recorded and the same head is looked at again. Nothing
          // installs, since a stage that was not confirmed kept may have lost the folder; the wait
          // and the drain are forgotten, and the builder's request stays.
          // A release is looked for with one small download, and the next one can be weeks away, so any
          // failure of that look counts.
          if (
            result.step === FIND_RELEASE_STEP ||
            (LOOKING_STEPS.has(result.step) && GITHUB_SERVER_ERROR.test(result.message))
          ) {
            logger.warn(
              { step: result.step, message: result.message },
              'GitHub failed while looking for the newest build: trying again at the next check',
            );
            askFailure = new Error(`${STEP_LABELS[result.step] ?? result.step}: ${result.message}`);
            noBuildYet();
            return TickResult.Unreachable;
          }
        }
        fail(runningCommit, { head, commit: head }, result.step, result.message);
        return TickResult.Failed;
      }
      // The folder now holds what the stage reports, whatever it held before.
      staged = null;
      // The newest finished build is not the head's when the head's is still building. It is the
      // build the app runs until a newer one finishes, and then there is nothing to install. Nor
      // when it is the build the builder rolled back from: this head was not rolled back from, it
      // has no build yet, and the next check looks again.
      if (result.current) {
        unbuiltAt = deps.clock.now().getTime();
        noBuildYet();
        return TickResult.NoNewerBuild;
      }
      // Never an older build: the one that was fetched must be ahead of the running commit too. The
      // staged one was checked when it was fetched, and the running commit has not changed.
      let newer = keep !== null && result.commit === keep;
      try {
        newer ||= await deps.isAhead(target.repo, runningCommit, result.commit);
      } catch (error) {
        if (isStopped()) return TickResult.Working;
        logger.warn({ err: error }, 'could not ask GitHub how the staged build compares');
        askFailure = error;
        // The stage replaced the build it could have fallen back on, so no drain has anything to
        // install. The next check fetches again, and the update's wait goes on from where it was.
        endDrain();
        return TickResult.Unreachable;
      }
      if (isStopped()) return TickResult.Working;
      if (!newer) {
        unbuiltAt = deps.clock.now().getTime();
        noBuildYet();
        logger.info(
          { running: runningCommit, build: result.commit },
          'the newest finished build is not ahead of the running one, so it is not installed',
        );
        return TickResult.NoNewerBuild;
      }
      const urgent = await isUrgent(runningCommit, result.commit);
      if (isStopped()) return TickResult.Working;
      staged = { dir: result.dir, commit: result.commit, head, urgent };
      fetching = false;
      // A newer head restages while the update waits: the wait goes on from the first staging.
      waitingSince ??= deps.clock.now();
    }
    return installWhenIdle(runningCommit, staged);
  }

  /**
   * GitHub can't be asked, or is not to be yet. A staged build was checked when it was fetched and
   * installs with no network, so it goes on waiting, draining or installing, unless its install, or
   * the fetch of a newer build, already failed. With none the drain has nothing to install and would
   * hold lanes for as long as that lasts, and the check answers `nothingStaged`.
   */
  async function withoutGitHub(
    runningCommit: string,
    nothingStaged: TickResult = TickResult.Unreachable,
  ): Promise<TickResult> {
    if (staged === null || heldBack(staged)) {
      endDrain();
      return nothingStaged;
    }
    return installWhenIdle(runningCommit, staged);
  }

  /**
   * A staged build that does not install while GitHub is away: its own install failed, or the fetch
   * of a newer one did. A retry() clears the failure but leaves the build still held back.
   */
  function heldBack(build: { readonly head: string; readonly newerFailed?: true }): boolean {
    return build.head === failedHead() || build.newerFailed === true;
  }

  /**
   * Whether pass copies on their way to ready hold the update back: it neither drains nor installs while
   * one is making, setting up or starting, until `COPY_WAIT_MAX_MS` has run. The builder's Install Now and
   * a drain already begun are not held.
   */
  function copiesHold(): boolean {
    if (drainingSince !== null || forced || deps.copiesOnTheirWay() === 0) {
      copyWaitSince = null;
      return false;
    }
    copyWaitSince ??= deps.clock.now();
    return deps.clock.now().getTime() - copyWaitSince.getTime() < COPY_WAIT_MAX_MS;
  }

  /**
   * A staged build that may install does so when nothing is mid-session; until then it waits or
   * drains. One that may not yet waits for the builder, and holds nothing.
   */
  async function installWhenIdle(
    runningCommit: string,
    build: StagedBuild & { readonly head: string },
  ): Promise<TickResult> {
    // Main's head has no newer finished build than the one the builder rolled back from. The copy
    // is dropped, so the next check looks again for the head's build instead of keeping this one.
    if (build.commit === rolledBackFrom()) {
      staged = null;
      noBuildYet();
      return TickResult.NoNewerBuild;
    }
    // A build kept after its install failed, and now tried again, waits from here.
    waitingSince ??= deps.clock.now();
    if (!allowed()) {
      endDrain();
      copyWaitSince = null;
      return TickResult.Ready;
    }
    if (copiesHold()) return TickResult.Busy;
    if (deps.midSession() > 0 && !drainedPastLimit()) return waitOrDrain();
    if (deps.midSession() > 0 && gateHoldCapped()) return releaseCappedDrain();
    if (deps.midSession() > 0 && gateHoldsInstall()) return TickResult.Draining;
    releaseShapeHold();
    releaseGateHold();
    releaseWaitHold();
    return install(runningCommit, { head: build.head, commit: build.commit }, build);
  }

  /** Whether the install may go over the steps still running: at the drain limit, or on Install Now. */
  function drainedPastLimit(): boolean {
    return (
      drainingSince !== null &&
      (cutRequested || deps.clock.now().getTime() - drainingSince.getTime() >= DRAIN_LIMIT_MS)
    );
  }

  /**
   * Work is running, so the build can't install yet. Within the limit it waits quietly; past it (or
   * once the builder asked) the factory drains: nothing new starts until what runs has finished.
   */
  function waitOrDrain(): TickResult {
    if (drainingSince === null && !forced) {
      const at = drainAt();
      if (deps.clock.now().getTime() < at) {
        holdWaitLine(new Date(at));
        return TickResult.Busy;
      }
    }
    startDrain();
    // The steps it names finish one by one.
    holdDrainLine();
    watchShapeHold();
    return TickResult.Draining;
  }

  /**
   * Holds new work back, looks again, and starts the install. From the pause on, every way out but
   * the install starting lets work go on: a throw too, which would otherwise leave the scheduler
   * stopped and the next check pausing it again.
   */
  async function install(
    runningCommit: string,
    attempt: Attempt,
    build: StagedBuild,
  ): Promise<TickResult> {
    let result: ApplyResult;
    try {
      // New work is held back from here on, and the tick the scheduler was in has finished, so a
      // lane that began since the first look is counted by the second.
      await deps.pause();
      // Shutting down: the scheduler is stopped for good and the database is about to close.
      if (isStopped()) return TickResult.Working;
      // The builder turned the switch off while new work was held back.
      if (!allowed()) {
        deps.resume();
        endDrain();
        return TickResult.Ready;
      }
      if (copiesHold()) {
        deps.resume();
        return TickResult.Busy;
      }
      const running = deps.midSession();
      if (running > 0 && !drainedPastLimit()) {
        deps.resume();
        return TickResult.Busy;
      }
      if (running > 0 && gateHoldCapped()) {
        deps.resume();
        return releaseCappedDrain();
      }
      if (running > 0 && gateHoldsInstall()) {
        deps.resume();
        return TickResult.Draining;
      }
      const now = deps.clock.now().getTime();
      logger.info(
        {
          waitedMs: waitingSince === null ? 0 : now - waitingSince.getTime(),
          drainedMs: drainingSince === null ? 0 : now - drainingSince.getTime(),
        },
        'the update waited before it installed',
      );
      if (running > 0) {
        logger.info(
          { running, drainingSince: drainingSince?.toISOString() ?? null, cutRequested },
          `${cutRequested ? 'the builder chose Install Now' : 'the update has drained for its limit'}: installing over the steps still running; recovery puts them first in line`,
        );
      }
      state.write((ctx) => {
        setAppSetting(ctx, SELF_UPDATE_APPLYING_KEY, {
          head: attempt.head,
          commit: attempt.commit,
        });
      });
      // Before the install is asked for: a lane released from here on would be cut off by the quit.
      applying = true;
      result = await deps.apply(build);
    } catch (error) {
      if (isStopped()) return TickResult.Working;
      return notStarted(runningCommit, attempt, 'start-install', messageOf(error));
    }
    if (isStopped()) return TickResult.Working;
    if (!result.ok) return notStarted(runningCommit, attempt, result.step, result.message);
    logger.info({ ...attempt }, 'installing the newest finished build of main');
    void result.ended
      .then(() => {
        endedWhileRunning(runningCommit, attempt);
      })
      .catch((error: unknown) => {
        if (!isStopped()) logger.error({ err: error }, 'could not settle the ended install');
      });
    return TickResult.Applying;
  }

  /** The install never started: work goes on first, then the card. */
  function notStarted(
    runningCommit: string,
    attempt: Attempt,
    step: string,
    message: string,
  ): TickResult {
    applying = false;
    deps.resume();
    state.write((ctx) => {
      deleteAppSetting(ctx, SELF_UPDATE_APPLYING_KEY);
    });
    fail(runningCommit, attempt, step, message);
    return TickResult.Failed;
  }

  /** The install script exited and this daemon was not quit: work goes on, and a card says why. */
  function endedWhileRunning(runningCommit: string, attempt: Attempt): void {
    // Stopping means the app was quit for the install; the next start settles it.
    if (isStopped() || !applying) return;
    const status = deps.outcome.read();
    deps.outcome.clear();
    applying = false;
    staged = null;
    deps.resume();
    state.write((ctx) => {
      deleteAppSetting(ctx, SELF_UPDATE_APPLYING_KEY);
    });
    if (status && !status.ok) {
      fail(runningCommit, attempt, status.step, status.message);
    } else if (status) {
      fail(
        runningCommit,
        attempt,
        'quit',
        'The install script reported that it finished, but this 10db was never quit and still runs the old build.',
      );
    } else {
      fail(
        runningCommit,
        attempt,
        'unknown',
        'The install script ended while 10db was still running, and left no report of the step it stopped at.',
      );
    }
  }

  /**
   * Moves the marker `make rollback-app` left into the database, where it outlives restarts. A
   * marker naming the commit that runs means the builder rolled back to it again: nothing to hold.
   */
  function takeInRollback(): void {
    const from = deps.rollback.read();
    if (from === null) return;
    if (from !== deps.runningCommit) {
      state.write((ctx) => {
        setAppSetting(ctx, SELF_UPDATE_ROLLED_BACK_KEY, from);
      });
      logger.info(
        { rolledBackFrom: from, running: deps.runningCommit },
        'make rollback-app replaced this build: it is not installed again until main moves on',
      );
    }
    deps.rollback.clear();
  }

  /** Lets a head of main whose update failed be tried again. */
  function retryFailed(): void {
    failure = null;
    notInstalling = null;
    unbuiltAt = null;
    // A build kept after its install failed waits again at once: the check reads GitHub before it
    // gets to it. Not one older than a newer build that failed to fetch.
    if (staged !== null && staged.newerFailed !== true) waitingSince ??= deps.clock.now();
    state.write((ctx) => {
      deleteAppSetting(ctx, SELF_UPDATE_FAILED_KEY);
      deleteAppSetting(ctx, SELF_UPDATE_REFUSED_KEY);
    });
  }

  /** Commits whose failed-update cards the running build is known not to be ahead of. */
  const notBehindRunning = new Set<string>();

  /**
   * Closes the failed-update cards for a commit the running build is, or is ahead of: the update the
   * card reports as failed has been made moot by one that installed. A comparison GitHub could not
   * make is tried again on the next call; one it made is kept, since a commit's place relative to the
   * running build never changes.
   */
  async function closeInstalled(): Promise<void> {
    const running = deps.runningCommit;
    if (running === null) return;
    const open = cardsResolvedByEvent(state.db, null).flatMap(({ when }) =>
      when.event === 'update_installed' ? [when.commit] : [],
    );
    const installed = new Set<string>();
    for (const commit of new Set(open)) {
      if (notBehindRunning.has(commit)) continue;
      try {
        if (commit === running || (await deps.isAhead(deps.repository, commit, running)))
          installed.add(commit);
        else notBehindRunning.add(commit);
      } catch (error) {
        logger.warn({ err: error, commit }, 'could not tell whether a failed update took');
      }
    }
    if (isStopped()) return;
    resolveStaleCards(state.db, inbox, null, (when) =>
      when.event === 'update_installed' && installed.has(when.commit)
        ? installedReason(running)
        : null,
    );
  }

  async function tick(): Promise<TickResult> {
    if (deps.runningCommit === null) return TickResult.Disabled;
    if (working || applying) return TickResult.Working;
    working = true;
    try {
      const result = await check(deps.runningCommit);
      // Working means the check ended early because the daemon is stopping: it learned nothing.
      if (result !== TickResult.Working) {
        unreachable = result === TickResult.Unreachable;
        // Neither did a check that could not ask GitHub, or held back from asking, so the last reason
        // still holds.
        const looked = !unreachable && result !== TickResult.Paced;
        if (looked) notInstalling = NOT_INSTALLING[result] ?? null;
        // GitHub answers now, so a card the start could not compare (it ran as the app came up, before
        // the network did) is compared again rather than left for the builder to dismiss.
        if (looked) await closeInstalled();
      }
      return result;
    } finally {
      working = false;
      fetching = false;
    }
  }

  /** A failed update is the more useful thing to say: GitHub answering again does not undo it. */
  function problem(): SelfUpdateBlockerDto | null {
    if (failure !== null) return { kind: 'failed', message: failure.message };
    if (unreachable) return { kind: 'unreachable', message: unreachableMessage(askFailure) };
    return null;
  }

  function schedule(): void {
    timer = deps.clock.setTimeout(() => {
      timer = null;
      if (!running) return;
      tick()
        .catch((error: unknown) => {
          if (!stopped) logger.error({ err: error }, 'the self-update check failed');
        })
        .finally(() => {
          if (running) schedule();
        });
    }, deps.intervalMs);
  }

  return {
    tick,
    settle() {
      closeShapeHoldCards();
      takeInRollback();
      const status = deps.outcome.read();
      deps.outcome.clear();
      const marker = getAppSetting(state.db, SELF_UPDATE_APPLYING_KEY);
      if (!isApplying(marker) || deps.runningCommit === null) return;
      state.write((ctx) => {
        deleteAppSetting(ctx, SELF_UPDATE_APPLYING_KEY);
      });
      if (marker.commit === deps.runningCommit) {
        logger.info({ commit: marker.commit }, 'updated the app');
        // The merges of the next window come in one install, counted from this one.
        state.write((ctx) => {
          setAppSetting(ctx, SELF_UPDATE_INSTALLED_AT_KEY, deps.clock.now().getTime());
          setAppSetting(ctx, SELF_UPDATE_UPDATED_TO_KEY, marker.commit);
          // Failures in a row end with an install that took.
          deleteAppSetting(ctx, SELF_UPDATE_FAILURES_KEY);
        });
        // An install that took leaves every earlier failure behind, whichever build it was for.
        resolveStaleCards(state.db, inbox, null, (when) =>
          when.event === 'update_installed' ? installedReason(marker.commit) : null,
        );
        return;
      }
      const failure = status && !status.ok ? status : null;
      fail(
        deps.runningCommit,
        marker,
        failure?.step ?? (status ? 'relaunch' : 'unknown'),
        failure?.message ??
          (status
            ? 'The install finished, but the app that started is not the build it installed.'
            : 'The install did not finish, and left no report of the step it stopped at.'),
      );
    },
    start() {
      if (running) return;
      running = true;
      stopped = false;
      schedule();
    },
    async stop() {
      running = false;
      stopped = true;
      timer?.cancel();
      timer = null;
      // A stage can be waiting on GitHub's build for many minutes, with gh and the builder's token.
      await deps.stopStage();
    },
    closeInstalled,
    retry() {
      retryFailed();
      state.write((ctx) => {
        deleteAppSetting(ctx, SELF_UPDATE_ROLLED_BACK_KEY);
      });
    },
    stopAutomatic() {
      // The switch can't stop an install that has started, and the quit would cut off lanes let
      // loose now. If the install fails with this daemon still running, that ends the drain.
      if (applying) return;
      requested = false;
      forced = false;
      endDrain();
    },
    installNow() {
      if (available === null || deps.runningCommit === null) return;
      if (failure !== null || failedHead() === available || refusedByMacOS()) retryFailed();
      requested = true;
      if (drainingSince !== null) cutRequested = true;
      forced = true;
      // The builder's ask looks for a build at once, however recently one was not there.
      unbuiltAt = null;
      if (staged !== null && deps.midSession() > 0) startDrain();
      // A check under way takes `forced` up when it gets there; otherwise this one does.
      tick().catch((error: unknown) => {
        if (!stopped) logger.error({ err: error }, 'the self-update check failed');
      });
    },
    dismissUpdated() {
      state.write((ctx) => {
        deleteAppSetting(ctx, SELF_UPDATE_UPDATED_TO_KEY);
      });
    },
    status: () => ({
      availableCommit: available,
      readyCommit: available === null ? null : (staged?.commit ?? null),
      installRequested: requested,
      updatedTo:
        deps.runningCommit !== null &&
        getAppSetting(state.db, SELF_UPDATE_UPDATED_TO_KEY) === deps.runningCommit
          ? deps.runningCommit
          : null,
      waitingSince,
      draining: drainingSince !== null,
      drainingSince,
      problem: problem(),
      notInstalling:
        available === null
          ? null
          : // A failure outside a check (an install that ended, a start that settled it) counts too.
            failure !== null
            ? 'failed'
            : // However the build was lost or held back: with GitHub away the next check can't stage
              // another, and no check runs to fetch one.
              (notInstalling ??
              (fetching
                ? 'fetching'
                : unreachable && (staged === null || heldBack(staged))
                  ? 'unreachable'
                  : null)),
    }),
  };
}

/**
 * Acts on Try Again on a failed update's card before the inbox records it: the same retry the Settings
 * switch makes, then a check at once; with the switch off the answer also asks for the install, or
 * nothing would run. An install already running decides the card by how it ends, a shaping hold keeps
 * the install waiting as for an automatic one, and a failure words the card again.
 */
export function createSelfUpdateCardAnswers(
  update: Pick<SelfUpdate, 'retry' | 'tick' | 'installNow'>,
  automatic: () => boolean,
  logger: Logger,
): (item: InboxItemDto, answer: InboxAnswer) => void {
  return (item, answer) => {
    if (item.detail?.[SELF_UPDATE_CARD_DETAIL] !== true || answer.choice !== TRY_AGAIN) return;
    update.retry();
    if (!automatic()) {
      update.installNow();
      return;
    }
    update.tick().catch((error: unknown) => {
      logger.error({ err: error }, 'the self-update check after Try Again failed');
    });
  };
}
