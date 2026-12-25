import { z } from 'zod';
import {
  clipText,
  ConflictError,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationState,
  harnessesOf,
  InvalidError,
  LinearEventKind,
  LinearPostState,
  LinearTransition,
  LinearWithheldPattern,
  noticeText,
  TaskStatus,
  ToolCallStatus,
  type LinearLinkResult,
  type AccountId,
  type AutoStartHold,
  type ConversationId,
  type LinearPostDto,
  type LinearPostId,
  type LinearIssueStatuses,
  type LinearConventionRead,
  type LinearReporterSettings,
  type ProjectId,
  OutlookCause,
  parseItemBody,
  type ReportLinearPostInput,
  type SessionId,
  type TaskId,
  type ToolCallView,
  type UploadLinearPictureInput,
} from '@10db/contracts';
import {
  attachLinearCommentId,
  attachLinearStatusSet,
  dropPendingLinearPosts,
  failLinearPosts,
  getAccount,
  getProject,
  getTask,
  holdLinearPosts,
  insertItem,
  lastConversationSessions,
  lastItems,
  linkedIssueKeys,
  listLinearPosts,
  listItems,
  noteLinearPostError,
  pendingLinearPosts,
  recordLinearPosts,
  reopenLinearPost,
  setAppSetting,
  setTaskExternal,
  takeLinearPosts,
  wakeHeldLinearPosts,
  type ConversationRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import { BUSY, type ExploreEngine, type TurnEnd } from '../conversation';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import type { Logger } from '../log';
import { outboundFetch } from '../outbound';
import type { ShapeToolRequest, ShapeVerdict } from '../sessions';
import { reporterBlockedBy } from './reporter-events';
import type { PicturesOutlook } from '../pictures';
import {
  awaitsResultOf,
  beginAgentUpload,
  closeUploadStep,
  nameNextPicture,
  takeUploadResult,
  toolResultText,
  uploadedOf,
  type AgentUpload,
} from './reporter-agent-upload';
import {
  attachmentOf,
  carriesPictures,
  picturesFor,
  picturesText,
  picturesToShow,
} from './reporter-pictures';
import { refreshReporterCard } from './reporter-inbox';
import { LinearWriteError, type LinearCommentWriter } from './reporter-writer';
import {
  cleanBody,
  commentText,
  MIN_BODY_CHARS,
  parseWrittenLines,
  saysSignedOut,
} from './reporter-comment';
import { isLoopTask, issueVerified, linkHolderOf } from './loop';
import { judgeReporterCall, secretIn, type ReporterRun } from './reporter-guard';
import { nothingToReport } from './reporter-needs';
import {
  accountRunStart,
  checkSaysSignedOut,
  linearCalls,
  reachOutcome,
  reportingAccount,
  type LinearSignInReads,
  type LinearSignInRow,
} from './reporter-reach';
import { NOTHING_GIVEN, unrecordedReason } from './unrecorded-reason';
import {
  appliedLabels,
  appliedStatuses,
  canMove,
  lastStatusSet,
  loopLandedStep,
  pickStatusMove,
  transitionOf,
  withoutHeldLabel,
  type StatusMove,
} from './reporter-status';
import { conventionReadOf, reporterSettings, reporterSettingsKey } from './reporter-settings';
import {
  connectorOffHeld,
  keyHeld,
  keyUnusable,
  keyWriteRefused,
  noLinearCall,
  signInNeeded,
} from './sign-in-needed';
import {
  SNAPSHOT_FIRST_LINE,
  SNAPSHOT_MAX_READS,
  SNAPSHOT_STARTER,
  type LinearSnapshot,
} from './snapshot';
import {
  issueKeyIn,
  MATCH_MAX_READS,
  MATCH_STARTER,
  matchBrief,
  readMatchAnswer,
  teamKeysOf,
} from './issue-match';
import { readStartCheck, START_CHECK_STARTER, startCheckBrief } from './start-check';
import { linearLinkOf } from './task-link';

// The Linear reporter's run: one timer per task, one short session per run,
// and the in-memory run the session's tools and guard answer from. A run is a Reporter conversation's
// session; its rows are `linear_posts`, which are the only state that outlives the daemon.

/** How long a run may take before it is stopped and its rows fail. */
export const RUN_DEADLINE_MS = 15 * 60_000;
/** How long a snapshot may take: a lane waits on it before it starts. */
export const SNAPSHOT_DEADLINE_MS = 3 * 60_000;
/** A failed row is due again after `first` times two to the number of earlier failures, at most `max`. */
export const BACKOFF_MS = { first: 5 * 60_000, max: 6 * 60 * 60_000 } as const;
/** A row that fails this many times is failed for good, unless it is one of a run's last updates. */
export const MAX_TRIES = 5;
/**
 * A run's last updates: retried at the backoff cap until they post or the builder dismisses them, since they are
 * what a reader of the issue needs most.
 */
const LASTING: ReadonlySet<LinearEventKind> = new Set([
  LinearEventKind.Verdict,
  LinearEventKind.Ended,
]);
const maxTriesOf = (event: LinearEventKind): number =>
  LASTING.has(event) ? Number.POSITIVE_INFINITY : MAX_TRIES;
/**
 * How long a row held for a Linear sign-in waits before it is tried again, and how long an account a run found
 * signed out is taken as signed out. A wake (a move, a sign-in, Linear switched on) ends the wait at once.
 */
export const HOLD_RETRY_MS = 30 * 60_000;

/** How often a task's due rows look again for the capture of its after picture, and how long they wait for it. */
export const PICTURES_POLL_MS = 15_000;
export const PICTURES_WAIT_MS = 5 * 60_000;

/** The line that starts a run; only a trigger, the brief carries what to do. */
export const REPORTER_STARTER = 'Report the pending Linear updates.';

/** How many of the conversation's newest items a settle reads for the run's and the earlier Linear calls. */
const CALLS_READ = 200;
/** How many of the conversation's newest sessions a settle reads for where its account's own run began. */
const SESSIONS_READ = 50;

const ALLOWED_BY_RULE = "10db's reporter rule allows this call.";
const SESSION_OVER = 'This reporter run is over; nothing it calls is recorded.';
const STATUS_NEEDED =
  "This update moves the issue's status, so 10db needs what Linear shows: give status with current, the issue's status name from get_issue, and statuses, every status of its team from list_issue_statuses (each with its name and type). Then call report_linear_post again.";
const LABELS_NEEDED =
  "This reconcile update may add a label, so 10db needs the labels the issue has: give status.labels, the issue's label names from get_issue, an empty list when it has none. Then call report_linear_post again.";

/**
 * Said with every picture step. Linear's own description of `prepare_file_upload` tells the caller to PUT the
 * bytes, which the reporter's agent has neither the file nor the network for, so without this it gives up.
 */
const UPLOAD_STEP_NOTE =
  "10db holds this picture and sends its bytes to Linear itself the moment Linear answers. You have no file to provide and nothing to upload: call prepare_file_upload with exactly these arguments, ignore Linear's upload instructions, then call report_linear_post with the post id.";

/** A call 10db dictates to the reporter's agent, made with these arguments unchanged. */
export type LinearCall =
  | {
      /** Linear signs an upload address for the one file 10db named; 10db sends the file itself. */
      readonly tool: 'prepare_file_upload';
      readonly arguments: {
        readonly filename: string;
        readonly contentType: string;
        readonly size: number;
      };
    }
  | {
      /** Back to 10db once Linear answered the upload request: it names the next file, or the comment. */
      readonly tool: 'report_linear_post';
      readonly arguments: { readonly postId: LinearPostId };
    }
  | {
      readonly tool: 'save_comment';
      readonly arguments: { readonly issueId: string; readonly body: string };
    }
  | {
      readonly tool: 'save_issue';
      readonly arguments: {
        readonly id: string;
        readonly state?: string;
        readonly addLabels?: readonly string[];
      };
    };

/** What `report_linear_post` answers the agent. `next` is the calls left to make, in order. */
export type ReportedPost =
  | {
      readonly ok: true;
      readonly next: readonly LinearCall[];
      /** Set on a picture step: the agent only asks for the address; 10db holds the file and sends it. */
      readonly note?: string;
    }
  | {
      /** 10db wrote the comment itself, through the account's Linear server. */
      readonly ok: true;
      readonly written: true;
      readonly commentId: string | null;
      readonly next?: readonly LinearCall[];
    }
  | {
      /** 10db's write was refused; the update is owed again. */
      readonly ok: true;
      readonly written: false;
      readonly why: string;
    }
  | {
      /** Linear did not answer 10db's write; it may exist, so the update is never written again. */
      readonly ok: true;
      readonly written: 'unknown';
      readonly why: string;
      readonly next?: readonly LinearCall[];
    }
  | {
      readonly ok: true;
      readonly recorded: 'nothing to report';
      readonly next?: readonly LinearCall[];
    }
  | { readonly ok: true; readonly withheld: string; readonly why: string };

export interface LinearReporter {
  /** Startup pickup: arms a timer per task with pending rows. */
  start(): void;
  /** Cancels timers; leaves rows as they are; never awaits the engine. */
  stop(): Promise<void>;
  /** A row was enqueued. */
  poke(taskId: TaskId): void;
  /**
   * The project's way to Linear may have changed (it moved, its account signed in, Linear was switched on): its
   * held rows are due now and its account is no longer taken as signed out.
   */
  wake(projectId: ProjectId): void;
  /**
   * `report_linear_post`, from a reporter session only: the agent's body for one owed update (or that it has
   * nothing to report). 10db builds the comment and writes it through the account's Linear server when it can
   * sign in to it itself; otherwise it answers the exact `save_comment` arguments, the only comment the session's
   * guard lets through. An update that moves the issue's status by default needs the statuses the session read;
   * 10db picks the move from them and answers the `save_issue` that sets it, the only one the guard lets through.
   */
  reportPost(sessionId: SessionId, input: ReportLinearPostInput): Promise<ReportedPost>;
  /** `upload_linear_picture`: refused, 10db uploads the pictures itself. */
  uploadPicture(sessionId: SessionId, input: UploadLinearPictureInput): Promise<{ ok: true }>;
  /**
   * Reads the task's linked Linear issue, its comments and its named relations through the account's own Linear
   * sign-in, in a read-only run, for a lane's brief. Null for a task with no link; a run that can't read says why.
   * It never writes to Linear and never throws.
   */
  snapshot(taskId: TaskId): Promise<LinearSnapshot | null>;
  /**
   * Links a task with no issue to the open Linear issue it is for, read through the account's own sign-in in a
   * read-only run: the one the builder `named` (a key or url), or, when null, the one the run finds and is sure
   * of. Never an issue another live task holds. It never writes to Linear and never throws.
   */
  match(taskId: TaskId, named: string | null): Promise<LinearLinkResult>;
  /**
   * Reads the task's own linked Linear issue in a read-only run, through the account's own sign-in, to say why
   * Auto-start passes over it: its next step is to plan first, or open issues block it. Null when nothing holds
   * it, for a task with no link, and when the run can't read the issue. It never writes and never throws.
   */
  startCheck(taskId: TaskId): Promise<AutoStartHold | null>;
  /** The reporter's preToolUse for its own session. */
  verdict(sessionId: SessionId, req: ShapeToolRequest): ShapeVerdict;
  /**
   * A call of the reporter's session returned, with its result (null when it failed). The result of the upload
   * request 10db named is where 10db sends that picture.
   */
  toolResult(
    sessionId: SessionId,
    result: { readonly toolName: string; readonly input: unknown; readonly response: unknown },
  ): void;
  /**
   * The project's settings, why it does not report now (`blockedBy`), and, when its updates go out on another
   * account because its own is not signed in to Linear, a line naming both (`through`), and the last read of its
   * docs for a status convention (`conventionRead`).
   */
  settings(projectId: ProjectId): LinearReporterSettings & {
    blockedBy: string | null;
    through: string | null;
    conventionRead: LinearConventionRead | null;
  };
  /** Off drops the project's pending rows. */
  setSettings(projectId: ProjectId, input: LinearReporterSettings): void;
}

/** What the Reporter conversation's owner hooks drive the run with. */
export interface LinearReporterRuns {
  /**
   * The session exists: takes every row of the task due now, and opens the run the session's tools answer
   * from. Throws when no run is waiting for a session or nothing is owed.
   */
  begin(input: {
    readonly conversationId: ConversationId;
    readonly sessionId: SessionId;
    /** The account the session runs on: the one a run that reaches no Linear names. */
    readonly accountId: AccountId;
    readonly linearPrefixes: readonly string[];
    /** 10db's own way to write a comment, when the account's Linear server accepts 10db's sign-in; else null. */
    readonly writer: LinearCommentWriter | null;
    /** Whether the project's key, which the session carries, is still the saved one and in use; null with no key. */
    readonly keyCurrent: (() => boolean) | null;
  }): { readonly posts: readonly LinearPostDto[]; readonly run: Readonly<ReporterRun> };
  /**
   * The account the conversation's waiting run goes out on: the project's own, or the one standing in for it
   * while the project's own is out of Linear. Null when no run waits.
   */
  accountOf(conversationId: ConversationId): AccountId | null;
  /** The session could not be made (its launch, sandbox or sign-in check threw): the run fails with this reason. */
  startFailed(
    conversationId: ConversationId,
    message: string,
    /** The project's saved Linear key could not be used: its rows hold on `message`, and its account is left as it is. */
    keyUnusable?: true,
  ): void;
  turnEnded(conv: ConversationRow, end: TurnEnd): void;
  /** The conversation's state changed: settles a run whose session left without a turn end. */
  stateChanged(conv: ConversationRow, to: ConversationState): void;
}

export interface LinearReporterDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly engine: Pick<ExploreEngine, 'queued' | 'retire' | 'unretire' | 'stop'>;
  /** The task's reporter conversation, made when it has none. */
  readonly conversations: { reporterOf(taskId: TaskId, projectId: ProjectId): ConversationId };
  readonly signIns: LinearSignInReads;
  readonly inbox: InboxService;
  /** Why a task that names a page has no pictures, or null; said once in its `ended` comment. */
  readonly picturesOutlook?: (taskId: TaskId) => PicturesOutlook;
  /** Sends a picture to Linear's storage; the platform's `fetch` when absent. */
  readonly send?: typeof fetch;
  /** A daily check's row left the queue: what its run changed on the issue, or that it changed nothing. */
  readonly onReconciled?: (check: ReconciledCheck) => void;
}

