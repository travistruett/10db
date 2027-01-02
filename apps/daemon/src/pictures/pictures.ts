import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import {
  APP_URL_IS_DAEMON,
  AppPreviewHealthState,
  AppPreviewStep,
  SIGN_IN_FAILS_PREFIX,
  type AppPreviewHealthDto,
  BatchId,
  BatchState,
  BrowserState,
  AppCommandIntent,
  CommandRunPlace,
  copyStartCommand,
  copySignInCommand,
  folderCommand,
  hasCopySignIn,
  isDaemonAddress,
  EventType,
  NotFoundError,
  PassId,
  type AppVerdict,
  type PassDto,
  type AppAnswer,
  type AppOpenHow,
  PictureFormat,
  PassState,
  PassTurnEnding,
  keptReportedRoutes,
  PassTurnId,
  ProjectId,
  RehearsalOutcome,
  ScreenKind,
  PictureVerdict,
  Provider,
  ScreenTheme,
  SignInCheckState,
  passVerdictBlocksEveryRoute,
  VerifyStep,
  VerifyThrough,
  AppTargetKind,
  HoldFor,
  STORY_FAILURE_TEXT,
  StoryFailure,
  StoryStatus,
  DecisionRule,
  TaskId,
  TaskMessageAuthor,
  TaskStatus,
  UNFINISHED_BATCH_STATES,
  WorkstreamId,
  WorkstreamState,
  type AppUrl,
  type DaemonEvent,
  type DesignCheckId,
  type TaskDesignCheckDto,
  type DesignCheckPurpose,
  type PicturesStatusDto,
  type ProjectDto,
  type ScreenViewport,
  PicturesNeed,
  PICTURES_NEED_SENTENCE,
  type SignInCheckDto,
  type RouteSteps,
  type StoryAnswer,
  type StoryStep,
  type StoryRehearsal,
  type TaskDto,
  type TaskScreenDto,
  type TaskPageReportId,
  type TaskScreenId,
  type TaskScreensDto,
  type BrowserSignInDto,
  NO_DEV_LOGIN_PROBLEM,
  OutlookCause,
  type CopyId,
  type PreviewSignInDto,
  type TaskPreviewDto,
  type TaskPreviewOpenDto,
  pageAreaRoutes,
  pageRouteLoads,
  errorText,
} from '@10db/contracts';
import { valueOrWhenAborted } from '../abort-race';
import { HARNESS_TRAITS } from '../environment';
import { passAppProject } from '../project-file';
import { pictureSignInFoldKey, signInSetupTaskOf, startSignInRepair } from '../inbox';
import {
  findOpenByFoldKey,
  findOpenPass,
  findPass,
  getBatch,
  getPullRequestCopy,
  getDesignCheck,
  latestWorkstreamOf,
  latestTaskDesignChecks,
  getPassTurn,
  getPictureVerdict,
  getProject,
  isRuleAsking,
  recordRuleMark,
  RuleMark,
  getTaskPageReport,
  keepStoryRehearsal,
  getTask,
  getTaskScreenRow,
  getWorkstream,
  hasTaskScreen,
  insertSystemNotice,
  isLocalCopy,
  listBatches,
  listLivePasses,
  listPairedScreenRows,
  listPairedScreenRowsWithText,
  listPassTasks,
  listProjects,
  listSharedChanges,
  listTasks,
  listTaskScreens,
  listTaskThread,
  listGoalRouteScreens,
  listTaskSessionStarts,
  latestPassTurn,
  passCopyFacts,
  listTaskPageReports,
  listPictureComposites,
  type TaskPageReportRow,
  listTaskToolCalls,
  listWorkstreams,
  listTaskTurns,
  openPassTurn,
  openPreviewMark,
  replacePictureComposites,
  savePictureVerdict,
  taskStartFacts,
  type DbReader,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import {
  beforeAllowed,
  beforeHoldsSession,
  wroteBefore,
  type BeforeFacts,
  type TaskActivity,
} from './before-rule';
import type { PageCamera, Shot, StoryPlay } from './camera';
import { isAppNotReady } from './page-ready';
import {
  CAPTURE_IDLE,
  captureStep,
  StoryRun,
  type CaptureEvent,
  type CaptureRequest,
} from './capture-queue';
import {
  keepScreen,
  picturePath,
  pngSize,
  removeUnnamed,
  storedPictureFile,
  sweepPictureTemps,
  writePicture,
  type ScreenToKeep,
} from './picture-files';
import { writeProofShot, type CommandRecorder } from './command-runs';
import type { AppRuntime } from '../app-runtime';
import { createCopyPreview } from './copy-preview';
import { devUiOrigins } from '../screens';
import { scanOutbound } from '../stakeholders';
import {
  copyOfPass,
  copyOfTask,
  passOfTask,
  taskInLocalCopy,
  taskInPicturedCopy,
  taskInPrCopy,
  type TaskCopy,
} from './copy-task';
import {
  afterMayFollowChange,
  pageRoute,
  pictureRoutes,
  takesPictures,
  turnChangedSomething,
} from './picture-routes';
import { judgePreview, routeLoad, type RouteShot } from './preview-marks';
import {
  exchangeLogin,
  runDevLogin,
  signIn,
  SignInStep,
  sweepLoginLogs,
  type PictureSite,
  type SignInDeps,
  type SignInProject,
  type SignInResult,
} from './sign-in';
import {
  APP_NOT_HELD_PROBLEM,
  APP_NOT_PROVEN_PROBLEM,
  COPY_GONE_PROBLEM,
  laneSignInProblem,
  loginOutputTail,
  maskedProse,
  NO_SESSION_PROBLEM,
  IN_A_COPY,
  statedSignInFailure,
} from './sign-in-output';
import {
  createAppVerifier,
  failsSignIn,
  signInCheckStateOf,
  VerifyStoppedError,
  verdictSentence,
} from '../app-verify';
import { firstRoutedPage, uncheckedReport } from './sign-in-check';
import { startSignInSchedule, type SignInSchedule } from './sign-in-schedule';
import {
  isCopyRecord,
  signInBasis,
  signInRecordOf,
  SignInWhere,
  type SignInReporter,
} from './sign-in-record';
import { lacksProvenSignIn } from './sign-in-proof';
import { markRepairPending, markSentUp, signInRepairLedgerOf } from './sign-in-repair-ledger';
import { SignInRepairVerdict, signInRepairLine, signInRepairVerdict } from './sign-in-repair-rule';
import { cutToApp, forgetStorageState, readStorageState, type StorageState } from './storage-state';
import { composeRoutes, type ComposedRoute } from './composite';
import { decodePicture } from './picture-diff';
import { GIF_MAX_BYTES, stepGif } from './story-frames';
import {
  currentLook,
  liveSetAside,
  sameLook,
  taskVerdicts,
  usableBefore,
  type TaskVerdicts,
} from './verdict';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10, §12: the pictures of a
// task's pages, taken by the daemon's browser through one queue. A pass page gets a before when the pass
// opens or it joins, a picture after each Ready turn that changed something, and an after at sign-off; a
// Your-folder task naming a routed page gets a before at its first launch and an after once done. Each
// capture's route, outcome, milliseconds and bytes are logged; a picture is never sent anywhere.

/** The harnesses that report a call only after it ran, so the before rule counts their sessions as writers. */
const UNREPORTING_PROVIDERS: readonly Provider[] = Object.values(Provider).filter(
  (provider) => !HARNESS_TRAITS[provider].reportsWriteTools,
);

/** The longest a task's first launch waits for its before. */
const BEFORE_WAIT_MS = 20_000;

/** The longest a copy task's first session waits for the before shot in its copy's own app. */
const BEFORE_HOLD_MAX_MS = 25 * 60_000;

/** How long a page of an after or a turn picture gets to become ready after it loads. */
const SETTLE_MS = 15_000;
/** The least a page of a before gets, whatever the launch's wait has left. */
const MIN_BEFORE_SETTLE_MS = 2_000;

/** The longest a composite's draw gives way to a waiting before, and how often it looks. */
const COMPOSITE_HOLD_MS = 15_000;
const COMPOSITE_HOLD_POLL_MS = 250;

/** How many times a finished task's story is played: it passed its rehearsal, so a first failure may be the app's moment. */
const REPLAY_TRIES = 2;

/** How long a refused browser fetch rests before the next ask tries it again. */
const FETCH_RETRY_MS = 10 * 60_000;
/**
 * How long after a final verdict that says the app was not ready (an error, a failed call, loading text) the
 * task's after is taken again, one wait for each try: the app may have been mid-start or mid-restart.
 */
const NOT_READY_DELAYS_MS: readonly number[] = [60_000, 5 * 60_000, 15 * 60_000];

/** How far back start-up looks for a finished Your-folder task whose after was missed. */
export const MISSED_AFTER_MS = 60 * 60_000;

/** The start of the thread notice said once per task when a page lands elsewhere. */
const ELSEWHERE_NOTICE = 'Pictures of this page landed on another page of the app';

/** A page shot on demand: its PNG's hash and where it lies. */
export interface NowShot {
  readonly route: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly sha256: string;
  readonly path: string;
}

/** What `shootNow` answers: the pages it shot, and what it could not shoot and why. */
export interface ShotsNow {
  /** The window and theme every shot was taken in. */
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly shots: readonly NowShot[];
  /** A route that was not shot, or null for all of them (no app address, nothing answering). */
  readonly missing: readonly { readonly route: string | null; readonly reason: string }[];
}

export interface ShootNowInput {
  readonly projectId: ProjectId;
  readonly routes: readonly string[];
  /** Why the pictures are wanted, for the log. */
  readonly purpose: DesignCheckPurpose;
  /** The task the shots are for: a task in a separate copy with its own app is shot there. */
  readonly taskId?: TaskId;
  /**
   * An address that answers already for this task alone (a worktree's own preview): the shots are taken
   * there, with no shared preview held and no copy app asked.
   */
  readonly appUrl?: AppUrl;
  /** Told what the preview would show in a pass header, when it starts with no pass open. */
  readonly say?: (line: string) => void;
}

/** A mock-up drawn: its PNG's hash and where it lies, or why it could not be. */
export type MockupDrawn =
  | { readonly sha256: string; readonly path: string }
  | { readonly missing: string };

/** What a project's dev login came to, for its one Inbox card. */
export interface SignInReport {
  readonly projectId: ProjectId;
  /** Why it did not sign the browser in, told on as the health line states it; null when it did. */
  readonly problem: string | null;
  readonly exitCode: number | null;
  /** The command's last lines, masked. */
  readonly output: string;
  /** What 10db says on the card of its own repair: what it does on a repeat, or why it starts none. */
  readonly repairLine?: string | null;
  /** Which failure a counted check saw, so the card drops what it said of another. */
  readonly fingerprint?: string;
}

export interface PicturesDeps {
  /**
   * Runs the app of a task's copy for its pictures and its Open Preview, and stops it while the copy is torn
   * down.
   */
  readonly appRuntime: Pick<
    AppRuntime,
    | 'hold'
    | 'untilRoom'
    | 'open'
    | 'expect'
    | 'appUrlOf'
    | 'runningAt'
    | 'left'
    | 'mayStop'
    | 'quiesce'
    | 'resume'
    | 'waiting'
  >;
  readonly state: StateStore;
  readonly bus: EventBus;
  readonly camera: PageCamera;
  /**
   * The port the daemon's API listens on, which no app address may name; settles once it listens.
   * No picture is taken before then.
   */
  readonly daemonPort: Promise<number>;
  /** Starts fetching the pinned browser when it is not there yet; returns at once. */
  readonly prepareBrowser: () => void;
  readonly git: Pick<Git, 'head' | 'hasCommit' | 'isAncestor'>;
  /** The dev login's runner and environment; the camera is this service's own. */
  readonly signIn: Omit<SignInDeps, 'camera'>;
  /** Where a failed or successful sign-in is told: the project's card and the record its updates read. */
  readonly signInReporter: SignInReporter;
  /** The project's App Preview health: the one sentence the pictures' skipped posts give for a sign-in that failed. */
  readonly appPreviewHealth: (projectId: ProjectId) => AppPreviewHealthDto;
  readonly dataDir: string;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * The files a task's newest run changed (null when they can't be read): an after is taken of a page
   * area only when one of them falls in it, or its route was reported. Absent, every page area the task
   * names is pictured. A pass page is pictured whole, whatever it changed.
   */
  readonly changedFiles?: (taskId: TaskId) => Promise<readonly string[] | null>;
  /**
   * What the judge read the task needs in pictures; null when it gave no answer. Only the before asks it:
   * the after follows the change and a reported story always plays.
   */
  readonly picturesNeed: (taskId: TaskId) => PicturesNeed | null;
  /** Told when a load found nothing answering at a project 10db runs the preview of. */
  readonly onNoAnswer?: (projectId: ProjectId) => void;
  /**
   * Told when an after picture's capture for a task outside a pass ended without being stopped, with
   * whatever rows it kept, so a finished task's pictures can be shared.
   */
  readonly onAfterCapture?: (taskId: TaskId) => void;
  /**
   * Told what a project's dev login came to whenever it was run for a picture or a check: a problem
   * with what the command printed, masked, or `problem: null` once it signed the browser in (or the
   * project has nothing left to sign in to), so a failure can raise one card and a success withdraw it.
   */
  readonly onSignIn?: (report: SignInReport) => void;
  /**
   * Told when a live project's app address or dev login changed and it is left with an address and no
   * dev login, so 10db can offer to set one up. It is never told at start-up, so a declined offer holds.
   */
  readonly onNoSignIn?: (projectId: ProjectId) => void;
  /**
   * What a repeated sign-in failure needs to start its repair task. Absent, a failure is counted and no
   * repair starts. The app address is probed with `appAnswers`.
   */
  readonly signInRepair?: {
    /**
     * Whether 10db is working out the project's app now (noticing, proving or repairing): its setup session may be
     * editing the sign-in, so no second repair starts beside it.
     */
    readonly onboardingRunning?: (projectId: ProjectId) => boolean;
    /** Whether the project's Docker engine answers; null when the project's Docker switch is off. */
    readonly dockerAnswers: (project: ProjectDto) => Promise<boolean | null>;
    /** Starts the repair task inserted in the check's write, once that write has committed. */
    readonly start: (taskId: TaskId) => void;
  };
  /**
   * 10db's own dev UI: the browser origin the daemon trusts as it, and its read-only token. A shot of
   * an app at that origin is handed the token and may read the daemon, since the dev UI draws nothing
   * without it; null when the daemon trusts no dev UI.
   */
  readonly devUi: { readonly origin: string; readonly token: string } | null;
  /**
   * Keeps the project's app up for an on-demand shot (renewed before each route) and says whether it
   * answers, else why not; absent, the shot goes ahead at whatever answers.
   */
  readonly holdApp?: (
    projectId: ProjectId,
    say?: (line: string) => void,
  ) => Promise<{ readonly up: true } | { readonly up: false; readonly why: string }>;
  /**
   * Before a picture or a sign-in: brings the project's app up with its start command when nothing
   * answers at its address, and says whether it answers, else why not; absent, the picture or sign-in
   * goes ahead at whatever answers.
   */
  readonly ensureApp?: (
    projectId: ProjectId,
    signal: AbortSignal,
  ) => Promise<{ readonly up: true } | { readonly up: false; readonly why: string }>;
  /**
   * Whether anything answers at an app address, for a task's Open Preview to tell a copy app that runs
   * from one to start; absent, no copy app is known to run.
   */
  readonly appAnswers?: (appUrl: string) => Promise<boolean>;
  /** The end of a start's log, masked, for Try It to say what the start is doing; absent, it says only the step. */
  readonly logTail?: (path: string) => Promise<string>;
}

/** What a QA lane's browser is seeded with. */
export type LaneSignIn =
  | { readonly kind: 'signed-in'; readonly state: StorageState }
  | { readonly kind: 'no-dev-login' }
  | { readonly kind: 'failed'; readonly problem: string };

/** The copy app a non-pass QA lane's browser signs in to: its task, the app's address and the copy. */
export interface LaneCopySite {
  readonly taskId: TaskId;
  readonly appUrl: AppUrl;
  readonly copy: TaskCopy;
}

/** An on-demand picture was asked of, or overtaken by, a daemon that is stopping. */
export class PicturesStoppedError extends Error {
  override readonly name = 'PicturesStoppedError';
  constructor() {
    super('The daemon is stopping, so no picture is taken.');
  }
}

/**
 * What a task's after picture can still be expected to do, for the updates that show it:
 * - `none`: nothing is owed: the task already has its after, or no picture of it is expected. When it has no
 *   after, `why` says why (a sentence with no full stop), for a comment that has to say it; the updates that
 *   speak only of a recorded failure leave it unsaid;
 * - `wait`: a capture of its after is waiting or running, so its answer is not in yet;
 * - `later`: a local copy whose change has not landed, so its after is taken then;
 * - `skipped`: no picture was or will be taken, and why (a sentence with no full stop).
 * Each also names its `cause`, one per branch that chose it, for a reader that may not see the words.
 */
export type PicturesOutlook = { readonly cause: OutlookCause } & (
  | { readonly kind: 'none'; readonly why?: string }
  | { readonly kind: 'wait' | 'later' }
  | { readonly kind: 'skipped'; readonly reason: string }
);

