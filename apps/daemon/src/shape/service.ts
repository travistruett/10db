import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ConflictError,
  ConversationItemKind,
  EventType,
  InvalidError,
  MilestoneMark,
  shapeFileRefusal,
  NotFoundError,
  parseItemBody,
  FigmaAction,
  figmaFileKey,
  ShapeEventKind,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeOrigin,
  ShapeProposalState,
  ShapeReviewer,
  type AccountId,
  type AccountKind,
  type ConversationFileId,
  type ConversationId,
  type ConversationItemId,
  type DecisionId,
  type Effort,
  type GoalId,
  type PrincipleId,
  type ProjectId,
  type ShapeDto,
  ShapeFileKind,
  type ChatId,
  type ShapeFileDto,
  type ShapeFindingId,
  type ShapeAcceptId,
  type FigmaPressInput,
  type ShapeAttachmentId,
  type ShapeId,
  type ShapeMessageDto,
  type ShapeModelsDto,
  type MilestoneCut,
  type ShapeProposalId,
  type ShapeStartCountsDto,
  type ShapeViewDto,
  type StartShapeInput,
  type TaskId,
} from '@10db/contracts';
import {
  countShapeFiles,
  type DbReader,
  deleteAppSetting,
  deleteFile,
  getChat,
  getFile,
  insertFiles,
  markShapeFilesTold,
  listFiles,
  listItemsOfKind,
  planIdOfChat,
  planOfChat,
  getItem,
  findShapeLinkOfGoal,
  getOneWayPaths,
  getProject,
  getShape,
  getShapeFinding,
  getShapeProposal,
  insertPlanSession,
  openChats,
  patchConversation,
  planOfConversation,
  insertShapeFile,
  insertShapeMessage,
  listPlanConversations,
  listShapeAttachments,
  listPushedTurnStarters,
  listQueuedTurnStarters,
  listShapes,
  patchShape,
  setOneWayPaths as setOneWayPathsRow,
  setShapeAttachmentApproved,
  settleOpenQuestionsOfTask,
  shapeConversation,
  type WriteContext,
} from '@10db/db';
import type { Clock } from '../clock';
import {
  createExploreEngine,
  keepPdfText,
  pdfTextPath,
  pictureLimitsFor,
  STRICTEST_LIMITS,
  type ExploreEngine,
  type PictureLimits,
} from '../conversation';
import { createEventBus, createLiveFrames, type StateStore } from '../events';
import type { Logger } from '../log';
import type { Pictures } from '../pictures';
import { mintSessionToken, type ShapeToolsFor } from '../mcp';
import type { AgentAdapter } from '../sessions';
import { refuseSecrets } from '../attachments';
import type { Hold } from '../verify';
import type { ScreenService } from '../screens';
import {
  effectiveOneWayPaths,
  gitTrackedFiles,
  oneWayNamesOf,
  type TrackedFiles,
} from './ceremony';
import { mockupImage } from './attach';
import { isMockupRow } from './mockup-rows';
import { convertProposals, type ConvertOutcome, type JoiningProblem } from './convert';
import { checkDroppedFile, readyToKeep, storeFile } from './dropped-files';
import { dropNote, editNote, restoreNote, rowLabel, unpinNote } from './edit-notes';
import { bringBackNote, openInFigmaNote } from './figma-press';
import {
  FIGMA_PRESS_TTL_MS,
  createFigmaPresses,
  fileOf,
  frameOf,
  isFigmaDesignUrl,
  openWithSystem,
} from './figma';
import { designTargets, runDesignReview } from './design-review';
import { planningSwitch } from './planning-switch';
import { createPlanParts, type PlanParts, type PlanTurnState } from './plan-parts';
import type { ShapeJev } from './jev';
import {
  rehearsalBrief,
  rehearseNote,
  reviewBrief,
  reviewNote,
  writeSpecsNote,
  type ReviewBriefEffort,
} from './policy';
import {
  dismissFinding as dismissRow,
  editedTaskKeys,
  rehearsalTasks,
  reviewEfforts,
  unrehearsedTasks,
} from './review';
import { createReviewerRuns, type ReviewerRuns } from './reviewer-runs';
import {
  dropProposal as dropRow,
  editProposal as editRow,
  restoreProposal as restoreRow,
  unpinProposal as unpinRow,
} from './rounds';
import type { ShapeLaunch } from './session-launch';
import { askTaskMerges, splitBack, stopTaskMerges, type TaskMergeJudge } from './task-merge';
import { createShapeToolHandlers, type ShapeToolDeps } from './tools';
import {
  removeDraftGoalOf,
  undoAccept,
  withdrawConvertedDecision,
  withdrawConvertedPrinciple,
  type UndoneAccept,
} from './undo';
import { buildStartCounts } from './preview';
import { buildShapeView, fileDtoOf, type ViewWorld } from './view';

// Shape spec §5.1, §5.3, §6, §11. A Plan conversation: its rows, presses and Convert, over the explore
// engine (sessions spec §6.1), which runs its session as the owner `explore-owner.ts` describes.

export type { ShapeLaunch, ShapePrepared, ShapePrepareInput } from './session-launch';

export interface ShapeServiceDeps {
  readonly state: StateStore;
  readonly adapter: AgentAdapter;
  /**
   * The explore engine that runs each conversation's session (sessions spec §6.1); Plan registers as
   * its owner. Absent, the service runs one of its own over `adapter`, `clock` and `hold`.
   */
  readonly engine?: ExploreEngine;
  readonly clock: Clock;
  readonly log: Logger;
  /** Takes the planning rules a chat's session is owed, once; see `ShapeToolDeps.owedRules`. */
  readonly owedRules?: ShapeToolDeps['owedRules'];
  /** Whether a chat's session runs no subagents; see `ShapeToolDeps.noSubagents`. */
  readonly noSubagents?: ShapeToolDeps['noSubagents'];
  /**
   * Resolves a project's launch, on `model` (an ID the account lists) or, with null, on the `plan`
   * role's, at the conversation's own `effort` or, with null, the role's; throws when its account can't
   * start a session.
   */
  launch(projectId: ProjectId, model: string | null, effort: Effort | null): ShapeLaunch;
  /** The models a conversation of the project may run on (§5.1); none offered without it. */
  readonly models?: (projectId: ProjectId) => ShapeModelsDto;
  /** Where each conversation's dropped files are kept: `<filesDir>/<shape>`. */
  readonly filesDir: string;
  /** The starter's read of a pending join, which Convert refuses a change of areas over. */
  readonly joiningProblem: JoiningProblem;
  /** How long a session idles before its process closes; 10 minutes. */
  readonly idleMs?: number;
  /** Jev's shadow decisions, told of each builder message (§9); it asks only for a project that opted in. */
  readonly jev?: ShapeJev;
  /** The files git tracks in a checkout, for the ceremony rule's one-way paths (§7); `git ls-files` by default. */
  readonly trackedFiles?: TrackedFiles;
  /** Draws the app's screens for `see_screen` (§5.5); the tool is not offered to a session without it. */
  readonly screens?: Pick<ScreenService, 'see'>;
  /**
   * The picture limits of an account kind (§5.4); `pictureLimitsFor` by default. A test gives smaller round
   * figures to exercise the budget without dropping tens of megabytes.
   */
  readonly limitsFor?: (
    kind: AccountKind,
    on?: { readonly accountId: AccountId; readonly launchId: string },
  ) => PictureLimits;
  /** Holds new turns back, as a waiting update's drain does; given to the engine the service runs. */
  readonly hold?: Hold;
  /** Draws a mock-up and shoots the app's pages for a Design review; absent, the press is refused. */
  readonly pictures?: Pick<Pictures, 'shootNow' | 'drawMockup'>;
  /** The `fetch` the Figma tools use; see `ShapeToolDeps.figmaFetch`. */
  readonly figmaFetch?: ShapeToolDeps['figmaFetch'];
  /** Opens a page in the builder's browser; `/usr/bin/open` by default. */
  readonly openUrl?: (url: string) => Promise<void>;
  /** Asked at Convert whether some of a goal's small tasks are one; absent, they are made as proposed. */
  readonly judge?: TaskMergeJudge;
}