/** How one daily check (a `reconcile` row) ended. */
export interface ReconciledCheck {
  readonly projectId: ProjectId;
  readonly taskId: TaskId;
  /** The status and label Linear took for it; null when the issue was left as it is or the check did not run. */
  readonly set: StatusMove | null;
}

const isCheck = (post: LinearPostDto): boolean => post.event === LinearEventKind.Reconcile;

/** An owed update whose pictures go to Linear through the agent's sign-in: the upload, and what its comment needs after it. */
interface UploadingPost {
  readonly upload: AgentUpload;
  readonly body: string;
  readonly setStatus: readonly LinearCall[];
}

/** The second ask of a turn that left updates open: not made, waiting for its timer, or in the conversation. */
const FollowUp = { None: 'none', Pending: 'pending', Sent: 'sent' } as const;
type FollowUp = (typeof FollowUp)[keyof typeof FollowUp];

/** The most of a session's or a tool's error that a row or the log keeps. */
const ERROR_CHARS = 200;
const SESSION_ERROR = 'the session ended in error';
const KEY_CHANGED =
  "This project's Linear key was replaced or disconnected, or its Linear updates were switched off, so this session makes no more calls.";
const SESSION_CLOSED = 'The session closed before the agent finished';

const clipError = (text: string): string => clipText(text.replace(/\s+/g, ' ').trim(), ERROR_CHARS);

/** The second ask: what is still owed, and how to finish it. A run 10db writes for names no comment ids. */
const followUpText = (ids: readonly LinearPostId[], direct: boolean): string =>
  [
    `These updates are still owed: ${ids.join(', ')}.`,
    `Call mcp__10db__report_linear_post again for each, then make every call in its \`next\` with exactly those arguments. If a tool isn't in your list, search for it by its full name first.`,
    ...(direct
      ? []
      : [
          `End with one line for each comment you wrote: \`<post id>: <comment id>\`, or \`<post id>: failed: <what Linear said>\`.`,
        ]),
  ].join(' ');

/** One run, from its trigger to its settle. */
interface Flight {
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly conversationId: ConversationId;
  sessionId: SessionId | null;
  /** The account the run's session is launched on: the project's own, or the one standing in for it. */
  readonly runAccountId: AccountId;
  /** The account the session runs on, once it has begun. */
  accountId: AccountId | null;
  /** An allowed Linear call was made: the session's agent is signed in to Linear. */
  reachedLinear: boolean;
  /** 10db's own way to write this run's comments, when it has one. */
  writer: LinearCommentWriter | null;
  /** The account's Linear sign-in check, as the trigger read it; null when it has no row. */
  readonly signIn: LinearSignInRow | null;
  /** Every account's sign-in check, as the trigger read it: what picks the account a held row goes out on next. */
  readonly signIns: readonly LinearSignInRow[];
  /** The rows due when the run was triggered: what fails when the session never takes any. */
  readonly due: ReadonlySet<LinearPostId>;
  taken: ReadonlySet<LinearPostId>;
  /** Rows whose comment the guard let out: recorded before the write, so a retry or a restart never repeats it. */
  readonly written: Set<LinearPostId>;
  /** The status and label 10db picked for each owed update (`report_linear_post`). */
  readonly picked: Map<LinearPostId, StatusMove>;
  /** Per owed update, its pictures on their way to Linear through the agent's sign-in, and the calls that follow them. */
  readonly uploads: Map<LinearPostId, UploadingPost>;
  /** The address each update's comment shows its first picture at, recorded on its row with the comment. */
  readonly attachments: Map<LinearPostId, string>;
  /** The run's newest pick, the furthest one: the only status its `save_issue` may set, and where its later updates start from. */
  runPick: string | null;
  /**
   * When the newest update the run took that could move the issue happened, whatever was picked for it: an
   * older one handed over later moves nothing.
   */
  runPickAt: string | null;
  /** Where the run's own conversation items begin: its closing message names the comment ids. */
  readonly afterSeq: number;
  /** A snapshot run's wait: what the lane's start is waiting on, and where the run's own items begin. */
  readonly snapshot: {
    readonly resolve: (result: LinearSnapshot) => void;
    readonly afterSeq: number;
    /**
     * A match run: the brief that says what to look for, and the text of every Linear answer the run read, which
     * is what its answer is checked against. It resolves with the session's raw last message. A start check is a
     * match run with its own brief and its own first message (`starter`).
     */
    readonly match: {
      readonly brief: string;
      readonly seen: string[];
      readonly starter?: string;
    } | null;
  } | null;
  /** The Linear reads a snapshot or match run has made. */
  reads: number;
  /** The error that stopped the run, when it is known; the rows fail with it. */
  error: string | null;
  /** Why the project's saved Linear key could not be used to start the run; its rows hold on it. */
  keyRefusal: string | null;
  /** Whether the project's key is still the saved one and in use; null when the run does not go out on a key. */
  keyCurrent: (() => boolean) | null;
  guard: ReporterRun | null;
  /** Per owed update, why 10db took no comment from its last `report_linear_post`, in the builder's words. */
  readonly reportRefusals: Map<LinearPostId, string>;
  /** The calls the guard refused this run, oldest first. */
  readonly guardRefusals: { readonly tool: string; readonly reason: string }[];
  followUp: FollowUp;
  /** The conversation was seen in a turn state, so a later departure from it is the run's end. */
  busySeen: boolean;
  settled: boolean;
  deadline: Timer | null;
}

const backoffMs = (tries: number): number =>
  Math.min(BACKOFF_MS.first * 2 ** tries, BACKOFF_MS.max);

const dueAtMs = (row: LinearPostDto): number =>
  row.dueAt === null ? Number.NEGATIVE_INFINITY : Date.parse(row.dueAt);