export interface Pictures {
  /**
   * A task's first launch: asks its before, under the before rule, and waits for it (a pass page, for every
   * before of its pass) at most `BEFORE_WAIT_MS`; a copy task whose copy runs an app waits up to
   * `BEFORE_HOLD_MAX_MS` instead. A stop ends the wait and the before. Resolves at once for a task that
   * takes no pictures or has started.
   */
  awaitBefore(task: TaskDto, signal: AbortSignal): Promise<void>;
  /** Settings › App Preview's status line for a project. */
  status(projectId: ProjectId): PicturesStatusDto;
  /** What a task that names a page can still expect of its after picture; see `PicturesOutlook`. */
  outlook(taskId: TaskId): PicturesOutlook;
  /**
   * Check Sign-in: runs the project's dev login, signs the picture browser in and loads the app's
   * first routed page, only at the project's own app address. A check already under way is answered
   * again rather than started twice.
   */
  checkSignIn(projectId: ProjectId): Promise<SignInCheckDto>;
  /** Checks a project whose sign-in is failing again, as its code or its base branch changed. */
  recheckSignIn(projectId: ProjectId, fresh?: boolean): void;
  /**
   * Checks a dev login command that is not saved yet, as Check Sign-in checks the saved one. It is
   * neither the project's last sign-in nor announced, and keeps no sign-in unless it signed in.
   */
  checkDevLogin(projectId: ProjectId, command: string): Promise<SignInCheckDto>;
  /**
   * Shots of the routes as they are now, for a design check: the first viewport and theme of the
   * project's matrix, signed in as a capture is, one at a time with every other capture. Nothing is
   * kept as a task picture; a check keeps the files.
   */
  shootNow(input: ShootNowInput): Promise<ShotsNow>;
  /** Draws a mock-up's HTML in the first viewport and theme of the project's matrix, cached by what it drew. */
  drawMockup(projectId: ProjectId, html: string): Promise<MockupDrawn>;
  /**
   * Pick on Page spec §2: makes sure the project's sign-in is kept for its Preview window, running the
   * dev login when none is. The shell reads the kept cookies itself; this answers no credential.
   */
  signInForPreview(projectId: ProjectId): Promise<PreviewSignInDto>;
  /**
   * The link that signs the builder's own browser in and lands on `route`: the dev login run against the
   * app the Preview would open, its printed address with `route` as `next`. Holds a token; never logged.
   */
  browserSignIn(projectId: ProjectId, route: string): Promise<BrowserSignInDto>;
  /** Where the task's own copy app stands (Open Preview on its card); starts nothing. */
  previewOfTask(taskId: TaskId): Promise<TaskPreviewDto>;
  /**
   * The address that opens the task's own copy app in the builder's browser: its start command run when
   * the app is not running, and the copy's dev login's sign-in address when the project has one.
   */
  openTaskPreview(
    taskId: TaskId,
    answer?: AppAnswer,
    how?: AppOpenHow,
  ): Promise<TaskPreviewOpenDto>;
  /** Ends an open under way, with a start nothing else waits for; whether there was one. */
  cancelTaskPreview(taskId: TaskId): Promise<boolean>;
  /**
   * A QA lane's sign-in to the project's shared app: the kept state, cut to the app host's cookies and
   * the app's origin, or the dev login run first (the app brought up before it) when none is kept, one
   * run per project shared by every lane. `problem` is one sentence of a closed set.
   */
  laneSignIn(projectId: ProjectId, signal: AbortSignal): Promise<LaneSignIn>;
  /**
   * A non-pass QA lane's sign-in to the copy app the runtime holds for its task: the copy's saved dev
   * login run in the copy, its state cut to the copy app. Nothing is kept or recorded, each call runs it
   * afresh, and a copy no longer standing for the task is refused. `held` is the lane browser's proof that
   * the runtime's own launch serves `site.appUrl` now: it is asked before the login runs and again before
   * its state is answered, and a false answer runs nothing and answers no state. `problem` is one sentence
   * of a closed set.
   */
  laneCopySignIn(
    projectId: ProjectId,
    site: LaneCopySite,
    held: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<LaneSignIn>;
  /**
   * Rehearses a reported story at once, on the task's live page: answers when the run ends or after
   * `waitMs`, whichever is first. A run that is not done by then is carried: its result becomes a
   * note for the task's lane (`takeStoryNotes`). Answers `not_rehearsed` with why when no run can be made.
   */
  rehearse(reportId: TaskPageReportId, waitMs: number): Promise<StoryAnswer>;
  /**
   * Waits for these reports' rehearsals that are queued or running: true once each has its result or was
   * dropped, false when one is still pending after `waitMs`.
   */
  awaitRehearsals(reportIds: readonly TaskPageReportId[], waitMs: number): Promise<boolean>;
  /** Hands out, once each, the notes of the lane's carried rehearsals; empty when there are none. */
  takeStoryNotes(workstreamId: WorkstreamId): string[];
  /** The size of a kept picture's file by its hash; 0 when there is none. */
  bytesOf(sha256: string): number;
  screens(taskId: TaskId): TaskScreensDto;
  /** The task's newest design check. */
  designCheck(taskId: TaskId): TaskDesignCheckDto;
  /** A design check's mock-up PNG or the PNG of its shot at a position; NotFoundError when it has none. */
  designCheckFile(checkId: DesignCheckId, part: 'mockup' | number): Uint8Array<ArrayBuffer>;
  /** A picture's PNG; throws NotFoundError for a pruned or missing one. */
  screenFile(screenId: TaskScreenId): Uint8Array<ArrayBuffer>;
  /**
   * Drops the pass's queued captures and aborts its load in flight, waiting for that load to end (at
   * most `DROP_WAIT_MS`), so a pass copy's retire never removes the copy from under a picture.
   */
  dropPass(passId: PassId): Promise<void>;
  /** Asks again the before and the last Ready turn of each of the open pass's pages, as a new app address does. */
  askAgain(passId: PassId): void;
  /**
   * Called before a pull-request copy is torn down. A shipped batch's pictures are waited for (at most
   * `COPY_AFTER_WAIT_MS`); what is left is dropped, and until the returned release nothing starts the
   * copy's app again.
   */
  holdCopy(batchId: BatchId, signal: AbortSignal): Promise<() => void>;
  /** Drops what waits, aborts the load in flight and waits for it; nothing is asked again. */
  stop(): Promise<void>;
}

/** How long a copy's retire waits for an aborted capture to end. */
const DROP_WAIT_MS = 15_000;

/** How long a shipped pull-request copy's teardown waits for its tasks' pictures. */
const COPY_AFTER_WAIT_MS = 6 * 60_000;

/**
 * How long a pull-request copy's after refused for memory waits for room, inside the wait of its teardown and of
 * the destinations that post it.
 */
const ROOM_WAIT_MS = 3 * 60_000;

/** A task's one wait for room: waiting, its after asked again, or used up. */
const RoomState = { Waiting: 'waiting', Asked: 'asked', Spent: 'spent' } as const;

interface RoomRetry {
  /** The task's latest run when the wait began: a later run gets a wait of its own. */
  readonly run: WorkstreamId | null;
  /** The copy and its batch's runs: another one means the copy no longer serves this task's change. */
  readonly key: string;
  readonly status: TaskStatus;
  readonly stop: AbortController;
  readonly timer: Timer;
  state: (typeof RoomState)[keyof typeof RoomState];
}

/** Why a picture has nowhere to be taken, in the only words about it that are sent out. */
const SiteMiss = {
  Memory: "memory was too short to start the separate copy's own app",
  Teardown: 'the separate copy was being removed',
  NoApp: 'there is no app to shoot',
  StartFailed: "the separate copy's own app did not start",
  NotProven: APP_NOT_PROVEN_PROBLEM,
} as const;
type SiteMiss = (typeof SiteMiss)[keyof typeof SiteMiss];

/** Waits for aborted work to end, at most `DROP_WAIT_MS`. */
async function untilDropped(work: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, DROP_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Passes in these states hold back their afters and take no turn or before. A closing pass is not one:
 * its pages are shot in its own copy, which stands until the close ends.
 */
const HOLDING: readonly PassState[] = [PassState.Abandoning];

/** The recorder of a run that is not the project's: a dev login not saved yet. */
const noRecord: CommandRecorder = () => undefined;

/** Said of a dev login that failed in a folder without the change it was proven with. */
const SIGN_IN_NOT_LANDED =
  'The dev login is saved, but your folder does not have the change that makes it work yet';

/** Whether a sign-in exists where pictures are taken: the copy's own, or the project's dev login in the folder. */
function canSignIn(
  project: Pick<ProjectDto, 'devLoginCommand' | 'repoFile'>,
  copy: unknown,
): boolean {
  return copy == null ? folderCommand(project.devLoginCommand) !== null : hasCopySignIn(project);
}

/** A pass takes its befores at opening. A task's befores must come from its first run or later. */
function runStartOf(db: DbReader, taskId: TaskId): string | undefined {
  if (getTask(db, taskId).passId != null) return undefined;
  return listWorkstreams(db, { taskId })[0]?.createdAt;
}

/** The pages the current run reported, oldest first; a pass page's are its last turn's. */
export function runPageReports(db: DbReader, taskId: TaskId): readonly TaskPageReportRow[] {
  const task = getTask(db, taskId);
  const inPass = task.passId != null;
  const lastTurn = inPass ? latestPassTurn(db, task.id) : undefined;
  if (lastTurn !== undefined)
    return listTaskPageReports(db, { taskId: task.id, turnId: lastTurn.id });
  return !inPass && task.workstreamId !== null
    ? listTaskPageReports(db, { taskId: task.id, workstreamId: task.workstreamId })
    : [];
}

/** The current run's reports that carry a story, oldest first. */
const storyReports = (db: DbReader, taskId: TaskId) =>
  runPageReports(db, taskId).flatMap((row) =>
    row.story === null || row.story.length === 0 ? [] : [{ ...row, story: row.story }],
  );

/** The current run's reported stories, the newest of each route, including routes where the after never loaded. */
export function taskStories(
  db: DbReader,
  taskId: TaskId,
): ReadonlyMap<string, readonly StoryStep[]> {
  return new Map(storyReports(db, taskId).map((row) => [row.route, row.story]));
}

/** What this run can still pair, and which reported pages need a story to show anything. */
export function pictureCoverage(
  db: DbReader,
  project: ProjectDto,
  taskId: TaskId,
  workstreamId: WorkstreamId,
): { before: string[]; needsStory: string[] } {
  const routes = pageAreaRoutes(project.areas);
  const rows = listPairedScreenRows(db, taskId);
  const start = rows.length === 0 ? undefined : runStartOf(db, taskId);
  const before = new Set<string>();
  const looks = project.screens.viewports.flatMap((viewport) =>
    project.screens.themes.map((theme) => ({ viewport, theme })),
  );
  for (const row of rows) {
    if (!usableBefore(row, start)) continue;
    const look = currentLook(
      rows.find((r) => r.route === row.route),
      looks,
    );
    if (look !== undefined && sameLook(look, row)) before.add(row.route);
  }
  const reports = listTaskPageReports(db, { taskId, workstreamId });
  const needsStory = keptReportedRoutes(
    routes,
    reports.map((r) => r.route),
  ).filter(
    (route) => !before.has(route) && !reports.some((r) => r.route === route && r.story !== null),
  );
  return { before: [...before].filter((route) => routes.includes(route)), needsStory };
}

/** Builds the service and follows the bus; start-up's catch-up runs before it returns. */
export function startPictures(deps: PicturesDeps): Pictures {
  const db = deps.state.db;
  const log = deps.logger;
  let queue = CAPTURE_IDLE;
  let current: {
    readonly request: CaptureRequest;
    readonly abort: AbortController;
    done: Promise<void>;
  } | null = null;
  let watchingFetch = false;
  /** The browser was refused since the missed afters were last asked. */
  let missedWhileRefused = false;
  /** Why a task's after was not taken, for what says so (`outlook`). */
  const noAfterWhy = new Map<TaskId, string>();
  /**
   * Why a task's after ran and kept nothing, in the capture's own words (a page that never loaded, an app that
   * did not answer, a sign-in that failed), with the cause its origin chose; cleared by a kept after and by the
   * next capture. Not kept across a restart.
   */
  const afterFailedWhy = new Map<TaskId, { readonly why: string; readonly cause: OutlookCause }>();
  /** How many times a task's after was taken again because the app was not ready, and the wait for the next. */
  const notReadyTries = new Map<
    TaskId,
    { run: WorkstreamId | null; tried: number; afterId: string }
  >();
  const notReadyTimers = new Map<TaskId, Timer>();
  /** Afters refused for memory and their one wait for room; not kept across a restart. */
  const roomRetries = new Map<TaskId, RoomRetry>();
  /** When a task's after capture, or its first try when it was retried, started: its verdict judges what was shot since. */
  const afterWindow = new Map<TaskId, string>();
  /** Tasks whose skipped before has been logged, once. */
  const skippedBefores = new Set<TaskId>();
  /** Tasks whose after did not settle, or kept nothing, once: the next capture of their after is the last. */
  const afterTried = new Set<TaskId>();
  /** Tasks whose after capture just ended so and is to be asked once more, with the after it kept, if any. */
  const afterRetries = new Map<TaskId, string | null>();
  /**
   * Tasks whose verdict is being kept with its composites, drawn by the browser after the capture ended (so
   * a waiting before takes the browser first): the verdict is not stored until they are, and every destination waits.
   */
  const composing = new Map<TaskId, Promise<void>>();
  // Declared before start-up's catch-up, which composes and announces synchronously.
  /** Pull-request copies held for teardown, by batch, with how many retirements hold each. */
  const heldCopies = new Map<BatchId, number>();
  /** Teardowns waiting on a copy's pictures, woken to look again when anything they wait on moves. */
  const copyWaiters = new Set<() => void>();
  function wakeCopyWaiters(): void {
    for (const wake of copyWaiters) wake();
    copyWaiters.clear();
  }
  /** Mock-ups drawn since start, by what was drawn (HTML, viewport, theme): the PNG's hash. */
  const drawnMockups = new Map<string, string>();
  /** On-demand draws and shots under way, aborted by `stop`. */
  const nowRuns = new Set<AbortController>();
  let stopping = false;
  /** QA lanes' dev logins under way, by project: every lane waiting on the project joins the one run. */
  const laneRuns = new Map<
    ProjectId,
    { readonly abort: AbortController; readonly done: Promise<StorageState | null> }
  >();
  /** Non-pass QA lanes' copy sign-ins under way, each with the command it runs, aborted when that changes. */
  const copyLaneRuns = new Set<{
    readonly abort: AbortController;
    readonly projectId: ProjectId;
    readonly command: string;
  }>();

  /** Results that are another login's kept state, not a login this run made. */
  const reusedResults = new WeakSet<SignInResult>();
  /** Failures in a checkout without the change the login was proven with, which say nothing of the login. */
  const unlandedResults = new WeakSet<SignInResult>();
  /** The shared app's dev logins under way or waiting, by project: each waits for the one before. */
  const sharedSignIns = new Map<ProjectId, Promise<unknown>>();

  /** A task's first launch waiting on its before. */
  const beforeWaiters = new Map<TaskId, (() => void)[]>();
  const signIns = new Map<ProjectId, { problem: string | null; at: string }>();

  /**
   * The health line's sentence when the sign-in is what fails, else null. Other steps' sentences echo the
   * repository's file and the setup action's words, which lanes never read; the problem is cut to the closed set.
   */
  function signInHealthSentence(projectId: ProjectId): string | null {
    const health = deps.appPreviewHealth(projectId);
    if (health.state !== AppPreviewHealthState.Failing || health.step !== AppPreviewStep.SignIn)
      return null;
    const problem = health.sentence.slice(SIGN_IN_FAILS_PREFIX.length).replace(/\.$/, '');
    return `${SIGN_IN_FAILS_PREFIX}${laneSignInProblem(problem)}.`;
  }
  /**
   * Why a picture went without a sign-in, for Slack and Linear: the failure as one sentence of the closed set
   * lanes read, never the command's output, and where that output is when the command itself failed. A failing
   * sign-in is said as the health line says it, its problem cut to the same closed set.
   */
  function notSignedIn(projectId: ProjectId, again: boolean, site?: PictureSite): string {
    if (site?.held !== undefined) return 'the separate copy could not sign the browser in';
    const said = again
      ? 'the browser could not be signed in again'
      : 'the browser could not be signed in';
    const healthy = signInHealthSentence(projectId);
    if (healthy !== null) return `${said}: ${healthy.charAt(0).toLowerCase()}${healthy.slice(1)}`;
    const problem = signIns.get(projectId)?.problem ?? null;
    if (problem === null) return said;
    const sentence = laneSignInProblem(problem);
    const where = sentence.startsWith('The dev login command')
      ? ", and what it printed is on 10db's Inbox card"
      : '';
    return `${said}: ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}${where}`;
  }
  /** A task's routes that landed elsewhere even after a fresh sign-in: no sign-in again for them. */
  const redirectingRoutes = new Set<string>();
  const appUrls = new Map<ProjectId, AppUrl | null>();
  const devLogins = new Map<ProjectId, string | null>();
  const copyApps = new Map<ProjectId, string | null>();
  const passStates = new Map<PassId, PassState>();
  /** The last verdict each pass's app check was seen with: when it was made, and whether it was blocked. */
  const passVerdicts = new Map<PassId, { readonly at: string; readonly blocked: boolean }>();
  /** A rehearsal's waiter by its request: answered or noted exactly once. */
  interface StoryWaiter {
    readonly route: string;
    readonly workstreamId: WorkstreamId;
    readonly answer: (answer: StoryAnswer) => void;
    /** The tool call's wait ran out: the result is a note for the lane instead of an answer. */
    carried: boolean;
    timer: NodeJS.Timeout | undefined;
    /** Resolved when the waiter is settled. */
    readonly ended: PromiseWithResolvers<undefined>;
  }
  const storyWaiters = new Map<CaptureRequest, StoryWaiter>();
  /** One story of a verdict route, to replay in the route's look. */
  interface ReplayRoute {
    readonly route: string;
    readonly viewport: ScreenViewport;
    readonly theme: ScreenTheme;
    readonly steps: readonly StoryStep[];
  }
  /** What a replay of one route came to: its steps' result and, when it played whole, its GIF. */
  interface ReplayedRoute {
    readonly route: string;
    readonly viewport: ScreenViewport;
    readonly theme: ScreenTheme;
    readonly steps: RouteSteps;
    readonly gif: {
      readonly bytes: Uint8Array;
      readonly width: number;
      readonly height: number;
    } | null;
    readonly caption: string | null;
  }
  type ReplayEnd =
    | { readonly kind: 'played'; readonly routes: readonly ReplayedRoute[] }
    /** The whole replay did not run: every route falls back to its composite and this failure. */
    | { readonly kind: 'failed'; readonly why: StoryFailure }
    /** A newer after's replay took its place: this compose keeps nothing. */
    | { readonly kind: 'superseded' };
  /** A replay's waiter by its request, ended exactly once. */
  const replayWaiters = new Map<
    CaptureRequest,
    { readonly routes: readonly ReplayRoute[]; readonly end: (end: ReplayEnd) => void }
  >();
  const storyNotes = new Map<WorkstreamId, string[]>();
  /** Starts once the service is built; the checks of the dev login that run by themselves. */
  let schedule: SignInSchedule | null = null;

  function apply(event: CaptureEvent): void {
    const s = captureStep(queue, event);
    if (event.kind === 'shutdown' || (event.kind === 'browser' && event.state === 'refused'))
      for (const r of [...queue.waiting, ...queue.deferred])
        if (r.kind === ScreenKind.After)
          log.warn(
            { taskId: r.taskId, browser: event.kind === 'browser' ? event.state : 'stopping' },
            'an after picture was dropped: the browser is not available or the daemon is stopping',
          );
    queue = s.queue;
    for (const r of s.dropped) settleDropped(r, droppedWhy(event, r), droppedKey(event, r));
    if (s.abort) current?.abort.abort();
    releaseBeforeWaiters();
    wakeCopyWaiters();
  }

  const notRehearsed = (route: string, why: string): StoryAnswer => ({
    route,
    status: StoryStatus.NotRehearsed,
    steps: [],
    why,
  });

  /** The failure key an event gives a story request it removed. */
  function droppedKey(event: CaptureEvent, request: CaptureRequest): StoryFailure {
    if (event.kind === 'ask' && !queue.closed && queue.browser !== 'refused')
      return event.request === request ? StoryFailure.Stopped : StoryFailure.Superseded;
    return (event.kind === 'ask' && queue.browser === 'refused') ||
      (event.kind === 'browser' && event.state === 'refused')
      ? StoryFailure.BrowserOff
      : StoryFailure.Stopped;
  }

  /** Why an event removed a story request, as a fixed sentence. */
  function droppedWhy(event: CaptureEvent, request: CaptureRequest): string {
    switch (event.kind) {
      case 'ask':
        if (queue.closed) return 'the daemon is stopping';
        if (queue.browser === 'refused') return 'the browser is not available';
        return event.request === request
          ? 'the page is being abandoned'
          : STORY_FAILURE_TEXT[StoryFailure.Superseded];
      case 'turn_started':
        return 'the turn ended';
      case 'lane_idle':
        return 'the turn ended';
      case 'signing_off':
        return 'the page was signed off';
      case 'taken_out':
        return 'the task left the page';
      case 'before_stopped':
        return 'the launch was stopped';
      case 'copy_dropped':
        return "the task's copy is being removed";
      case 'app_changed':
        return "the app's address changed";
      case 'pass_holding':
      case 'pass_dropped':
        return 'the page is being abandoned';
      case 'browser':
        return 'the browser is not available';
      case 'shutdown':
        return 'the daemon is stopping';
      case 'pass_released':
      case 'start':
      case 'done':
        return STORY_FAILURE_TEXT[StoryFailure.Stopped];
    }
  }

  /** Ends a waiter once: its answer to the waiting call, or, once carried, a note for the lane. */
  function settleStory(
    request: CaptureRequest,
    answer: StoryAnswer,
    note: (route: string) => string,
  ): void {
    const waiter = storyWaiters.get(request);
    if (waiter === undefined) return;
    clearTimeout(waiter.timer);
    storyWaiters.delete(request);
    waiter.ended.resolve(undefined);
    if (!waiter.carried) {
      waiter.answer(answer);
      return;
    }
    const lines = storyNotes.get(waiter.workstreamId) ?? [];
    lines.push(note(waiter.route));
    storyNotes.set(waiter.workstreamId, lines);
  }

  /** A story request the queue removed: its waiter is told it was not rehearsed (a replay has none yet). */
  function settleDropped(request: CaptureRequest, why: string, key: StoryFailure): void {
    const replay = replayWaiters.get(request);
    if (replay !== undefined) {
      replayWaiters.delete(request);
      // A replay the closing queue refused keeps nothing: start-up's catch-up asks it again.
      replay.end(
        key === StoryFailure.Superseded || queue.closed
          ? { kind: 'superseded' }
          : { kind: 'failed', why: key },
      );
      return;
    }
    const waiter = storyWaiters.get(request);
    if (waiter === undefined) return;
    settleStory(request, notRehearsed(waiter.route, why), (route) => notRehearsedNote(route));
  }

  const notRehearsedNote = (route: string): string =>
    `The story for ${route} was not rehearsed; it is replayed when the task is done.`;

  function noteOf(route: string, rehearsal: StoryRehearsal): string {
    if (rehearsal.outcome === RehearsalOutcome.Passed)
      return `The story for ${route}: passed (${String(rehearsal.steps.length)} steps).`;
    const failed = rehearsal.steps.find((r) => !r.ok);
    if (rehearsal.outcome === RehearsalOutcome.Failed && failed !== undefined)
      return `The story for ${route}: step ${String(failed.step)} failed${
        failed.why === null ? '' : `: ${STORY_FAILURE_TEXT[failed.why]}`
      }.`;
    return notRehearsedNote(route);
  }

  /** Runs a rehearsal on the task's live page and keeps its result with the story it ran. */
  async function playRehearsal(request: CaptureRequest, signal: AbortSignal): Promise<void> {
    // Read as a call: an await may abort it between two reads.
    const aborted = (): boolean => signal.aborted;
    const { reportId } = request;
    if (reportId === undefined || !storyWaiters.has(request)) return;
    const fail = (why: string): void => {
      settleStory(request, notRehearsed(storyWaiters.get(request)?.route ?? '', why), (route) =>
        notRehearsedNote(route),
      );
    };
    const row = getTaskPageReport(db, reportId);
    const savedProject = getProject(db, request.projectId);
    const project =
      request.passId === null ? savedProject : passAppProject(db, request.passId, savedProject);
    const task = getTask(db, request.taskId);
    if (row.story === null || row.storyAt === null) {
      fail('the story was taken away');
      return;
    }
    const port = await awaitPort(signal);
    if (port === null || aborted()) return;
    if (request.passId === null && shootableAddress(project.id, port) === null) {
      fail("the project has no app address, or it names 10db's own port");
      return;
    }
    const opened = await openSite(ScreenKind.After, task, request.passId, project, port, signal);
    if (!opened.ok) {
      if (opened.why !== null) fail(opened.why);
      return;
    }
    const { site } = opened;
    let { storageState } = opened;
    const { viewport, theme } = firstOfMatrix(project);
    const play = (state: StorageState | null): Promise<StoryPlay> =>
      siteStands(site, project.id, port, task.id, request.passId)
        ? deps.camera.playStory({
            ...(site.held === undefined ? {} : { held: site.held }),
            appUrl: site.appUrl,
            route: row.route,
            steps: row.story ?? [],
            areaRoutes: pageAreaRoutes(project.areas),
            viewport,
            theme,
            storageState: state,
            devUi: devUiFor(site.appUrl, port),
            fixedTime: deps.clock.now(),
            frames: false,
            readySelector: project.readySelector,
            flagged: (text) => scanOutbound(text).length > 0,
            signal,
          })
        : Promise.reject(new Error("The app address changed or names 10db's own port"));
    let played = await play(storageState);
    if (played.elsewhere && canSignIn(project, site.copy)) {
      if (!siteStands(site, project.id, port, task.id, request.passId)) {
        fail("the app's address changed");
        return;
      }
      storageState = await runSignIn(project, signal, site);
      if (aborted()) return;
      if (storageState === null) {
        fail(notSignedIn(project.id, true, site));
        return;
      }
      played = await play(storageState);
    }
    if (aborted()) return;
    if (site.held !== undefined && !(await site.held())) {
      fail(APP_NOT_HELD_PROBLEM);
      return;
    }
    const outcome = played.cameraFailed
      ? RehearsalOutcome.NotRehearsed
      : played.ok
        ? RehearsalOutcome.Passed
        : RehearsalOutcome.Failed;
    const rehearsal: StoryRehearsal = {
      storyAt: row.storyAt,
      outcome,
      steps: [...played.steps],
      why:
        played.why !== null
          ? STORY_FAILURE_TEXT[played.why]
          : played.cameraFailed
            ? STORY_FAILURE_TEXT[StoryFailure.BrowserOff]
            : null,
      at: deps.state.now(),
    };
    const kept = deps.state.write((ctx) => keepStoryRehearsal(ctx, { reportId, rehearsal }));
    if (!kept) {
      fail(STORY_FAILURE_TEXT[StoryFailure.Superseded]);
      return;
    }
    settleStory(
      request,
      { route: row.route, status: outcome, steps: rehearsal.steps, why: rehearsal.why },
      (route) => noteOf(route, rehearsal),
    );
  }

  /** Plays every story of a replay's waiter on the finished page, one GIF each. */
  async function playReplay(request: CaptureRequest, signal: AbortSignal): Promise<void> {
    // Read as a call: an await may abort it between two reads.
    const aborted = (): boolean => signal.aborted;
    const waiter = replayWaiters.get(request);
    if (waiter === undefined) return;
    const end = (result: ReplayEnd): void => {
      // Only a waiter still waiting: a drop or a stop may have ended it.
      if (replayWaiters.delete(request)) waiter.end(result);
    };
    const savedProject = getProject(db, request.projectId);
    const project =
      request.passId === null ? savedProject : passAppProject(db, request.passId, savedProject);
    const task = getTask(db, request.taskId);
    const port = await awaitPort(signal);
    if (port === null || aborted()) return;
    const opened = await openSite(ScreenKind.After, task, request.passId, project, port, signal);
    if (!opened.ok) {
      if (opened.why !== null) end({ kind: 'failed', why: StoryFailure.NotLoaded });
      return;
    }
    const { site } = opened;
    let { storageState } = opened;
    let signedInAgain = false;
    const fixedTime = pageTimeFor(ScreenKind.After, task.id);
    const played: ReplayedRoute[] = [];
    /** Plays one story; one that starts on the sign-in page signs the browser in again, once for the replay. */
    const playOnce = async (story: ReplayRoute): Promise<ReplayedRoute> => {
      const play = (state: StorageState | null): Promise<StoryPlay> =>
        siteStands(site, project.id, port, task.id, request.passId)
          ? deps.camera.playStory({
              ...(site.held === undefined ? {} : { held: site.held }),
              appUrl: site.appUrl,
              route: story.route,
              steps: story.steps,
              areaRoutes: pageAreaRoutes(project.areas),
              viewport: story.viewport,
              theme: story.theme,
              storageState: state,
              devUi: devUiFor(site.appUrl, port),
              fixedTime,
              frames: true,
              readySelector: project.readySelector,
              flagged: (text) => scanOutbound(text).length > 0,
              signal,
            })
          : Promise.reject(new Error("The app address changed or names 10db's own port"));
      let result = await play(storageState);
      if (result.elsewhere && canSignIn(project, site.copy) && !signedInAgain) {
        signedInAgain = true;
        const signedIn = await runSignIn(project, signal, site);
        signal.throwIfAborted();
        if (signedIn === null) return notReplayed(story, null, StoryFailure.NotLoaded);
        storageState = signedIn;
        result = await play(storageState);
      }
      signal.throwIfAborted();
      if (site.held !== undefined && !(await site.held()))
        return notReplayed(story, null, StoryFailure.NotLoaded);
      return replayedRoute(story, result);
    };
    // Each story ends on its own: one that fails takes nothing from those already played.
    for (const story of waiter.routes) {
      const startedAt = deps.clock.now().getTime();
      let route = notReplayed(story, null, StoryFailure.NotLoaded);
      let tries = 0;
      while (tries < REPLAY_TRIES && route.gif === null && !replayIsFinal(route)) {
        tries += 1;
        try {
          route = await playOnce(story);
        } catch (error) {
          signal.throwIfAborted();
          log.warn({ route: story.route, err: errorText(error) }, 'a story could not be replayed');
          route = notReplayed(story, null, StoryFailure.BrowserOff);
        }
      }
      log.info(
        {
          taskId: task.id,
          route: story.route,
          steps: story.steps.length,
          tries,
          ok: route.steps.shown,
          bytes: route.gif?.bytes.length ?? 0,
          ms: deps.clock.now().getTime() - startedAt,
          ...(route.steps.why === null ? {} : { why: route.steps.why }),
        },
        'replayed a story',
      );
      played.push(route);
    }
    end({ kind: 'played', routes: played });
  }

  /** A replay that a second try can't change: what the scan stopped, or a GIF over its size. */
  const replayIsFinal = ({ steps }: ReplayedRoute): boolean =>
    steps.why === StoryFailure.Flagged || steps.why === StoryFailure.TooBig;

  const notReplayed = (
    { route, viewport, theme }: ReplayRoute,
    failedStep: number | null,
    why: StoryFailure,
  ): ReplayedRoute => ({
    route,
    viewport,
    theme,
    steps: { shown: false, failedStep, why },
    gif: null,
    caption: null,
  });

  /** What one route's play came to: its GIF when it played whole and fits, else the step or failure that stopped it. */
  function replayedRoute(story: ReplayRoute, result: StoryPlay): ReplayedRoute {
    const stopped = (failedStep: number | null, why: StoryFailure): ReplayedRoute =>
      notReplayed(story, failedStep, why);
    if (result.cameraFailed) return stopped(null, StoryFailure.BrowserOff);
    if (!result.ok) {
      const failed = result.steps.find((r) => !r.ok);
      return stopped(failed?.step ?? null, failed?.why ?? result.why ?? StoryFailure.NotLoaded);
    }
    try {
      const frames = result.frames.map((f) => decodePicture(f.png));
      const bytes = stepGif(frames);
      if (bytes.length > GIF_MAX_BYTES) return stopped(null, StoryFailure.TooBig);
      // Record the logical screen size the encoder actually wrote, including fractional crop rounding.
      const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = header.getUint16(6, true);
      const height = header.getUint16(8, true);
      return {
        route: story.route,
        viewport: story.viewport,
        theme: story.theme,
        steps: { shown: true, failedStep: null, why: null },
        gif: { bytes, width, height },
        caption: story.steps[0]?.caption ?? null,
      };
    } catch (error) {
      log.warn({ route: story.route, err: errorText(error) }, 'a story replay could not be drawn');
      return stopped(null, StoryFailure.NotDrawn);
    }
  }

  /**
   * What an earlier replay of the same story on the same code showed, for a replay that failed: its GIF still
   * stands. One of other code does not, since that page may no longer play the story, and a story the outbound
   * scan stopped is never stood in for.
   */
  function earlierReplay(
    taskId: TaskId,
    afterId: TaskScreenId,
    failed: ReplayedRoute,
  ): ReplayedRoute | null {
    const reportedAt = storyReports(db, taskId).findLast((r) => r.route === failed.route)?.storyAt;
    const { keptSha } = getTaskScreenRow(db, afterId);
    if (failed.steps.why === StoryFailure.Flagged || reportedAt == null || keptSha === null)
      return null;
    const kept = listPictureComposites(db, taskId).find(
      (c) =>
        c.format === PictureFormat.Gif &&
        getTaskScreenRow(db, c.afterId).keptSha === keptSha &&
        c.createdAt >= reportedAt &&
        c.route === failed.route &&
        c.viewport.width === failed.viewport.width &&
        c.viewport.height === failed.viewport.height &&
        c.theme === failed.theme,
    );
    if (kept === undefined) return null;
    try {
      const bytes = readFileSync(kept.storedPath);
      return {
        ...failed,
        steps: { shown: true, failedStep: null, why: null },
        gif: { bytes, width: kept.width, height: kept.height },
        caption: kept.caption,
      };
    } catch {
      return null;
    }
  }

  /**
   * The task's stories to replay: the newest story of each route its verdict names, in that route's
   * first look. A story route with no verdict route has no after to key a GIF on; it is only named.
   */
  function storiesOf(taskId: TaskId, verdicts: TaskVerdicts): ReplayRoute[] {
    const replay: ReplayRoute[] = [];
    for (const [route, steps] of taskStories(db, taskId)) {
      const look = verdicts.routes.find((r) => r.route === route);
      if (look === undefined) {
        log.info(
          { taskId, route, why: StoryFailure.NoAfter },
          'a story was not replayed: no after',
        );
      } else replay.push({ route, viewport: look.viewport, theme: look.theme, steps });
    }
    return replay;
  }

  /**
   * Asks one replay of the task's stories and waits for it. A stop ends the wait at once; a replay the
   * queue gave way or dropped ends with the failure key of why. `null` when nothing is to be kept: a stop,
   * or a newer after's replay took this one's place.
   */
  async function replayStories(
    task: TaskDto,
    routes: readonly ReplayRoute[],
    signal: AbortSignal,
  ): Promise<ReplayEnd | null> {
    const request: CaptureRequest = {
      kind: StoryRun.Replay,
      projectId: task.projectId,
      passId: passOfTask(db, task.id),
      taskId: task.id,
      turnId: null,
    };
    const end = await new Promise<ReplayEnd | null>((resolve) => {
      const onAbort = (): void => {
        replayWaiters.delete(request);
        resolve(null);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      replayWaiters.set(request, {
        routes,
        end: (result) => {
          signal.removeEventListener('abort', onAbort);
          resolve(result);
        },
      });
      if (signal.aborted) onAbort();
      else ask(request);
    });
    return end === null || end.kind === 'superseded' ? null : end;
  }

  async function rehearse(reportId: TaskPageReportId, waitMs: number): Promise<StoryAnswer> {
    retryRefusedFetch(false);
    syncBrowser();
    const row = getTaskPageReport(db, reportId);
    const task = getTask(db, row.taskId);
    const project = getProject(db, task.projectId);
    const no = (why: string): StoryAnswer => notRehearsed(row.route, why);
    const passId = passOfTask(db, task.id);
    if (atPictureSite(project, passId).appUrl === null) return no('the project has no app address');
    if (queue.browser === 'refused' || queue.closed) return no('the browser is not available');
    if (inLocalCopy(task))
      return no('the task works in a local copy; the story is replayed when the copy ships');
    if (row.story === null || row.story.length === 0) return no('the report has no story');
    const request: CaptureRequest = {
      kind: StoryRun.Rehearsal,
      projectId: project.id,
      passId,
      taskId: task.id,
      turnId: row.turnId,
      reportId,
    };
    return new Promise<StoryAnswer>((resolve) => {
      const waiter: StoryWaiter = {
        route: row.route,
        workstreamId: row.workstreamId,
        answer: resolve,
        carried: false,
        timer: undefined,
        ended: Promise.withResolvers<undefined>(),
      };
      waiter.timer = setTimeout(() => {
        waiter.carried = true;
        resolve({
          route: row.route,
          status: queue.loading === request ? StoryStatus.Rehearsing : StoryStatus.Queued,
          steps: [],
          why: null,
        });
      }, waitMs);
      storyWaiters.set(request, waiter);
      ask(request);
    });
  }

  async function awaitRehearsals(
    reportIds: readonly TaskPageReportId[],
    waitMs: number,
  ): Promise<boolean> {
    const pending = [...storyWaiters].flatMap(([request, waiter]) =>
      request.reportId !== undefined && reportIds.includes(request.reportId)
        ? [waiter.ended.promise]
        : [],
    );
    if (pending.length === 0) return true;
    const late = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => {
      late.resolve(false);
    }, waitMs);
    const ended = await Promise.race([Promise.all(pending).then(() => true), late.promise]);
    clearTimeout(timer);
    return ended;
  }

  /** A waiting launch goes on once no before of its task waits or loads. */
  function releaseBeforeWaiters(): void {
    for (const [taskId, waiters] of beforeWaiters) {
      if (beforeAwaited(taskId)) continue;
      beforeWaiters.delete(taskId);
      for (const release of waiters) release();
    }
  }

  const isBeforeOf = (taskId: TaskId) => (r: CaptureRequest | null) =>
    r !== null && r.kind === ScreenKind.Before && r.taskId === taskId;
  const beforePending = (taskId: TaskId): boolean =>
    queue.waiting.some(isBeforeOf(taskId)) || isBeforeOf(taskId)(queue.loading);
  /**
   * Whether the task's first launch still waits: its own before waits or loads, or, for a pass page, any
   * before of its pass does, since a page's first session may write what a later page's before would show.
   */
  function beforeAwaited(taskId: TaskId): boolean {
    const passId = getTask(db, taskId).passId ?? null;
    if (passId === null) return beforePending(taskId);
    const ofPass = (r: CaptureRequest | null): boolean =>
      r !== null && r.kind === ScreenKind.Before && r.passId === passId;
    return queue.waiting.some(ofPass) || ofPass(queue.loading);
  }

  /** Follows the browser's readiness: a fetch holds befores and afters back and drops turn pictures. */
  function syncBrowser(): void {
    const status = deps.camera.status();
    if (status.state !== queue.browser) apply({ kind: 'browser', state: status.state });
    if (status.state === BrowserState.Refused) missedWhileRefused = true;
    // A refusal dropped the afters asked meanwhile: once a later fetch works, they are asked again.
    if (status.state === BrowserState.Ready && missedWhileRefused) {
      missedWhileRefused = false;
      askMissedAfters();
    }
    if (status.state === BrowserState.Fetching && !watchingFetch) {
      watchingFetch = true;
      void status.ready.then(() => {
        watchingFetch = false;
        syncBrowser();
        pump();
      });
    }
  }

  /** When the browser's fetch was last asked for, by the clock. */
  let preparedAt: number | null = null;

  function prepareBrowser(): void {
    preparedAt = deps.clock.now().getTime();
    deps.prepareBrowser();
  }

  /** A refused fetch is tried again once it has rested, or at once when a pass opens. */
  function retryRefusedFetch(now: boolean): void {
    if (deps.camera.status().state !== BrowserState.Refused) return;
    const rested = preparedAt === null || deps.clock.now().getTime() - preparedAt >= FETCH_RETRY_MS;
    if (now || rested) prepareBrowser();
  }

  function ask(request: CaptureRequest): void {
    retryRefusedFetch(false);
    syncBrowser();
    apply({ kind: 'ask', request });
    const asked = (r: CaptureRequest | null): boolean =>
      r !== null && r.kind === request.kind && r.taskId === request.taskId;
    if (
      request.kind === ScreenKind.After &&
      !queue.waiting.some(asked) &&
      !queue.deferred.some(asked) &&
      !asked(queue.loading)
    )
      log.warn(
        { taskId: request.taskId, browser: queue.browser, closed: queue.closed },
        'an after picture was not queued: the browser is not available or the daemon is stopping',
      );
    pump();
  }

  const isScreenRequest = (
    r: CaptureRequest,
  ): r is CaptureRequest & { readonly kind: ScreenKind } =>
    r.kind !== StoryRun.Rehearsal && r.kind !== StoryRun.Replay;

  function pump(): void {
    if (current !== null) return;
    const s = captureStep(queue, { kind: 'start' });
    queue = s.queue;
    if (s.started === null) return;
    const request = s.started;
    const abort = new AbortController();
    const run = { request, abort, done: Promise.resolve() };
    current = run;
    let kept = 0;
    run.done = (
      isScreenRequest(request)
        ? capture(request, abort.signal)
        : (request.kind === StoryRun.Replay
            ? playReplay(request, abort.signal)
            : playRehearsal(request, abort.signal)
          ).then(() => 0)
    )
      .then((n) => {
        kept = n;
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted)
          log.warn(
            { taskId: request.taskId, kind: request.kind, err: errorText(error) },
            'could not take a picture',
          );
      })
      .finally(() => {
        releaseHolds(abort.signal);
        log.info(
          { taskId: request.taskId, kind: request.kind, kept, aborted: abort.signal.aborted },
          'a capture ended',
        );
        current = null;
        // A story run that ended without its own answer (it threw, or stopped early) still ends its waiter,
        // so a verdict never waits on a run that is gone: a replay falls back to every route's composite, a
        // rehearsal says it was not rehearsed.
        if (!abort.signal.aborted)
          settleDropped(request, 'the rehearsal could not run', StoryFailure.BrowserOff);
        apply({ kind: 'done' });
        let askedAgain = false;
        if (request.kind === ScreenKind.After) {
          const retryAfterId = afterRetries.get(request.taskId);
          afterRetries.delete(request.taskId);
          if (retryAfterId !== undefined && !abort.signal.aborted) {
            // Its page never settled or loaded: one more try at the back of the queue, and the post waits for it.
            ask({
              kind: ScreenKind.After,
              ...(retryAfterId === null ? {} : { retryAfterId }),
              ...(request.afterRun === undefined ? {} : { afterRun: request.afterRun }),
              projectId: request.projectId,
              passId: request.passId,
              taskId: request.taskId,
              turnId: retryAfterId === null ? request.turnId : null,
            });
            // Declined when the browser was refused meanwhile: this try is then the last one.
            askedAgain = afterQueued(request.taskId);
          }
          const retrying = !abort.signal.aborted && (askedAgain || awaitingRoom(request.taskId));
          if (!retrying) afterTried.delete(request.taskId);
          // However a capture ended (kept, kept nothing, threw, was stopped), a task left owing its
          // verdict with no capture of its after still to come is judged now: its wait always ends.
          if (!retrying) {
            if (
              verdictPending(request.taskId) &&
              !afterQueued(request.taskId) &&
              !composing.has(request.taskId)
            ) {
              finalVerdict(request.taskId);
              // A stopped capture announces nothing below, and a verdict being composed announces itself.
              if (
                abort.signal.aborted &&
                !stopping &&
                request.passId === null &&
                !composing.has(request.taskId)
              )
                announceAfter(request.taskId);
            }
            afterWindow.delete(request.taskId);
          }
        }
        if (
          request.kind === ScreenKind.After &&
          request.passId === null &&
          !abort.signal.aborted &&
          !askedAgain
        ) {
          // Announced once its composites are kept with the verdict: the next capture starts first.
          void (composing.get(request.taskId) ?? Promise.resolve()).then(() => {
            announceAfter(request.taskId);
          });
        }
        pump();
      });
  }

  function announceAfter(taskId: TaskId): void {
    try {
      deps.onAfterCapture?.(taskId);
    } catch (error) {
      log.warn({ taskId, err: errorText(error) }, 'after capture not announced');
    }
  }

  /** The daemon's API port once it listens; null before. */
  let listenPort: number | null = null;
  void deps.daemonPort.then((port) => {
    listenPort = port;
  });
  const copyPreview = createCopyPreview({
    db,
    now: () => deps.clock.now().getTime(),
    runtime: deps.appRuntime,
    ...(deps.logTail === undefined ? {} : { logTail: deps.logTail }),
    held: heldForTeardown,
    ...(deps.appAnswers === undefined ? {} : { answers: deps.appAnswers }),
  });

  function heldForTeardown(taskId: TaskId): boolean {
    const batchId = latestWorkstreamOf(db, taskId)?.batchId ?? null;
    return batchId !== null && heldCopies.has(batchId);
  }

  /** An app address on the daemon's own port: a page there would reach 10db's API, so none is shot. */
  const onDaemon = (appUrl: AppUrl, port: number): boolean => isDaemonAddress(appUrl, port);

  /** The project's app address as it stands, unless it names the daemon's own port. */
  function shootableAddress(projectId: ProjectId, port: number): AppUrl | null {
    const { appUrl } = getProject(db, projectId);
    return appUrl === null || onDaemon(appUrl, port) ? null : appUrl;
  }

  /** The daemon's address and token for a shot of 10db's own dev UI; null for every other app. */
  function devUiFor(appUrl: AppUrl, port: number): { url: string; token: string } | null {
    const origin = URL.parse(appUrl)?.origin;
    return deps.devUi !== null &&
      origin !== undefined &&
      devUiOrigins(db, deps.devUi.origin).has(origin)
      ? { url: `http://127.0.0.1:${String(port)}`, token: deps.devUi.token }
      : null;
  }

  /** What the task's sessions did up to `until`, as the before rule reads it. */
  const activityOf = (taskId: TaskId, until: string, inBatch?: BatchId): TaskActivity => ({
    calls: listTaskToolCalls(db, taskId, until, inBatch),
    unreportedStarts: listTaskSessionStarts(db, taskId, UNREPORTING_PROVIDERS, inBatch),
  });

  const inLocalCopy = (task: TaskDto): boolean => taskInLocalCopy(db, task.id);
  const inPicturedCopy = (task: TaskDto): boolean => taskInPicturedCopy(db, task.id);

  /** A finished batch's pull-request copy is being retired: starting its app would race the teardown. */
  function copyRetiring(taskId: TaskId): boolean {
    const batchId = latestWorkstreamOf(db, taskId)?.batchId ?? null;
    return (
      batchId !== null &&
      taskInPrCopy(db, taskId) &&
      !UNFINISHED_BATCH_STATES.includes(getBatch(db, batchId).state)
    );
  }

  /** Asks the afters of the last hour that have none: tasks done outside a pass, and shipped local copies'. */
  function askMissedAfters(): void {
    const since = deps.clock.now().getTime() - MISSED_AFTER_MS;
    for (const project of listProjects(db)) {
      if (project.appUrl === null) continue;
      for (const task of listTasks(db, project.id))
        if (
          task.status === TaskStatus.Done &&
          task.passId == null &&
          (!inLocalCopy(task) || copyStartCommand(project) !== null) &&
          Date.parse(task.updatedAt) >= since &&
          !copyRetiring(task.id) &&
          afterOwed(task.id)
        )
          askAfter(task, null);
    }
    for (const batch of listBatches(db, { states: [BatchState.Shipped] }))
      if (Date.parse(batch.updatedAt) >= since && isLocalCopy(db, batch.id))
        askCopyAfters(batch.id);
    // What was not asked again and still owes its verdict (a restart lost its retry) is judged as it is.
    for (const project of listProjects(db))
      for (const task of listTasks(db, project.id))
        if (verdictPending(task.id) && !afterQueued(task.id) && !composing.has(task.id))
          finalVerdict(task.id);
  }

  /** Asks an after for each task a shipped local copy finished that has none. */
  function askCopyAfters(batchId: BatchId): void {
    for (const run of listWorkstreams(db, { batchId })) {
      if (run.state !== WorkstreamState.Done) continue;
      const task = getTask(db, run.taskId);
      if (afterOwed(task.id)) askAfter(task, null);
    }
  }

  /** What the before rule reads of the task: its own starts, its pass's, and the judge's answer. */
  function beforeFactsOf(task: TaskDto, passId: PassId | null): BeforeFacts {
    const project = getProject(db, task.projectId);
    const inPass = passId !== null;
    const inCopy = !inPass && inPicturedCopy(task);
    const passTasks = inPass ? listPassTasks(db, passId) : [];
    // Only what happened in this pass's own runs: a page added from Your folder or an earlier pass may
    // have turns and writes of its own that the pass's copy never saw.
    const batchId = inPass ? passBatchOf(passId) : undefined;
    const starts = passTasks.map((t) => taskStartFacts(db, t.id, batchId));
    return {
      inPass,
      inCopy,
      ...taskStartFacts(db, task.id),
      passTurns: starts.reduce((sum, f) => sum + f.turns, 0),
      passKeptWork: starts.some((f) => f.keptWorkSha !== null),
      need: inPass ? null : deps.picturesNeed(task.id),
      copyRunsApp: copyStartCommand(project) !== null,
      ruleSaysPictures: takesPictures(project, task, [], inCopy),
    };
  }

  const passBatchOf = (passId: PassId): BatchId | undefined =>
    findPass(db, passId)?.batchId ?? undefined;

  /** Why the before rule refuses the task's before, for the log; null when the task is not one that takes one. */
  function beforeRefusal(facts: BeforeFacts): string | null {
    if (facts.need === PicturesNeed.None) return PICTURES_NEED_SENTENCE[PicturesNeed.None];
    if (facts.inPass) return 'another open page has started its work';
    return facts.ruleSaysPictures || facts.inCopy ? 'the task has started its work' : null;
  }

  /** Whether the task, or any task in its pass, may have written by `until`. */
  function wroteBy(task: TaskDto, passId: PassId | null, until: string): boolean {
    const tasks = passId === null ? [task] : listPassTasks(db, passId);
    const batchId = passId === null ? undefined : passBatchOf(passId);
    return tasks.some((t) => wroteBefore(activityOf(t.id, until, batchId), until));
  }

  /** Use the actual target address for route selection as well as for capture. */
  function atPictureSite(project: ProjectDto, passId: PassId | null): ProjectDto {
    return passId === null
      ? project
      : { ...project, appUrl: copyOfPass(db, passId)?.appUrl ?? null };
  }

  /** Asks a before for the task when it takes pictures, has none, and has started nothing. */
  function askBefore(task: TaskDto, passId: PassId | null): void {
    const project = atPictureSite(getProject(db, task.projectId), passId);
    if (pictureRoutes(project, task).length === 0) return;
    if (passId !== null && preparedAt === null) prepareBrowser();
    if (hasTaskScreen(db, task.id, ScreenKind.Before)) return;
    const facts = beforeFactsOf(task, passId);
    if (!beforeAllowed(facts)) {
      const why = beforeRefusal(facts);
      if (why !== null && !skippedBefores.has(task.id)) {
        skippedBefores.add(task.id);
        log.info({ taskId: task.id, why }, 'no before asked');
      }
      return;
    }
    // A before taken now would be dropped at its end: the task has written already.
    const now = deps.state.now();
    if (wroteBy(task, passId, now)) {
      if (!skippedBefores.has(task.id)) {
        skippedBefores.add(task.id);
        log.info({ taskId: task.id }, 'no before asked: the work has written already');
      }
      return;
    }
    ask({ kind: ScreenKind.Before, projectId: project.id, passId, taskId: task.id, turnId: null });
  }

  /**
   * The pictures a goal's task opens with (spec §4.2): for each other task of its goal, the newest
   * after on this task's page route, else its newest before; oldest first.
   */
  function goalPictures(taskId: TaskId): TaskScreenDto[] {
    const task = getTask(db, taskId);
    if (task.goalId == null) return [];
    const route = pageRoute(getProject(db, task.projectId), task);
    if (route === null) return [];
    const best = new Map<TaskId, TaskScreenDto>();
    for (const screen of listGoalRouteScreens(db, task.goalId, route)) {
      if (screen.taskId === taskId) continue;
      const held = best.get(screen.taskId);
      if (held === undefined || screen.kind === ScreenKind.After || held.kind === ScreenKind.Before)
        best.set(screen.taskId, screen);
    }
    return [...best.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * The routes the task's agent reported for a picture of `kind`: a turn picture's are its turn's; a
   * pass page's after takes its last turn's, any other task's after its run's. Each is
   * matched again against the project's page areas as they are now, so a route whose page area went is
   * not loaded.
   */
  function reportedFor(
    kind: ScreenKind,
    task: TaskDto,
    turnId: PassTurnId | null,
    inPass: boolean,
  ): string[] {
    const lastTurn = inPass ? latestPassTurn(db, task.id) : undefined;
    const rows =
      kind === ScreenKind.Turn && turnId !== null
        ? listTaskPageReports(db, { taskId: task.id, turnId })
        : kind !== ScreenKind.After
          ? []
          : lastTurn !== undefined
            ? listTaskPageReports(db, { taskId: task.id, turnId: lastTurn.id })
            : !inPass && task.workstreamId !== null
              ? listTaskPageReports(db, { taskId: task.id, workstreamId: task.workstreamId })
              : [];
    const areaRoutes = pageAreaRoutes(getProject(db, task.projectId).areas);
    return keptReportedRoutes(
      areaRoutes,
      rows.map((r) => r.route),
    );
  }

  function askAfter(task: TaskDto, passId: PassId | null, retryAfterId?: string): void {
    const project = atPictureSite(getProject(db, task.projectId), passId);
    const reported = reportedFor(ScreenKind.After, task, null, passId !== null);
    // Outside a pass the after follows the change, and the capture reads the changed files: a task that
    // names no page is asked too, since its change may fall in one.
    const follows =
      passId === null &&
      deps.changedFiles !== undefined &&
      afterMayFollowChange(project, task, inPicturedCopy(task));
    if (!follows) {
      if (project.appUrl === null || !takesPictures(project, task, reported, inPicturedCopy(task)))
        return;
      if (pictureRoutes(project, task, reported).length === 0) return;
    }
    ask({
      kind: ScreenKind.After,
      projectId: project.id,
      passId,
      taskId: task.id,
      turnId: null,
      ...(passId === null ? { afterRun: latestWorkstreamOf(db, task.id)?.id ?? null } : {}),
      ...(retryAfterId === undefined ? {} : { retryAfterId }),
    });
  }

  /**
   * Whether the project's app answers, its start command run first when it doesn't; up when no check
   * is wired. A separate copy's own app is the copy command's to bring up, so it is not asked here.
   */
  async function appUp(
    projectId: ProjectId,
    signal: AbortSignal,
    site?: PictureSite,
  ): Promise<{ readonly up: true } | { readonly up: false; readonly why: string }> {
    if (deps.ensureApp === undefined || (site !== undefined && site.copy !== null))
      return { up: true };
    return deps.ensureApp(projectId, signal);
  }

  /**
   * `appUp` before a dev login. A start command only a copy can run brings nothing up in the folder, and a login
   * run there while the app is down fails for that alone: the app not answering is the answer.
   */
  async function appForSignIn(
    projectId: ProjectId,
    signal: AbortSignal,
    site?: PictureSite,
  ): ReturnType<typeof appUp> {
    const up = await appUp(projectId, signal, site);
    if (!up.up || (site !== undefined && site.copy !== null)) return up;
    const { appUrl, appStartCommand } = getProject(db, projectId);
    if (appUrl === null || appStartCommand === null || folderCommand(appStartCommand) !== null)
      return up;
    if ((await deps.appAnswers?.(appUrl)) ?? true) return up;
    return {
      up: false,
      why: 'nothing answers at its address, and its start command runs only in a copy',
    };
  }

  /**
   * Runs the dev login once, the app brought up first, and, unless it is a command not saved yet
   * (`record` false), records it as the project's last sign-in; null when it was stopped or the app
   * did not start. The shared app's logins (no copy site) run one at a time per project, so a capture,
   * a Preview, a check and a QA lane never log in at once. A caller whose `signal` aborted while it
   * waited runs nothing; `reuseKept` returns the state another login wrote meanwhile before the app
   * is brought up. A check (`settledByCheck`) leaves a sign-in that works for the check's end to clear, since
   * the page it then loads can still fail the check.
   */
  async function signInOnce(
    project: SignInProject,
    signal: AbortSignal,
    site?: PictureSite,
    record = true,
    reuseKept = false,
    settledByCheck = false,
  ): Promise<SignInResult | null> {
    if (site !== undefined && site.copy !== null) {
      return signInUnlocked(project, signal, site, record, settledByCheck);
    }
    const turn = (): Promise<SignInResult | null> => {
      if (signal.aborted) return Promise.resolve(null);
      if (reuseKept) {
        const kept = readStorageState(deps.dataDir, project.id, null);
        if (kept !== null) {
          const reused: SignInResult = { ok: true, state: kept };
          reusedResults.add(reused);
          return Promise.resolve(reused);
        }
      }
      return signInUnlocked(project, signal, site, record, settledByCheck);
    };
    const mine = (sharedSignIns.get(project.id) ?? Promise.resolve()).then(turn, turn);
    sharedSignIns.set(project.id, mine);
    try {
      return await mine;
    } finally {
      if (sharedSignIns.get(project.id) === mine) sharedSignIns.delete(project.id);
    }
  }

  async function signInUnlocked(
    project: SignInProject,
    signal: AbortSignal,
    site: PictureSite | undefined,
    record: boolean,
    settledByCheck: boolean,
  ): Promise<SignInResult | null> {
    // Read as a call: an await may abort it between two reads.
    const stopped = (): boolean => signal.aborted;
    // What a failure speaks for: the project as this sign-in starts, with the address and command it runs.
    const basis = signInBasis({
      ...getProject(db, project.id),
      appUrl: project.appUrl,
      devLoginCommand: project.devLoginCommand,
    });
    const up = await appForSignIn(project.id, signal, site);
    if (stopped()) return null;
    if (!up.up) {
      const problem = `The app did not start: ${up.why}`;
      if (record) signIns.set(project.id, { problem, at: deps.clock.now().toISOString() });
      // `problem` holds the start command's output tail: the log gets it masked.
      log.warn(
        { projectId: project.id, problem: loginOutputTail(problem) },
        'could not sign the browser for pictures in',
      );
      return null;
    }
    const lacks = record && (await lacksProof(project.id, site?.copy?.folder ?? project.repoPath));
    if (stopped()) return null;
    // A command not saved yet leaves no last result: a failed run of it would hide the saved one's. Nor does a
    // checkout without the change the saved one was proven with: its failure would hide that proof.
    const result = await signIn(
      { ...deps.signIn, camera: deps.camera, ...(record && !lacks ? {} : { ran: noRecord }) },
      project,
      signal,
      site,
    );
    // A login stopped with its capture says nothing of the project's sign-in.
    if (stopped()) return null;
    if (!record) return result;
    if (lacks && !result.ok) {
      unlandedResults.add(result);
      // An earlier login's failure is not this one's either.
      signIns.delete(project.id);
      log.info({ projectId: project.id }, 'the dev login waits for its change to land');
      return result;
    }
    signIns.set(project.id, {
      problem: result.ok ? null : result.problem,
      at: deps.clock.now().toISOString(),
    });
    const at = deps.clock.now().toISOString();
    try {
      if (result.ok) {
        if (!settledByCheck) deps.signInReporter.succeeded(project.id);
      } else
        deps.signInReporter.failed(
          project.id,
          // The command that ran.
          result.step === SignInStep.Setup ? null : project.devLoginCommand,
          { ...result, basis },
          at,
        );
    } catch (error) {
      log.warn({ projectId: project.id, err: errorText(error) }, 'a picture sign-in not recorded');
    }
    if (result.ok) log.info({ projectId: project.id }, 'signed the browser for pictures in');
    else
      log.warn(
        // `output` is the command's last lines, already masked.
        { projectId: project.id, problem: result.problem, output: result.output },
        'could not sign the browser for pictures in',
      );
    return result;
  }

  /** Whether the checkout lacks the change its dev login was proven with; one git can't read is not said to. */
  async function lacksProof(projectId: ProjectId, folder: string, rev?: string): Promise<boolean> {
    try {
      return await lacksProvenSignIn({ db, git: deps.git }, projectId, folder, rev);
    } catch (error) {
      log.warn({ projectId, err: errorText(error) }, "a dev login's proof not looked for");
      return false;
    }
  }

  function reportSignIn(report: SignInReport): void {
    try {
      deps.onSignIn?.(
        report.problem === null
          ? report
          : {
              ...report,
              problem: statedSignInFailure(deps.appPreviewHealth(report.projectId), report.problem),
            },
      );
    } catch (error) {
      log.warn({ projectId: report.projectId, err: errorText(error) }, 'sign-in not announced');
    }
  }

  /** The dev login for a picture: its state when it signed in. A sign-in that works, or a command that fails, is announced. */
  async function runSignIn(
    project: SignInProject,
    signal: AbortSignal,
    site?: PictureSite,
    reuseKept = false,
  ): Promise<StorageState | null> {
    const record = site?.held === undefined;
    const result = await signInOnce(project, signal, site, record, reuseKept);
    if (result === null) return null;
    if (!record) return result.ok ? result.state : null;
    // A kept state another login wrote says nothing new of the sign-in: it never clears a card.
    if (result.ok) {
      if (!reusedResults.has(result))
        reportSignIn({ projectId: project.id, problem: null, exitCode: 0, output: '' });
    }
    // A browser that could not open the address may only mean the app is down: it says nothing of the command.
    else if (
      !unlandedResults.has(result) &&
      (result.step === SignInStep.Command || result.step === SignInStep.Origin)
    )
      reportSignIn({
        projectId: project.id,
        problem: result.problem,
        exitCode: result.exitCode,
        output: result.output,
      });
    return result.ok ? result.state : null;
  }

  /** Says once on the task's thread that its page lands elsewhere, however many turns it does. */
  function noticeElsewhere(taskId: TaskId, route: string, signedIn: boolean): void {
    const said = listTaskThread(db, taskId).some(
      (m) => m.author === TaskMessageAuthor.System && m.body.startsWith(ELSEWHERE_NOTICE),
    );
    if (said) return;
    deps.state.write((ctx) => {
      insertSystemNotice(
        ctx,
        taskId,
        signedIn
          ? `${ELSEWHERE_NOTICE} instead of ${route}, even after signing in again, so no picture of it was kept. Check the dev login command in Settings › App Preview.`
          : `${ELSEWHERE_NOTICE} instead of ${route}, so no picture of it was kept. If the page needs a sign-in, set a dev login command in Settings › App Preview.`,
      );
    });
  }

  async function keptShaOf(
    request: CaptureRequest,
    project: ProjectDto,
    site: PictureSite,
  ): Promise<string | null> {
    if (request.turnId !== null) return getPassTurn(db, request.turnId).keptSha;
    const folder = site.copy?.folder ?? project.repoPath;
    try {
      return await deps.git.head(folder);
    } catch {
      return null;
    }
  }

  /** The app leases each capture holds until it ends. */
  const captureHolds = new WeakMap<AbortSignal, (() => void)[]>();
  function releaseHolds(signal: AbortSignal): void {
    for (const release of captureHolds.get(signal) ?? []) release();
    captureHolds.delete(signal);
  }

  /**
   * Where a task's pictures are taken: a pass page's, its pass's copy; a copy task's, its own copy's app
   * when the project's copy app command prints its address, before included; else the shared app (a copy
   * task's before in a project whose copies run no app is the shared app's too: it shows the page before
   * the change). A `miss` when there is nowhere to shoot: no shared address; a copy whose app did not come up
   * (a local copy's after comes once it lands, a pull-request copy gets none but the one wait for memory, a
   * before is skipped); or a pull-request copy that is held for teardown or gone, whose work the shared app does
   * not run.
   */
  async function resolveSite(
    kind: ScreenKind,
    taskId: TaskId | null,
    passId: PassId | null,
    project: ProjectDto,
    port: number,
    signal: AbortSignal,
  ): Promise<PictureSite | { readonly miss: SiteMiss }> {
    const noApp = { miss: SiteMiss.NoApp } as const;
    // Every picture of a pass page, its before included, is of the pass's own copy, never the shared
    // app; a copy that is not ready has no app to shoot.
    if (passId !== null) {
      const copy = copyOfPass(db, passId);
      return copy?.appUrl == null ? noApp : { appUrl: copy.appUrl, copy };
    }
    const shared = shootableAddress(project.id, port);
    const sharedSite = shared === null ? noApp : { appUrl: shared, copy: null };
    // A copy task's before is of its own copy's app, as its after is; the shared app only where copies run none.
    const copyTask = taskId !== null && inPicturedCopy(getTask(db, taskId));
    if (kind === ScreenKind.Before && !copyTask) return sharedSite;
    if (taskId === null || copyStartCommand(project) === null) return sharedSite;
    if (heldForTeardown(taskId)) return { miss: SiteMiss.Teardown };
    const copy = copyOfTask(db, taskId);
    if (copy === null)
      return (kind === ScreenKind.Before && copyTask) || taskInPrCopy(db, taskId)
        ? noApp
        : sharedSite;
    // The lease is kept until the capture that asked ends (`releaseHolds`), so a stop for memory never takes the
    // app from under a picture; a retire waits for the capture (`holdCopy`).
    const held = await deps.appRuntime.hold(
      { kind: AppTargetKind.Task, taskId },
      {
        through: VerifyThrough.App,
        holdFor: HoldFor.Work,
        // The lane's own picture does not count its own lane in the reserve.
        forRun: latestWorkstreamOf(db, taskId)?.id ?? null,
      },
      signal,
    );
    if (held.ok) {
      const { lease } = held;
      const site = { appUrl: lease.appUrl, copy };
      const sameCopy = (): boolean =>
        !signal.aborted &&
        lease.copy.copyId === copy.copyId &&
        lease.copy.folder === copy.folder &&
        siteStands(site, project.id, port, taskId, null);
      if (lease.publisherRefused === true || !sameCopy()) {
        lease.release();
        return {
          miss: lease.publisherRefused === true ? SiteMiss.NotProven : SiteMiss.StartFailed,
        };
      }
      const kept = captureHolds.get(signal) ?? [];
      kept.push(() => {
        held.lease.release();
      });
      captureHolds.set(signal, kept);
      log.info(
        { taskId, projectId: project.id, copyId: copy.copyId },
        "the copy's own app is ready",
      );
      const prove = lease.holdsPublisher;
      if (prove === undefined) return site;
      // Keep a failed proof terminal across a re-login or a second look at the page.
      let lost = false;
      return {
        ...site,
        async held() {
          if (lost || signal.aborted) return false;
          try {
            if (!sameCopy() || !(await prove()) || !sameCopy()) lost = true;
          } catch {
            lost = true;
          }
          return !lost && !signal.aborted;
        },
      };
    }
    if (!signal.aborted)
      log.warn(
        {
          taskId,
          projectId: project.id,
          problem: held.problem,
          output: held.output,
        },
        kind === ScreenKind.Before
          ? "could not reach the copy's own app: its before is skipped"
          : taskInPrCopy(db, taskId)
            ? "could not reach the copy's own app: a pull-request copy gets no picture without it"
            : "could not reach the copy's own app: its after is taken once the copy lands",
      );
    // A teardown that began while the hold waited is why it failed.
    if (heldForTeardown(taskId)) return { miss: SiteMiss.Teardown };
    return { miss: held.noRoom ? SiteMiss.Memory : SiteMiss.StartFailed };
  }

  /** Whether the site is still where the project's pictures go, read again around each await. */
  function siteStands(
    site: PictureSite,
    projectId: ProjectId,
    port: number,
    taskId: TaskId,
    passId: PassId | null,
  ): boolean {
    if (site.copy === null) return shootableAddress(projectId, port) === site.appUrl;
    if (passId !== null) return copyOfPass(db, passId)?.appUrl === site.appUrl;
    const current = copyOfTask(db, taskId);
    if (current?.copyId !== site.copy.copyId || current.folder !== site.copy.folder) return false;
    if (site.copy.appUrl !== null) return current.appUrl === site.appUrl;
    return copyStartCommand(getProject(db, projectId)) !== null && !onDaemon(site.appUrl, port);
  }

  /** The daemon's API port once it listens; null when `signal` aborts first (a shutdown before it listens). */
  function awaitPort(signal: AbortSignal): Promise<number | null> {
    // The listener goes once either side answers: one signal serves many calls.
    const answered = new AbortController();
    return Promise.race([
      deps.daemonPort,
      new Promise<null>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            resolve(null);
          },
          { signal: answered.signal },
        );
        if (signal.aborted) resolve(null);
      }),
    ]).finally(() => {
      answered.abort();
    });
  }

  /** A session keyed only by copy id cannot authorize another launch of its Compose app. */
  function keptState(projectId: ProjectId, site: PictureSite): StorageState | null {
    return site.held === undefined
      ? readStorageState(deps.dataDir, projectId, site.copy?.copyId ?? null)
      : null;
  }

  type OpenedSite =
    | {
        readonly ok: true;
        readonly site: PictureSite;
        readonly storageState: StorageState | null;
      }
    /** `why` is null when the run was stopped; `warn` when the app would not start; `noRoom` when memory refused it. */
    | {
        readonly ok: false;
        readonly why: string | null;
        readonly warn: boolean;
        readonly noRoom?: true;
      };

  /**
   * Where a request's page is shot or played: its site, with the app up and the browser signed in as
   * the project's dev login when it has one. A stack that is down is brought up first.
   */
  async function openSite(
    kind: ScreenKind,
    task: TaskDto,
    passId: PassId | null,
    project: ProjectDto,
    port: number,
    signal: AbortSignal,
  ): Promise<OpenedSite> {
    const stopped = { ok: false, why: null, warn: false } as const;
    // Read as a call: an await may abort it between two reads.
    const aborted = (): boolean => signal.aborted;
    // A pass whose app's check is blocked takes no pictures: they come back once a check passes.
    const blocked = passId === null ? null : (findPass(db, passId)?.copy.verdict ?? null);
    if (blocked !== null && passVerdictBlocksEveryRoute(blocked))
      return { ok: false, why: `Pictures blocked: ${verdictSentence(blocked)}`, warn: false };
    const site = await resolveSite(kind, task.id, passId, project, port, signal);
    if (aborted()) return stopped;
    if ('miss' in site)
      return {
        ok: false,
        why: site.miss,
        warn: false,
        ...(site.miss === SiteMiss.Memory ? { noRoom: true } : {}),
      };
    const up = await appUp(project.id, signal, site);
    if (aborted()) return stopped;
    if (!up.up) return { ok: false, why: up.why, warn: true };
    if (site.held !== undefined && !(await site.held()))
      return { ok: false, why: APP_NOT_HELD_PROBLEM, warn: false };
    let storageState = keptState(project.id, site);
    // A login only a copy runs signs nothing in at the folder's app.
    const login =
      site.copy === null ? folderCommand(project.devLoginCommand) : copySignInCommand(project);
    if (storageState === null && login !== null) {
      if (!siteStands(site, project.id, port, task.id, passId))
        return { ok: false, why: 'the app address changed', warn: false };
      storageState = await runSignIn(project, signal, site);
      if (aborted()) return stopped;
      if (storageState === null)
        return { ok: false, why: notSignedIn(project.id, false, site), warn: false };
    }
    return { ok: true, site, storageState };
  }

  /** Takes the request's pictures and keeps them; answers how many rows it kept. */
  async function capture(
    asked: CaptureRequest & { readonly kind: ScreenKind },
    signal: AbortSignal,
  ): Promise<number> {
    const request = asked;
    // Read as a call: an await may abort it between two reads.
    const stopped = (): boolean => signal.aborted;
    const savedProject = getProject(db, request.projectId);
    const project =
      request.passId === null ? savedProject : passAppProject(db, request.passId, savedProject);
    const task = getTask(db, request.taskId);
    const sameRun = () =>
      request.afterRun === undefined ||
      (latestWorkstreamOf(db, task.id)?.id ?? null) === request.afterRun;
    if (!sameRun()) return 0;
    if (request.kind === ScreenKind.After) {
      if (!afterWindow.has(task.id)) afterWindow.set(task.id, deps.state.now());
      afterFailedWhy.delete(task.id);
    }
    /** Ends a capture that was not stopped but keeps nothing, saying why. */
    const skip = (why: string): number => {
      log.info({ taskId: task.id, kind: request.kind, why }, 'no picture taken');
      return 0;
    };
    /**
     * Ends an after that ran and failed. The first failure is asked once more before anyone is told, since an
     * app that was starting or one lost answer passes; the last one's reason is what says so (`outlook`). Its
     * reason is kept from the first, for a retry the queue declines.
     */
    const failedAfter = (why: string, cause: OutlookCause = OutlookCause.CaptureFailed): number => {
      if (request.kind !== ScreenKind.After) return skip(why);
      if (
        cause === OutlookCause.CaptureFailed &&
        !afterTried.has(task.id) &&
        !heldForTeardown(task.id)
      ) {
        afterTried.add(task.id);
        afterRetries.set(task.id, null);
      }
      afterFailedWhy.set(task.id, { why, cause });
      return skip(why);
    };
    const retry = request.kind === ScreenKind.After ? roomRetries.get(task.id) : undefined;
    if (retry?.state === RoomState.Asked) {
      retry.state = RoomState.Spent;
      const now = roomKeyOf(task.id);
      // Another run has worked in the copy since: what it serves is no longer this task's change.
      if (now.run === retry.run && now.key !== retry.key)
        return failedAfter(SiteMiss.Memory, OutlookCause.MemoryRefused);
    }
    const port = await awaitPort(signal);
    if (port === null || stopped()) return 0;
    // A pass page's picture needs only its copy's app, which resolveSite finds.
    if (request.passId === null && shootableAddress(project.id, port) === null)
      return skip("the project has no app address, or it names 10db's own port");
    // A copy task's after may be asked when it is done and again when its copy ships: one is kept.
    if (
      request.kind === ScreenKind.After &&
      inLocalCopy(task) &&
      !afterOwed(task.id, request.retryAfterId)
    )
      return skip('the task has its after already');
    if (request.kind === ScreenKind.Before) {
      const facts = beforeFactsOf(task, request.passId);
      if (!beforeAllowed(facts)) return skip(beforeRefusal(facts) ?? 'the before rule refuses it');
    }
    const reportedRoutes = reportedFor(request.kind, task, request.turnId, request.passId !== null);
    // An after follows the change: the page areas a changed file falls in, and the routes reported.
    const readChanged = deps.changedFiles;
    const changed =
      readChanged !== undefined && request.kind === ScreenKind.After && request.passId === null
        ? await readChanged(task.id).catch(() => null)
        : undefined;
    if (stopped()) return 0;
    const targets = pictureRoutes(
      atPictureSite(project, request.passId),
      task,
      reportedRoutes,
      changed,
    );
    if (targets.length === 0) {
      const why =
        changed === undefined
          ? 'the task names no page route that loads'
          : changed === null
            ? 'its changed files could not be read'
            : pictureRoutes(atPictureSite(project, request.passId), task).length > 0
              ? 'the task changed no file, or none in a page area, and it reported no page'
              : 'the task changed no file, or none in a page area, it names no page and it reported none';
      if (request.kind === ScreenKind.After) noAfterWhy.set(task.id, why);
      return skip(why);
    }
    noAfterWhy.delete(task.id);
    const opened = await openSite(request.kind, task, request.passId, project, port, signal);
    if (!opened.ok) {
      if (opened.why === null) return 0;
      // A pull-request copy gets no picture without its own app, so memory that is short gets one wait.
      if (
        opened.noRoom &&
        request.kind === ScreenKind.After &&
        request.passId === null &&
        taskInPrCopy(db, task.id) &&
        waitForRoom(task)
      )
        return skip(opened.why);
      if (opened.warn)
        log.warn({ taskId: task.id, kind: request.kind, why: opened.why }, 'the app did not start');
      return failedAfter(
        opened.why,
        opened.noRoom ? OutlookCause.MemoryRefused : OutlookCause.CaptureFailed,
      );
    }
    const { site } = opened;
    const { appUrl } = site;
    let { storageState } = opened;
    let signedInAgain = false;
    const shots: Omit<ScreenToKeep, 'keptSha'>[] = [];
    const judged = pageRoute(project, task);
    const captureStart = deps.clock.now().getTime();
    // An after reads the date its before read, so a relative time in the page doesn't drift between them.
    const fixedTime = pageTimeFor(request.kind, task.id);
    const loads: RouteShot[] = [];
    /** What the camera said of the first shot that kept nothing: the capture's own reason when none loaded. */
    let firstShotFailure: string | null = null;
    /** Whether a page of the capture did not load where another may have: it is worth one more try. */
    let missedPage = false;
    const devUi = devUiFor(appUrl, port);
    for (const target of targets) {
      const shoot = (state: StorageState | null): Promise<Shot> =>
        siteStands(site, project.id, port, task.id, request.passId)
          ? deps.camera.shoot({
              appUrl,
              ...(site.held === undefined ? {} : { held: site.held }),
              ...target,
              storageState: state,
              devUi,
              readySelector: project.readySelector,
              // A before keeps what is left of the launch's wait, across all its routes.
              settleMs:
                request.kind === ScreenKind.Before
                  ? Math.max(
                      MIN_BEFORE_SETTLE_MS,
                      BEFORE_WAIT_MS - (deps.clock.now().getTime() - captureStart),
                    )
                  : SETTLE_MS,
              fixedTime,
              // A before and an after keep the whole page and its text, which a post's one image is made from.
              keepPage: request.kind === ScreenKind.Before || request.kind === ScreenKind.After,
              signal,
            })
          : Promise.reject(new Error("The app address changed or names 10db's own port"));
      const startedAt = deps.clock.now().getTime();
      let shot = await shoot(storageState);
      const redirects = `${task.id} ${target.route}`;
      if (
        shot.outcome === 'elsewhere' &&
        canSignIn(project, site.copy) &&
        !signedInAgain &&
        !redirectingRoutes.has(redirects)
      ) {
        signedInAgain = true;
        if (!siteStands(site, project.id, port, task.id, request.passId))
          return failedAfter('the app address changed');
        storageState = await runSignIn(project, signal, site);
        if (stopped()) return 0;
        if (storageState === null) return failedAfter(notSignedIn(project.id, true, site));
        shot = await shoot(storageState);
      }
      if (stopped()) return 0;
      log.info(
        {
          taskId: task.id,
          kind: request.kind,
          route: target.route,
          outcome: shot.outcome,
          ms: deps.clock.now().getTime() - startedAt,
          bytes: shot.png?.length ?? 0,
          settled: shot.settled,
          ...(shot.settleReason === null ? {} : { settleReason: shot.settleReason }),
        },
        'took a picture',
      );
      if (firstShotFailure === null && shot.reason !== null) firstShotFailure = shot.reason;
      if (target.route === judged)
        loads.push({
          outcome: shot.outcome,
          overlayText: shot.overlayText,
          reason: shot.reason,
          cameraFailed: shot.cameraFailed,
        });
      if (shot.outcome === 'elsewhere') {
        if (signedInAgain && site.held === undefined) {
          // Still elsewhere after a fresh sign-in: the route redirects by design for this task.
          redirectingRoutes.add(redirects);
          signIns.set(project.id, {
            problem: `${target.route} landed on another page of the app after signing in`,
            at: deps.clock.now().toISOString(),
          });
        }
        noticeElsewhere(task.id, target.route, canSignIn(project, site.copy));
        continue;
      }
      if (shot.outcome === 'failed' || shot.outcome === 'no_answer') missedPage = true;
      if (shot.png === null || shot.outcome === 'failed') continue;
      shots.push({
        taskId: task.id,
        turnId: request.turnId,
        kind: request.kind,
        route: target.route,
        viewport: target.viewport,
        theme: target.theme,
        png: shot.png,
        settled: shot.settled,
        settleReason: shot.settleReason,
        pageTime: fixedTime.toISOString(),
        motionCells: shot.motionCells,
        fullPng: shot.fullPng,
        ariaText: shot.ariaText,
        liveBoxes: shot.liveBoxes,
      });
    }
    if (stopped()) return 0;
    const end = deps.state.now();
    if (request.kind === ScreenKind.Before && wroteBy(task, request.passId, end)) {
      log.info({ taskId: task.id }, 'dropped a before picture: the task wrote before it was taken');
      return 0;
    }
    const load = judged === null ? null : routeLoad(judged, loads);
    if (request.passId !== null && load !== null)
      judgePreview(
        {
          state: deps.state,
          logger: log,
          ...(deps.onNoAnswer ? { onNoAnswer: deps.onNoAnswer } : {}),
        },
        {
          passId: request.passId,
          taskId: task.id,
          kind: request.kind,
          turnId: request.turnId,
          load,
        },
      );
    if (shots.length === 0) return failedAfter(firstShotFailure ?? 'no page loaded cleanly');
    const keptSha = await keptShaOf(request, project, site);
    if (stopped()) return 0;
    if (
      !siteStands(site, project.id, port, task.id, request.passId) ||
      (site.held !== undefined && !(await site.held()))
    )
      return failedAfter(APP_NOT_HELD_PROBLEM);
    if (stopped() || !sameRun()) return 0;
    const kept = shots.filter(
      (screen) => keepScreen(deps.state, deps.dataDir, { ...screen, keptSha }) !== null,
    ).length;
    if (request.kind === ScreenKind.After && kept > 0) {
      afterFailedWhy.delete(task.id);
      // Kept while a wait for room still ran: nothing is left to wait for.
      const waited = roomRetries.get(task.id);
      if (waited !== undefined) dropRoomWait(waited);
      judgeAfter(task.id, { missedPage });
    }
    return kept;
  }

  /**
   * Takes the task's after again after a wait, up to `NOT_READY_DELAYS_MS.length` times, when the app showed
   * an error or a loading state: the capture brings the app up and checks it again, so a picture is kept only
   * once the app answers. A task on a pass page is left to its pass.
   */
  function scheduleNotReadyRetry(taskId: TaskId, afterId: string): void {
    if (stopping) return;
    const task = getTask(db, taskId);
    if (task.passId != null) return;
    const run = latestWorkstreamOf(db, taskId)?.id ?? null;
    const previous = notReadyTries.get(taskId);
    if (previous?.run === run && previous.afterId === afterId && notReadyTimers.has(taskId)) return;
    notReadyTimers.get(taskId)?.cancel();
    notReadyTimers.delete(taskId);
    const tried = previous?.run === run ? previous.tried : 0;
    const wait = NOT_READY_DELAYS_MS[tried];
    if (wait === undefined) return;
    notReadyTries.set(taskId, { run, tried: tried + 1, afterId });
    notReadyTimers.set(
      taskId,
      deps.clock.setTimeout(() => {
        notReadyTimers.delete(taskId);
        if (stopping) return;
        try {
          const current = getTask(db, taskId);
          if (
            current.status === TaskStatus.Done &&
            (latestWorkstreamOf(db, taskId)?.id ?? null) === run &&
            newestAfter(taskId)?.id === afterId
          )
            askAfter(current, null, afterId);
        } catch (error) {
          log.warn({ taskId, err: errorText(error) }, 'the after was not asked again');
        }
        wakeCopyWaiters();
      }, wait),
    );
  }

  /** Forgets a task's waiting retries once its after settled or the service stops. */
  function clearNotReadyRetry(taskId: TaskId): void {
    notReadyTimers.get(taskId)?.cancel();
    notReadyTimers.delete(taskId);
    notReadyTries.delete(taskId);
  }

  function roomKeyOf(taskId: TaskId): { run: WorkstreamId | null; key: string } {
    const latest = latestWorkstreamOf(db, taskId);
    const batchId = latest?.batchId ?? null;
    const runs =
      batchId === null
        ? []
        : listWorkstreams(db, { batchId })
            .map((run) => run.id)
            .sort();
    return {
      run: latest?.id ?? null,
      key: [copyOfTask(db, taskId)?.copyId ?? '', ...runs].join(' '),
    };
  }

  const awaitingRoom = (taskId: TaskId): boolean =>
    roomRetries.get(taskId)?.state === RoomState.Waiting;

  /** Ends a wait for room without a word: its timer goes and its own end is ignored. */
  function dropRoomWait(retry: RoomRetry): void {
    retry.state = RoomState.Spent;
    retry.timer.cancel();
    retry.stop.abort();
  }

  /**
   * Waits once for room for a refused after, apart from the capture queue, so no other picture and no lane
   * waits behind it. False when the run's one wait is used up.
   */
  function waitForRoom(task: TaskDto): boolean {
    const now = roomKeyOf(task.id);
    const held = roomRetries.get(task.id);
    if (held !== undefined && held.run === now.run) return held.state === RoomState.Waiting;
    if (held !== undefined) dropRoomWait(held);
    const stop = new AbortController();
    const retry: RoomRetry = {
      ...now,
      status: task.status,
      stop,
      timer: deps.clock.setTimeout(() => {
        stop.abort();
      }, ROOM_WAIT_MS),
      state: RoomState.Waiting,
    };
    roomRetries.set(task.id, retry);
    const failed = (error: unknown): false => {
      log.warn({ taskId: task.id, err: errorText(error) }, 'the wait for room failed');
      return false;
    };
    void deps.appRuntime
      .untilRoom({ kind: AppTargetKind.Task, taskId: task.id }, now.run, stop.signal)
      .catch(failed)
      .then((room) => {
        endRoomWait(task.id, retry, room);
      })
      .catch(failed);
    return true;
  }

  /**
   * Asks the after again when there is room and the task, its run and its copy are as they were; the hold that
   * follows checks admission again. Otherwise says memory was short, or nothing for a task that moved on.
   */
  function endRoomWait(taskId: TaskId, retry: RoomRetry, room: boolean): void {
    if (stopping || roomRetries.get(taskId) !== retry || retry.state !== RoomState.Waiting) return;
    retry.timer.cancel();
    const task = getTask(db, taskId);
    const project = getProject(db, task.projectId);
    const now = roomKeyOf(taskId);
    // A task done while it waited is the same work landing.
    const movedOn =
      task.status === TaskStatus.Cancelled ||
      (retry.status === TaskStatus.Done && task.status !== TaskStatus.Done) ||
      now.run !== retry.run ||
      !afterOwed(taskId);
    if (movedOn) {
      retry.state = RoomState.Spent;
      endAfterWindow(taskId);
    } else {
      let asked = false;
      if (
        room &&
        now.key === retry.key &&
        !heldForTeardown(taskId) &&
        project.appUrl !== null &&
        copyStartCommand(project) !== null
      ) {
        retry.state = RoomState.Asked;
        askAfter(task, null);
        asked = afterQueued(taskId);
      }
      if (!asked) sayShortOfRoom(taskId, retry);
    }
    wakeCopyWaiters();
  }

  /** Ends the wait with its after not taken: every destination is told memory was short. */
  function sayShortOfRoom(taskId: TaskId, retry: RoomRetry): void {
    dropRoomWait(retry);
    afterFailedWhy.set(taskId, { why: SiteMiss.Memory, cause: OutlookCause.MemoryRefused });
    endAfterWindow(taskId);
    announceAfter(taskId);
  }

  /** Judges and closes what a waited-on after held open, when no capture of it is left to come. */
  function endAfterWindow(taskId: TaskId): void {
    if (afterQueued(taskId)) return;
    if (verdictPending(taskId)) finalVerdict(taskId);
    afterWindow.delete(taskId);
  }

  /**
   * Makes the task's verdicts once its after capture ends and keeps them with its pictures. A page that
   * never settled, or did not load beside one that did (`missedPage`), is asked once more first
   * (`afterRetries`); after that its verdict is `unsettled`, or it has none.
   */
  function judgeAfter(
    taskId: TaskId,
    { final = false, missedPage = false }: { final?: boolean; missedPage?: boolean } = {},
  ): void {
    const rows = listPairedScreenRowsWithText(db, taskId);
    const verdicts = taskVerdicts(
      rows,
      (path) => readFileSync(path),
      afterWindow.get(taskId),
      runStartOf(db, taskId),
    );
    if (verdicts === null) return;
    const unsettled = verdicts.routes.filter((r) => r.verdict === PictureVerdict.Unsettled);
    if ((unsettled.length > 0 || missedPage) && !final && !afterTried.has(taskId)) {
      afterTried.add(taskId);
      afterRetries.set(taskId, verdicts.afterId);
      return;
    }
    if (unsettled.some((r) => isAppNotReady(r.reason)))
      scheduleNotReadyRetry(taskId, verdicts.afterId);
    else clearNotReadyRetry(taskId);
    const since = afterWindow.get(taskId) ?? '';
    afterTried.delete(taskId);
    afterWindow.delete(taskId);
    for (const r of verdicts.routes) {
      const before = rows.find((row) => row.id === r.beforeId);
      const after = rows.find((row) => row.id === r.afterId);
      log.info(
        {
          taskId,
          route: r.route,
          verdict: r.verdict,
          pixels: r.pixels,
          clusters: r.clusters,
          ...(before === undefined || after === undefined
            ? {}
            : { live: liveSetAside(before, after) }),
          ...(r.reason === null ? {} : { reason: r.reason }),
        },
        'judged a picture',
      );
    }
    const stories = storiesOf(taskId, verdicts);
    if (
      stories.length === 0 &&
      !verdicts.routes.some((r) => r.verdict === PictureVerdict.Changed)
    ) {
      keepVerdict(taskId, verdicts, []);
      return;
    }
    const done: Promise<void> = composeAndKeep(taskId, verdicts, since, stories).finally(() => {
      // Only this compose's own entry: a newer one for the task stays.
      if (composing.get(taskId) === done) composing.delete(taskId);
      wakeCopyWaiters();
    });
    composing.set(taskId, done);
  }

  /**
   * Holds a composite's draw back while a before waits or loads (its task's launch waits on it, a composite's
   * readers wait on nothing but this), at most `COMPOSITE_HOLD_MS`: the draw then shares the browser's one slot.
   */
  async function untilNoBefore(signal: AbortSignal): Promise<void> {
    const isBefore = (r: CaptureRequest | null): boolean =>
      r !== null && r.kind === ScreenKind.Before;
    const until = deps.clock.now().getTime() + COMPOSITE_HOLD_MS;
    while (
      !signal.aborted &&
      deps.clock.now().getTime() < until &&
      (queue.waiting.some(isBefore) || isBefore(queue.loading))
    )
      await new Promise<void>((resolve) => {
        deps.clock.setTimeout(resolve, COMPOSITE_HOLD_POLL_MS);
      });
  }

  /** Keeps the verdict and the composites made with it in one write, and removes the files of those they replace. */
  function keepVerdict(
    taskId: TaskId,
    verdicts: TaskVerdicts,
    composed: readonly ComposedRoute[],
    replayed: readonly ReplayedRoute[] = [],
  ): void {
    // A newer capture may have finished synchronously while this one drew or replayed.
    if (newestAfter(taskId)?.id !== verdicts.afterId) return;
    const files: { composite: ComposedRoute; sha256: string; storedPath: string }[] = [];
    const gifs: { route: ReplayedRoute; sha256: string; storedPath: string }[] = [];
    // What leaves the Mac is scanned once more: a sentence or caption it flags is kept as nothing.
    const clean = (text: string | null): string | null =>
      text === null || scanOutbound(text).length > 0 ? null : text;
    const lookOf = (r: { route: string; viewport: ScreenViewport; theme: ScreenTheme }) =>
      replayed.find(
        (p) =>
          p.route === r.route &&
          p.viewport.width === r.viewport.width &&
          p.viewport.height === r.viewport.height &&
          p.theme === r.theme,
      );
    const routes = verdicts.routes.map((r) => {
      const played = lookOf(r);
      if (played === undefined) return { ...r, steps: null };
      const { why } = played.steps;
      return {
        ...r,
        steps: {
          ...played.steps,
          why: why !== null && clean(STORY_FAILURE_TEXT[why]) === null ? null : why,
        },
      };
    });
    let replaced: string[];
    try {
      // A replayed route keeps its comparison beside its GIF: a destination picks what it posts.
      for (const c of composed) files.push({ composite: c, ...writePicture(deps.dataDir, c.png) });
      for (const route of replayed)
        if (route.gif !== null)
          gifs.push({ route, ...writePicture(deps.dataDir, route.gif.bytes, PictureFormat.Gif) });
      replaced = deps.state.write((ctx) => {
        savePictureVerdict(ctx, { taskId, afterId: verdicts.afterId, routes });
        const rows = replacePictureComposites(ctx, taskId, [
          ...files.map(({ composite: c, sha256, storedPath }) => {
            const size = pngSize(c.png) ?? { width: 0, height: 0 };
            return {
              afterId: c.afterId,
              beforeId: c.beforeId,
              route: c.route,
              viewport: c.viewport,
              theme: c.theme,
              sha256,
              storedPath,
              format: PictureFormat.Png,
              size: c.png.length,
              width: size.width,
              height: size.height,
              caption: c.caption,
              alsoIn: c.alsoIn,
            };
          }),
          ...gifs.flatMap(({ route, sha256, storedPath }) => {
            const look = verdicts.routes.find(
              (r) => r.route === route.route && lookOf(r) === route,
            );
            if (look === undefined || route.gif === null) return [];
            return [
              {
                afterId: look.afterId,
                beforeId: look.beforeId,
                route: route.route,
                viewport: route.viewport,
                theme: route.theme,
                sha256,
                storedPath,
                format: PictureFormat.Gif,
                size: route.gif.bytes.length,
                width: route.gif.width,
                height: route.gif.height,
                caption: clean(route.caption),
                alsoIn: null,
              },
            ];
          }),
        ]);
        return rows;
      });
    } catch (error) {
      for (const file of [...files, ...gifs])
        removeUnnamed(deps.state.db, deps.dataDir, file.sha256);
      throw error;
    }
    for (const sha of replaced) removeUnnamed(deps.state.db, deps.dataDir, sha);
  }

  /**
   * Draws the composites of the verdict's changed routes in the pictures browser and keeps them with the verdict.
   * A composite that cannot be made leaves its route to the raw pair, and the verdict is kept either way, so
   * no destination waits on a draw that failed.
   */
  async function composeAndKeep(
    taskId: TaskId,
    verdicts: TaskVerdicts,
    since: string,
    stories: readonly ReplayRoute[],
  ): Promise<void> {
    const abort = new AbortController();
    nowRuns.add(abort);
    let composed: ComposedRoute[] = [];
    let replayed: ReplayedRoute[] = [];
    // A newer after's replay took this one's place: its compose keeps the verdict.
    let superseded = false;
    let composeStart = deps.clock.now().getTime();
    try {
      await untilNoBefore(abort.signal);
      composeStart = deps.clock.now().getTime();
      try {
        composed = await composeRoutes(
          listPairedScreenRowsWithText(db, taskId),
          verdicts,
          since,
          {
            readSha: (sha256) => readFileSync(picturePath(deps.dataDir, sha256)),
            draw: async (html, viewport) => {
              const drawn = await deps.camera.drawHtml({
                html,
                viewport,
                theme: ScreenTheme.Default,
                signal: abort.signal,
              });
              return drawn.outcome === 'clean' && drawn.png !== null && pngSize(drawn.png) !== null
                ? drawn.png
                : null;
            },
          },
          abort.signal,
          runStartOf(db, taskId),
        );
      } catch (error) {
        // The composites are lost, not the stories: their routes still show their steps.
        if (!abort.signal.aborted)
          log.warn({ taskId, err: errorText(error) }, 'no composite was made');
      }
      // Every reported story plays: only its steps reach the state that changed.
      if (newestAfter(taskId)?.id !== verdicts.afterId) return;
      if (stories.length > 0 && !abort.signal.aborted) {
        const end = await replayStories(getTask(db, taskId), stories, abort.signal);
        if (end === null) superseded = !abort.signal.aborted;
        else if (end.kind === 'played') replayed = [...end.routes];
        else if (end.kind === 'failed') {
          const { why } = end;
          // Its story did not show: the route keeps its composite and says why.
          replayed = stories.map((r) => notReplayed(r, null, why));
        }
        replayed = replayed.map((r) =>
          r.gif === null ? (earlierReplay(taskId, verdicts.afterId, r) ?? r) : r,
        );
      }
    } catch (error) {
      if (!abort.signal.aborted)
        log.warn({ taskId, err: errorText(error) }, 'no composite was made');
    } finally {
      nowRuns.delete(abort);
    }
    // A stop keeps nothing: start-up's catch-up draws it again.
    if (abort.signal.aborted || superseded) return;
    try {
      keepVerdict(taskId, verdicts, composed, replayed);
      log.info(
        {
          taskId,
          composites: composed.length,
          bytes: composed.reduce((sum, c) => sum + c.png.length, 0),
          ms: deps.clock.now().getTime() - composeStart,
        },
        'composed the changed pictures',
      );
    } catch (error) {
      log.warn({ taskId, err: errorText(error) }, 'the verdict was not kept with its composites');
      // The verdict still ends: without composites, else as unsettled.
      try {
        keepVerdict(taskId, verdicts, []);
      } catch (inner) {
        log.warn({ taskId, err: errorText(inner) }, 'the verdict was not kept');
        keepUnsettled(taskId);
      }
    }
  }

  /** Whether a capture of the task's after waits or loads. */
  function afterQueued(taskId: TaskId): boolean {
    const asked = (r: CaptureRequest | null): boolean =>
      r !== null && r.kind === ScreenKind.After && r.taskId === taskId;
    return queue.waiting.some(asked) || queue.deferred.some(asked) || asked(queue.loading);
  }

  /**
   * Ends a pending verdict: the task's pictures are judged as they are, and when that can't be done (a
   * read that throws, nothing shot since the window) its newest after is `unsettled`, so no destination waits.
   */
  function finalVerdict(taskId: TaskId): void {
    // A verdict being kept with its composites ends by itself.
    if (composing.has(taskId)) return;
    try {
      judgeAfter(taskId, { final: true });
      if (composing.has(taskId)) {
        // Started here, from start-up: nothing else announces it once its composites are kept.
        void composing.get(taskId)?.then(() => {
          if (!stopping && getTask(db, taskId).passId == null) announceAfter(taskId);
        });
        return;
      }
      if (!verdictPending(taskId)) return;
    } catch (error) {
      log.warn({ taskId, err: errorText(error) }, 'no verdict was made');
    }
    keepUnsettled(taskId);
    afterTried.delete(taskId);
    afterWindow.delete(taskId);
  }

  /** Keeps the task's newest after as `unsettled`, with no composites, so no destination waits. */
  function keepUnsettled(taskId: TaskId): void {
    try {
      const newest = listPairedScreenRows(db, taskId).findLast((r) => r.kind === ScreenKind.After);
      if (newest === undefined) return;
      const replaced = deps.state.write((ctx) => {
        savePictureVerdict(ctx, {
          taskId,
          afterId: newest.id,
          routes: [
            {
              route: newest.route,
              viewport: newest.viewport,
              theme: newest.theme,
              verdict: PictureVerdict.Unsettled,
              beforeId: null,
              afterId: newest.id,
              reason: 'the verdict could not be made',
              pixels: 0,
              clusters: 0,
            },
          ],
        });
        return replacePictureComposites(ctx, taskId, []);
      });
      for (const sha of replaced) removeUnnamed(deps.state.db, deps.dataDir, sha);
    } catch (error) {
      log.warn({ taskId, err: errorText(error) }, 'no unsettled verdict could be kept');
    }
  }

  /** Whether the task's newest after (taken since verdicts) has no verdict yet. */
  function verdictPending(taskId: TaskId): boolean {
    const newest = listPairedScreenRows(db, taskId).findLast((r) => r.kind === ScreenKind.After);
    return (
      newest !== undefined &&
      newest.pageTime !== null &&
      getPictureVerdict(db, taskId)?.afterId !== newest.id
    );
  }

  const newestAfter = (taskId: TaskId) =>
    listPairedScreenRows(db, taskId).findLast((r) => r.kind === ScreenKind.After);

  /** Ship and Done may ask for the same after. New work and a scheduled retry still get their own. */
  function afterOwed(taskId: TaskId, retryAfterId?: string): boolean {
    const newest = newestAfter(taskId);
    if (newest === undefined) return true;
    if (retryAfterId !== undefined) return newest.id === retryAfterId;
    const run = latestWorkstreamOf(db, taskId);
    if (run !== undefined && run.createdAt > newest.createdAt) return true;
    return !newest.settled && getPictureVerdict(db, taskId)?.afterId !== newest.id;
  }

  /**
   * The date a page reads during a capture: the one its task's before read, so the pair agrees; else now.
   */
  function pageTimeFor(kind: ScreenKind, taskId: TaskId): Date {
    if (kind === ScreenKind.After) {
      const before = listPairedScreenRows(db, taskId).find(
        (r) => r.kind === ScreenKind.Before && r.settled && r.pageTime !== null,
      );
      const time = before?.pageTime === null ? undefined : Date.parse(before?.pageTime ?? '');
      if (time !== undefined && Number.isFinite(time)) return new Date(time);
    }
    return deps.clock.now();
  }

  /** The pass's state as last seen, and what moving out of it or into it means for the queue. */
  function followPass(passId: PassId): void {
    const pass = findPass(db, passId);
    if (pass === undefined) return;
    const was = passStates.get(passId);
    passStates.set(passId, pass.state);
    const holding = HOLDING.includes(pass.state);
    const held = was !== undefined && HOLDING.includes(was);
    if (holding && !held) apply({ kind: 'pass_holding', passId });
    if (!holding && held) apply({ kind: 'pass_released', passId });
    if (pass.state === PassState.Open)
      for (const task of listPassTasks(db, passId)) askBefore(task, passId);
    followVerdict(pass);
    pump();
  }

  /** What a new verdict of the pass's app check means for the pictures and for the project's sign-in record. */
  function followVerdict(pass: PassDto): void {
    const { verdict } = pass.copy;
    if (verdict === null) return;
    const seen = passVerdicts.get(pass.id);
    if (seen?.at === verdict.at) return;
    const blocked = passVerdictBlocksEveryRoute(verdict);
    passVerdicts.set(pass.id, { at: verdict.at, blocked });
    if (pass.state !== PassState.Open) return;
    if (seen?.blocked === true && !blocked) askAgain(pass.id);
    if (verdict.failed !== null && failsSignIn(verdict.failed)) {
      countCopyFailure(pass.projectId, verdict).catch((error: unknown) => {
        log.warn(
          { projectId: pass.projectId, err: errorText(error) },
          'a copy sign-in not recorded',
        );
      });
    } else if (!blocked) {
      try {
        deps.signInReporter.succeeded(pass.projectId, SignInWhere.Copy);
      } catch (error) {
        log.warn(
          { projectId: pass.projectId, err: errorText(error) },
          'a copy sign-in not cleared',
        );
      }
    }
  }

  /**
   * A dev login that fails in a pass's copy while the project's own folder check passed: counted once per check
   * with the folder's repair, its words leading with where it failed.
   */
  async function countCopyFailure(projectId: ProjectId, verdict: AppVerdict): Promise<void> {
    const kept = signInRecordOf(db, projectId);
    if (kept !== null && !isCopyRecord(kept)) return;
    const project = getProject(db, projectId);
    if (verdict.sha !== null && (await lacksProof(projectId, project.repoPath, verdict.sha)))
      return;
    const stack = await probeStack(project);
    const counted = countFailedCheck(
      project,
      {
        state: SignInCheckState.Failed,
        at: verdict.at,
        problem: `${IN_A_COPY}${verdictSentence(verdict)}`,
        exitCode: verdict.exitCode,
        output: verdict.tail,
        route: null,
        picture: null,
      },
      stack,
    );
    if (counted.task !== null) deps.signInRepair?.start(counted.task);
  }

  /** Asks again the before and the last Ready turn of each of the pass's pages, as a new app address does. */
  function askAgain(passId: PassId): void {
    const pass = findPass(db, passId);
    if (pass === undefined || pass.state !== PassState.Open) return;
    for (const task of listPassTasks(db, passId)) {
      askBefore(task, passId);
      const ready = listTaskTurns(db, task.id).filter((t) => t.ending === PassTurnEnding.Ready);
      const last = ready[ready.length - 1];
      if (last !== undefined && openPassTurn(db, task.id) === undefined)
        ask({
          kind: ScreenKind.Turn,
          projectId: pass.projectId,
          passId,
          taskId: task.id,
          turnId: last.id,
        });
    }
    pump();
  }

  function onTurnReady(passId: PassId, taskId: TaskId, turnId: PassTurnId): void {
    // A page already in its next turn may be half changed: its picture would show half a turn.
    if (openPassTurn(db, taskId) !== undefined) return;
    const turn = getPassTurn(db, turnId);
    const earlier = listTaskTurns(db, taskId).filter(
      (t) => t.seq < turn.seq && t.ending === PassTurnEnding.Ready,
    );
    const previous = earlier[earlier.length - 1];
    // A page that broke the preview is shot after every Ready turn, changed or not: only a clean load of
    // its route can mend its mark, and the break may have been fixed elsewhere.
    if (
      !turnChangedSomething(turn, previous, listSharedChanges(db, passId)) &&
      openPreviewMark(db, passId, taskId) === undefined
    )
      return;
    const task = getTask(db, taskId);
    if (copyOfPass(db, passId) === null) return;
    ask({ kind: ScreenKind.Turn, projectId: task.projectId, passId, taskId, turnId });
  }

  function onProjectChanged(projectId: ProjectId): void {
    const project = getProject(db, projectId);
    const was = appUrls.get(projectId) ?? null;
    const loginWas = devLogins.get(projectId) ?? null;
    const copyAppWas = copyApps.get(projectId) ?? null;
    appUrls.set(projectId, project.appUrl);
    devLogins.set(projectId, project.devLoginCommand);
    copyApps.set(projectId, copyStartCommand(project));
    // A QA lane's login still running is for the old address or command: it writes nothing back.
    if (was !== project.appUrl || loginWas !== project.devLoginCommand) {
      laneRuns.get(projectId)?.abort.abort();
    }
    for (const run of copyLaneRuns)
      if (run.projectId === projectId && run.command !== copySignInCommand(project))
        run.abort.abort();
    // A sign-in kept for another address or another dev login is not this one's; a copy's sign-in is
    // not either once its app may be served elsewhere.
    if (copyAppWas !== copyStartCommand(project)) forgetStorageState(deps.dataDir, projectId);
    if (was !== project.appUrl || loginWas !== project.devLoginCommand) {
      forgetStorageState(deps.dataDir, projectId);
      // The new address or command is checked at once, not when a picture is wanted.
      schedule?.changed(projectId);
      try {
        deps.signInReporter.succeeded(projectId, SignInWhere.Any);
      } catch (error) {
        log.warn({ projectId, err: errorText(error) }, 'a picture sign-in failure not withdrawn');
      }
    }
    if (was === project.appUrl) return;
    if (was !== null) apply({ kind: 'app_changed', projectId });
    if (project.appUrl !== null) {
      prepareBrowser();
      // The open pages' befores are taken at the new address, under the before rule.
      for (const pass of listLivePasses(db))
        if (pass.projectId === projectId && pass.state === PassState.Open)
          for (const task of listPassTasks(db, pass.id)) askBefore(task, pass.id);
    }
    pump();
  }

  const onPass = (event: DaemonEvent): void => {
    const passId = PassId.safeParse(event.entityId);
    if (passId.success) followPass(passId.data);
  };

  /** What each event the pictures follow means for the queue. */
  const handlers: Partial<Record<EventType, (event: DaemonEvent) => void>> = {
    [EventType.PassOpened]: (event) => {
      const projectId = ProjectId.safeParse(event.data['projectId']);
      if (projectId.success && getProject(db, projectId.data).appUrl !== null)
        retryRefusedFetch(true);
      onPass(event);
    },
    [EventType.PassChanged]: onPass,
    [EventType.PassTurnStarted]: (event) => {
      const taskId = TaskId.safeParse(event.data['taskId']);
      if (taskId.success) apply({ kind: 'turn_started', taskId: taskId.data });
    },
    // A stopped turn may have left the page half done, as a new one may.
    [EventType.PassTurnEnded]: (event) => {
      const taskId = TaskId.safeParse(event.data['taskId']);
      if (!taskId.success) return;
      if (event.data['ending'] !== PassTurnEnding.Ready)
        apply({ kind: 'turn_started', taskId: taskId.data });
      apply({ kind: 'lane_idle', taskId: taskId.data });
    },
    // A lane whose session ended runs nothing more on its page: its rehearsals are dropped and the
    // notes nobody will read are cleared. An older session's end (a stalled one replaced by a live
    // one) leaves the live session's rehearsal alone.
    [EventType.SessionEnded]: (event) => {
      const runId = WorkstreamId.safeParse(event.data['workstreamId']);
      if (!runId.success) return;
      const run = getWorkstream(db, runId.data);
      if (run.currentSessionId !== null && run.currentSessionId !== event.entityId) return;
      apply({ kind: 'lane_idle', taskId: run.taskId });
      storyNotes.delete(runId.data);
    },
    [EventType.PassPageReady]: (event) => {
      const passId = PassId.safeParse(event.entityId);
      const taskId = TaskId.safeParse(event.data['taskId']);
      const turnId = PassTurnId.safeParse(event.data['turnId']);
      if (passId.success && taskId.success && turnId.success)
        onTurnReady(passId.data, taskId.data, turnId.data);
    },
    [EventType.PassPageSignedOff]: (event) => {
      const passId = PassId.safeParse(event.data['passId']);
      const taskId = TaskId.safeParse(event.data['taskId']);
      if (!passId.success || !taskId.success) return;
      apply({ kind: 'signing_off', taskId: taskId.data });
      askAfter(getTask(db, taskId.data), passId.data);
    },
    // A task leaving its pass: a take-out, an Abandon's or a close's.
    [EventType.TaskChanged]: (event) => {
      const taskId = TaskId.safeParse(event.entityId);
      if (taskId.success && typeof event.data['leftPassId'] === 'string')
        apply({ kind: 'taken_out', taskId: taskId.data });
      pump();
    },
    [EventType.WorkstreamChanged]: (event) => {
      if (event.data['to'] !== WorkstreamState.Done || event.data['from'] === WorkstreamState.Done)
        return;
      const runId = WorkstreamId.safeParse(event.entityId);
      if (!runId.success) return;
      const run = getWorkstream(db, runId.data);
      const task = getTask(db, run.taskId);
      // A copy task's after is taken in the copy's own app when the project serves one per copy; with
      // none it waits for the batch to ship, when its change is in the shared app.
      if (
        run.batchId !== null &&
        isLocalCopy(db, run.batchId) &&
        copyStartCommand(getProject(db, task.projectId)) === null
      )
        return;
      if (task.passId == null) askAfter(task, null);
    },
    [EventType.BatchUpdated]: (event) => {
      if (event.data['to'] !== BatchState.Shipped) return;
      const batchId = BatchId.safeParse(event.entityId);
      if (batchId.success && isLocalCopy(db, batchId.data)) askCopyAfters(batchId.data);
    },
    [EventType.ProjectChanged]: (event) => {
      const projectId = ProjectId.safeParse(event.entityId);
      if (projectId.success) onProjectChanged(projectId.data);
    },
  };

  // Start-up: what a stopped write left; the browser's fetch for a project that will need it; the pass
  // states as they stand; befores for open pages that have none; afters missed in the last hour.
  const swept = sweepPictureTemps(deps.dataDir);
  if (swept > 0) log.info({ removed: swept }, 'removed pictures a stopped write left half written');
  const logs = sweepLoginLogs(deps.dataDir);
  if (logs > 0) log.info({ removed: logs }, 'removed dev login logs a stopped daemon left');
  // Every project, archived included: a restored project keeps its saved sign-in.
  const projects = listProjects(db);
  for (const project of projects) {
    appUrls.set(project.id, project.appUrl);
    devLogins.set(project.id, project.devLoginCommand);
    copyApps.set(project.id, copyStartCommand(project));
  }
  if (projects.some((p) => p.archivedAt === null && p.appUrl !== null)) prepareBrowser();
  syncBrowser();
  // A pass a restart finds closing or being abandoned holds its afters back, as it did before.
  for (const pass of listLivePasses(db)) {
    passStates.set(pass.id, pass.state);
    if (HOLDING.includes(pass.state)) apply({ kind: 'pass_holding', passId: pass.id });
  }
  for (const pass of listLivePasses(db))
    if (pass.state === PassState.Open)
      for (const task of listPassTasks(db, pass.id)) askBefore(task, pass.id);
  askMissedAfters();
  const unsubscribe = deps.bus.subscribe((event) => {
    handlers[event.type]?.(event);
  });

  /** An on-demand run begins only while the service runs, and its answer is dropped once it stops. */
  const whileRunning = (): void => {
    if (stopping) throw new PicturesStoppedError();
  };

  /** The first viewport and theme of the project's matrix: what an on-demand picture is taken in. */
  function firstOfMatrix(project: ProjectDto): { viewport: ScreenViewport; theme: ScreenTheme } {
    const [viewport] = project.screens.viewports;
    const [theme] = project.screens.themes;
    return {
      viewport: viewport ?? { width: 1440, height: 900 },
      theme: theme ?? ScreenTheme.Default,
    };
  }

  async function drawMockup(projectId: ProjectId, html: string): Promise<MockupDrawn> {
    whileRunning();
    const { viewport, theme } = firstOfMatrix(getProject(db, projectId));
    const key = createHash('sha256')
      .update(JSON.stringify([html, viewport, theme]))
      .digest('hex');
    const known = drawnMockups.get(key);
    if (known !== undefined && existsSync(picturePath(deps.dataDir, known)))
      return { sha256: known, path: picturePath(deps.dataDir, known) };
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      const drawn = await deps.camera.drawHtml({ html, viewport, theme, signal: abort.signal });
      if (drawn.png === null || drawn.outcome !== 'clean')
        return { missing: drawn.reason ?? 'the mock-up could not be drawn' };
      if (pngSize(drawn.png) === null)
        return { missing: 'the browser answered a picture that is not a PNG' };
      const file = writePicture(deps.dataDir, drawn.png);
      drawnMockups.set(key, file.sha256);
      return { sha256: file.sha256, path: file.storedPath };
    } catch (error) {
      if (error instanceof PicturesStoppedError) throw error;
      return { missing: abort.signal.aborted ? 'the daemon is stopping' : errorText(error) };
    } finally {
      nowRuns.delete(abort);
      whileRunning();
    }
  }

  /** Why a shot that is not clean gives the design review nothing, in a line. */
  function missingReason(shot: Shot): string {
    switch (shot.outcome) {
      case 'overlay':
        return `the app shows its error overlay: ${shot.overlayText ?? 'no text'}`;
      case 'elsewhere':
        return 'the page lands on another page of the app (a sign-in, perhaps): set a dev login command in Settings › App Preview';
      case 'no_answer':
        return 'the app did not answer';
      case 'not_found':
        return `the page was not found: ${shot.reason ?? 'the app answered 404'}`;
      case 'clean':
      case 'failed':
        return shot.reason ?? 'the page could not be shot';
    }
  }

  async function shootNow(input: ShootNowInput): Promise<ShotsNow> {
    whileRunning();
    const savedProject = getProject(db, input.projectId);
    const passId =
      input.taskId === undefined || input.appUrl !== undefined
        ? null
        : passOfTask(db, input.taskId);
    const project = passId === null ? savedProject : passAppProject(db, passId, savedProject);
    const { viewport, theme } = firstOfMatrix(project);
    const none = (reason: string): ShotsNow => ({
      viewport,
      theme,
      shots: [],
      missing: [{ route: null, reason }],
    });
    const asked = [...new Set(input.routes)];
    const routes = asked.filter(pageRouteLoads);
    const unloadable = asked
      .filter((r) => !pageRouteLoads(r))
      .map((route) => ({
        route,
        reason: 'the route has a parameter, so there is no page to load',
      }));
    if (routes.length === 0) return { viewport, theme, shots: [], missing: unloadable };
    if (passId === null && project.appUrl === null) return none('the project has no app address');
    const port = listenPort ?? (await deps.daemonPort);
    if (passId === null && shootableAddress(project.id, port) === null)
      return none("the app address is 10db's own port");
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      const given = input.appUrl;
      if (given !== undefined && onDaemon(given, port))
        return none("the task's own app address is 10db's own port");
      // A worktree's own preview answers already, its sign-in shared with the app's: cookies on this Mac's loopback span ports.
      const site: PictureSite | { readonly miss: SiteMiss } =
        given === undefined
          ? await resolveSite(
              ScreenKind.After,
              input.taskId ?? null,
              passId,
              project,
              port,
              abort.signal,
            )
          : { appUrl: given, copy: null };
      if ('miss' in site)
        return none(
          site.miss === SiteMiss.Memory ? site.miss : "the separate copy's own app did not come up",
        );
      const { appUrl } = site;
      if (onDaemon(appUrl, port)) return none("the app address is 10db's own port");
      // The preview 10db holds up serves the shared folder; a copy's app is the copy command's own.
      const holdApp = site.copy === null && given === undefined ? deps.holdApp : undefined;
      const started =
        given === undefined ? await appUp(project.id, abort.signal, site) : { up: true as const };
      if (!started.up) return none(`the app did not start: ${started.why}`);
      if (holdApp) {
        const held = await holdApp(project.id, input.say);
        if (!held.up) return none(held.why);
      }
      const devUi = devUiFor(appUrl, port);
      if (site.held !== undefined && !(await site.held())) return none(APP_NOT_HELD_PROBLEM);
      let storageState = keptState(project.id, site);
      if (storageState === null && canSignIn(project, site.copy)) {
        storageState = await runSignIn(project, abort.signal, site);
        if (site.held !== undefined && storageState === null)
          return none(notSignedIn(project.id, false, site));
      }
      let signedInAgain = false;
      const captured: { route: string; png: Uint8Array }[] = [];
      const missing: { route: string | null; reason: string }[] = [...unloadable];
      for (const route of routes) {
        // A long review renews the hold before each shot, so its preview is not taken away part-way.
        if (holdApp) {
          const held = await holdApp(project.id, input.say);
          if (!held.up) {
            missing.push({ route, reason: held.why });
            continue;
          }
        }
        const shoot = (state: StorageState | null): Promise<Shot> =>
          deps.camera.shoot({
            ...(site.held === undefined ? {} : { held: site.held }),
            appUrl,
            route,
            viewport,
            theme,
            storageState: state,
            devUi,
            signal: abort.signal,
          });
        const startedAt = deps.clock.now().getTime();
        let shot = await shoot(storageState);
        if (shot.outcome === 'elsewhere' && canSignIn(project, site.copy) && !signedInAgain) {
          signedInAgain = true;
          storageState = await runSignIn(project, abort.signal, site);
          if (storageState !== null) shot = await shoot(storageState);
        }
        if (site.held !== undefined && !(await site.held())) return none(APP_NOT_HELD_PROBLEM);
        log.info(
          {
            projectId: project.id,
            purpose: input.purpose,
            route,
            outcome: shot.outcome,
            ms: deps.clock.now().getTime() - startedAt,
            bytes: shot.png?.length ?? 0,
          },
          'took a picture now',
        );
        if (shot.outcome === 'clean' && shot.png !== null && pngSize(shot.png) !== null) {
          captured.push({ route, png: shot.png });
        } else missing.push({ route, reason: missingReason(shot) });
      }
      // Keep a multi-page capture together. A later lost publisher invalidates earlier pages too.
      const shots: NowShot[] = captured.map(({ route, png }) => {
        const file = writePicture(deps.dataDir, png);
        return { route, viewport, theme, sha256: file.sha256, path: file.storedPath };
      });
      return { viewport, theme, shots, missing };
    } catch (error) {
      if (error instanceof PicturesStoppedError) throw error;
      return none(abort.signal.aborted ? 'the daemon is stopping' : errorText(error));
    } finally {
      releaseHolds(abort.signal);
      nowRuns.delete(abort);
      whileRunning();
    }
  }

  /**
   * What the repair's verdict needs that only an await can read: the app address and Docker. A probe that
   * throws reads as a stack that does not answer, so the failure is still counted and no repair starts.
   */
  async function probeStack(
    project: ProjectDto,
  ): Promise<{ appAnswers: boolean; dockerAnswers: boolean | null }> {
    const down = { appAnswers: false, dockerAnswers: null };
    const repair = deps.signInRepair;
    if (repair === undefined) return down;
    try {
      const appAnswers =
        deps.appAnswers === undefined || project.appUrl === null
          ? false
          : await deps.appAnswers(project.appUrl);
      return { appAnswers, dockerAnswers: await repair.dockerAnswers(project) };
    } catch (error) {
      log.warn({ projectId: project.id, err: errorText(error) }, 'the app stack not probed');
      return down;
    }
  }

  /** What counting a failed check came to; no fingerprint when none was counted. */
  interface CountedFailure {
    readonly task: TaskId | null;
    readonly line: string | null;
    readonly fingerprint?: string;
  }

  /**
   * Counts a failed check once and, when the same failure has repeated with the app and Docker answering,
   * inserts the repair task in the same write. `project` is the project as the check started, which the
   * failure speaks for. Answers the task to start once the write has committed, the card's line about the
   * repair, and which failure it was.
   */
  function countFailedCheck(
    project: ProjectDto,
    check: SignInCheckDto,
    stack: { appAnswers: boolean; dockerAnswers: boolean | null },
  ): CountedFailure {
    const projectId = project.id;
    const repair = deps.signInRepair;
    return deps.state.write((ctx) => {
      const record = deps.signInReporter.checkFailed(ctx, projectId, project.devLoginCommand, {
        problem: check.problem ?? '',
        exitCode: check.exitCode,
        output: check.output,
        basis: signInBasis(project),
      });
      const { fingerprint } = record;
      if (repair === undefined || repair.onboardingRunning?.(projectId) === true)
        return { task: null, line: null, fingerprint };
      const ledger = signInRepairLedgerOf(ctx.tx, projectId);
      const ruleAsking = isRuleAsking(ctx.tx, projectId, DecisionRule.SignInRepair);
      const inputs = {
        record,
        now: deps.clock.now().toISOString(),
        ...stack,
        ledger,
        setupTaskOpen: signInSetupTaskOf(ctx.tx, projectId) !== null,
      };
      let verdict = signInRepairVerdict({ ...inputs, ruleAsking: false });
      // The builder asked to be asked: the repair 10db would have started is a send-up, counted once.
      if (verdict === SignInRepairVerdict.Start && ruleAsking) {
        if (markSentUp(ctx, projectId, record.fingerprint))
          recordRuleMark(ctx, projectId, DecisionRule.SignInRepair, RuleMark.SentUp);
        verdict = SignInRepairVerdict.BuilderAsks;
      } else if (verdict !== SignInRepairVerdict.Start)
        verdict = signInRepairVerdict({ ...inputs, ruleAsking });
      const line = signInRepairLine({ verdict, ledger, ruleAsking });
      if (verdict !== SignInRepairVerdict.Start) return { task: null, line, fingerprint };
      const task = startSignInRepair(
        ctx,
        projectId,
        statedSignInFailure(deps.appPreviewHealth(projectId), record.problem),
      );
      if (task !== null)
        markRepairPending(
          ctx,
          projectId,
          { taskId: task, fingerprint: record.fingerprint },
          ctx.now,
        );
      return { task, line: null, fingerprint };
    });
  }

  /** What a check came to is announced only when it could tell: signed in, or failed. */
  async function settleCheck(
    project: ProjectDto,
    check: SignInCheckDto,
    signal: AbortSignal,
  ): Promise<void> {
    const projectId = project.id;
    if (check.state === SignInCheckState.Unchecked) return;
    // The probes can outlast the check: one stopped meanwhile says nothing of the project's sign-in.
    const stack = check.problem === null ? null : await probeStack(getProject(db, projectId));
    if (signal.aborted) return;
    signIns.set(projectId, { problem: check.problem, at: check.at });
    let counted: CountedFailure = { task: null, line: null };
    try {
      // A check that signed in but landed elsewhere failed with no command error: the record says so too.
      if (stack !== null) counted = countFailedCheck(project, check, stack);
      else deps.signInReporter.succeeded(projectId);
    } catch (error) {
      log.warn({ projectId, err: errorText(error) }, 'a picture sign-in not recorded');
    }
    reportSignIn({
      projectId,
      problem: check.problem,
      exitCode: check.exitCode,
      output: check.output,
      repairLine: counted.line,
      ...(counted.fingerprint === undefined ? {} : { fingerprint: counted.fingerprint }),
    });
    if (counted.task !== null) deps.signInRepair?.start(counted.task);
  }

  /**
   * The check of the project's saved dev login, or of `candidate` in its place. A candidate's check is
   * never the project's sign-in: it is not announced, a candidate that did not sign in keeps no storage
   * state, and only its proof is noted as a last result, so a failed one never hides the saved login's.
   */
  async function performCheck(
    projectId: ProjectId,
    signal: AbortSignal,
    candidate: string | null = null,
  ): Promise<SignInCheckDto> {
    const saved = getProject(db, projectId);
    const project = candidate === null ? saved : { ...saved, devLoginCommand: candidate };
    const unchecked = (problem: string): SignInCheckDto =>
      uncheckedReport(deps.clock.now(), problem);
    if (project.appUrl === null) return unchecked('The project has no app address');
    if (project.devLoginCommand === null) return unchecked('The project has no dev login command');
    // A login that only runs in a copy is no sign-in for the folder's app: it says nothing, and the last result stands.
    if (folderCommand(project.devLoginCommand) === null)
      return unchecked('The dev login runs only in a copy');
    const port = listenPort ?? (await deps.daemonPort);
    const appUrl = shootableAddress(projectId, port);
    if (appUrl === null) return unchecked("The app address is 10db's own port");
    const { viewport, theme } = firstOfMatrix(project);
    const devUi = devUiFor(appUrl, port);
    const lacks = candidate === null && (await lacksProof(projectId, project.repoPath));
    // The address the check runs against is the project's own, read again before each step.
    const sameAddress = (): boolean => shootableAddress(projectId, port) === appUrl;
    // The sign-in records nothing itself: the verifier notes its run with the step it failed at.
    const verifier = createAppVerifier({
      project: (id) => getProject(db, id),
      signIn: (signInProject, abortSignal) =>
        signInOnce(signInProject, abortSignal, undefined, candidate === null, false, true),
      shoot: ({ appUrl: at, route, storageState, signal: abortSignal }) =>
        sameAddress()
          ? deps.camera.shoot({
              appUrl: at,
              route,
              viewport,
              theme,
              storageState,
              devUi,
              signal: abortSignal,
            })
          : Promise.reject(new Error("The app address changed or names 10db's own port")),
      head: (folder) => deps.git.head(folder),
      now: () => deps.clock.now(),
      tail: loginOutputTail,
      prose: maskedProse,
      ...(deps.signIn.ran === undefined || lacks ? {} : { ran: deps.signIn.ran }),
    });
    let outcome: Awaited<ReturnType<typeof verifier.verify>>;
    try {
      outcome = await verifier.verify(
        {
          projectId,
          copy: null,
          folder: project.repoPath,
          route: firstRoutedPage(project),
          through: VerifyThrough.Picture,
          // The app is held up for the check; one that is down still has its login run, which brings it up
          // through ensureApp, and a login that fails on the browser is judged against the address after.
          start: async () => {
            await (deps.holdApp?.(projectId) ?? Promise.resolve({ up: true as const }));
            return { up: true, appUrl };
          },
          ...(candidate === null ? {} : { devLoginCommand: candidate }),
        },
        signal,
      );
    } catch (error) {
      if (error instanceof VerifyStoppedError) return unchecked('The check was stopped');
      if (!sameAddress()) return unchecked('The app address changed during the check');
      throw error;
    }
    if (!sameAddress()) return unchecked('The app address changed during the check');
    const { verdict, shot } = outcome;
    let check: SignInCheckDto = {
      state: signInCheckStateOf(verdict.failed),
      at: verdict.at,
      problem: verdict.failed === null ? null : verdictSentence(verdict),
      exitCode: verdict.failed === null ? 0 : verdict.exitCode,
      output: verdict.tail,
      route: shot === null ? null : verdict.route,
      picture:
        verdict.failed === null && shot?.png != null
          ? Buffer.from(shot.png).toString('base64')
          : null,
    };
    // A browser that could not open the address of an app that is down says nothing of the dev login.
    if (verdict.failed === VerifyStep.SignInRedirect && shot === null) {
      const held = await (deps.holdApp?.(projectId) ?? Promise.resolve({ up: true as const }));
      if (!held.up)
        check = {
          ...unchecked(`${verdictSentence(verdict)}: the app did not answer (${held.why})`),
          exitCode: verdict.exitCode,
        };
    }
    // The login is not what failed: the folder does not have the change it was proven with.
    if (lacks && verdict.failed !== null && failsSignIn(verdict.failed))
      check = {
        ...unchecked(SIGN_IN_NOT_LANDED),
        exitCode: verdict.exitCode,
        output: verdict.tail,
      };
    // Settings shows the page that proved the sign-in; one sent away from it proved nothing.
    if (check.state === SignInCheckState.SignedIn && check.picture !== null) {
      writeProofShot(deps.dataDir, projectId, Buffer.from(check.picture, 'base64'));
      if (candidate !== null)
        deps.signIn.ran?.(projectId, AppCommandIntent.SignIn, candidate, {
          ok: true,
          where: CommandRunPlace.Folder,
          problem: null,
          output: '',
          step: null,
          sha: verdict.sha,
          appUrl: project.appUrl,
        });
    }
    if (candidate !== null) {
      if (check.state !== SignInCheckState.SignedIn) forgetStorageState(deps.dataDir, projectId);
      return check;
    }
    // A check stopped by a newer one, or by shutdown, says nothing of the project's sign-in. What is counted
    // and announced is the dev login's: a page that failed after it signed in leaves the login working, whether
    // the check reads failed or unchecked. The problem kept is the unmasked one, which the lane's closed
    // sentences read.
    if (!signal.aborted) {
      const loginWorked =
        check.route !== null && verdict.failed !== null && !failsSignIn(verdict.failed);
      await settleCheck(
        saved,
        loginWorked
          ? { ...check, state: SignInCheckState.SignedIn, problem: null, exitCode: 0, output: '' }
          : { ...check, problem: outcome.raw ?? check.problem },
        signal,
      );
    }
    return check;
  }

  /** Checks a dev login command not saved yet, as the saved one is checked; only its proof is noted. */
  async function checkDevLogin(projectId: ProjectId, command: string): Promise<SignInCheckDto> {
    whileRunning();
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      return await performCheck(projectId, abort.signal, command);
    } finally {
      nowRuns.delete(abort);
    }
  }

  async function openTaskPreview(
    taskId: TaskId,
    answer?: AppAnswer,
    how?: AppOpenHow,
  ): Promise<TaskPreviewOpenDto> {
    whileRunning();
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      return await copyPreview.open(taskId, abort.signal, answer, how);
    } finally {
      nowRuns.delete(abort);
      wakeCopyWaiters();
    }
  }

  /** Whether anything that would load the task's copy app still waits, runs or is due again. */
  function copyAppWanted(taskId: TaskId): boolean {
    const mine = (r: CaptureRequest | null): boolean => r?.taskId === taskId;
    return (
      queue.waiting.some(mine) ||
      mine(queue.loading) ||
      composing.has(taskId) ||
      notReadyTimers.has(taskId) ||
      awaitingRoom(taskId) ||
      copyPreview.openingOf(taskId) !== undefined
    );
  }

  /** Resolves once no task wants its copy's app, or on the signal, a stop or the wait's end. */
  async function untilCopyIdle(tasks: readonly TaskId[], signal: AbortSignal): Promise<void> {
    let late = false;
    const timer = deps.clock.setTimeout(() => {
      late = true;
      wakeCopyWaiters();
    }, COPY_AFTER_WAIT_MS);
    signal.addEventListener('abort', wakeCopyWaiters);
    // Read as a call: each may change while this waits.
    const ended = (): boolean => late || signal.aborted || stopping;
    try {
      while (!ended() && tasks.some(copyAppWanted))
        await new Promise<void>((resolve) => {
          copyWaiters.add(resolve);
        });
    } finally {
      timer.cancel();
      signal.removeEventListener('abort', wakeCopyWaiters);
    }
  }

  async function holdCopy(batchId: BatchId, signal: AbortSignal): Promise<() => void> {
    const batch = getBatch(db, batchId);
    if (copyStartCommand(getProject(db, batch.projectId)) === null) return () => undefined;
    const tasks = [...new Set(listWorkstreams(db, { batchId }).map((run) => run.taskId))].filter(
      (taskId) => latestWorkstreamOf(db, taskId)?.batchId === batchId,
    );
    // A shipped batch's pictures show its work; a closed or abandoned one has none to wait for.
    if (batch.state === BatchState.Shipped) await untilCopyIdle(tasks, signal);
    heldCopies.set(batchId, (heldCopies.get(batchId) ?? 0) + 1);
    const running: Promise<unknown>[] = [];
    for (const taskId of tasks) {
      clearNotReadyRetry(taskId);
      if (current?.request.taskId === taskId) running.push(current.done);
      apply({ kind: 'copy_dropped', taskId });
      // A wait for room, or the after it asked that never started, ends here: the copy is going.
      const retry = roomRetries.get(taskId);
      if (retry !== undefined && retry.state !== RoomState.Spent) sayShortOfRoom(taskId, retry);
    }
    // The runtime stops the copy's app, ends a start or an open under way and refuses new ones until the release.
    const copyId = getPullRequestCopy(db, batchId)?.copyId ?? null;
    if (copyId !== null) running.push(deps.appRuntime.quiesce(copyId));
    try {
      if (running.length > 0) await untilDropped(Promise.all(running));
    } catch (error) {
      if (copyId !== null) deps.appRuntime.resume(copyId);
      const others = (heldCopies.get(batchId) ?? 1) - 1;
      if (others === 0) heldCopies.delete(batchId);
      else heldCopies.set(batchId, others);
      throw error;
    }
    return () => {
      if (copyId !== null) deps.appRuntime.resume(copyId);
      const others = (heldCopies.get(batchId) ?? 1) - 1;
      if (others === 0) heldCopies.delete(batchId);
      else heldCopies.set(batchId, others);
    };
  }

  /**
   * The app a Preview or a browser sign-in is for: the open pass's copy, else the project's own. A copy
   * whose dev login failed its check is `signedOut` with the check's words: the sign-in is not run again.
   */
  function previewSiteOf(
    projectId: ProjectId,
    port: number,
  ):
    | { readonly kind: 'problem'; readonly problem: string }
    | { readonly kind: 'signedOut'; readonly copyId: CopyId; readonly because: string }
    | {
        readonly kind: 'site';
        readonly project: ProjectDto;
        readonly copy: TaskCopy | null;
        readonly site: PictureSite | undefined;
      } {
    const savedProject = getProject(db, projectId);
    // A live pass works in its own copy, so the Preview window signs in there; Your folder's app is
    // the shared one.
    const open = findOpenPass(db, projectId);
    const project = open === undefined ? savedProject : passAppProject(db, open.id, savedProject);
    const copy = open === undefined ? null : copyOfPass(db, open.id);
    // A pass with a copy that is not up yet has no app to sign in to: Your folder's is not its own.
    if (open !== undefined && copy === null && passCopyFacts(db, open.id).copyId !== null)
      return { kind: 'problem', problem: "The Workbench copy's app is starting" };
    const verdict = open?.copy.verdict ?? null;
    if (verdict?.failed != null && failsSignIn(verdict.failed) && copy?.appUrl != null)
      return { kind: 'signedOut', copyId: copy.copyId, because: verdictSentence(verdict) };
    if (copy?.appUrl == null) {
      if (project.appUrl === null)
        return { kind: 'problem', problem: 'The project has no app address' };
      if (shootableAddress(project.id, port) === null)
        return { kind: 'problem', problem: APP_URL_IS_DAEMON };
    } else if (onDaemon(copy.appUrl, port)) return { kind: 'problem', problem: APP_URL_IS_DAEMON };
    return {
      kind: 'site',
      project,
      copy,
      site: copy?.appUrl == null ? undefined : { appUrl: copy.appUrl, copy },
    };
  }

  async function signInForPreview(projectId: ProjectId): Promise<PreviewSignInDto> {
    whileRunning();
    const port = listenPort ?? (await deps.daemonPort);
    const found = previewSiteOf(projectId, port);
    if (found.kind === 'problem') return { ok: false, problem: found.problem };
    if (found.kind === 'signedOut')
      return {
        ok: true,
        copyId: found.copyId,
        signedOutBecause: found.because,
      };
    const { project, copy, site } = found;
    const copyId = copy?.copyId ?? null;
    if (
      !canSignIn(project, copy) ||
      readStorageState(deps.dataDir, project.id, copy?.copyId ?? null) !== null
    )
      return { ok: true, copyId, signedOutBecause: null };
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      const state = await runSignIn(project, abort.signal, site);
      if (state !== null) return { ok: true, copyId, signedOutBecause: null };
      return {
        ok: false,
        problem: abort.signal.aborted
          ? 'the daemon is stopping'
          : (signIns.get(project.id)?.problem ?? 'The dev login did not sign in'),
      };
    } finally {
      nowRuns.delete(abort);
    }
  }

  /**
   * A fresh one-use sign-in link for one page of the app the Preview would open, for the builder's own
   * browser. The link holds a token: it is returned to the caller and never logged or kept.
   */
  async function browserSignIn(projectId: ProjectId, route: string): Promise<BrowserSignInDto> {
    whileRunning();
    const port = listenPort ?? (await deps.daemonPort);
    const found = previewSiteOf(projectId, port);
    if (found.kind === 'problem') return { ok: false, problem: found.problem };
    if (found.kind === 'signedOut') return { ok: false, problem: found.because };
    const { project, copy, site } = found;
    if (!canSignIn(project, copy)) return { ok: false, problem: NO_DEV_LOGIN_PROBLEM };
    const abort = new AbortController();
    nowRuns.add(abort);
    try {
      const up = await appUp(project.id, abort.signal, site);
      if (!up.up) return { ok: false, problem: `The app did not start: ${up.why}` };
      const login = await runDevLogin(
        { ...deps.signIn, camera: deps.camera },
        project,
        abort.signal,
        site,
      );
      if (!login.ok)
        return {
          ok: false,
          problem: abort.signal.aborted ? 'the daemon is stopping' : login.problem,
        };
      const url = new URL(login.url);
      url.searchParams.set('next', route);
      return { ok: true, url: url.href };
    } finally {
      nowRuns.delete(abort);
    }
  }

  async function laneSignIn(projectId: ProjectId, signal: AbortSignal): Promise<LaneSignIn> {
    whileRunning();
    const problem = (text: string): LaneSignIn => ({
      kind: 'failed',
      problem: laneSignInProblem(text),
    });
    // A cut state with no cookie signs nothing in: the lane is told so, not that it was signed in.
    const signedIn = (state: StorageState): LaneSignIn =>
      state.cookies.length === 0 ? problem(NO_SESSION_PROBLEM) : { kind: 'signed-in', state };
    const project = getProject(db, projectId);
    if (folderCommand(project.devLoginCommand) === null) return { kind: 'no-dev-login' };
    const port = listenPort ?? (await deps.daemonPort);
    if (project.appUrl === null) return problem('The project has no app address');
    const appUrl = shootableAddress(projectId, port);
    if (appUrl === null) return problem(APP_URL_IS_DAEMON);
    const kept = readStorageState(deps.dataDir, projectId, null);
    if (kept !== null) return signedIn(cutToApp(kept, appUrl));
    let run = laneRuns.get(projectId);
    // A run the project's change aborted is not joined: a new one queues behind it.
    if (run === undefined || run.abort.signal.aborted) {
      const abort = new AbortController();
      nowRuns.add(abort);
      const done = runSignIn(project, abort.signal, undefined, true)
        .catch((error: unknown) => {
          log.warn({ projectId, err: errorText(error) }, 'a QA lane sign-in failed');
          return null;
        })
        .finally(() => {
          nowRuns.delete(abort);
          if (laneRuns.get(projectId)?.abort === abort) laneRuns.delete(projectId);
        });
      run = { abort, done };
      laneRuns.set(projectId, run);
    }
    const state = await valueOrWhenAborted(run.done, signal, 'ended' as const);
    if (state === 'ended') return problem('The dev login was stopped');
    if (state !== null) return signedIn(cutToApp(state, appUrl));
    return problem(
      run.abort.signal.aborted
        ? 'The dev login was stopped'
        : (signIns.get(projectId)?.problem ?? 'The dev login did not sign in'),
    );
  }

  async function laneCopySignIn(
    projectId: ProjectId,
    site: LaneCopySite,
    held: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<LaneSignIn> {
    whileRunning();
    const problem = (text: string): LaneSignIn => ({
      kind: 'failed',
      problem: laneSignInProblem(text),
    });
    const stands = (): boolean => copyOfTask(db, site.taskId)?.copyId === site.copy.copyId;
    // A proof that cannot be read proves nothing.
    const isHeld = (): Promise<boolean> => held().catch(() => false);
    const project = getProject(db, projectId);
    const command = copySignInCommand(project);
    if (command === null) return { kind: 'no-dev-login' };
    if (!stands()) return problem(COPY_GONE_PROBLEM);
    // Registered before the first wait, so a project change during the proof stops the run too.
    const abort = new AbortController();
    const run = { abort, projectId, command };
    nowRuns.add(abort);
    copyLaneRuns.add(run);
    const joined = AbortSignal.any([abort.signal, signal]);
    // Read through a call: the signal may abort across each wait.
    const stopped = (): boolean => joined.aborted;
    try {
      // The copy alone proves nothing about who answers at its address: the login's token goes only to the
      // app the runtime itself launched there.
      if (!(await isHeld())) return problem(APP_NOT_HELD_PROBLEM);
      if (stopped()) return problem('The dev login was stopped');
      // The lease holds the copy's app up: it is not started here. The state is the lane's alone and
      // is never written to the project's browser folder, nor is the run recorded for Settings.
      const result = await exchangeLogin(
        { ...deps.signIn, camera: deps.camera },
        project,
        joined,
        { appUrl: site.appUrl, copy: site.copy },
        isHeld,
      );
      if (stopped() || copySignInCommand(getProject(db, projectId)) !== command)
        return problem('The dev login was stopped');
      if (!stands()) return problem(COPY_GONE_PROBLEM);
      // The app may have stopped or changed hands while the login ran: its state is for no other server.
      if (!(await isHeld())) return problem(APP_NOT_HELD_PROBLEM);
      if (stopped()) return problem('The dev login was stopped');
      if (!result.ok) {
        log.info({ projectId, step: result.step }, 'a QA lane copy sign-in did not sign in');
        return problem(result.problem);
      }
      const state = cutToApp(result.state, site.appUrl);
      return state.cookies.length === 0
        ? problem(NO_SESSION_PROBLEM)
        : { kind: 'signed-in', state };
    } catch (error) {
      // The error's words may carry the sign-in address: only its kind is logged.
      log.warn(
        { projectId, err: error instanceof Error ? error.name : 'unknown' },
        'a QA lane copy sign-in failed',
      );
      return problem('The dev login did not sign in');
    } finally {
      copyLaneRuns.delete(run);
      nowRuns.delete(abort);
    }
  }

  /** Checks under way, by project: a second ask shares the first unless `fresh` replaces it. */
  const checks = new Map<
    ProjectId,
    { readonly abort: AbortController; readonly done: Promise<SignInCheckDto> }
  >();

  function checkSignIn(projectId: ProjectId, fresh = false): Promise<SignInCheckDto> {
    whileRunning();
    const running = checks.get(projectId);
    if (running !== undefined) {
      if (!fresh) return running.done;
      running.abort.abort();
    }
    const abort = new AbortController();
    nowRuns.add(abort);
    const done = performCheck(projectId, abort.signal)
      .catch((error: unknown) => {
        log.warn({ projectId, err: errorText(error) }, 'could not check the picture sign-in');
        return uncheckedReport(deps.clock.now(), 'The check could not finish');
      })
      .finally(() => {
        nowRuns.delete(abort);
        if (checks.get(projectId)?.abort === abort) checks.delete(projectId);
      });
    checks.set(projectId, { abort, done });
    return done;
  }

  schedule = startSignInSchedule({
    clock: deps.clock,
    logger: log,
    ready: deps.daemonPort,
    projects: () => listProjects(db),
    project: (projectId) => getProject(db, projectId),
    check: checkSignIn,
    // A card can stand with no record (a copy's failure cleared elsewhere): only a check closes it.
    failing: (projectId) =>
      signInRecordOf(db, projectId) !== null ||
      findOpenByFoldKey(db, projectId, pictureSignInFoldKey(projectId)) !== undefined,
    setupOpen: (projectId) => signInSetupTaskOf(db, projectId) !== null,
    nothingToCheck: (projectId) => {
      signIns.delete(projectId);
      const project = getProject(db, projectId);
      // An app address with no dev login has nothing to sign its pictures in with: 10db offers one.
      if (project.archivedAt === null && project.appUrl !== null)
        try {
          deps.onNoSignIn?.(projectId);
          return;
        } catch (error) {
          log.warn({ projectId, err: errorText(error) }, 'no sign-in offer raised');
        }
      // With no app address left there is no sign-in to fail.
      reportSignIn({ projectId, problem: null, exitCode: null, output: '' });
    },
  });

  return {
    checkSignIn: (projectId) => checkSignIn(projectId, false),
    recheckSignIn: (projectId, fresh) => {
      schedule.recheck(projectId, fresh);
    },
    checkDevLogin,
    shootNow,
    drawMockup,
    signInForPreview,
    browserSignIn,
    previewOfTask: (taskId) => copyPreview.stateOf(taskId),
    openTaskPreview,
    cancelTaskPreview: (taskId) => copyPreview.cancel(taskId),
    laneSignIn,
    laneCopySignIn,
    bytesOf(sha256) {
      try {
        return statSync(storedPictureFile(deps.dataDir, sha256) ?? '').size;
      } catch {
        return 0;
      }
    },
    async awaitBefore(task, signal) {
      const passId = task.passId ?? null;
      askBefore(task, passId);
      if (!beforeAwaited(task.id)) return;
      // A copy task's before waits for its copy's app, up to a longer cap than the others'.
      const holds = beforeHoldsSession(beforeFactsOf(task, passId));
      await new Promise<void>((resolve) => {
        let timer: Timer | null = null;
        const finish = (): void => {
          timer?.cancel();
          signal.removeEventListener('abort', stopped);
          resolve();
        };
        // A stop ends the before too: its capture would start the stopped task's copy app.
        function stopped(): void {
          apply({ kind: 'before_stopped', taskId: task.id });
          finish();
        }
        timer = deps.clock.setTimeout(finish, holds ? BEFORE_HOLD_MAX_MS : BEFORE_WAIT_MS);
        signal.addEventListener('abort', stopped, { once: true });
        if (signal.aborted) stopped();
        beforeWaiters.set(task.id, [...(beforeWaiters.get(task.id) ?? []), finish]);
      });
    },
    outlook(taskId) {
      const task = getTask(db, taskId);
      const project = atPictureSite(getProject(db, task.projectId), passOfTask(db, task.id));
      if (project.appUrl === null)
        return {
          kind: 'none',
          cause: OutlookCause.NoAppAddress,
          why: 'The project has no app address to take pictures of',
        };
      // An after waiting for room is still owed to every destination.
      if (awaitingRoom(taskId)) return { kind: 'wait', cause: OutlookCause.AwaitingRoom };
      const reported = reportedFor(ScreenKind.After, task, null, task.passId != null);
      // A task that names no page may still get an after, of a page area its change fell in: nothing
      // waits on that capture, but its verdict and pictures are read like any other's.
      const namesPage = pictureRoutes(project, task, reported).length > 0;
      const asked = (r: CaptureRequest | null): boolean =>
        r !== null && r.kind === ScreenKind.After && r.taskId === taskId;
      // Its verdict is made when the capture ends, so a task waits on its capture, not on its pictures.
      if (namesPage && (queue.waiting.some(asked) || asked(queue.loading)))
        return { kind: 'wait', cause: OutlookCause.CaptureQueued };
      // An after whose verdict is not made yet is still owed to every destination.
      if (verdictPending(taskId)) return { kind: 'wait', cause: OutlookCause.VerdictPending };
      if (hasTaskScreen(db, taskId, ScreenKind.After))
        return { kind: 'none', cause: OutlookCause.AfterRecorded };
      if (!namesPage) {
        // An after that followed its change to a page and failed says why, as any other's does, once no try is left.
        const failedHere = afterQueued(taskId) ? undefined : afterFailedWhy.get(taskId);
        return failedHere === undefined
          ? {
              kind: 'none',
              cause: OutlookCause.NamesNoPage,
              why: 'The task names no page to take a picture of',
            }
          : {
              kind: 'skipped',
              cause: failedHere.cause,
              reason: `${failedHere.why.charAt(0).toUpperCase()}${failedHere.why.slice(1)}`,
            };
      }
      if (!takesPictures(project, task, reported, inPicturedCopy(task)))
        return {
          kind: 'skipped',
          cause: OutlookCause.CopyNotPictured,
          reason:
            'The task ran in a separate copy of the project, and 10db takes pictures only of tasks in Your folder, in a local copy, in a copy with its own app or on a page open in the UI Workbench',
        };
      // A local copy's after is taken once its change is in the project.
      const batchId = inLocalCopy(task) ? (latestWorkstreamOf(db, taskId)?.batchId ?? null) : null;
      if (batchId !== null && getBatch(db, batchId).state !== BatchState.Shipped)
        return { kind: 'later', cause: OutlookCause.LocalCopyUnshipped };
      // The capture's own reason comes first: the project's last sign-in failure may be of another capture.
      const kept = afterFailedWhy.get(taskId);
      if (kept !== undefined)
        return {
          kind: 'skipped',
          cause: kept.cause,
          reason: `${kept.why.charAt(0).toUpperCase()}${kept.why.slice(1)}`,
        };
      const failed = signInRecordOf(db, project.id);
      if (failed !== null) {
        return {
          kind: 'skipped',
          cause: OutlookCause.ProjectSignInFailing,
          reason: signInHealthSentence(project.id) ?? laneSignInProblem(failed.problem),
        };
      }
      const browser = deps.camera.status();
      if (browser.state === BrowserState.Refused)
        return {
          kind: 'skipped',
          cause: OutlookCause.BrowserUnavailable,
          reason: `The pictures browser is not available (${browser.problem})`,
        };
      // What kept a capture from being taken is held in memory only: after a restart it is not known.
      const notTaken = noAfterWhy.get(taskId);
      return notTaken === undefined
        ? {
            kind: 'none',
            cause: OutlookCause.NotKnown,
            why: 'No capture of its page was asked or recorded',
          }
        : {
            kind: 'none',
            cause: OutlookCause.CaptureNotTaken,
            why: `No picture was taken: ${notTaken}`,
          };
    },
    status(projectId) {
      const { appUrl } = getProject(db, projectId);
      if (appUrl !== null && listenPort !== null && onDaemon(appUrl, listenPort))
        return {
          browser: { state: BrowserState.Refused, problem: APP_URL_IS_DAEMON },
          signIn: signIns.get(projectId) ?? null,
        };
      const browser = deps.camera.status();
      return {
        browser: { state: browser.state, problem: browser.problem },
        signIn: signIns.get(projectId) ?? null,
      };
    },
    screens(taskId) {
      getTask(db, taskId);
      return {
        taskId,
        screens: listTaskScreens(db, taskId),
        fromGoal: goalPictures(taskId),
        beforePending: beforePending(taskId),
      };
    },
    designCheck(taskId) {
      getTask(db, taskId);
      return { checks: latestTaskDesignChecks(db, taskId) };
    },
    designCheckFile(checkId, part) {
      const check = getDesignCheck(db, checkId);
      const sha = part === 'mockup' ? check.mockupSha256 : (check.shots[part]?.sha256 ?? null);
      if (sha === null) throw new NotFoundError('design check picture', checkId);
      try {
        return readFileSync(picturePath(deps.dataDir, sha));
      } catch {
        throw new NotFoundError('design check picture', checkId);
      }
    },
    screenFile(screenId) {
      const row = getTaskScreenRow(db, screenId);
      if (row.prunedAt !== null) throw new NotFoundError('task screen', screenId);
      try {
        return readFileSync(row.storedPath);
      } catch {
        throw new NotFoundError('task screen', screenId);
      }
    },
    rehearse,
    awaitRehearsals,
    takeStoryNotes(workstreamId) {
      const lines = storyNotes.get(workstreamId) ?? [];
      storyNotes.delete(workstreamId);
      return lines;
    },
    askAgain,
    async dropPass(passId) {
      const running = current !== null && current.request.passId === passId ? current.done : null;
      apply({ kind: 'pass_dropped', passId });
      if (running !== null) await untilDropped(running);
    },
    holdCopy,
    async stop() {
      stopping = true;
      for (const taskId of [...notReadyTimers.keys()]) clearNotReadyRetry(taskId);
      for (const retry of roomRetries.values()) dropRoomWait(retry);
      unsubscribe();
      schedule.stop();
      apply({ kind: 'shutdown' });
      for (const abort of nowRuns) abort.abort();
      await Promise.allSettled([...checks.values()].map((c) => c.done));
      await current?.done;
      await Promise.allSettled([...composing.values()]);
    },
  };
}