/** A file as the input hands it over: the name the browser reported, and its bytes. */
export interface DroppedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ShapeService {
  /**
   * `start_shape` (spec §5.6): a conversation from a terminal session, its summary the builder's first
   * message and its text files kept. Starts no turn.
   */
  startFromTerminal(input: StartShapeInput): ShapeDto;
  /**
   * Keeps a dropped file (§5.4) and sends it with the next message: an image as an image block, any
   * other file as a line naming its path. Throws InvalidError, naming the file, when it is refused.
   */
  addFile(shapeId: ShapeId, file: DroppedFile): Promise<ShapeFileDto>;
  /**
   * Keeps a file dropped into a chat with or without a plan, in the plan's folder (the one a later plan takes over),
   * and records it without making a plan. Throws InvalidError, naming the file, when it is refused.
   */
  addChatFile(chatId: ChatId, file: DroppedFile): Promise<ShapeFileDto>;
  /** The files dropped into a chat, oldest first, those copied from its parent included. */
  chatFiles(chatId: ChatId): ShapeFileDto[];
  /**
   * Removes a file dropped into a chat that no message carries: its row and its copy on disk, which frees its
   * place under the cap. A picture the plan shows as a mock-up is kept. Throws NotFoundError for a file that is
   * not one this chat was given, and ConflictError for one a message carries.
   */
  removeChatFile(chatId: ChatId, fileId: ConversationFileId): void;
  /** The builder's Planning switch for a chat with a plan: off stops the drafting tools and tells the agent. */
  setPlanning(chatId: ChatId, on: boolean): void;
  /**
   * The builder's actions on a row (§6 Editing). Each is one write and reaches the next turn as a note.
   * Throws NotFoundError for a row of another conversation and ConflictError for a converted or dropped one.
   */
  editProposal(
    shapeId: ShapeId,
    id: ShapeProposalId,
    fields: Readonly<Record<string, unknown>>,
  ): void;
  unpinProposal(shapeId: ShapeId, id: ShapeProposalId, field?: string): void;
  restoreProposal(shapeId: ShapeId, id: ShapeProposalId): void;
  dropProposal(shapeId: ShapeId, id: ShapeProposalId): void;
  /**
   * Rehearse (spec §7): has the rehearsal reviewer read each proposed task that has no mark at its
   * current hash, narrowed to `proposalIds` when given: a turn in which the session launches it, or, where
   * the account's sessions run no subagents, one reviewer session per task that 10db starts. Opening the
   * Convert modal asks for it too. `nothing` when every task has its mark; `running` while a rehearsal
   * waits or runs. Throws InvalidError for an imported Plan.
   */
  rehearse(
    shapeId: ShapeId,
    proposalIds?: readonly ShapeProposalId[],
  ): { status: 'started' | 'running' | 'nothing'; tasks: number };
  /**
   * Plan review: has each goal and loose task (`proposalIds` when given, else every pending one) reviewed
   * for scope and engineering: a turn in which the session launches both reviewers, or, where the account's
   * sessions run no subagents, a scope and an engineering session that 10db starts, after a turn in which the
   * plan's session writes the specs still missing. `running` while a review waits or runs.
   */
  review(
    shapeId: ShapeId,
    proposalIds?: readonly ShapeProposalId[],
  ): { status: 'started' | 'running' | 'nothing'; tasks: number };
  /**
   * Design review: for each pending task (`proposalIds` when given) that has a mock-up and a page area,
   * draws the mock-up and shoots the page as it is now, then has them compared with the app and the project's
   * `DESIGN.md`: in a turn of the session, or, where its sessions run no subagents, in a design reviewer
   * session 10db starts. `nothing` when no task has both; `running` while a review waits or runs, or the
   * pictures are still being taken.
   */
  designReview(
    shapeId: ShapeId,
    proposalIds?: readonly ShapeProposalId[],
  ): Promise<{ status: 'started' | 'running' | 'nothing'; tasks: number }>;
  /** The picture of a mock-up image, as stored; NotFoundError when the row is no image of the plan. */
  mockupImage(
    shapeId: ShapeId,
    attachmentId: ShapeAttachmentId,
  ): { readonly bytes: Uint8Array<ArrayBuffer>; readonly mediaType: string };
  /** Approves a mock-up as the design target, or takes the approval back; a note tells the session. */
  approveAttachment(shapeId: ShapeId, attachmentId: ShapeAttachmentId, approved: boolean): void;
  /**
   * Open in Figma or Bring Back from Figma on a mock-up: a note and the ask for the session, queued as a
   * review press is. `running` while another Figma press waits or its turn runs. Throws InvalidError for
   * a Bring Back on a mock-up never sent, and NotFoundError for an attachment that is no mock-up of the plan.
   */
  figma(
    shapeId: ShapeId,
    attachmentId: ShapeAttachmentId,
    input: FigmaPressInput,
  ): { status: 'started' | 'running' };
  /** Opens a mock-up's stored Figma frame in the builder's browser. Throws InvalidError when it has none. */
  openFigmaFrame(shapeId: ShapeId, attachmentId: ShapeAttachmentId): Promise<void>;
  /**
   * Reopens a conversation with an event as a note (spec §12): the note is a transcript row a
   * proposal may cite, and with each converted row's current state it reaches the next turn. Starts no
   * turn. Throws NotFoundError for an unknown conversation.
   */
  resume(shapeId: ShapeId, event: string): ShapeMessageDto;
  /**
   * The project's one-way paths (§7) in force: what the builder set, else the 10db defaults that this
   * project has. `setOneWayPaths` replaces them (an empty list included) and answers what is in force.
   */
  oneWayPaths(projectId: ProjectId): string[];
  setOneWayPaths(projectId: ProjectId, paths: readonly string[]): string[];
  /** The builder dismisses a finding or a rehearsal question, with a one-line reason. */
  dismissFinding(shapeId: ShapeId, findingId: ShapeFindingId, how?: string): void;
  /** Interrupts the turn that is running; the queue runs next. */
  stop(shapeId: ShapeId): Promise<void>;
  /**
   * Runs the conversation on `model` from its next turn, or on the `plan` role's with null (§5.1), at `effort`
   * or, with null, the model's own default.
   * Throws InvalidError for a model the account doesn't offer and ConflictError while a turn runs or
   * waits; an idle session closes, and the next turn resumes it on the new model.
   */
  chooseModel(shapeId: ShapeId, model: string | null, effort?: Effort | null): ShapeDto;
  /** Everything the screen renders for the conversation, with where its session is. */
  view(shapeId: ShapeId): ShapeViewDto;
  /** The project's conversations, the one touched last first. */
  list(projectId: ProjectId): ShapeDto[];
  /**
   * Remove Draft Goal (spec §11), found through the conversation that made the goal. Throws
   * InvalidError for a goal no conversation made and ConflictError once a task has started.
   */
  removeDraftGoal(goalId: GoalId): void;
  /**
   * Undo Accept: takes back the plan's latest Accept in one write and never stops a run. Throws
   * InvalidError for an Accept undone or not the latest, ConflictError for a task that has a run.
   */
  undoAccept(shapeId: ShapeId, acceptId: ShapeAcceptId): UndoneAccept;
  /** What Accept and Start would do with these pending proposals: the confirm's counts. Writes nothing. */
  startCounts(shapeId: ShapeId, proposalIds: readonly ShapeProposalId[]): ShapeStartCountsDto;
  /** Withdraw Decision: a decision the conversation wrote, with the builder's reason. */
  withdrawDecision(shapeId: ShapeId, decisionId: DecisionId, reason: string): void;
  /**
   * Withdraw Principle: a principle the conversation wrote, with the builder's reason; the same
   * withdrawal the knowledge routes make. Throws ConflictError once a later principle replaced it.
   */
  withdrawPrinciple(shapeId: ShapeId, principleId: PrincipleId, reason: string): void;
  /**
   * Converts the selected proposals in one write; a turn that runs goes on. A Plan with more than five
   * milestones waiting needs the builder's `cut` of them (`judgeMilestones`). The judge is asked first
   * which of a goal's small tasks are one task.
   */
  convert(
    shapeId: ShapeId,
    proposalIds: readonly ShapeProposalId[],
    options?: { cut?: readonly MilestoneCut[] },
  ): Promise<ConvertOutcome>;
  /**
   * Split Back: takes a task Convert made from several apart again. Throws InvalidError for any other
   * task and ConflictError once it has started.
   */
  splitTask(shapeId: ShapeId, taskId: TaskId): void;
  /** The handlers the MCP endpoint serves a conversation's session. */
  readonly toolsFor: ShapeToolsFor;
  /** What a chat with a plan adds to its session, which the chat's hooks compose. */
  readonly planParts: PlanParts;
  /** The plan reviewers 10db starts as sessions of their own, where the account's sessions run no subagents. */
  readonly reviewerRuns: ReviewerRuns;
  /** Jev's shadow decisions hear a builder message of a chat with a plan; it never throws. */
  heard(conversationId: ConversationId, itemId: ConversationItemId): void;
  /** Resolves when no turn is running or queued. */
  settled(shapeId: ShapeId): Promise<void>;
  /**
   * How many conversations have a turn running or queued: Claude is answering the builder, and a
   * quit now would cut the answer off. A conversation counts once, however many turns it has queued.
   */
  turnsInProgress(): number;
  /**
   * The conversations whose turn has begun, by name: those `turnsInProgress` counts minus the ones
   * a drain or the install holds back before they started anything. An update waits for exactly
   * these, so it can say which conversation keeps it waiting.
   */
  runningTurns(): { id: ShapeId; title: string }[];
  /** Both update-status views from one plan and busy snapshot. */
  turnSnapshot(): {
    readonly inProgress: number;
    readonly running: { readonly id: ShapeId; readonly title: string }[];
  };
  /** Stops every session; what was queued waits under Send now at the next start. */
  close(): Promise<void>;
}