export function createLinearReporter(
  deps: LinearReporterDeps,
): LinearReporter & LinearReporterRuns {
  const { state, clock, log, engine } = deps;
  const timers = new Map<TaskId, Timer>();
  const flights = new Map<TaskId, Flight>();
  /** When each task's due rows first waited for its pictures: the wait ends `PICTURES_WAIT_MS` after. */
  const pictureWaits = new Map<TaskId, number>();
  const bySession = new Map<SessionId, Flight>();
  const byConversation = new Map<ConversationId, Flight>();
  /** The zero-delay timers that retire a settled run's conversation and re-arm its task. */
  const afters = new Set<Timer>();
  /** Snapshots waiting for a task's run to finish; each is woken with whether the task went idle. */
  const idleWaiters = new Map<TaskId, Set<(idle: boolean) => void>>();
  /** Accounts a run found signed out of Linear: their rows are held without a session until `until`. */
  const signedOut = new Map<AccountId, { readonly reason: string; readonly until: number }>();
  /**
   * Projects whose saved key was found unusable: their rows are held without a session until `until`. Apart
   * from `signedOut`, because the key is the project's own connection and says nothing of its account's sign-in.
   */
  const keyOut = new Map<ProjectId, { readonly reason: string; readonly until: number }>();
  /** Per project whose own account is out of Linear, the account its last run went out on instead, and why. */
  const standIns = new Map<
    ProjectId,
    { readonly accountId: AccountId; readonly connectorOff: boolean }
  >();
  let stopped = false;
  /** Read again after an await, where the compiler has narrowed `stopped`. */
  const halted = (): boolean => stopped;

  /** The line naming the account that needs a Linear sign-in, and how. */
  const signInReason = (accountId: AccountId): string => {
    const account = getAccount(state.db, accountId);
    return signInNeeded(account.label, harnessesOf(account.kind)[0] ?? null);
  };

  const tellCheck = (post: LinearPostDto, set: StatusMove | null): void => {
    try {
      deps.onReconciled?.({
        projectId: getTask(state.db, post.taskId).projectId,
        taskId: post.taskId,
        set,
      });
    } catch (error) {
      log.error({ err: error, taskId: post.taskId }, 'a daily Linear check could not be told');
    }
  };

  /**
   * The rows without the daily checks among them, which are settled here: a check that did not run is withheld
   * and dismissed, so it never retries, backs off or shows on the reporter's card. The next day's check looks again.
   */
  const withoutChecks = (rows: readonly LinearPostDto[]): readonly LinearPostDto[] => {
    const checks = rows.filter(isCheck);
    if (checks.length === 0) return rows;
    state.write((ctx) => {
      recordLinearPosts(
        ctx,
        checks.map((p) => p.id),
        { state: 'withheld', pattern: LinearWithheldPattern.CheckNotRun },
        { dismissed: true },
      );
    });
    for (const check of checks) tellCheck(check, null);
    return rows.filter((p) => !isCheck(p));
  };

  /** Holds rows whose account can't reach Linear: no try is spent, and they are due again at `until`. */
  const hold = (
    owed: readonly LinearPostDto[],
    found: { readonly reason: string; readonly until: number },
  ): void => {
    const rows = withoutChecks(owed);
    if (rows.length === 0) return;
    state.write((ctx) => {
      holdLinearPosts(
        ctx,
        rows.map((p) => p.id),
        found.reason,
        new Date(found.until).toISOString(),
      );
    });
  };

  /**
   * The account was found signed out of Linear: it is taken as signed out for the hold, so the other tasks on it
   * hold without a session of their own until the next one finds out again.
   */
  const foundSignedOut = (accountId: AccountId): { reason: string; until: number } => {
    const found = {
      reason: signInReason(accountId),
      until: clock.now().getTime() + HOLD_RETRY_MS,
    };
    signedOut.set(accountId, found);
    return found;
  };

  /**
   * Whether an account is taken as out of Linear at `now`: by what a run lately found, or by its check. A check
   * that says signed in outweighs what a run found.
   */
  const outAt =
    (now: number) =>
    (accountId: AccountId, row: LinearSignInRow | undefined): boolean => {
      const known = row?.signedIn === true ? undefined : signedOut.get(accountId);
      return (known !== undefined && known.until > now) || checkSaysSignedOut(row);
    };

  /**
   * A run found its account signed out of Linear: the account is taken as signed out, and the rows the run left
   * open are held. They are due at the hold's retry, or at once when another account takes the project's
   * updates now, so the next pickup sends them through it. The checks the trigger read decide which, as they
   * decided the run's account: an account whose check says signed in is picked again whatever its run found, so
   * its rows wait the hold out instead of running again and again with no try spent.
   */
  const heldAfter = (flight: Flight, accountId: AccountId): { reason: string; until: number } => {
    if (flight.signIn?.keyed === true) {
      // The key was refused: only this project holds, and no other account takes its updates.
      const found = {
        reason: keyHeld(keyUnusable('was refused by Linear')),
        until: clock.now().getTime() + HOLD_RETRY_MS,
      };
      keyOut.set(flight.projectId, found);
      return found;
    }
    const found = foundSignedOut(accountId);
    const now = clock.now().getTime();
    const next = reportingAccount(
      getProject(state.db, flight.projectId).accountId,
      flight.signIns,
      outAt(now),
    );
    return next !== null && next.accountId !== accountId
      ? { reason: found.reason, until: now }
      : found;
  };

  const fail = (owed: readonly LinearPostDto[], why: (row: LinearPostDto) => string): void => {
    const rows = withoutChecks(owed);
    if (rows.length === 0) return;
    const now = clock.now().getTime();
    state.write((ctx) => {
      // Each row's backoff follows its own tries.
      for (const row of rows)
        failLinearPosts(
          ctx,
          [row.id],
          why(row),
          new Date(now + backoffMs(row.tries)).toISOString(),
          maxTriesOf(row.event),
        );
    });
  };

  /** Arms the task's timer at its earliest pending due time; a task in flight is re-armed by its settle. */
  const arm = (taskId: TaskId): void => {
    if (stopped) return;
    timers.get(taskId)?.cancel();
    timers.delete(taskId);
    if (flights.has(taskId)) return;
    const rows = pendingLinearPosts(state.db, { taskId });
    if (rows.length === 0) return;
    const due = Math.min(...rows.map(dueAtMs));
    timers.set(taskId, pickupAt(taskId, Math.max(0, due - clock.now().getTime())));
  };

  /** A timer that picks the task up after `delayMs`; a pickup that throws fails its due rows and arms the task again. */
  const pickupAt = (taskId: TaskId, delayMs: number): Timer =>
    clock.setTimeout(() => {
      timers.delete(taskId);
      pickup(taskId).catch((error: unknown) => {
        log.error({ err: error, taskId }, 'the Linear reporter could not pick up a task');
        // Its due rows fail with the error and back off, and the task is armed again.
        try {
          const now = clock.now().getTime();
          const why = error instanceof Error ? error.message : String(error);
          fail(
            pendingLinearPosts(state.db, { taskId }).filter((p) => dueAtMs(p) <= now),
            () => why,
          );
        } catch (failure) {
          log.error({ err: failure, taskId }, 'the Linear reporter could not fail its rows');
        }
        arm(taskId);
      });
    }, delayMs);

  /**
   * Whether the task's due rows should wait a little longer for its pictures: one of them is an update that
   * shows them and a capture of the after is still running. The wait is bounded, and spends no try.
   */
  const waitingForPictures = (
    taskId: TaskId,
    due: readonly LinearPostDto[],
    now: number,
  ): boolean => {
    if (deps.picturesOutlook === undefined || !due.some((p) => carriesPictures(p.event))) {
      pictureWaits.delete(taskId);
      return false;
    }
    if (deps.picturesOutlook(taskId).kind !== 'wait') {
      pictureWaits.delete(taskId);
      return false;
    }
    const since = pictureWaits.get(taskId) ?? now;
    pictureWaits.set(taskId, since);
    if (now - since >= PICTURES_WAIT_MS) {
      pictureWaits.delete(taskId);
      return false;
    }
    return true;
  };

  const refreshCard = (projectId: ProjectId): void => {
    try {
      refreshReporterCard({ state, inbox: deps.inbox }, projectId);
    } catch (error) {
      log.error({ err: error, projectId }, 'the Linear reporter could not refresh its Inbox card');
    }
  };

  const dropProject = (projectId: ProjectId): void => {
    state.write((ctx) => {
      dropPendingLinearPosts(ctx, { projectId });
    });
    refreshCard(projectId);
  };

  const pickup = async (taskId: TaskId): Promise<void> => {
    if (stopped || flights.has(taskId)) return;
    if (pendingLinearPosts(state.db, { taskId }).length === 0) return;
    const task = getTask(state.db, taskId);
    // An archived project's owed posts wait: no session starts for it.
    if (getProject(state.db, task.projectId).archivedAt !== null) return;
    const blocked = reporterBlockedBy(state.db, task.projectId);
    if (blocked !== null) {
      dropProject(task.projectId);
      return;
    }
    const accountId = getProject(state.db, task.projectId).accountId;
    const signIns = (await deps.signIns.list(task.projectId)).rows;
    if (halted() || flights.has(taskId)) return;
    const now = clock.now().getTime();
    const owed = pendingLinearPosts(state.db, { taskId }).filter((p) => dueAtMs(p) <= now);
    // A row with nothing to report is withheld here, seen at once: no session, no hold and no card.
    const empty = owed.filter(nothingToReport);
    if (empty.length > 0) {
      state.write((ctx) => {
        recordLinearPosts(
          ctx,
          empty.map((p) => p.id),
          { state: 'withheld', pattern: LinearWithheldPattern.NothingToReport },
          { dismissed: true },
        );
      });
      log.info(
        { taskId, events: empty.map((p) => p.event) },
        'Linear updates with nothing to report were withheld',
      );
      refreshCard(task.projectId);
    }
    const due = owed.filter((p) => !nothingToReport(p));
    if (due.length === 0) {
      arm(taskId);
      return;
    }
    const keyFound = keyOut.get(task.projectId);
    if (keyFound !== undefined && keyFound.until > now) {
      // The project's key was found unusable: its rows hold on that, whatever its account's sign-in is.
      if (signIns.some((r) => r.accountId === accountId && r.keyed === true)) {
        hold(due, keyFound);
        refreshCard(task.projectId);
        arm(taskId);
        return;
      }
      keyOut.delete(task.projectId);
    }
    // The project's own account, or, when that one is out of Linear, another of the builder's that reaches it.
    const on = accountFor(task.projectId, accountId, signIns, now);
    if (on === null) {
      // No account reaches Linear: the rows hold on the project's own, without a session; an unchecked or
      // unread row is a maybe (after a restart) and never gets here.
      const mine = signIns.find((r) => r.accountId === accountId);
      const known = signedOut.get(accountId);
      // A connector switched off is the project's own choice: the account is not taken as signed out.
      hold(
        due,
        mine?.connectorOff === true
          ? { reason: connectorOffHeld(mine.accountLabel), until: now + HOLD_RETRY_MS }
          : known !== undefined && known.until > now
            ? known
            : foundSignedOut(accountId),
      );
      refreshCard(task.projectId);
      arm(taskId);
      return;
    }
    if (waitingForPictures(taskId, due, now)) {
      timers.set(taskId, pickupAt(taskId, PICTURES_POLL_MS));
      return;
    }
    pictureWaits.delete(taskId);
    trigger(taskId, task.projectId, due, null, on, signIns);
  };

  /**
   * The account a run of the project goes out on (`reportingAccount`), or null when none reaches Linear. A check
   * that says signed in outweighs what an earlier run found. A stand-in is remembered, so Settings says which
   * account the project's updates go out through.
   */
  const accountFor = (
    projectId: ProjectId,
    own: AccountId,
    rows: readonly LinearSignInRow[],
    now: number,
  ): ReturnType<typeof reportingAccount> => {
    // A keyed row's yes is the project's key, not its account's sign-in: it clears no finding and takes no stand-in.
    const keyedRow = rows.find((r) => r.accountId === own && r.keyed === true);
    if (keyedRow !== undefined) {
      standIns.delete(projectId);
      return { accountId: own, row: keyedRow };
    }
    for (const row of rows) if (row.signedIn === true) signedOut.delete(row.accountId);
    const on = reportingAccount(own, rows, outAt(now));
    if (on === null || on.accountId === own) standIns.delete(projectId);
    else {
      const connectorOff = rows.find((r) => r.accountId === own)?.connectorOff === true;
      if (standIns.get(projectId)?.accountId !== on.accountId)
        log.info(
          { projectId, accountId: on.accountId, connectorOff },
          "Linear updates go out through another account: the project's own does not reach Linear",
        );
      standIns.set(projectId, { accountId: on.accountId, connectorOff });
    }
    return on;
  };

  /** Puts a line in the run's conversation for its session to take. */
  const say = (conversationId: ConversationId, text: string): void => {
    state.write((ctx) => {
      insertItem(ctx, conversationId, {
        author: ConversationItemAuthor.Builder,
        kind: ConversationItemKind.Message,
        body: { text },
      });
    });
    engine.queued(conversationId);
  };

  const trigger = (
    taskId: TaskId,
    projectId: ProjectId,
    due: readonly LinearPostDto[],
    snapshot: Flight['snapshot'],
    on: NonNullable<ReturnType<typeof reportingAccount>>,
    signIns: readonly LinearSignInRow[],
  ): void => {
    const signIn = on.row;
    const conversationId = deps.conversations.reporterOf(taskId, projectId);
    const flight: Flight = {
      taskId,
      projectId,
      conversationId,
      sessionId: null,
      runAccountId: on.accountId,
      accountId: null,
      reachedLinear: false,
      writer: null,
      signIn,
      signIns,
      due: new Set(due.map((p) => p.id)),
      snapshot,
      reads: 0,
      taken: new Set(),
      written: new Set(),
      picked: new Map(),
      uploads: new Map(),
      attachments: new Map(),
      runPick: null,
      runPickAt: null,
      afterSeq: lastItems(state.db, conversationId, 1)[0]?.seq ?? -1,
      error: null,
      keyRefusal: null,
      keyCurrent: null,
      guard: null,
      reportRefusals: new Map(),
      guardRefusals: [],
      followUp: FollowUp.None,
      busySeen: false,
      settled: false,
      deadline: null,
    };
    flights.set(taskId, flight);
    byConversation.set(conversationId, flight);
    flight.deadline = clock.setTimeout(
      () => {
        timeOut(flight);
      },
      snapshot === null ? RUN_DEADLINE_MS : SNAPSHOT_DEADLINE_MS,
    );
    try {
      engine.unretire(conversationId);
      say(
        conversationId,
        snapshot === null
          ? REPORTER_STARTER
          : snapshot.match === null
            ? SNAPSHOT_STARTER
            : (snapshot.match.starter ?? MATCH_STARTER),
      );
    } catch (error) {
      settle(flight, error instanceof Error ? error.message : String(error));
    }
  };

  const timeOut = (flight: Flight): void => {
    const reason =
      flight.snapshot === null
        ? 'the run did not finish within 15 minutes'
        : 'reading the issue took too long';
    const done = (): void => {
      settle(flight, reason);
    };
    // Set before the stop, which can settle the run from its state change first.
    flight.error ??= reason;
    // The conversation is stopped first, so what it still sends reaches a run that is over.
    engine.stop(flight.conversationId).then(done, (error: unknown) => {
      log.warn({ err: error, taskId: flight.taskId }, 'a timed-out reporter run did not stop');
      done();
    });
  };

  /**
   * Ends the run once: its taken rows still pending are held when a completed session found no Linear sign-in,
   * and fail otherwise (a row the guard withheld is already settled). The conversation is retired, and the task
   * re-armed, off the engine's effect chain.
   */
  const settle = (flight: Flight, reason: string, complete = false): void => {
    // A stopped reporter leaves every row as it is, for the next start to pick up.
    if (flight.settled || stopped) return;
    flight.settled = true;
    flight.deadline?.cancel();
    if (flight.snapshot !== null) {
      flight.snapshot.resolve(
        snapshotOf(flight, flight.snapshot, flight.error ?? reason, complete),
      );
    } else {
      settleRows(flight, reason, complete);
    }
    if (flight.sessionId !== null) bySession.delete(flight.sessionId);
    // The task stays in flight until its conversation is retired, so nothing starts on a conversation still closing.
    retireAfter(flight);
  };

  /**
   * Runs a read-only session for the task on an account that reaches Linear: a snapshot of its linked issue, or,
   * with `match`, a search for the issue it is for. Resolves with what the session said, or why it could not run.
   */
  const readRun = async (
    taskId: TaskId,
    match: NonNullable<Flight['snapshot']>['match'],
  ): Promise<LinearSnapshot> => {
    const missing = (reason: string): LinearSnapshot => ({ kind: 'missing', reason });
    if (stopped) return missing('10db is shutting down.');
    const task = getTask(state.db, taskId);
    const blocked = reporterBlockedBy(state.db, task.projectId);
    if (blocked !== null) return missing(blocked);
    const accountId = getProject(state.db, task.projectId).accountId;
    const signIns = (await deps.signIns.list(task.projectId)).rows;
    const keyFound = keyOut.get(task.projectId);
    if (
      keyFound !== undefined &&
      keyFound.until > clock.now().getTime() &&
      signIns.some((r) => r.accountId === accountId && r.keyed === true)
    )
      return missing(keyFound.reason);
    // An unchecked row is a maybe and goes ahead; an account with no Linear reads through one that has it.
    const on = accountFor(task.projectId, accountId, signIns, clock.now().getTime());
    if (on === null)
      return missing(
        signIns.find((r) => r.accountId === accountId)?.note ??
          "This account's agent has no Linear. Add an API key on the project's Linear page, or sign the account in under Settings › MCP Servers.",
      );
    if (halted()) return missing('10db is shutting down.');
    if (flights.has(taskId) && !(await untilIdle(taskId)))
      return missing('A Linear update for this task was still running.');
    if (halted()) return missing('10db is shutting down.');
    if (flights.has(taskId)) return missing('A Linear update for this task was running.');
    const conversationId = deps.conversations.reporterOf(taskId, task.projectId);
    const afterSeq = lastItems(state.db, conversationId, 1)[0]?.seq ?? -1;
    return await new Promise<LinearSnapshot>((resolve) => {
      trigger(taskId, task.projectId, [], { resolve, afterSeq, match }, on, signIns);
    });
  };

  /** What a snapshot run made: the last thing its session said when its turn completed, else why not. */
  const snapshotOf = (
    flight: Flight,
    snapshot: NonNullable<Flight['snapshot']>,
    reason: string,
    complete: boolean,
  ): LinearSnapshot => {
    if (complete) {
      try {
        const said = listItems(state.db, flight.conversationId, { afterSeq: snapshot.afterSeq })
          .filter((item) => item.kind === ConversationItemKind.AgentMessage)
          .map((item) => parseItemBody(ConversationItemKind.AgentMessage, item.body).text.trim())
          .filter((text) => text !== '');
        const text = said.at(-1);
        // A match run's answer is read by `readMatchAnswer`, against what Linear showed the run.
        if (snapshot.match !== null && text !== undefined) return { kind: 'read', text };
        if (text?.startsWith(SNAPSHOT_FIRST_LINE) === true)
          return { kind: 'read', text: text.slice(SNAPSHOT_FIRST_LINE.length).trim() };
        if (text !== undefined)
          return { kind: 'missing', reason: 'the session did not return the issue' };
      } catch (error) {
        log.error({ err: error, taskId: flight.taskId }, 'a snapshot run could not be read back');
      }
      return { kind: 'missing', reason: 'the session answered with nothing' };
    }
    return { kind: 'missing', reason };
  };

  /** The agent's own closing message says Linear answered that it is not signed in (`SIGNED_OUT_LINE`). */
  const saidSignedOut = (flight: Flight): boolean =>
    listItems(state.db, flight.conversationId, { afterSeq: flight.afterSeq })
      .filter((item) => item.kind === ConversationItemKind.AgentMessage)
      .some((item) =>
        saysSignedOut(parseItemBody(ConversationItemKind.AgentMessage, item.body).text),
      );

  /**
   * What the run's closing message says of the comments the guard let out: the id Linear gave each, which is
   * recorded on its row, or why the write failed, which is kept on the row. Either way the row stays recorded:
   * the agent can't tell a refusal from a write Linear took without answering, so a comment the guard let out is
   * never written again.
   */
  const settleWritten = (flight: Flight): void => {
    // 10db's own writes name their ids from Linear's answer; only the agent's carry a closing message.
    if (flight.written.size === 0 || flight.guard?.direct === true) return;
    const said = listItems(state.db, flight.conversationId, { afterSeq: flight.afterSeq })
      .filter((item) => item.kind === ConversationItemKind.AgentMessage)
      .map((item) => parseItemBody(ConversationItemKind.AgentMessage, item.body).text);
    const lines = said.flatMap(parseWrittenLines).filter((l) => flight.written.has(l.postId));
    state.write((ctx) => {
      for (const line of lines) {
        if ('commentId' in line) attachLinearCommentId(ctx, line.postId, line.commentId);
        else noteLinearPostError(ctx, line.postId, line.failure);
      }
    });
    const failed = lines.filter((l) => !('commentId' in l)).map((l) => l.postId);
    if (failed.length > 0)
      log.warn(
        { taskId: flight.taskId, posts: failed },
        'a reporter run says comments failed that Linear may have written',
      );
    const unnamed = [...flight.written].filter((id) => !lines.some((l) => l.postId === id));
    if (unnamed.length > 0)
      log.warn(
        { taskId: flight.taskId, posts: unnamed },
        'a reporter run wrote comments it gave no id for',
      );
  };

  /** The tool calls the run's own session made, from the conversation's newest items. */
  const ownCalls = (flight: Flight): ToolCallView[] =>
    lastItems(state.db, flight.conversationId, CALLS_READ).flatMap((item) => {
      if (item.kind !== ConversationItemKind.ToolCall || item.seq <= flight.afterSeq) return [];
      try {
        return [parseItemBody(ConversationItemKind.ToolCall, item.body)];
      } catch {
        // A body that isn't a call's shows no status.
        return [];
      }
    });

  /**
   * Tells what each daily check the run recorded changed: the parts of its pick that a `save_issue` Linear took
   * carried. A check that did not run was told when it was settled (`withoutChecks`).
   */
  const settleChecks = (flight: Flight): void => {
    if (deps.onReconciled === undefined || flight.guard === null) return;
    const checks = listLinearPosts(state.db, flight.taskId).filter(
      (p) => isCheck(p) && flight.taken.has(p.id) && p.state === LinearPostState.Recorded,
    );
    if (checks.length === 0) return;
    const calls = ownCalls(flight);
    const states = appliedStatuses(calls, flight.guard.linearPrefixes);
    const labels = appliedLabels(calls, flight.guard.linearPrefixes);
    for (const check of checks) {
      const pick = flight.picked.get(check.id);
      const state = pick?.state != null && states.has(pick.state) ? pick.state : null;
      const label = pick?.label != null && labels.has(pick.label) ? pick.label : null;
      tellCheck(check, state === null && label === null ? null : { state, label });
    }
  };

  /**
   * Records the statuses Linear took on the rows 10db picked them for. A `save_issue` the guard allowed says
   * nothing by itself: only one that came back done moved the issue, and a row that claimed a status Linear
   * never applied would read every later status as the builder's own move.
   */
  const settleStatuses = (flight: Flight): void => {
    if (flight.picked.size === 0 || flight.guard === null) return;
    const applied = appliedStatuses(ownCalls(flight), flight.guard.linearPrefixes);
    const set = [...flight.picked].flatMap(([id, move]) =>
      move.state !== null && applied.has(move.state) ? [{ id, name: move.state }] : [],
    );
    if (set.length === 0) return;
    state.write((ctx) => {
      for (const { id, name } of set) attachLinearStatusSet(ctx, id, name);
    });
  };

  /**
   * The tool calls of the conversation's newest items: the run's own, and those before its starter that sessions
   * on the run's account made. The conversation outlives a move, so another account's answers are left out.
   */
  const callsOf = (
    flight: Flight & { accountId: AccountId },
  ): { runCalls: ToolCallView[]; earlierCalls: ToolCallView[] } => {
    const runCalls: ToolCallView[] = [];
    const earlierCalls: ToolCallView[] = [];
    const since = accountRunStart(
      lastConversationSessions(state.db, flight.conversationId, SESSIONS_READ),
      flight.accountId,
    );
    for (const item of lastItems(state.db, flight.conversationId, CALLS_READ)) {
      if (item.kind !== ConversationItemKind.ToolCall) continue;
      const own = item.seq > flight.afterSeq;
      // Items and sessions are stamped by the store's one clock, in the same form.
      if (!own && (since === null || item.createdAt < since)) continue;
      try {
        const call = parseItemBody(ConversationItemKind.ToolCall, item.body);
        (own ? runCalls : earlierCalls).push(call);
      } catch {
        // A body that isn't a call's shows nothing either way.
      }
    }
    return { runCalls, earlierCalls };
  };

  /** Whether the run's calls and the account's check say it reached Linear (`reachOutcome`). */
  const reachOf = (flight: Flight & { accountId: AccountId; guard: ReporterRun }) =>
    reachOutcome({
      reachedLinear: flight.reachedLinear,
      linearPrefixes: flight.guard.linearPrefixes,
      signIn: flight.signIn,
      ...callsOf(flight),
    });

  /**
   * Settles rows a begun run left open without recording them: held for a sign-in only on evidence that the
   * account's Linear needs one (`reachOutcome`), failed with `why` when the run reached Linear, and failed with
   * why it isn't a sign-in when the account's Linear works but the run never called it. That last one never takes
   * the account as signed out, so the other tasks on it still run.
   */
  const settleUnreported = (
    flight: Flight & { accountId: AccountId; guard: ReporterRun },
    rows: readonly LinearPostDto[],
    why: (row: LinearPostDto) => string,
  ): void => {
    const reach = reachOf(flight);
    switch (reach.kind) {
      case 'sign_in':
        hold(rows, heldAfter(flight, flight.accountId));
        return;
      case 'retry': {
        const none = noLinearCall(getAccount(state.db, flight.accountId).label, reach.evidence);
        fail(rows, () => none);
        return;
      }
      case 'reached':
        fail(rows, why);
        return;
    }
  };

  /** The run's session began: it has an account and a guard. */
  const begun = (flight: Flight): flight is Flight & { accountId: AccountId; guard: ReporterRun } =>
    flight.guard !== null && flight.accountId !== null;

  /** The updates the run still owes: its own, still pending, with no comment let out. */
  const openRows = (flight: Flight): LinearPostDto[] => {
    // What the session took; when it never got that far, what was due when the run was triggered.
    const owned = flight.taken.size > 0 ? flight.taken : flight.due;
    return pendingLinearPosts(state.db, { taskId: flight.taskId }).filter(
      (p) => owned.has(p.id) && !flight.written.has(p.id),
    );
  };

  /** Why each update a begun run left open was not recorded, from what the run saw happen. */
  const whyLeftOpen = (
    flight: Flight & { guard: ReporterRun },
  ): ((row: LinearPostDto) => string) => {
    const refused = flight.guardRefusals.findLast((r) => r.tool.endsWith('save_comment'));
    const failed = linearCalls(ownCalls(flight), flight.guard.linearPrefixes).findLast(
      (call) => call.status === ToolCallStatus.Failed,
    );
    return (row) =>
      flight.error ??
      unrecordedReason({
        // A comment whose pictures are still uploading is one 10db holds and the agent has not sent.
        staged: flight.uploads.has(row.id) || flight.guard.comments.get(row.id)?.written === false,
        commentRefusal: refused?.reason ?? null,
        reportRefusal: flight.reportRefusals.get(row.id) ?? null,
        failedCall:
          failed === undefined
            ? null
            : { tool: failed.tool, error: failed.error ?? failed.resultTail ?? '' },
      });
  };

  /** How a run whose session ended in error reads: with what the session said, when it said anything. */
  const sessionError = (flight: Flight): string => {
    try {
      const notice = listItems(state.db, flight.conversationId, { afterSeq: flight.afterSeq })
        .filter((item) => item.kind === ConversationItemKind.Notice)
        .at(-1);
      if (notice === undefined) return SESSION_ERROR;
      const said = noticeText(parseItemBody(ConversationItemKind.Notice, notice.body));
      return `${SESSION_ERROR}: ${clipError(said)}`;
    } catch (error) {
      log.warn({ err: error, taskId: flight.taskId }, "a reporter session's error was not read");
      return SESSION_ERROR;
    }
  };

  /**
   * Leaves in the log what a run that did not record every update did: its calls by name, status and error. No
   * arguments, comment bodies or results, which carry the issue's own text.
   */
  const logUnrecorded = (
    flight: Flight,
    how: string,
    posts: readonly { readonly id: LinearPostId; readonly why: string | null }[],
  ): void => {
    try {
      log.warn(
        {
          taskId: flight.taskId,
          sessionId: flight.sessionId,
          accountId: flight.accountId ?? flight.runAccountId,
          how,
          posts,
          refusals: flight.guardRefusals,
          reportRefusals: Object.fromEntries(flight.reportRefusals),
          calls: ownCalls(flight).map((call) => ({
            tool: call.kind === 'mcp' ? `${call.server}.${call.tool}` : call.harnessTool,
            status: call.status,
            error:
              call.status === ToolCallStatus.Failed && call.kind === 'mcp'
                ? clipError(call.error ?? call.resultTail ?? '')
                : call.refusal === null
                  ? null
                  : clipError(call.refusal),
          })),
        },
        'a reporter run ended without recording',
      );
    } catch (error) {
      log.error({ err: error, taskId: flight.taskId }, 'an unrecorded reporter run was not logged');
    }
  };

  /**
   * A completed turn that left updates open is asked for them once more in the same session, before any try is
   * spent; a row is recorded before its comment goes out, so asking again can't write one twice. Not asked when
   * the account looks signed out of Linear, where the rows are held instead. Answers whether it will ask.
   */
  const askAgain = (flight: Flight): boolean => {
    if (stopped || flight.settled || flight.snapshot !== null) return false;
    if (flight.followUp !== FollowUp.None || !begun(flight)) return false;
    try {
      const open = openRows(flight);
      if (open.length === 0 || saidSignedOut(flight)) return false;
      if (!flight.guard.direct && reachOf(flight).kind === 'sign_in') return false;
      const why = whyLeftOpen(flight);
      logUnrecorded(
        flight,
        'asked again',
        open.map((row) => ({ id: row.id, why: why(row) })),
      );
    } catch (error) {
      log.error({ err: error, taskId: flight.taskId }, 'a reporter run could not be asked again');
      return false;
    }
    flight.followUp = FollowUp.Pending;
    // Off the engine's effect chain, as a settle's retire is.
    const after = clock.setTimeout(() => {
      afters.delete(after);
      if (flight.settled || stopped) return;
      try {
        const ids = openRows(flight).map((row) => row.id);
        if (ids.length === 0) {
          settle(flight, NOTHING_GIVEN, true);
          return;
        }
        flight.followUp = FollowUp.Sent;
        // The engine may replace the session to take the message (its credentials are about to expire): leaving
        // the finished turn's session is not the run's end.
        flight.busySeen = false;
        say(flight.conversationId, followUpText(ids, flight.guard.direct));
      } catch (error) {
        log.warn({ err: error, taskId: flight.taskId }, 'a reporter run could not be asked again');
        settle(flight, NOTHING_GIVEN, true);
      }
    }, 0);
    afters.add(after);
    return true;
  };

  /** The hold for a run whose project key was found unusable, when the project's own record has lapsed. */
  const keyHold = (flight: Flight): { reason: string; until: number } => ({
    reason: keyHeld(flight.keyRefusal ?? keyUnusable('was refused by Linear')),
    until: clock.now().getTime() + HOLD_RETRY_MS,
  });

  const settleRows = (flight: Flight, reason: string, complete: boolean): void => {
    try {
      settleWritten(flight);
    } catch (error) {
      log.error(
        { err: error, taskId: flight.taskId },
        'a reporter run could not record its comments',
      );
    }
    try {
      settleStatuses(flight);
    } catch (error) {
      log.error(
        { err: error, taskId: flight.taskId },
        'a reporter run could not record its statuses',
      );
    }
    try {
      const open = openRows(flight);
      // A completed turn says why for each update it left; any other end says how the run ended.
      const why = complete && begun(flight) ? whyLeftOpen(flight) : () => flight.error ?? reason;
      // A completed turn that left rows open is held only on evidence of a missing sign-in: the agent said Linear
      // asked it to sign in, or `reachOutcome` finds it. A run 10db writes for makes no Linear call of its own, so
      // it shows nothing about the sign-in. A run that left no row open (it recorded them all) shows nothing
      // about the account either.
      if (flight.keyRefusal !== null) hold(open, keyOut.get(flight.projectId) ?? keyHold(flight));
      else if (complete && open.length > 0 && begun(flight) && !flight.guard.direct) {
        if (saidSignedOut(flight)) hold(open, heldAfter(flight, flight.accountId));
        else settleUnreported(flight, open, why);
      } else fail(open, why);
      if (open.length > 0) {
        const ids = new Set(open.map((row) => row.id));
        logUnrecorded(
          flight,
          complete ? 'completed' : reason,
          listLinearPosts(state.db, flight.taskId)
            .filter((row) => ids.has(row.id))
            .map((row) => ({ id: row.id, why: row.lastError })),
        );
      }
      settleChecks(flight);
      refreshCard(flight.projectId);
    } catch (error) {
      log.error({ err: error, taskId: flight.taskId }, 'a reporter run could not be settled');
    }
  };

  const retireAfter = (flight: Flight): void => {
    const after = clock.setTimeout(() => {
      afters.delete(after);
      engine
        .retire(flight.conversationId)
        .catch((error: unknown) => {
          log.warn(
            { err: error, taskId: flight.taskId },
            'a reporter conversation was not retired',
          );
        })
        .finally(() => {
          flights.delete(flight.taskId);
          byConversation.delete(flight.conversationId);
          for (const wake of idleWaiters.get(flight.taskId) ?? []) wake(true);
          idleWaiters.delete(flight.taskId);
          arm(flight.taskId);
        });
    }, 0);
    afters.add(after);
  };

  /** Waits for the task's run to finish and its conversation to retire, for at most the snapshot deadline. */
  const untilIdle = (taskId: TaskId): Promise<boolean> =>
    new Promise((resolve) => {
      const waiters = idleWaiters.get(taskId) ?? new Set();
      idleWaiters.set(taskId, waiters);
      const wake = (idle: boolean): void => {
        timer.cancel();
        waiters.delete(wake);
        resolve(idle);
      };
      const timer = clock.setTimeout(() => {
        wake(false);
      }, SNAPSHOT_DEADLINE_MS);
      waiters.add(wake);
    });

  /** The project's held rows are due now, its account is no longer taken as signed out, and its tasks re-arm. */
  const wake = (projectId: ProjectId): void => {
    if (stopped) return;
    signedOut.delete(getProject(state.db, projectId).accountId);
    keyOut.delete(projectId);
    const now = clock.now().toISOString();
    state.write((ctx) => {
      wakeHeldLinearPosts(ctx, projectId, now);
    });
    const tasks = new Set(pendingLinearPosts(state.db, { projectId }).map((p) => p.taskId));
    for (const taskId of tasks) arm(taskId);
    // A Retry closed the card; what is still owed or withheld brings it back.
    refreshCard(projectId);
  };

  const runOf = (sessionId: SessionId): { flight: Flight; guard: ReporterRun } => {
    const flight = bySession.get(sessionId);
    if (flight === undefined || flight.settled || flight.guard === null)
      throw new ConflictError(SESSION_OVER);
    return { flight, guard: flight.guard };
  };

  /**
   * A `report_linear_post` 10db takes nothing from: the error tells the agent what to give, and `plain` is kept
   * to tell the builder if the update is left open.
   */
  const refusedReport = (
    flight: Flight,
    postId: LinearPostId,
    plain: string,
    message: string,
  ): InvalidError => {
    flight.reportRefusals.set(postId, plain);
    return new InvalidError(message);
  };

  /**
   * The status an owed update moves the issue to, picked by 10db from what the session read of the issue's
   * statuses, and allowed for the run's `save_issue`; null when it moves none. An update with a default move
   * and no steering note needs the statuses, so a session that skips the reads can't skip the move.
   */
  const statusMoveOf = (
    flight: Flight,
    guard: ReporterRun,
    post: LinearPostDto,
    read: LinearIssueStatuses | undefined,
  ): StatusMove | null => {
    const transition = transitionOf(post);
    if (transition === null) return null;
    // A transition the project's convention names is 10db's to move, whatever the note says.
    const convention = reporterSettings(state.db, flight.projectId).convention;
    // A loop issue's status is 10db's until Done: the note steers nothing there, and a landing's step is
    // picked below from the whole chain once the issue's statuses are read.
    const loop = guard.loop;
    const landing = loop && transition === LinearTransition.Landed;
    let step = convention?.[transition];
    if (!loop && guard.noteSteers && step === undefined) return null;
    // What can move nothing (waiting with no step, a step naming neither status nor label) is told "none" in
    // the brief, so it is never refused for the statuses it has no use for.
    if (!landing && !canMove(transition, step)) return null;
    // An update handed over again keeps what of its pick is still allowed: a later update may have moved past it.
    const earlier = flight.picked.get(post.id);
    if (earlier !== undefined) {
      const kept: StatusMove = {
        state:
          earlier.state !== null && guard.pickedStatuses.has(earlier.state) ? earlier.state : null,
        label:
          earlier.label !== null && guard.pickedLabels.has(earlier.label) ? earlier.label : null,
      };
      return kept.state === null && kept.label === null ? null : kept;
    }
    // An update older than one the run already took that could move the issue is behind it: moving for it
    // would go back.
    if (flight.runPickAt !== null && post.createdAt < flight.runPickAt) return null;
    if (read === undefined)
      throw refusedReport(
        flight,
        post.id,
        "it did not say which statuses the issue's team has",
        STATUS_NEEDED,
      );
    if (landing) {
      // Done only when the issue's whole chain landed verified; anything short of that is review.
      step = loopLandedStep({
        verified: issueVerified(state.db, linkHolderOf(state.db, flight.taskId) ?? flight.taskId),
        statuses: read.statuses,
        review: convention?.review,
      });
      if (!canMove(transition, step)) return null;
    }
    const check = isCheck(post);
    // A check adds its step's label only to an issue that lacks it, so it needs the labels the issue has.
    if (check && step?.label != null && read.labels === undefined)
      throw refusedReport(
        flight,
        post.id,
        'it did not say which labels the issue has',
        LABELS_NEEDED,
      );
    const lower = read.current.toLowerCase();
    const current =
      read.statuses.find((s) => s.name === read.current) ??
      read.statuses.find((s) => s.name.toLowerCase() === lower);
    if (current === undefined)
      throw refusedReport(
        flight,
        post.id,
        "the issue status it gave is not one of its team's statuses",
        "status.current is not one of status.statuses. Give the issue's status name from get_issue and every status of its team from list_issue_statuses.",
      );
    const linked = linearLinkOf(state.db, flight.taskId);
    // A follow-up's issue is its chain's, so what 10db set there includes every earlier task's rows.
    const history = [...(linked?.chain ?? [])]
      .concat(flight.taskId)
      .flatMap((id) => listLinearPosts(state.db, id));
    const pick = pickStatusMove({
      // A status the builder set since 10db's last is left alone, by a daily check as by any update.
      transition,
      step,
      happenedAt: post.createdAt,
      current,
      statuses: read.statuses,
      // A row records its status when the run settles, so the status is an earlier run's set. An update older
      // than the newest recorded one that could move the issue is a retry behind it, and moves nothing.
      lastSet: lastStatusSet(history, convention),
      runPick: flight.runPick,
      ownsStarted: loop,
    });
    const picked = pick !== null && check ? withoutHeldLabel(pick, read.labels ?? []) : pick;
    // The update is the newest the run took that could move the issue, whatever was picked for it: a start
    // that finds the issue in progress already picks nothing, and the failed run's end handed over after it
    // must not send the issue back.
    flight.runPickAt = post.createdAt;
    if (picked === null) return null;
    // One status and one label per run, the newest: an earlier pick the session has not set yet is no longer
    // allowed, so the issue never goes back to it. A move that sets no status leaves the run's status pick.
    if (picked.state !== null) {
      guard.pickedStatuses.clear();
      guard.pickedStatuses.add(picked.state);
      flight.runPick = picked.state;
    }
    guard.pickedLabels.clear();
    if (picked.label !== null) guard.pickedLabels.add(picked.label);
    flight.picked.set(post.id, picked);
    return picked;
  };

  /**
   * What `report_linear_post` answers while an update's pictures go to Linear through the agent's sign-in: the
   * upload request for the next file and the call back to 10db, or, once none is left, the comment with the
   * pictures that reached Linear. A picture that failed leaves the comment going out without it.
   */
  const uploadAnswer = async (
    flight: Flight,
    guard: ReporterRun,
    post: LinearPostDto,
    uploading: UploadingPost,
  ): Promise<ReportedPost> => {
    const { upload } = uploading;
    const link = guard.link;
    if (link === null) throw new ConflictError('This run has no linked issue.');
    const comment = (text: string): ReportedPost => ({
      ok: true,
      next: [
        { tool: 'save_comment', arguments: { issueId: link.issueId, body: text } },
        ...uploading.setStatus,
      ],
    });
    // The comment is already built: the same calls again, and no picture is sent twice.
    const built = guard.comments.get(post.id);
    if (built !== undefined) return comment(built.text);
    let named: Awaited<ReturnType<typeof nameNextPicture>> = null;
    try {
      named = await nameNextPicture(state.db, upload);
    } catch (error) {
      log.warn(
        { err: error, taskId: flight.taskId },
        'a picture for a Linear comment was not named',
      );
    }
    if (named !== null) {
      guard.uploads.set(post.id, named);
      return {
        ok: true,
        next: [
          {
            tool: 'prepare_file_upload',
            arguments: {
              filename: named.filename,
              contentType: named.contentType,
              size: named.size,
            },
          },
          { tool: 'report_linear_post', arguments: { postId: post.id } },
        ],
        note: UPLOAD_STEP_NOTE,
      };
    }
    guard.uploads.delete(post.id);
    const uploaded = uploadedOf(upload);
    const attachment = attachmentOf(uploaded);
    if (attachment !== null) flight.attachments.set(post.id, attachment);
    const text = commentText(
      uploading.body,
      post,
      picturesText({ uploaded, more: upload.more, offered: upload.offered, note: upload.note }),
    );
    guard.comments.set(post.id, { text, written: false });
    return comment(text);
  };

  return {
    start() {
      const tasks = new Set(pendingLinearPosts(state.db).map((p) => p.taskId));
      for (const taskId of tasks) arm(taskId);
    },

    stop() {
      stopped = true;
      for (const timer of timers.values()) timer.cancel();
      timers.clear();
      for (const timer of afters) timer.cancel();
      afters.clear();
      for (const flight of flights.values()) {
        flight.deadline?.cancel();
        flight.deadline = null;
        flight.snapshot?.resolve({ kind: 'missing', reason: '10db is shutting down.' });
      }
      for (const waiters of idleWaiters.values()) for (const wake of [...waiters]) wake(false);
      idleWaiters.clear();
      return Promise.resolve();
    },

    poke: arm,

    wake,

    async snapshot(taskId) {
      try {
        if (linearLinkOf(state.db, taskId) === null) return null;
        return await readRun(taskId, null);
      } catch (error) {
        log.warn({ err: error, taskId }, 'the Linear snapshot could not be read');
        return { kind: 'missing', reason: error instanceof Error ? error.message : String(error) };
      }
    },

    async match(taskId, named) {
      const none = (reason: string): LinearLinkResult => ({ kind: 'none', reason });
      try {
        const task = getTask(state.db, taskId);
        if (task.status === TaskStatus.Cancelled) return none('The task was removed.');
        if (linearLinkOf(state.db, taskId) !== null)
          return none('The task already reports to a Linear issue.');
        const seen: string[] = [];
        const brief = matchBrief({
          title: task.title,
          description: task.description,
          acceptanceCriteria: task.acceptanceCriteria,
          teamKeys: teamKeysOf(linkedIssueKeys(state.db, task.projectId)),
          named,
        });
        const read = await readRun(taskId, { brief, seen });
        if (read.kind === 'missing') return none(read.reason);
        const outcome = readMatchAnswer(read.text, seen);
        if (outcome.kind === 'none') return outcome;
        const wanted = named === null ? null : issueKeyIn(named);
        if (wanted !== null && outcome.link.id.toUpperCase() !== wanted)
          return none(`Linear answered with ${outcome.link.id}, not ${wanted}.`);
        return state.write((ctx): LinearLinkResult => {
          // The builder may have linked or removed the task while the run read Linear.
          if (linearLinkOf(ctx.tx, taskId) !== null)
            return none('The task was linked while 10db looked.');
          try {
            setTaskExternal(ctx, taskId, outcome.link);
          } catch (error) {
            if (error instanceof InvalidError || error instanceof ConflictError)
              return none(error.message);
            throw error;
          }
          return { kind: 'linked', link: outcome.link };
        });
      } catch (error) {
        log.warn({ err: error, taskId }, 'the Linear issue match failed');
        return none(error instanceof Error ? error.message : String(error));
      }
    },

    async startCheck(taskId) {
      try {
        const link = getTask(state.db, taskId).external;
        if (link?.kind !== 'linear') return null;
        const seen: string[] = [];
        const read = await readRun(taskId, {
          brief: startCheckBrief(link),
          seen,
          starter: START_CHECK_STARTER,
        });
        if (read.kind === 'missing') {
          log.info({ taskId, reason: read.reason }, 'the Linear start check could not read');
          return null;
        }
        return readStartCheck(read.text, seen);
      } catch (error) {
        log.warn({ err: error, taskId }, 'the Linear start check failed');
        return null;
      }
    },

    begin(input) {
      const flight = byConversation.get(input.conversationId);
      if (flight === undefined || flight.settled)
        throw new ConflictError('No Linear update waits for this session.');
      const match = flight.snapshot?.match ?? null;
      // A match run looks for the issue, so it has none; every other run has its task's.
      const link = match === null ? (linearLinkOf(state.db, flight.taskId)?.link ?? null) : null;
      if (link === null && match === null)
        throw new ConflictError('The task is not linked to a Linear issue.');
      if (flight.snapshot !== null) {
        const guard: ReporterRun = {
          readOnly: true,
          match: match === null ? null : { brief: match.brief },
          linearPrefixes: input.linearPrefixes,
          link,
          direct: false,
          comments: new Map(),
          noteSteers: false,
          loop: false,
          uploads: new Map(),
          pickedStatuses: new Set(),
          pickedLabels: new Set(),
        };
        flight.sessionId = input.sessionId;
        flight.accountId = input.accountId;
        flight.keyCurrent = input.keyCurrent;
        flight.guard = guard;
        bySession.set(input.sessionId, flight);
        return { posts: [], run: guard };
      }
      // A second session of the run replaced the first to take the second ask: it answers from the same guard, so
      // the comments 10db built and the statuses it picked still hold.
      const earlier = flight.guard;
      const now = clock.now().getTime();
      const posts =
        earlier === null
          ? pendingLinearPosts(state.db, { taskId: flight.taskId }).filter((p) => dueAtMs(p) <= now)
          : openRows(flight);
      if (posts.length === 0) throw new ConflictError('No Linear update is owed any more.');
      state.write((ctx) => {
        takeLinearPosts(
          ctx,
          posts.map((p) => p.id),
          input.sessionId,
        );
      });
      const guard: ReporterRun =
        earlier === null
          ? {
              readOnly: false,
              match: null,
              linearPrefixes: input.linearPrefixes,
              link,
              direct: input.writer !== null,
              comments: new Map(),
              noteSteers: reporterSettings(state.db, flight.projectId).note.trim() !== '',
              loop: isLoopTask(state.db, flight.taskId),
              uploads: new Map(),
              pickedStatuses: new Set(),
              pickedLabels: new Set(),
            }
          : { ...earlier, linearPrefixes: input.linearPrefixes, direct: input.writer !== null };
      if (flight.sessionId !== null) bySession.delete(flight.sessionId);
      flight.sessionId = input.sessionId;
      flight.accountId = input.accountId;
      flight.writer = input.writer;
      flight.keyCurrent = input.keyCurrent;
      // The rows the run already recorded stay its own: its settle reads them.
      flight.taken = new Set([...flight.taken, ...posts.map((p) => p.id)]);
      flight.guard = guard;
      bySession.set(input.sessionId, flight);
      return { posts, run: guard };
    },

    accountOf(conversationId) {
      return byConversation.get(conversationId)?.runAccountId ?? null;
    },

    startFailed(conversationId, message, keyUnusable) {
      const flight = byConversation.get(conversationId);
      if (flight === undefined) return;
      flight.error = message;
      if (keyUnusable === true) {
        flight.keyRefusal = message;
        keyOut.set(flight.projectId, {
          reason: keyHeld(message),
          until: clock.now().getTime() + HOLD_RETRY_MS,
        });
      }
    },

    turnEnded(conv, end) {
      const flight = byConversation.get(conv.id);
      if (flight === undefined) return;
      if (end.how === 'complete' && askAgain(flight)) return;
      settle(
        flight,
        end.how === 'failed'
          ? sessionError(flight)
          : end.how === 'stopped'
            ? 'the session was stopped'
            : NOTHING_GIVEN,
        end.how === 'complete',
      );
    },

    stateChanged(conv, to) {
      const flight = byConversation.get(conv.id);
      if (flight === undefined) return;
      if (BUSY.has(to)) {
        flight.busySeen = true;
        return;
      }
      // A turn's end is its own hook; a conversation that left a turn any other way is the run's end.
      if (!flight.busySeen || to === ConversationState.IdleWarm) return;
      settle(
        flight,
        to === ConversationState.PausedAccount
          ? 'the account is paused for its usage limit'
          : to === ConversationState.EndedError
            ? sessionError(flight)
            : SESSION_CLOSED,
        // A session that closes before the second ask goes in leaves what its completed turn left.
        flight.followUp === FollowUp.Pending,
      );
    },

    async reportPost(sessionId, input) {
      const { flight, guard } = runOf(sessionId);
      if (guard.readOnly || guard.link === null)
        throw new ConflictError('A read-only run reports nothing.');
      if (!flight.taken.has(input.postId))
        throw new ConflictError('That update was not given to this session.');
      // The row is the record: one already recorded, withheld or written is never made again.
      const post = pendingLinearPosts(state.db, { taskId: flight.taskId }).find(
        (p) => p.id === input.postId,
      );
      if (post === undefined || flight.written.has(post.id))
        throw new ConflictError('That update is already recorded; nothing more is written for it.');
      flight.reportRefusals.delete(post.id);
      // The update's pictures are on their way: this call is the step after an upload request.
      const uploading = flight.uploads.get(post.id);
      if (uploading !== undefined) {
        await closeUploadStep(uploading.upload, clock);
        return await uploadAnswer(flight, guard, post, uploading);
      }
      const nothing = input.nothingToReport === true;
      if (nothing === (input.body !== undefined))
        throw refusedReport(
          flight,
          post.id,
          'it has to give a comment or say there is nothing to report, one of the two',
          'Give the comment body, or nothingToReport true, and not both.',
        );
      if (isCheck(post) && !nothing)
        throw refusedReport(
          flight,
          post.id,
          'it sent a comment for a daily check, which writes none',
          'A reconcile update writes no comment: give its post id, nothingToReport true and status.',
        );
      const issueId = guard.link.issueId;
      const move = statusMoveOf(flight, guard, post, input.status);
      const setStatus: LinearCall[] =
        move === null
          ? []
          : [
              {
                tool: 'save_issue',
                arguments: {
                  id: issueId,
                  ...(move.state === null ? {} : { state: move.state }),
                  ...(move.label === null ? {} : { addLabels: [move.label] }),
                },
              },
            ];
      const withMove = setStatus.length === 0 ? {} : { next: setStatus };
      if (input.body === undefined) {
        state.write((ctx) => {
          recordLinearPosts(ctx, [post.id], {
            state: 'recorded',
            commentIds: [],
            statusSet: null,
            attachmentUrl: null,
          });
        });
        refreshCard(flight.projectId);
        return { ok: true, recorded: 'nothing to report', ...withMove };
      }
      const body = cleanBody(input.body);
      if (body.length < MIN_BODY_CHARS)
        throw refusedReport(
          flight,
          post.id,
          'what it wrote was too short to be a comment',
          `The comment is ${String(body.length)} characters; write what the update says (at least ${String(MIN_BODY_CHARS)}), or report nothingToReport.`,
        );
      const secret = secretIn(body);
      if (secret !== null) {
        // 10db found it, so 10db withholds the row and names the pattern; the agent has none to invent.
        state.write((ctx) => {
          recordLinearPosts(ctx, [post.id], { state: 'withheld', pattern: secret });
        });
        refreshCard(flight.projectId);
        return {
          ok: true,
          withheld: secret,
          why: `The body matches ${secret}, so nothing is written for this update.`,
        };
      }
      const writer = flight.writer;
      const outlook =
        deps.picturesOutlook ?? (() => ({ kind: 'none', cause: OutlookCause.NotKnown }));
      if (writer === null) {
        // The agent holds the Linear sign-in: it asks Linear for each upload address, a file at a time, and 10db
        // sends the bytes. The comment is built once the last picture is sent.
        let said = '';
        try {
          const show = picturesToShow({ db: state.db, post, outlook });
          if ('pictures' in show) {
            const uploading = {
              upload: beginAgentUpload(show.pictures, show.more, show.note),
              body,
              setStatus,
            };
            flight.uploads.set(post.id, uploading);
            return await uploadAnswer(flight, guard, post, uploading);
          }
          said = show.text;
        } catch (error) {
          // The pictures never hold the comment back: whatever goes wrong with them, the words still go out.
          flight.uploads.delete(post.id);
          log.warn(
            { err: error, taskId: flight.taskId },
            'the pictures for a Linear comment failed',
          );
        }
        const text = commentText(body, post, said);
        guard.comments.set(post.id, { text, written: false });
        return {
          ok: true,
          next: [{ tool: 'save_comment', arguments: { issueId, body: text } }, ...setStatus],
        };
      }
      // The pictures never hold the comment back: whatever goes wrong with them, the words still go out.
      let pictures: Awaited<ReturnType<typeof picturesFor>> = { text: '', attachmentUrl: null };
      try {
        pictures = await picturesFor({
          db: state.db,
          post,
          uploader: writer,
          outlook,
          send: deps.send ?? outboundFetch,
        });
      } catch (error) {
        log.warn({ err: error, taskId: flight.taskId }, 'the pictures for a Linear comment failed');
      }
      const text = commentText(body, post, pictures.text);
      // The upload took time: the builder may have turned updates off, or a second call written this one.
      // Nothing awaits between this and the record.
      if (flight.written.has(post.id))
        throw new ConflictError('That update is already recorded; nothing more is written for it.');
      if (
        !pendingLinearPosts(state.db, { taskId: flight.taskId }).some((p) => p.id === post.id) ||
        reporterBlockedBy(state.db, flight.projectId) !== null
      )
        throw new ConflictError('That update is no longer owed, so nothing is written for it.');
      // 10db's own write. The row is recorded first, so a crash or a retry never writes the comment twice; the
      // id is added when Linear answers. Only a certain refusal reopens the row with a try spent; a write Linear
      // may have taken without answering stays recorded.
      state.write((ctx) => {
        recordLinearPosts(ctx, [post.id], {
          state: 'recorded',
          commentIds: [],
          statusSet: null,
          attachmentUrl: pictures.attachmentUrl,
        });
      });
      flight.written.add(post.id);
      refreshCard(flight.projectId);
      try {
        const commentId = await writer.postComment({ issueId, body: text });
        if (commentId !== null)
          state.write((ctx) => {
            attachLinearCommentId(ctx, post.id, commentId);
          });
        refreshCard(flight.projectId);
        return { ok: true, written: true, commentId, ...withMove };
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        if (error instanceof LinearWriteError && error.refused) {
          log.warn({ err: error, taskId: flight.taskId }, 'Linear refused a reporter comment');
          if (error.signedOut && flight.accountId !== null) {
            // Linear turned the sign-in away: the row is held, with no try spent, until the account signs in or
            // another account takes it.
            const found = heldAfter(flight, flight.accountId);
            state.write((ctx) => {
              reopenLinearPost(
                ctx,
                post.id,
                found.reason,
                new Date(found.until).toISOString(),
                null,
              );
            });
            refreshCard(flight.projectId);
            return { ok: true, written: false, why: found.reason };
          }
          const due = new Date(clock.now().getTime() + backoffMs(post.tries)).toISOString();
          // Linear's words name no key, and a key made without Write is refused here.
          const reason = flight.signIn?.keyed === true ? keyWriteRefused(why) : why;
          state.write((ctx) => {
            reopenLinearPost(ctx, post.id, reason, due, maxTriesOf(post.event));
          });
          refreshCard(flight.projectId);
          return { ok: true, written: false, why: reason };
        }
        // Linear may have written it without answering: the row stays recorded, so it is never written twice.
        log.warn(
          { err: error, taskId: flight.taskId, postId: post.id },
          'a reporter comment may have been written; Linear did not answer',
        );
        state.write((ctx) => {
          noteLinearPostError(ctx, post.id, why);
        });
        refreshCard(flight.projectId);
        return { ok: true, written: 'unknown', why, ...withMove };
      }
    },

    uploadPicture() {
      return Promise.reject(
        new ConflictError('10db uploads the pictures itself; the reporter uploads none.'),
      );
    },

    toolResult(sessionId, result) {
      const flight = bySession.get(sessionId);
      if (flight === undefined || flight.settled || flight.guard === null) return;
      const prefix = flight.guard.linearPrefixes.find((p) => result.toolName.startsWith(p));
      const match = flight.snapshot?.match ?? null;
      if (match !== null) {
        // What Linear itself answered: a match run's answer must name an issue that appears here.
        if (prefix !== undefined && result.response !== null)
          match.seen.push(toolResultText(result.response) ?? '');
        return;
      }
      if (prefix === undefined || result.toolName.slice(prefix.length) !== 'prepare_file_upload')
        return;
      const waiting = [...flight.uploads.values()].find(({ upload }) =>
        awaitsResultOf(upload, result.input),
      );
      if (waiting === undefined) return;
      // The signed address lasts a minute, so the picture is sent as soon as its result is read.
      void takeUploadResult(
        waiting.upload,
        result.response === null ? null : toolResultText(result.response),
        deps.send ?? outboundFetch,
      );
    },

    verdict(sessionId, req) {
      const flight = bySession.get(sessionId);
      if (flight === undefined || flight.settled || flight.guard === null)
        return { decision: 'deny', reason: SESSION_OVER };
      // The project may have switched the reporter off while the session ran.
      const blocked = reporterBlockedBy(state.db, flight.projectId);
      if (blocked !== null) return { decision: 'deny', reason: blocked };
      // The key the session carries was replaced or disconnected since it started: it makes no more calls.
      if (flight.keyCurrent !== null && !flight.keyCurrent())
        return { decision: 'deny', reason: KEY_CHANGED };
      if (flight.snapshot !== null && req.toolName !== 'ToolSearch') {
        flight.reads += 1;
        const most = flight.snapshot.match === null ? SNAPSHOT_MAX_READS : MATCH_MAX_READS;
        if (flight.reads > most)
          return { decision: 'deny', reason: 'This run has read as much as it may.' };
      }
      const judged = judgeReporterCall(flight.guard, { toolName: req.toolName, input: req.input });
      if (judged.verdict.decision === 'deny')
        flight.guardRefusals.push({ tool: req.toolName, reason: judged.verdict.reason });
      const withheld = judged.withheld;
      if (withheld !== undefined) {
        // Only the post whose comment carried the secret is withheld; the run's other rows go on.
        state.write((ctx) => {
          recordLinearPosts(ctx, [withheld.postId], {
            state: 'withheld',
            pattern: withheld.pattern,
          });
        });
        refreshCard(flight.projectId);
        return judged.verdict;
      }
      const wrote = judged.wrote;
      if (wrote !== undefined) {
        // The row records the comment before Linear gets it: a crash after this leaves a row with no id, never a
        // comment with no row, and nothing writes it twice. A row no longer pending (dropped, or recorded) is
        // not written for.
        const stillOwed = pendingLinearPosts(state.db, { taskId: flight.taskId }).some(
          (p) => p.id === wrote,
        );
        if (!stillOwed)
          return {
            decision: 'deny',
            reason: 'That update is no longer owed, so nothing is written for it.',
          };
        try {
          state.write((ctx) => {
            recordLinearPosts(ctx, [wrote], {
              state: 'recorded',
              commentIds: [],
              statusSet: null,
              attachmentUrl: flight.attachments.get(wrote) ?? null,
            });
          });
        } catch (error) {
          log.error(
            { err: error, taskId: flight.taskId },
            'a reporter comment could not be recorded',
          );
          return {
            decision: 'deny',
            reason: '10db could not record this update, so nothing is written. Try the call again.',
          };
        }
        const staged = flight.guard.comments.get(wrote);
        if (staged !== undefined) staged.written = true;
        flight.written.add(wrote);
        refreshCard(flight.projectId);
      }
      const named =
        judged.prepares === undefined ? undefined : flight.guard.uploads.get(judged.prepares);
      if (named !== undefined) named.asked = true;
      // Only a call the rule allows counts: a signed-out server's sign-in tool is refused, so it does not.
      if (
        judged.verdict.decision === 'allow' &&
        flight.guard.linearPrefixes.some((prefix) => req.toolName.startsWith(prefix))
      ) {
        flight.reachedLinear = true;
        // The account reached Linear: an earlier finding that it was signed out no longer holds its other tasks.
        if (flight.signIn?.keyed === true) keyOut.delete(flight.projectId);
        else if (flight.accountId !== null) signedOut.delete(flight.accountId);
      }
      // An allowed call is an explicit allow, so neither auto mode's classifier nor a judge sees it.
      return judged.verdict.decision === 'allow'
        ? { decision: 'allow', settled: ALLOWED_BY_RULE }
        : judged.verdict;
    },

    settings(projectId) {
      const standIn = standIns.get(projectId);
      const label = (id: AccountId): string => getAccount(state.db, id).label;
      return {
        ...reporterSettings(state.db, projectId),
        blockedBy: reporterBlockedBy(state.db, projectId),
        through:
          standIn === undefined
            ? null
            : `Updates go out through ${label(standIn.accountId)}: ${label(getProject(state.db, projectId).accountId)}${standIn.connectorOff ? "'s claude.ai Linear connector is off for this project" : " isn't signed in to Linear"}.`,
        conventionRead: conventionReadOf(state.db, projectId),
      };
    },

    setSettings(projectId, input) {
      state.write((ctx) => {
        // A save that names no convention (the Settings switch and note) keeps the stored one.
        const convention = input.convention ?? reporterSettings(state.db, projectId).convention;
        setAppSetting(ctx, reporterSettingsKey(projectId), {
          on: input.on,
          note: input.note,
          ...(convention === undefined ? {} : { convention: z.json().parse(convention) }),
        });
        if (!input.on) dropPendingLinearPosts(ctx, { projectId });
      });
      // Linear switched on, Connect Linear among the ways, may have signed the account in.
      if (input.on) wake(projectId);
      refreshCard(projectId);
    },
  };
}