/** Why an imported Plan takes no rehearsal. */
const IMPORTED = 'This Plan was imported. Re-import to change it.';
/** How long a checkout's tracked files are reused before git is asked again. */
const TRACKED_FILES_TTL_MS = 30_000;
/** How long a conversation the service runs waits out a rate limit that names no reset. */
const DEFAULT_PAUSE_MS = 30 * 60_000;

export function createShapeService(deps: ShapeServiceDeps): ShapeService {
  const { state, clock, log } = deps;
  const engine =
    deps.engine ??
    createExploreEngine({
      state,
      adapter: deps.adapter,
      clock,
      log,
      dataDir: deps.filesDir,
      frames: createLiveFrames(),
      bus: createEventBus(),
      mintToken: mintSessionToken,
      accountBlocked: () => null,
      defaultPauseMs: DEFAULT_PAUSE_MS,
      ...(deps.hold === undefined ? {} : { hold: deps.hold }),
      ...(deps.idleMs === undefined ? {} : { idleMs: deps.idleMs }),
    });
  const turns = new Map<ShapeId, PlanTurnState>();
  const turnOf = (shapeId: ShapeId): PlanTurnState => {
    let turn = turns.get(shapeId);
    if (turn === undefined) {
      turn = { notes: [] };
      turns.set(shapeId, turn);
    }
    return turn;
  };
  const conversationOf = (shapeId: ShapeId): ConversationId =>
    shapeConversation(state.db, shapeId).id;
  /** A turn is in progress: the session is starting, running, waiting on a card or stopping. */
  const turnRuns = (conversation: ConversationId): boolean => engine.busy().includes(conversation);
  /** The explore conversations of the chats that have a plan. */
  const planConversations = () => listPlanConversations(state.db);
  const turnSnapshot = (): {
    readonly inProgress: number;
    readonly running: { readonly id: ShapeId; readonly title: string }[];
  } => {
    const plans = planConversations();
    const busy = new Set(engine.busy());
    const running = plans.filter((plan) => busy.has(plan.conversationId));
    return {
      inProgress: plans.filter(
        (plan) =>
          busy.has(plan.conversationId) ||
          (engine.parked(plan.conversationId) && engine.view(plan.conversationId).queued > 0),
      ).length,
      running: running.map((plan) => ({ id: plan.shapeId, title: plan.title })),
    };
  };
  /** The plans whose Design review is taking its pictures. */
  const takingPictures = new Set<ShapeId>();
  /** A press of `kind` waits or runs: queued, or handed to a session and not taken yet. */
  const pressPending = (shapeId: ShapeId, kind: ShapeEventKind): boolean => {
    const conversation = conversationOf(shapeId);
    return [
      ...listQueuedTurnStarters(state.db, conversation),
      ...listPushedTurnStarters(state.db, conversation),
    ].some(
      (item) =>
        item.kind === ConversationItemKind.ShapeEvent &&
        parseItemBody(item.kind, item.body).kind === kind,
    );
  };
  /** A mock-up of the plan, by id; NotFoundError for any other attachment. */
  const mockupOfPlan = (shapeId: ShapeId, attachmentId: ShapeAttachmentId) => {
    const row = listShapeAttachments(state.db, shapeId).find((a) => a.id === attachmentId);
    if (row === undefined || !isMockupRow(row)) throw new NotFoundError('mock-up', attachmentId);
    return row;
  };
  const say = (
    shapeId: ShapeId,
    author: ShapeMessageAuthor,
    kind: ShapeMessageKind,
    body: string,
  ): ShapeMessageDto =>
    state.write((ctx) => insertShapeMessage(ctx, shapeId, { author, kind, body }));

  const announce = (shapeId: ShapeId): void => {
    state.write((ctx) => {
      ctx.emit({
        type: EventType.ShapeChanged,
        entityType: 'shape',
        entityId: shapeId,
        data: { projectId: getShape(ctx.tx, shapeId).projectId },
      });
    });
  };
  const reviewerRuns = createReviewerRuns({
    state,
    log,
    clock,
    engine,
    announce,
    notice: (shapeId, text) => {
      say(shapeId, ShapeMessageAuthor.Note, ShapeMessageKind.Notice, text);
    },
  });
  /**
   * The Plan reviews whose plan's session is writing the missing specs first: the review press's note, and the
   * efforts its scope and engineering reviewers start on once that turn ends.
   */
  const specTurns = new Map<
    ShapeId,
    { readonly itemId: ConversationItemId; readonly effortKeys: readonly string[] }
  >();
  /** Each effort under review with its spec as written now, and its tasks in full. */
  const briefEfforts = (
    shapeId: ShapeId,
    rows: readonly { readonly effortKey: string; readonly title: string }[],
  ): ReviewBriefEffort[] => {
    const specs = new Map(
      listShapeAttachments(state.db, shapeId)
        .filter((a) => a.kind === 'spec')
        .map((a) => [a.key, a.body]),
    );
    const tasks = rehearsalTasks(state.db, shapeId);
    return rows.map((row) => ({
      effortKey: row.effortKey,
      title: row.title,
      spec: specs.get(row.effortKey) ?? null,
      tasks: tasks.filter((t) => t.effortKey === row.effortKey).map((t) => t.text),
    }));
  };
  /** Starts the scope and engineering reviewer sessions on the efforts, each over all of them. */
  const startPlanReviewers = (
    shapeId: ShapeId,
    rows: readonly { readonly effortKey: string; readonly title: string }[],
  ): void => {
    const efforts = briefEfforts(shapeId, rows);
    const effortKeys = efforts.map((e) => e.effortKey);
    reviewerRuns.start(
      shapeId,
      getShape(state.db, shapeId).projectId,
      [ShapeReviewer.Scope, ShapeReviewer.Engineering].map((slot) => ({
        slot,
        brief: reviewBrief(slot, efforts),
        effortKeys,
        tasks: [],
      })),
    );
  };

  // What the ceremony rule reads about a project: the files git tracks, kept for a short while so the
  // screen refreshing on every transcript line doesn't list a large repository each time.
  const trackedFiles = deps.trackedFiles ?? gitTrackedFiles;
  const tracked = new Map<string, { readonly at: number; readonly files: readonly string[] }>();
  const trackedOf = (repoPath: string): readonly string[] => {
    const now = clock.now().getTime();
    let held = tracked.get(repoPath);
    if (held === undefined || now - held.at > TRACKED_FILES_TTL_MS) {
      held = { at: now, files: trackedFiles(repoPath) };
      tracked.set(repoPath, held);
    }
    return held.files;
  };
  const oneWayPathsOf = (projectId: ProjectId): string[] =>
    effectiveOneWayPaths(
      getOneWayPaths(state.db, projectId),
      trackedOf(getProject(state.db, projectId).repoPath),
    );
  const worldOf = (projectId: ProjectId): ViewWorld => {
    const project = getProject(state.db, projectId);
    return {
      oneWayNames: oneWayNamesOf({
        tracked: trackedOf(project.repoPath),
        globs: oneWayPathsOf(projectId),
        areas: project.areas,
        hazards: project.hazards,
      }),
      ...(deps.models === undefined ? {} : { models: deps.models(projectId) }),
    };
  };
  const figmaPresses = createFigmaPresses(() => clock.now().getTime());
  const worldOfShape = (shapeId: ShapeId): ViewWorld => ({
    ...worldOf(getShape(state.db, shapeId).projectId),
    figmaPending: (id) => figmaPresses.pending(shapeId, id),
  });

  const limitsFor = deps.limitsFor ?? pictureLimitsFor;
  /**
   * The picture limits a conversation's next session would run under: those of the account the project's launch
   * names now. A launch that can't be resolved (its account can't start a session) is held to the strictest,
   * since the start that follows fails with the reason anyway.
   */
  const launchLimits = (shapeId: ShapeId): PictureLimits => {
    try {
      const shape = getShape(state.db, shapeId);
      const launch = deps.launch(shape.projectId, shape.model, shape.effort);
      return limitsFor(launch.account.kind, {
        accountId: getProject(state.db, shape.projectId).accountId,
        launchId: launch.model,
      });
    } catch {
      return STRICTEST_LIMITS;
    }
  };
  /**
   * Whether the plan's account runs no subagents, so 10db starts its reviewers as sessions of their own. A launch
   * that can't be resolved takes the session's path, whose turn then fails with the reason.
   */
  const separateReviewers = (shapeId: ShapeId): boolean => {
    try {
      const shape = getShape(state.db, shapeId);
      const launch = deps.launch(shape.projectId, shape.model, shape.effort);
      return !deps.adapter.capabilities(launch.account, launch.modelId).subagents;
    } catch {
      return false;
    }
  };
  const { screens } = deps;
  const toolsFor: ShapeToolsFor = (chat) =>
    createShapeToolHandlers(
      {
        state,
        // A screen is held to the limits of the account the session that asked for it runs on.
        ...(screens === undefined
          ? {}
          : {
              screens: {
                see: (id, input) => screens.see(id, input, launchLimits(id)),
              },
            }),
        world: worldOfShape,
        figmaPresses,
        ...(deps.figmaFetch === undefined ? {} : { figmaFetch: deps.figmaFetch }),
        ...(deps.openUrl === undefined ? {} : { openUrl: deps.openUrl }),
        ...(deps.owedRules === undefined ? {} : { owedRules: deps.owedRules }),
        ...(deps.noSubagents === undefined ? {} : { noSubagents: deps.noSubagents }),
        planningOff: planningSwitch.isOff,
      },
      chat,
    );

  /**
   * One builder action on a row, as one write with its transcript note: whichever of this and a
   * reconcile lands second sees the other. The note reaches Claude ahead of the next turn.
   */
  const builderAction = (
    shapeId: ShapeId,
    id: ShapeProposalId,
    act: (ctx: WriteContext, label: string) => string | null,
  ): void => {
    const note = state.write((ctx) => {
      const row = getShapeProposal(ctx.tx, id);
      if (row.shapeId !== shapeId) throw new NotFoundError('shape proposal', id);
      const text = act(ctx, rowLabel(row));
      if (text !== null)
        insertShapeMessage(ctx, shapeId, {
          author: ShapeMessageAuthor.Note,
          kind: ShapeMessageKind.Edit,
          body: text,
        });
      return text;
    });
    if (note !== null) turnOf(shapeId).notes.push(note);
  };

  // PDFs whose text is being read (each with the read it waits on), and those read at least once this run,
  // by stored path.
  const pdfReading = new Map<string, symbol>();
  const pdfTried = new Set<string>();
  let shuttingDown = false;

  /** Reads a PDF's text after the upload has answered; it only logs, and writes nothing once closing. */
  const readPdfText = (storedPath: string, name: string, bytes: Uint8Array): void => {
    const read = Symbol(name);
    pdfReading.set(storedPath, read);
    pdfTried.add(storedPath);
    const stillWanted = (): boolean =>
      !shuttingDown && pdfReading.get(storedPath) === read && existsSync(dirname(storedPath));
    void keepPdfText(storedPath, bytes, stillWanted)
      .then((written) => {
        if (written === null) log.info({ file: name }, 'a dropped PDF has no text');
      })
      .catch((error: unknown) => {
        log.warn({ err: error, file: name }, 'a dropped PDF’s text could not be read');
      })
      .finally(() => {
        if (pdfReading.get(storedPath) === read) pdfReading.delete(storedPath);
      });
  };

  /**
   * Whether a PDF's text is on its way. A PDF with no text file that this run never read (the daemon
   * restarted in the middle of reading it) is read again, once.
   */
  const pdfTextComing = (storedPath: string, name: string): boolean => {
    if (pdfReading.has(storedPath)) return true;
    if (pdfTried.has(storedPath) || shuttingDown) return false;
    try {
      readPdfText(storedPath, name, readFileSync(storedPath));
      return true;
    } catch (error) {
      pdfTried.add(storedPath);
      log.warn({ err: error, file: name }, 'a dropped PDF could not be read again');
      return false;
    }
  };

  const parts = createPlanParts({
    state,
    log,
    filesDir: deps.filesDir,
    turnOf,
    announce,
    pdfTextComing,
  });
  // A Figma press ends with the turn that took its ask (or one that has delivered it): the row stops showing it.
  // A Plan review's spec turn starts its reviewer sessions once it ends complete.
  const planParts: PlanParts = {
    ...parts,
    onTurnEnded(shapeId, end) {
      figmaPresses.endWhere(
        shapeId,
        (id) => end.starters.includes(id) || getItem(state.db, id).deliveredAt !== null,
      );
      parts.onTurnEnded(shapeId, end);
      const specTurn = specTurns.get(shapeId);
      if (specTurn === undefined || !end.starters.includes(specTurn.itemId)) return;
      specTurns.delete(shapeId);
      if (end.how !== 'complete') {
        say(
          shapeId,
          ShapeMessageAuthor.Note,
          ShapeMessageKind.Notice,
          'The scope and engineering reviewers did not start: the turn writing the specs did not finish. Press Plan review again.',
        );
        announce(shapeId);
        return;
      }
      // Efforts dropped or converted while the specs were written are left out.
      const pressed = new Set(specTurn.effortKeys);
      const efforts = reviewEfforts(state.db, shapeId).filter((r) => pressed.has(r.effortKey));
      if (efforts.length > 0) startPlanReviewers(shapeId, efforts);
      else announce(shapeId);
    },
  };

  return {
    startFromTerminal(input) {
      const made: { id: ShapeId | null } = { id: null };
      try {
        return state.write((ctx) => {
          const { shape } = insertPlanSession(ctx, {
            projectId: input.projectId,
            title: input.title,
            origin: ShapeOrigin.ClaudeCode,
            tabPosition: openChats(ctx.tx).length,
          });
          made.id = shape.id;
          insertShapeMessage(ctx, shape.id, {
            author: ShapeMessageAuthor.Note,
            kind: ShapeMessageKind.Notice,
            body: 'From a Claude Code session',
          });
          insertShapeMessage(ctx, shape.id, {
            author: ShapeMessageAuthor.Builder,
            kind: ShapeMessageKind.Text,
            body: input.summary,
          });
          for (const file of input.files) {
            const bytes = new TextEncoder().encode(file.content);
            const checked = checkDroppedFile({
              name: file.name,
              bytes,
              held: countShapeFiles(ctx.tx, shape.id),
            });
            // Inline files are text by construction; one that reads as anything else is refused.
            if (
              checked.mediaType !== ShapeFileKind.Text &&
              checked.mediaType !== ShapeFileKind.Markdown
            )
              throw new InvalidError(`${checked.name} isn't a text file`);
            insertShapeFile(ctx, {
              shapeId: shape.id,
              name: checked.name,
              mediaType: checked.mediaType,
              size: checked.bytes.length,
              storedPath: storeFile(deps.filesDir, shape.id, checked.storedName, checked.bytes),
            });
          }
          return shape;
        });
      } catch (error) {
        // The write rolled back; the files it had copied are not part of any conversation.
        if (made.id !== null)
          // oxlint-disable-next-line 10db/no-sync-tree-removal -- the checked text files this call just stored
          rmSync(join(deps.filesDir, made.id), { recursive: true, force: true });
        throw error;
      }
    },

    async addFile(shapeId, file) {
      getShape(state.db, shapeId);
      const checked = await readyToKeep(
        checkDroppedFile({
          name: file.name,
          bytes: file.bytes,
          held: countShapeFiles(state.db, shapeId),
        }),
      );
      // The session reads a text file whole, so it passes the secret check an attached file does.
      if (checked.mediaType === ShapeFileKind.Text || checked.mediaType === ShapeFileKind.Markdown)
        await refuseSecrets(checked.name, new TextDecoder().decode(checked.bytes));
      const storedPath = storeFile(deps.filesDir, shapeId, checked.storedName, checked.bytes);
      try {
        const row = state.write((ctx) => {
          // Counted again here: drops that overlap each passed the first count.
          const refusal = shapeFileRefusal({
            name: checked.name,
            size: checked.bytes.length,
            held: countShapeFiles(ctx.tx, shapeId),
          });
          if (refusal !== null) throw new InvalidError(refusal);
          return insertShapeFile(ctx, {
            shapeId,
            name: checked.name,
            mediaType: checked.mediaType,
            size: checked.bytes.length,
            storedPath,
          });
        });
        if (checked.mediaType === ShapeFileKind.Pdf)
          readPdfText(storedPath, checked.name, checked.bytes);
        return fileDtoOf(row);
      } catch (error) {
        rmSync(storedPath, { force: true });
        throw error;
      }
    },

    setPlanning(chatId, on) {
      const shapeId = planOfChat(state.db, chatId);
      if (shapeId === null || !planningSwitch.set(chatId, on)) return;
      // The chat's `planning` field changed: the screen's switch follows it.
      state.write((ctx) => {
        ctx.emit({
          type: EventType.ChatChanged,
          entityType: 'chat',
          entityId: chatId,
          data: { projectId: getChat(ctx.tx, chatId).projectId },
        });
      });
      turnOf(shapeId).notes.push(
        on
          ? 'Planning is on again: you may draft with propose_plan.'
          : 'Planning is off: the builder turned it off. Just talk; the drafting tools refuse until it is on.',
      );
    },

    async addChatFile(chatId, file) {
      const planId = planOfChat(state.db, chatId);
      if (planId !== null) return this.addFile(planId, file);
      // No plan yet: the file goes in the folder a plan would take over, and is the plan's file if one is made.
      const chat = getChat(state.db, chatId);
      const shapeId = planIdOfChat(chatId);
      const planFiles = (db: DbReader): number =>
        listFiles(db, chat.conversationId).filter((row) => row.itemId === null).length;
      const checked = await readyToKeep(
        checkDroppedFile({ name: file.name, bytes: file.bytes, held: planFiles(state.db) }),
      );
      if (checked.mediaType === ShapeFileKind.Text || checked.mediaType === ShapeFileKind.Markdown)
        await refuseSecrets(checked.name, new TextDecoder().decode(checked.bytes));
      const storedPath = storeFile(deps.filesDir, shapeId, checked.storedName, checked.bytes);
      try {
        const row = state.write((ctx) => {
          const refusal = shapeFileRefusal({
            name: checked.name,
            size: checked.bytes.length,
            held: planFiles(ctx.tx),
          });
          if (refusal !== null) throw new InvalidError(refusal);
          const [made] = insertFiles(ctx, chat.conversationId, null, [
            {
              name: checked.name,
              mediaType: checked.mediaType,
              size: checked.bytes.length,
              storedPath,
              sha256: null,
            },
          ]);
          if (made === undefined) throw new Error('insertFiles wrote no row for one file');
          // The message that carries it names it, so a plan made later does not tell the agent of it again.
          markShapeFilesTold(ctx, [made.id]);
          return made;
        });
        if (checked.mediaType === ShapeFileKind.Pdf)
          readPdfText(storedPath, checked.name, checked.bytes);
        return fileDtoOf({ ...row, shapeId });
      } catch (error) {
        rmSync(storedPath, { force: true });
        throw error;
      }
    },

    chatFiles(chatId) {
      const { conversationId } = getChat(state.db, chatId);
      const shapeId = planIdOfChat(chatId);
      return listFiles(state.db, conversationId)
        .filter((row) => row.itemId === null)
        .map((row) => fileDtoOf({ ...row, shapeId }));
    },

    removeChatFile(chatId, fileId) {
      const chat = getChat(state.db, chatId);
      const removed = state.write((ctx) => {
        const file = getFile(ctx.tx, fileId);
        // A pasted picture belongs to its message, and another chat's file is not this one's.
        if (file.conversationId !== chat.conversationId || file.itemId !== null)
          throw new NotFoundError('conversation file', fileId);
        const carried = listItemsOfKind(
          ctx.tx,
          chat.conversationId,
          ConversationItemKind.Message,
        ).some((item) =>
          parseItemBody(ConversationItemKind.Message, item.body).attached?.includes(fileId),
        );
        if (carried) throw new ConflictError(`A message already carries ${file.name}`);
        const planId = planOfChat(ctx.tx, chatId);
        if (planId !== null) {
          // The plan's mock-up reads this file for as long as the plan does.
          const shown = listShapeAttachments(ctx.tx, planId).some(
            (row) => row.kind === 'image' && row.body === fileId,
          );
          if (shown) return null;
          ctx.emit({
            type: EventType.ShapeChanged,
            entityType: 'shape',
            entityId: planId,
            data: { projectId: chat.projectId },
          });
        }
        deleteFile(ctx, fileId);
        return file;
      });
      if (removed === null) return;
      // A PDF still being read writes no text: the name may be another file's by the time it finishes.
      pdfReading.delete(removed.storedPath);
      pdfTried.delete(removed.storedPath);
      rmSync(pdfTextPath(removed.storedPath), { force: true });
      rmSync(removed.storedPath, { force: true });
    },

    editProposal(shapeId, id, fields) {
      builderAction(shapeId, id, (ctx, label) => {
        editRow(ctx, id, fields);
        // An edit to a task answers the questions the rehearsal asked of it (§7).
        for (const taskKey of editedTaskKeys(getShapeProposal(ctx.tx, id), fields))
          settleOpenQuestionsOfTask(ctx, shapeId, taskKey, 'answered by your edit');
        return editNote(label, fields);
      });
    },

    unpinProposal(shapeId, id, field) {
      builderAction(shapeId, id, (ctx, label) => {
        unpinRow(ctx, id, field);
        return unpinNote(label, field);
      });
    },

    restoreProposal(shapeId, id) {
      builderAction(shapeId, id, (ctx, label) => {
        restoreRow(ctx, id);
        return restoreNote(label);
      });
    },

    dropProposal(shapeId, id) {
      builderAction(shapeId, id, (ctx, label) => {
        if (getShapeProposal(ctx.tx, id).state === ShapeProposalState.Rejected) return null;
        dropRow(ctx, id);
        return dropNote(label);
      });
    },

    rehearse(shapeId, proposalIds) {
      if (getShape(state.db, shapeId).importedAt !== null) throw new InvalidError(IMPORTED);
      const tasks = unrehearsedTasks(state.db, shapeId, proposalIds);
      if (tasks.length === 0) return { status: 'nothing', tasks: 0 };
      if (
        pressPending(shapeId, ShapeEventKind.Rehearse) ||
        reviewerRuns.running(shapeId, ShapeReviewer.Rehearsal)
      )
        return { status: 'running', tasks: tasks.length };
      const { note, instruction } = rehearseNote(tasks);
      if (separateReviewers(shapeId)) {
        // The note only records the press; each task is read by a rehearsal session 10db starts, at its hash.
        say(shapeId, ShapeMessageAuthor.Note, ShapeMessageKind.Rehearse, note);
        reviewerRuns.start(
          shapeId,
          getShape(state.db, shapeId).projectId,
          tasks.map((t) => ({
            slot: ShapeReviewer.Rehearsal,
            brief: rehearsalBrief(t),
            effortKeys: [t.effortKey],
            tasks: [{ effortKey: t.effortKey, taskKey: t.taskKey, hash: t.hash }],
          })),
        );
        return { status: 'started', tasks: tasks.length };
      }
      // The note is a row in the transcript, and the turn lists each task at the hash it was read at.
      state.write((ctx) =>
        insertShapeMessage(ctx, shapeId, {
          author: ShapeMessageAuthor.Note,
          kind: ShapeMessageKind.Rehearse,
          body: note,
          prompt: instruction,
          rehearsing: tasks.map((t) => ({ taskKey: t.taskKey, hash: t.hash })),
        }),
      );
      engine.queued(conversationOf(shapeId));
      return { status: 'started', tasks: tasks.length };
    },

    review(shapeId, proposalIds) {
      const rows = reviewEfforts(state.db, shapeId, proposalIds);
      if (rows.length === 0) return { status: 'nothing', tasks: 0 };
      const conversation = conversationOf(shapeId);
      const specTurn = specTurns.get(shapeId);
      // A spec turn whose press no longer waits and whose turn no longer runs was taken off the queue.
      if (
        specTurn !== undefined &&
        !pressPending(shapeId, ShapeEventKind.Review) &&
        !turnRuns(conversation)
      )
        specTurns.delete(shapeId);
      if (
        pressPending(shapeId, ShapeEventKind.Review) ||
        specTurns.has(shapeId) ||
        reviewerRuns.running(shapeId, ShapeReviewer.Scope) ||
        reviewerRuns.running(shapeId, ShapeReviewer.Engineering)
      )
        return { status: 'running', tasks: rows.length };
      const { note, instruction } = reviewNote(rows);
      if (separateReviewers(shapeId)) {
        const specs = new Set(
          listShapeAttachments(state.db, shapeId)
            .filter((a) => a.kind === 'spec')
            .map((a) => a.key),
        );
        const missing = rows.filter((r) => !specs.has(r.effortKey));
        if (missing.length === 0) {
          // The note only records the press: the reviewers are sessions 10db starts, not a turn of this one.
          say(shapeId, ShapeMessageAuthor.Note, ShapeMessageKind.Review, note);
          startPlanReviewers(shapeId, rows);
          return { status: 'started', tasks: rows.length };
        }
        // The plan's own session writes the specs it owes; its reviewers start once that turn ends.
        const pressed = state.write((ctx) =>
          insertShapeMessage(ctx, shapeId, {
            author: ShapeMessageAuthor.Note,
            kind: ShapeMessageKind.Review,
            body: note,
            prompt: writeSpecsNote(missing),
          }),
        );
        specTurns.set(shapeId, {
          itemId: pressed.id,
          effortKeys: rows.map((r) => r.effortKey),
        });
        engine.queued(conversation);
        return { status: 'started', tasks: rows.length };
      }
      state.write((ctx) =>
        insertShapeMessage(ctx, shapeId, {
          author: ShapeMessageAuthor.Note,
          kind: ShapeMessageKind.Review,
          body: note,
          prompt: instruction,
        }),
      );
      engine.queued(conversationOf(shapeId));
      return { status: 'started', tasks: rows.length };
    },

    async designReview(shapeId, proposalIds) {
      const { projectId } = getShape(state.db, shapeId);
      const project = getProject(state.db, projectId);
      const targets = designTargets(state.db, shapeId, project.areas, proposalIds);
      if (targets.length === 0 || deps.pictures === undefined)
        return { status: 'nothing', tasks: 0 };
      if (
        takingPictures.has(shapeId) ||
        pressPending(shapeId, ShapeEventKind.DesignReview) ||
        reviewerRuns.running(shapeId, ShapeReviewer.Design)
      )
        return { status: 'running', tasks: targets.length };
      const separate = separateReviewers(shapeId);
      takingPictures.add(shapeId);
      const job = await runDesignReview(
        { state, pictures: deps.pictures, planFilesDir: (id) => join(deps.filesDir, id) },
        shapeId,
        project,
        targets,
        (line) => {
          say(shapeId, ShapeMessageAuthor.Note, ShapeMessageKind.Notice, line);
        },
        separate,
      ).finally(() => {
        takingPictures.delete(shapeId);
      });
      if (separate) reviewerRuns.start(shapeId, projectId, [job]);
      else engine.queued(conversationOf(shapeId));
      return { status: 'started', tasks: targets.length };
    },

    figma(shapeId, attachmentId, input) {
      const mockup = mockupOfPlan(shapeId, attachmentId);
      const { projectId } = getShape(state.db, shapeId);
      const kind =
        input.action === FigmaAction.Open
          ? ShapeMessageKind.FigmaOpen
          : ShapeMessageKind.FigmaBringBack;
      if (
        pressPending(shapeId, ShapeEventKind.FigmaOpen) ||
        pressPending(shapeId, ShapeEventKind.FigmaBringBack) ||
        figmaPresses.pending(shapeId, mockup.id) !== null
      )
        return { status: 'running' };
      const frame = frameOf(state.db, mockup.id);
      const newFile = input.action === FigmaAction.Open && input.newFile === true;
      let press;
      if (input.action === FigmaAction.Open) {
        // A new file forgets the project's draft file, the only way to replace one that was lost.
        if (newFile)
          state.write((ctx) => {
            deleteAppSetting(ctx, figmaFileKey(projectId));
          });
        press = openInFigmaNote(
          mockup,
          getProject(state.db, projectId).name,
          // A mock-up sent before keeps its frame's file; else the project's draft file.
          newFile ? null : ((frame ?? fileOf(state.db, projectId))?.fileKey ?? null),
        );
      } else {
        if (frame === null)
          throw new InvalidError(
            'That mock-up was never sent to Figma, so there is no frame to bring back.',
          );
        press = bringBackNote(mockup, frame);
      }
      const message = state.write((ctx) =>
        insertShapeMessage(ctx, shapeId, {
          author: ShapeMessageAuthor.Note,
          kind,
          body: press.note,
          prompt: press.instruction,
        }),
      );
      // The mark is what lets the session's Figma tool run, once; it ends with the turn that took the ask,
      // and lapses by itself when no turn does.
      figmaPresses.add(shapeId, mockup.id, input.action, message.id);
      setTimeout(() => {
        if (figmaPresses.pending(shapeId, mockup.id) === null) announce(shapeId);
      }, FIGMA_PRESS_TTL_MS + 1000).unref();
      engine.queued(conversationOf(shapeId));
      return { status: 'started' };
    },

    async openFigmaFrame(shapeId, attachmentId) {
      const mockup = mockupOfPlan(shapeId, attachmentId);
      const frame = frameOf(state.db, mockup.id);
      if (frame === null || !isFigmaDesignUrl(frame.fileUrl))
        throw new InvalidError('That mock-up has no Figma frame to open.');
      await (deps.openUrl ?? openWithSystem)(frame.fileUrl);
    },

    mockupImage: (shapeId, attachmentId) => mockupImage(state.db, shapeId, attachmentId),

    approveAttachment(shapeId, attachmentId, approved) {
      state.write((ctx) => {
        setShapeAttachmentApproved(ctx, shapeId, attachmentId, approved);
      });
      turnOf(shapeId).notes.push(
        approved
          ? 'The builder approved a mock-up as the design target.'
          : 'The builder took back the approval of a mock-up.',
      );
    },

    resume(shapeId, event) {
      getShape(state.db, shapeId);
      const message = say(shapeId, ShapeMessageAuthor.Note, ShapeMessageKind.Event, event);
      // Only the event: every turn works out what Convert made as it starts, so a note queued here
      // would go stale before it was sent.
      turnOf(shapeId).notes.push(`[m:${message.id}] ${event}`);
      return message;
    },

    oneWayPaths: oneWayPathsOf,

    setOneWayPaths(projectId, paths) {
      state.write((ctx) => {
        getProject(ctx.tx, projectId);
        setOneWayPathsRow(ctx, projectId, paths);
      });
      return oneWayPathsOf(projectId);
    },

    dismissFinding(shapeId, findingId, how) {
      const note = state.write((ctx) => {
        const finding = getShapeFinding(ctx.tx, findingId);
        dismissRow(ctx, shapeId, findingId, how ?? 'dismissed by you');
        const body = `The builder dismissed the ${finding.reviewer} ${finding.kind === 'question' ? 'question' : 'finding'} on ${finding.taskKey ?? finding.effortKey}: ${finding.text}`;
        insertShapeMessage(ctx, shapeId, {
          author: ShapeMessageAuthor.Note,
          kind: ShapeMessageKind.Edit,
          body,
        });
        return body;
      });
      turnOf(shapeId).notes.push(note);
    },

    chooseModel(shapeId, model, effort = null) {
      const { projectId } = getShape(state.db, shapeId);
      const offered = (deps.models?.(projectId).offered ?? []).map((o) => o.model);
      if (model !== null && !offered.includes(model))
        throw new InvalidError(
          `${model} is not a model this project's account offers; choose one of ${offered.join(', ') || 'none'}.`,
        );
      const conversation = conversationOf(shapeId);
      if (turnRuns(conversation) || engine.view(conversation).queued > 0)
        throw new ConflictError(
          'The model changes between turns: wait for the turn to end, or stop it, then choose again.',
        );
      const shape = state.write((ctx) => {
        patchConversation(ctx, shapeConversation(ctx.tx, shapeId).id, { effort });
        return patchShape(ctx, shapeId, {});
      });
      // The engine switches a warm session for its next turn, and notes the change once it has.
      void engine
        .modelChanged(conversation, model)
        .then(
          () => {
            announce(shapeId);
          },
          (error: unknown) => {
            log.warn({ err: error, shapeId }, 'the conversation’s model could not be changed');
            // The old pick is back: the screen shows it again.
            announce(shapeId);
          },
        )
        // A change that settles once the store has closed has no screen left to tell.
        .catch((error: unknown) => {
          log.warn({ err: error, shapeId }, 'the conversation’s model change could not be shown');
        });
      return { ...shape, model };
    },

    view(shapeId) {
      const conversation = conversationOf(shapeId);
      const live = engine.view(conversation);
      return buildShapeView(
        state.db,
        shapeId,
        {
          running: turnRuns(conversation),
          queued: live.queued,
          proposing: pressPending(shapeId, ShapeEventKind.Propose),
          rehearsing:
            pressPending(shapeId, ShapeEventKind.Rehearse) ||
            reviewerRuns.running(shapeId, ShapeReviewer.Rehearsal),
          waitingForUpdate: engine.parked(conversation) && live.queued > 0,
        },
        worldOfShape(shapeId),
        clock.now(),
      );
    },

    list: (projectId) =>
      listShapes(state.db, projectId).sort(
        (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      ),

    removeDraftGoal(goalId) {
      state.write((ctx) => {
        const link = findShapeLinkOfGoal(ctx.tx, goalId);
        if (link === undefined)
          throw new InvalidError(`${goalId} is not a goal a conversation made`);
        removeDraftGoalOf(ctx, link.shapeId, goalId);
      });
    },

    undoAccept(shapeId, acceptId) {
      return state.write((ctx) => undoAccept(ctx, shapeId, acceptId));
    },

    startCounts(shapeId, proposalIds) {
      return buildStartCounts(state.db, shapeId, proposalIds, clock.now());
    },

    withdrawDecision(shapeId, decisionId, reason) {
      state.write((ctx) => {
        withdrawConvertedDecision(ctx, shapeId, decisionId, reason);
        ctx.emit({
          type: EventType.ShapeChanged,
          entityType: 'shape',
          entityId: shapeId,
          data: { projectId: getShape(ctx.tx, shapeId).projectId },
        });
      });
    },

    withdrawPrinciple(shapeId, principleId, reason) {
      state.write((ctx) => {
        withdrawConvertedPrinciple(ctx, shapeId, principleId, reason);
        ctx.emit({
          type: EventType.ShapeChanged,
          entityType: 'shape',
          entityId: shapeId,
          data: { projectId: getShape(ctx.tx, shapeId).projectId },
        });
      });
    },

    async stop(shapeId) {
      await engine.stop(conversationOf(shapeId));
    },

    async convert(shapeId, proposalIds, options) {
      const needed = (options?.cut ?? []).filter((c) => c.mark === MilestoneMark.Needed);
      const merges =
        deps.judge === undefined
          ? []
          : await askTaskMerges(
              deps.judge,
              state.db,
              shapeId,
              new Set([...proposalIds, ...needed.map((c) => c.proposalId)]),
            );
      // One write: a turn that runs goes on, and reads the rows as they stand when it next looks.
      try {
        return state.write((ctx) => {
          const outcome = convertProposals(
            ctx,
            shapeId,
            proposalIds,
            deps.joiningProblem,
            options?.cut,
            merges,
          );
          if (outcome.ok && outcome.createdNow > 0)
            insertShapeMessage(ctx, shapeId, {
              author: ShapeMessageAuthor.Note,
              kind: ShapeMessageKind.Event,
              body: `Converted ${String(outcome.createdNow)} ${outcome.createdNow === 1 ? 'proposal' : 'proposals'}`,
            });
          return outcome;
        });
      } catch (error) {
        if (merges.length > 0)
          state.write((ctx) => {
            stopTaskMerges(ctx, merges);
          });
        throw error;
      }
    },

    splitTask(shapeId, taskId) {
      state.write((ctx) => {
        splitBack(ctx, shapeId, taskId, deps.joiningProblem);
      });
    },

    toolsFor,
    planParts,
    reviewerRuns,
    heard(conversationId, itemId) {
      const shapeId = planOfConversation(state.db, conversationId);
      if (shapeId !== null) void deps.jev?.heard(shapeId, itemId);
    },
    settled: (shapeId) => engine.settled(conversationOf(shapeId)),

    turnsInProgress() {
      return turnSnapshot().inProgress;
    },

    runningTurns() {
      return turnSnapshot().running;
    },

    turnSnapshot,

    async close() {
      shuttingDown = true;
      reviewerRuns.stop();
      await engine.close();
    },
  };
}
