import type { InboxItemId } from '@10db/contracts';
import {
  agentAnswererOf,
  ASSUMED_OPTION_DETAIL,
  AreaRole,
  cardTitleFor,
  CardDecider,
  CheckpointKind,
  ClaimKind,
  currentStep,
  DecisionRule,
  decisionDetail,
  EventType,
  InvalidError,
  NO_TAGS,
  isParkChoice,
  PARK_TASK_OPTION,
  blockingFindings,
  classesBeingFixed,
  findingsRefusal,
  FollowUpHarm,
  KnowledgeKindFilter,
  MAX_FOLLOW_UPS,
  MAX_STEP_FINDINGS,
  MAX_STEP_SUMMARY,
  McpToolName,
  McpToolOutputs,
  MergeBaseResult,
  NOTE_FRICTION_DESCRIPTION,
  NotFoundError,
  PageAnswer,
  PrincipleDraft,
  ProposalKind,
  QUESTION_CATEGORY_HINTS,
  QuestionCategory,
  BuilderOwns,
  PROPOSAL_ATTACH_FILES,
  PROPOSAL_ATTACH_TASK_DETAIL,
  REVIEW_ROLES,
  reviewRound,
  Verdict,
  StoryStatus,
  refuseRigorBelowKinds,
  RigorBelowKindError,
  RigorSource,
  rigorTitle,
  StepRole,
  TaskFiledBy,
  TaskStatus,
  ToolAccess,
  JudgeKind,
  HandoffCause,
  JudgeOutcome,
  isJudgeDoubt,
  SkipKind,
  Urgency,
  WorkspaceMode,
  withBrief,
  withKindsNamed,
  type BatchId,
  type KeepAnswer,
  type InboxOption,
  type McpToolInputs,
  type ProjectId,
  type SessionId,
  type TaskId,
  type TaskMessageId,
  type TaskDto,
  type WorkstreamId,
  keptRoute,
  pageAreaRoutes,
  firstFew,
} from '@10db/contracts';
import {
  addPrerequisite,
  activeClaims,
  dependencyWaits,
  findOpenProposalCard,
  findToolOp,
  FollowUpOrigin,
  getAppSetting,
  setAppSetting,
  getProposal,
  proposalSourceTask,
  recordJudgeOutcome,
  answeredNoCandidates,
  getBatch,
  getProject,
  getSmallProposalLimit,
  getSession,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  listTaskAttachments,
  onboardingProjectOf,
  insertDecision,
  insertDeviation,
  insertEvidence,
  insertHandoff,
  insertFollowUpTask,
  insertAssumption,
  insertInboxItem,
  insertProposal,
  insertSource,
  insertSystemNotice,
  insertTaskPageReports,
  insertToolOp,
  isRuleAsking,
  recordRuleMark,
  RuleMark,
  leaveTaskPaths,
  listEvidence,
  listKinds,
  listTaskPageReports,
  listWorkstreams,
  listToolOps,
  listStepToolOpResults,
  openPassTurn,
  passAreasOf,
  passHoldingTask,
  passPageAreas,
  replaceToolOp,
  clearTaskPageStory,
  setTaskPageStory,
  patchWorkstream,
  lastListed,
  listStepSkips,
  stepStartedAt,
  approvedSkipIds,
  recordDoubtBlocked,
  releaseClaim,
  resolveProposal,
  setAgentRigor,
  searchDecisions,
  searchPrinciples,
  type ClaimRow,
  type DbReader,
  type Json,
  type TaskScope,
} from '@10db/db';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import { placedAttachments } from '../attachments';
import { buildContextPack, quoteSlackAnswer } from '../briefing';
import {
  baseConflictFilingRefusal,
  checkoutOf,
  keepsItsHead,
  laneBranchOf,
  MIGRATIONS_HAZARD,
  ownChangedPaths,
  runCommits,
  type BaseUpdates,
  type DependencyChanges,
  type LaneBaseMerges,
  type MigrationsBase,
} from '../delivery';
import type { StateStore } from '../events';
import { noteFriction } from '../friction';
import type { Git } from '../git';
import { judgeToolUse, projectScopedHazards, type ProtectedPath } from '../guard';
import type { Pictures } from '../pictures';
import { withPlacedPaths } from '../plan-record';
import type { onboardingTools } from '../onboarding';
import type { DesignCheckDeps } from './design-check-tool';
import {
  carriesKinds,
  closeCardAsFiled,
  createLanePrerequisite,
  declaredKinds,
  fileProposalByItself,
  lanePrerequisiteDetail,
  type LanePrerequisite,
  joinProposalCard,
  PLAN_REVIEW_WORKSTREAM_DETAIL,
  askPlanReview,
  autoFiledPrerequisiteOf,
  planReviewRoute,
  postNotice,
  prerequisiteKinds,
  ProposalChoice,
  proposalBrief,
  proposalCardBody,
  NEEDS_FILES_REASON,
  NO_HARM_NOTE,
  proposalFiling,
  proposalOptions,
  proposalOwns,
  raisedAsCardLine,
  raisePrerequisiteCard,
  answerFromRecord,
  fitTitle,
  taskFieldsFromProposal,
} from '../inbox';
import type { InboxService, ReadRequest, WaitObserver } from '../inbox';
import { areasWithin, principleHit, proposePrinciple } from '../knowledge';
import { proposeWatchpointChange } from '../watchpoints';
import { storedHarnessTraits } from '../environment';
import type { Logger } from '../log';
import { askShared, grantSharedHold, keepCommitToolPaths } from '../pass';
import { pictureCoverage, taskInLocalCopy } from '../pictures';
import { needsPageStory, picturesTaken, unprovenStories } from './page-story';
import { afterMarkersResolved, commitResultAsStored, fixingFailedGate, revertOfRun } from '../team';
import {
  CLAIM_POLL_MS,
  CLAIM_WAIT_SLICE_MS,
  ClaimWaits,
  deadlockWaitInstruction,
  queuedRefusal,
  yieldRefusal,
  type ClaimResult,
  type SharedGrant,
} from './claim-wait';
import { builderAskedFor } from './builder-asked';
import { queuedBehind } from './claim-deadlock-pairs';
import { parkOnClaim } from './claim-parks';
import { reportClaimDeadlock } from './claim-deadlock-report';
import { capabilityGapIn, capabilityRefusal, type GapTool } from './capability-gaps';
import { gapCoversOf } from './capability-covers';
import { confirmCapabilityGap } from './capability-judge';
import { ownerNamedIn, resolveLaneOwner } from './lane-owner';
import { heldNote, overlappingNotNow } from './not-now-match';
import { holdOnCard, readCardTextDependsOn } from './prerequisite-holds';
import { ancestorsOf, chainStop, ChainStopWhy, type ChainStop } from './prerequisite-chain';
import { CHAIN_STOP_NOTE, CHAIN_STOP_REASON, raiseChainQuestion } from './chain-question';
import { findProposalRepeat, type ProposalRepeat } from './proposal-match';
import { DIFFERENT_WORK_NOTE, findTitleRepeat } from './title-repeat';
import type { Judge } from '../judge';
import { createPlanToolHandlers, PLAN_TOOL_DESCRIPTIONS } from './plan-tools';
import { judgeReportedRoutes, judgeStories } from './report-pages';
import { scanOutbound } from '../stakeholders';
import { restoreCommitted } from './restore-committed';
import type { LinearReporter } from '../linear';
import type { RadarSessionTools } from '../radar';
import type { ChatToolsFor } from './chat-tools';
import type { LaneBrowsers, LaneBrowserSession } from '../lane-browser';
import type { ShapeToolsFor } from './shape-tools';
import type { ReviewerRuns } from '../shape';
import type { SecondOpinionRuns } from '../second-opinion';
import type { SignInSetup } from './sign-in-setup-tool';
import type { ToolImages } from './tool-images';
import { unassumedQuestionOf } from '../assumptions';
import { ASSUMED_NOTE, HOLD_NOTE, type AwayLane } from '../trust';

/** A lane's own words for the park choice. */
const PARK_WORDS = /^park (this|the) task$/i;
/** A choice's label that says picking it creates a prerequisite. */
const CREATES_PREREQUISITE = /^(create|file|add)\b.*\bprerequisite\b/i;

/** A refused field's message behind its path, so that "Too big" says of what; some messages name theirs already. */
function fieldMessage({ path, message }: z.core.$ZodIssue): string {
  const field = path.join('.');
  return field === '' || message.startsWith(`${field}: `) ? message : `${field}: ${message}`;
}

/** What a lane is told once its prerequisite is a task: it waits on it, rather than asking anyone. */
function waitOnNote(task: Pick<TaskDto, 'id' | 'title'>): string {
  return `It is the task "${task.title}" (${task.id}). Call wait_on_prerequisite with taskId ${task.id}, commit what you have, write the handoff naming what is left, and end your turn; don't ask the builder about it.`;
}

/** Whether a lane's checkout has a finished prerequisite's work, and if not, whether it can get it. */
const PrerequisiteWork = { Held: 'held', Missing: 'missing', OutOfReach: 'out_of_reach' } as const;
type PrerequisiteWork = (typeof PrerequisiteWork)[keyof typeof PrerequisiteWork];

/** What a wait on a prerequisite that has finished answers. */
function landedAnswer(title: string, work: PrerequisiteWork) {
  switch (work) {
    case PrerequisiteWork.Held:
      return {
        waiting: false,
        message: `${title} has already landed, so nothing is left to wait for. Carry on.`,
      };
    case PrerequisiteWork.Missing:
      return {
        waiting: true,
        message: `This checkout lacks ${title}'s work. Commit what you have, write the handoff naming what is left, and end your turn: 10db brings the base in and starts this task again from your handoff. Don't redo that work.`,
      };
    case PrerequisiteWork.OutOfReach:
      return {
        waiting: false,
        message: `This checkout lacks ${title}'s work and can't take the base: its branch stays where its pull request's checks failed. Don't redo that work. If your fix needs it, call report_blocked and say so.`,
      };
  }
}

function ownScope(task: TaskDto): TaskScope {
  return {
    goalId: task.goalId ?? null,
    externalKind: task.external?.kind ?? null,
    externalId: task.external?.id ?? null,
  };
}

export interface McpDeps {
  readonly protectedPaths: readonly ProtectedPath[];
  readonly state: StateStore;
  readonly inbox: InboxService;
  readonly git: Git;
  readonly log: Logger;
  /** Asks whether a lane's new-task proposal repeats an open task or another lane's waiting proposal. */
  readonly judge: Judge;
  waitObserverFor(sessionId: SessionId): WaitObserver | undefined;
  sessionSignal(sessionId: SessionId): AbortSignal | undefined;
  /** Tells the runner a tool's answer asked the session to hand off. */
  askedToHandOff(sessionId: SessionId): void;
  /**
   * Tells the runner a claim the session asked for was refused because its branch conflicts with the
   * base: once the session ends, the run is sent to its merge step in its own copy. Absent, it isn't.
   */
  askedToMerge?(sessionId: SessionId): void;
  /**
   * Hands a tool's pictures to the session as a message, for an agent that drops the image blocks of a
   * tool result (Codex's code mode answers a script text only); absent, none does.
   */
  showImages?(sessionId: SessionId, images: ToolImages): void;
  /**
   * The request a session with a sandbox asks the builder to read a folder outside its copy through
   * (`request_read`); absent, or undefined for a session with no sandbox, the tool is not offered.
   */
  readRequestFor?(sessionId: SessionId): ReadRequest | undefined;
  /** The lane nobody watches a session runs in, whose questions are answered at once; absent, it asks. */
  awayFor?(sessionId: SessionId): AwayLane | undefined;
  /** Why 10db asked a session to hand off, or null when it did not ask; absent, a handoff has no cause. */
  handoffCauseOf?(sessionId: SessionId): HandoffCause | null;
  /** A new commit, or a plan-first build step recording its plan. The runner decides if it is a checkpoint. */
  readonly checkpoint?: (sessionId: SessionId, kind: CheckpointKind) => void;
  /** The session's handoff was recorded; a call the server refused, or a replay, records none. */
  readonly handoffWritten?: (sessionId: SessionId) => void;
  /** keep_context's answer, from the runner; absent or with no live session, the refusal. */
  readonly keepContext?: (sessionId: SessionId, reason: string) => KeepAnswer | null;
  /**
   * Records the uncommitted edits `from` left under `claim` in the checkout it shares with `grantee`,
   * which was just granted it, as `from`'s, and answers their paths (the runner's `handOverEdits`).
   */
  handOverClaim(handover: {
    readonly grantee: WorkstreamId;
    readonly from: WorkstreamId;
    readonly claim: { readonly kind: ClaimKind; readonly name: string };
  }): Promise<readonly string[]>;
  /**
   * Whether `workstreamId`, a lane run in the project's folder, has files there that belong to `claims`
   * (the runner's `ownsFolderWork`).
   */
  ownsFolderWork(
    workstreamId: WorkstreamId,
    claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
  ): Promise<boolean>;
  /**
   * A lane session was told to hand off to give way in a claim deadlock; the runner stops it if it has not
   * ended its turn in time. Absent, no deadline runs.
   */
  askedToGiveWay?(sessionId: SessionId): void;
  /** Every session's claim waits; the daemon shares them with the scheduler. */
  readonly claimWaits?: ClaimWaits;
  /** How often a task waiting for a claim looks again; tests shorten it. */
  readonly claimPollMs?: number;
  /** The clock a claim wait reads a deadlock's age from; `Date.now` when absent, and tests inject it. */
  readonly now?: () => number;
  /** How long one request_claim call waits before answering "still waiting"; tests shorten it. */
  readonly claimWaitSliceMs?: number;
  /** Hands a builder message to its page's session, as the thread does; absent, it waits for the next. */
  readonly deliverMessage?: (taskId: TaskId, messageId: TaskMessageId) => Promise<void>;
  /** Brings a task's base into its branch before it gets the migrations hazard; absent, it isn't. */
  readonly migrationsBase?: MigrationsBase;
  /**
   * Says whether a lane's checkout holds the base, so a landed prerequisite's work; absent, it is
   * taken to.
   */
  readonly baseUpdates?: Pick<BaseUpdates, 'holdsBase'>;
  /** Installs a lane's dependency change in its copy; absent, `install_dependencies` is refused. */
  readonly dependencyChanges?: DependencyChanges;
  /** Brings a lane's base into its copy for `merge_base`; absent, it answers not_merged. */
  readonly laneBaseMerges?: LaneBaseMerges;
  /** Starts a prerequisite a lane's task waits on, as the Board's Start does; absent, it waits on the Board. */
  readonly startPrerequisite?: (taskId: TaskId) => void;
  /** The builder's home, which `~/` in a prerequisite's text means; the daemon's own when absent. */
  readonly home?: string;
  /** The tools of a Shape conversation's session; absent, such a session is refused. */
  readonly shapeTools?: ShapeToolsFor;
  /** The tools of a chat's session; absent, such a session is refused. */
  readonly chatTools?: ChatToolsFor;
  /** The Linear reporter's tool, offered only to a session of its own. */
  readonly reporter?: Pick<LinearReporter, 'reportPost'>;
  /** A Radar run's tool, offered only to a session of its own. */
  readonly radar?: RadarSessionTools;
  /** A Plan reviewer session's `report_finding`, offered only to a reviewer conversation's session. */
  readonly reviewer?: Pick<ReviewerRuns, 'report'>;
  /** A second opinion's `finish_second_opinion`, offered only to a reviewer conversation's session. */
  readonly secondOpinion?: Pick<SecondOpinionRuns, 'finish'>;
  /** Draws a mock-up and shoots the app for `check_design`; absent, a lane is not offered it. */
  readonly pictures?: Pick<
    Pictures,
    'shootNow' | 'drawMockup' | 'bytesOf' | 'rehearse' | 'awaitRehearsals' | 'takeStoryNotes'
  >;
  /** Serves a worktree lane's own app for one `check_design`; absent, such a lane compares by reading. */
  readonly serveWorktree?: DesignCheckDeps['serveWorktree'];
  /** Checks and saves a dev login for `save_dev_login`; absent, no lane is offered it. */
  readonly signInSetup?: SignInSetup;
  /**
   * `prove_app` and `cannot_work_out` for the lane of a workstream (`onboardingTools` over the onboarding run);
   * none for any other lane. Absent, no lane is offered them.
   */
  readonly onboardingTools?: (workstreamId: WorkstreamId) => ReturnType<typeof onboardingTools>;
  /** The data directory, where the lane browser keeps its screenshots; absent, no browser tools are offered. */
  readonly dataDir?: string;
  /** Each lane's and chat session's browser; absent, none is offered the browser tools. */
  readonly laneBrowser?: {
    readonly browsers: LaneBrowsers;
    sessionOf(sessionId: SessionId): LaneBrowserSession | undefined;
    /** Why a session offered the tools has no browser, in the sentence each answers; absent, it has one or none. */
    whyNot?(sessionId: SessionId): string | undefined;
  };
}

/** What a build step that plans first is told once its plan is recorded. */
const PLAN_RECORDED =
  'Plan recorded. Now build it: commit through mcp__10db__commit and end your turn; 10db runs the gate.';

/** Why a build step that plans first may not commit yet: the plan comes before the code. */
const PLAN_BEFORE_COMMIT = 'Record your plan with mcp__10db__complete_step first.';

/** Why a QA step may not approve yet, and both ways on: the second always gets it through. */
const PAGE_STORY_REFUSAL =
  'This change can show on a page and this run has no page story. Call report_pages with a route and a story that ends on what shows the change (10db replays it, browser or not), then call complete_step again. If nothing on screen differs, say why in nothingChanged; if it differs but no story can show it, say why in noPageStory.';

const BOTH_PAGE_ANSWERS =
  'Send noPageStory (a change on screen that no story can show) or nothingChanged (nothing on screen differs), not both.';

/** The setting that marks a run whose QA was asked once to correct a story that had not passed. */
const storyAskedSetting = (workstreamId: WorkstreamId): string =>
  `story-correction.${workstreamId}`;

/** A QA approval asked while a rehearsal is pending: the one correction is kept for its result. */
const stillRehearsing = (stories: readonly string[]): string =>
  `A story's rehearsal is still running (${stories.join('; ')}). Call complete_step again to wait for its result.`;

/** The one correction a QA approval is held for; calling again records the verdict. */
const unprovenRefusal = (stories: readonly string[]): string =>
  `Nothing yet proves the change shows: ${stories.join('; ')}. Correct it with report_pages, ending on a wait_for that names what shows the change, then call complete_step again. 10db asks this once: calling again records your verdict, and how the replay came out is said beside the task.`;

/**
 * write_handoff's answer for a session 10db has not asked to hand off: what to do instead, by why it
 * wanted to stop.
 */
const HANDOFF_NOT_ASKED =
  "Not recorded: 10db has not asked this session to hand off, so no fresh session will start. Keep working in this session on what you named as left; it has the room, and 10db asks for a handoff itself when your context fills. If the step's work is done, end your turn. If it can't go on until another task's work lands, call wait_on_prerequisite. If it can't go on without something only the builder can give (access you lack, a choice that can't be undone), ask with ask_human with oneWayDoor set, then call report_blocked naming that question. A command that failed, hung or was skipped is not a reason to stop: try another way, or attach it with record_evidence and finish the rest. What a handoff would have said (skipped calls, what you assumed, what is missing) goes in your last message when you end your turn.";

/** keep_context's answer for a session that has not been asked to hand off now. */
export const KEEP_NOT_OFFERED: KeepAnswer = {
  kept: false,
  message: '10db: keep_context is offered only after 10db asks you to hand off now.',
};

/** How many handed-over paths a grant names before it counts the rest. */
const HANDED_LISTED = 20;

/**
 * What `report_blocked` answers a session whose only skips are 10db's judge's doubts: a doubt crosses no limit the
 * judge could name, so the run finishes what it can, and the refusal is recorded so its end raises the card that
 * offers the calls to the builder.
 */
const DOUBT_ONLY_BLOCK =
  "Every call skipped in this session was one 10db's judge wasn't sure of, not one it found crossing a limit, so the run doesn't wait on the builder for it. Finish the step without it: attach a refused check with record_evidence (its command and what stopped it) and end your turn as when the step is done; don't hand off for it. When the run ends, the builder gets one card listing the calls, and can run them from there.";

/**
 * What a grant tells the agent about the edits the claim's last holder left uncommitted there: they
 * stay that task's, so the agent leaves them; null when there are none.
 */
function handedInstruction(
  db: DbReader,
  handed: { readonly from: WorkstreamId; readonly paths: readonly string[] },
): string | null {
  if (handed.paths.length === 0) return null;
  const title = getTask(db, getWorkstream(db, handed.from).taskId).title;
  const listed = firstFew(handed.paths, HANDED_LISTED);
  return `Task "${title}" held this claim before you and left uncommitted edits in it: ${listed}. They are still that task's: leave them as they are and don't commit them; 10db doesn't count them as your changes. A file among them that is your own, or that your change must edit, is yours to commit.`;
}

/**
 * Whether `report_deviation` may leave paths uncommitted for this task, or why not. Only a checkout
 * another writer shares has edits that are not the task's: the builder's own, or a copy whose batch
 * holds another task's workstream. A pass charges its page with its pass's own record.
 */
function leavesIn(
  db: DbReader,
  task: TaskDto,
  row: { readonly projectId: ProjectId; readonly batchId: BatchId | null },
  repoPath: string,
): { readonly leaves: true } | { readonly leaves: false; readonly why: string } {
  if (passHoldingTask(db, task))
    return {
      leaves: false,
      why: "Nothing was left uncommitted: a Workbench page answers for every change in the open pages' areas.",
    };
  if (checkoutOf(db, row) === repoPath) return { leaves: true };
  if (
    row.batchId !== null &&
    listWorkstreams(db, { batchId: row.batchId }).some((w) => w.taskId !== task.id)
  )
    return { leaves: true };
  return {
    leaves: false,
    why: "Nothing was left uncommitted: this copy is this task's alone, so every change in it is this task's. Commit it, or undo it if it doesn't belong.",
  };
}

type In<K extends McpToolName> = z.output<(typeof McpToolInputs)[K]>;
type Out<K extends McpToolName> = z.output<(typeof McpToolOutputs)[K]>;
export type ToolHandlers = { [K in McpToolName]: (input: In<K>) => Promise<Out<K>> };

/**
 * How many tasks the workstream's current step has filed with no person involved: its file_follow_up
 * calls, and its propose calls that 10db filed to the Icebox itself (a card, a principle or a call that
 * named no harm has no taskId). The two share MAX_FOLLOW_UPS; a replayed opId is one record, so it counts once.
 * complete_step files no task: a review's findings and followUps are stored on its result.
 */
function stepFilings(
  db: Parameters<typeof listStepToolOpResults>[0],
  ws: Parameters<typeof listStepToolOpResults>[1],
): number {
  return [McpToolName.Propose, McpToolName.FileFollowUp]
    .flatMap((tool) => listStepToolOpResults(db, ws, tool))
    .filter(
      (result) =>
        typeof result === 'object' &&
        result !== null &&
        !Array.isArray(result) &&
        typeof result['taskId'] === 'string',
    ).length;
}

/** How a filed follow-up's description names its harm, before what the lane saw. */
const HARM_LINES: Readonly<Record<Exclude<FollowUpHarm, 'none'>, string>> = {
  [FollowUpHarm.Broken]: 'Broken today:',
  [FollowUpHarm.LostWork]: 'Loses work or data:',
  [FollowUpHarm.Security]: 'Security hole:',
  [FollowUpHarm.Overspend]: 'Spends past a limit:',
};

const CATEGORY_LIST = Object.values(QuestionCategory)
  .map((c) => `${c} (${QUESTION_CATEGORY_HINTS[c].hint} ${QUESTION_CATEGORY_HINTS[c].covers})`)
  .join('; ');

export const TOOL_DESCRIPTIONS: Record<McpToolName, string> = {
  ...PLAN_TOOL_DESCRIPTIONS,
  get_context:
    'Your context pack: the task, acceptance criteria, your claims, the latest handoff, any answer waiting for you, and relevant decisions.',
  find_knowledge:
    'Search the current decisions and confirmed principles that apply to this project, each labelled with its scope and area. Set kind to decision or principle to search one shelf; limit applies to each shelf. Set about to a folder or file to get only the records about that place, not the ones for the whole project. Returns an explicit empty result when nothing matches.',
  ask_human: `Ask the builder a structured question. Use for decisions outside routine engineering. Set category to the one that fits: ${CATEGORY_LIST}. In a task nobody is watching (a lane), the call never waits: give assume (the option label you will go ahead with) and undo (how to undo the work if the answer is another option), and the call returns that option at once; 10db files a change if the answer differs. When the builder already answered this very question, the call can return their answer instead, with assumed false: follow it over your assume. Never ask a question to get a prerequisite your task needs either way: call propose with prerequisite: true. When one of your choices would create a prerequisite, name that task in the prerequisite field: choosing it files the task and yours waits on it. A choice that can't be undone, or that needs access you lack, is a one-way door: set oneWayDoor, and the call tells you to finish what doesn't depend on it, commit, and call report_blocked naming the question. Otherwise 10db adds a "Park the task" choice to your card, except when your task is a page of a Workbench pass; if the builder picks it, your run stops (you get no answer) and the task is parked, so never ask the same question again to get around it.`,
  record_decision:
    'Record a routine engineering decision you made within your authority, with its rationale. Name the parts of the repository it is about, so later sessions working there are told of it.',
  propose:
    "Propose a new task, a task change, a principle (with the principle field: statement, kind, topicKey, scope), or a watchpoint change (with the watchpoint field: scope and the entry to add, replace by key, or turn off; you never edit a watchpoint yourself). Proposals go to the builder; nothing changes until accepted, and you never confirm a principle yourself. A new task that repeats an open task, a finished task of your goal, or a waiting proposal (yours or another lane's) raises no card of its own: 10db adds it to that task's thread, or to that proposal's card, and the result's note says which. Exception: a small new-task proposal whose kinds ask for no card never reaches the builder: 10db files it to the Icebox itself, naming your task, when `harm` names one or `builderAsked` quotes the builder asking for it, and files nothing otherwise (the note says so; name it in your final message instead). Set kinds (the keys of what the work touches: security, auth, migration, dependency, schema, infra, ui, docs, or another the builder made) when the work has them, and joinsRunningBatch when it must join a batch that is running; a kind that asks for a card (security, auth, migration and dependency do) or a batch request raises the card. A step can have at most 10 tasks filed without a person, between this and file_follow_up; past that, a proposal raises the card. Set prerequisite on a new task your task cannot meet its criteria without, inside its goal: 10db files it once with no card, whatever its size, kinds, batch request or the step's count, or answers with the open task it repeats; either way call wait_on_prerequisite with that taskId, and never ask the builder to create it. Only needsFiles still raises a card. Set needsBuilder instead when what is missing is the builder's to make (a plan, a spec, a product decision): 10db files nothing and asks the builder on one card. A prerequisite asked by a task that is itself one 10db filed, or one naming what a task in its chain already needs, goes to that card too; either way the note says so, and you finish what doesn't depend on it, commit and end your turn. Work already committed on another lane's branch (10db/lane/<id>) is not a task to propose: call wait_on_prerequisite with that branch or a commit on it. New scope outside the goal reaches the builder: say what it adds in the body and what it costs in costs. A planner on Core work (Careful or Critical) that wants its plan reviewed before Build proposes kind plan_review from its Plan step: 10db adds a Plan Review step after the plan, with no card.",
  report_deviation:
    "Report a departure from the plan or a principle, with your signed reason. When 10db asks you to commit uncommitted paths that are not this task's work (another writer's edits in a shared checkout), name them in leaveUncommitted instead of committing them: 10db leaves them and stops sending your step back for them; it does so only in a checkout another writer shares (the builder's own, or a copy other tasks work in too), outside a Workbench pass. leftUncommitted says which it left, and when it left none of them, instruction says why.",
  file_follow_up:
    "File a problem you found that is not this task's to fix, as a separate task in the Icebox column naming this task. Only for something broken a person would notice, lost work or data, a security hole, or spending past a limit: set `harm`, and in `evidence` what goes wrong and how you know. Nothing else becomes a task, unless the builder asked you for it (quote them in `builderAsked`): with harm `none` 10db files nothing and says so. Name such things (doc wording, a missing test, a measurement, a refactor, a section left out, a race nobody has seen) in one line of your final message, or in a review step's findings with blocking false. One call per problem; the builder decides when it starts. A step can file at most 10 (MAX_FOLLOW_UPS), counting small proposals 10db files by itself; after that the call is refused.",
  request_claim:
    'Ask for an additional area or hazard claim before editing files in it. When another task holds it, this waits until it frees and returns granted: true, so do not carry on without it; the builder sees a card naming the holder and that you are waiting. A long wait answers granted: false with waiting: true before the call times out: call again with the same opId to keep waiting. granted: false with waiting: false means you did not get it: the builder or 10db made your task give up claims to end a deadlock (you no longer hold them), or, for the migrations hazard, your branch could not take its base first. Follow the instruction it returns.',
  install_dependencies:
    "Install the dependency change you made in your copy's package.json files. Edit the manifests first, with each new or changed dependency pinned to an exact version (no ^, ~ or range), then call this: 10db resolves them, writes pnpm-lock.yaml and installs, outside your sandbox, so every workspace package still resolves its dependencies. Never run pnpm add or pnpm install yourself: your sandbox cannot, and it can leave the copy's node_modules broken. Commit the changed package.json files and pnpm-lock.yaml with the commit tool afterwards. If it answers installed: false, follow its instruction and call again with a new opId.",
  merge_base:
    "Merge the base branch, as it is now, into your own copy, when you need work that landed on it after your copy was cut (a CI fix, a prerequisite, a changed API). 10db merges it at once, outside your sandbox, and asks the builder nothing. Commit your changes first: it merges nothing over uncommitted ones. It answers merged, up_to_date, conflicted (git's conflict markers are committed in the files it names, for you to resolve and commit) or not_merged; follow its instruction. Never run git merge or pull yourself.",
  commit:
    'Commit the named paths (and only those) under the repository lock. Returns the commit SHA. Retry with the same opId if unsure it completed.',
  restore_committed:
    'Put files of a hazard back as they were last committed, undoing your own uncommitted change to them; no claim is needed. Use it when a hazard file you changed by mistake (a migration journal, a generated snapshot) blocks a claim or a commit. A file the last commit lacks is removed. It refuses, in the result, a file outside every hazard, one that held changes when your task started, one another task in your checkout holds, a secret file, and one git ignores; name each file, not a folder. Call again with a new opId after a refusal.',
  record_evidence: 'Attach verification output: a command you ran, its exit code and a summary.',
  report_pages:
    "Name the app's routes this turn's pictures should load, beyond the page areas your task names: a page area's route with its parameter filled in (/people/42 for /people/[id]), or the pages a change only in shared code shows. Only a page area's route is loaded: each parameter one plain value of letters, digits, _ or -, and your query dropped (the area route's own query is kept); any other path is refused. At most four a turn (a task outside a Workbench pass: a run); a read-only step can't call it, except QA, which names the flows it drove that show the change. A path only adds an after. For each needsStory route there is no usable before or replay. If the change can be shown, call report_pages again with a new opId and a story. Stories: up to 12 steps a route (click, fill, select, press, wait_for, goto), each with a caption of at most 80 characters, targets by role and name, label, text or test id. 10db rehearses a story at once and answers each step's result; a story it could not finish in time is answered in your next tool call. A story reaches the screen that changed (a tab or dialog included) and ends with a wait_for naming what shows the change, or 10db refuses it. When the task is done it is replayed into a GIF whose first frame, labeled the result, is that state: 10db looks for the element again before drawing it, and a story that no longer shows it proves nothing. When no steps can reach the change (it needs a file upload, or data the dev login lacks), name the route with no story. The steps run as the app's dev login test user and must be safe to repeat: they run at least twice (a rehearsal and a replay), and again whenever another picture interrupts a run.",
  write_handoff:
    "Write the six-part handoff when 10db asks you to hand off (a 10db message about your context or account, or a tool's answer that says to write the handoff): name the work left under progress.notDone. 10db adds the git facts. End your turn after calling it. Never call it to finish a step, to checkpoint or to report progress: ending your turn finishes the step, and 10db may refuse a handoff it did not ask for and record nothing. When the step can't go on, call wait_on_prerequisite or report_blocked instead.",
  keep_context:
    "Only after 10db's firm handoff nudge: say once why the context you hold is worth more than a fresh session's, and go on. At the band's stop you hand off regardless.",
  note_friction: NOTE_FRICTION_DESCRIPTION,
  report_blocked:
    "Only in a task nobody is watching: say the step can't do its job without a call 10db or auto mode skipped, or without the answer to a one-way-door question you raised with ask_human. The run ends holding only its branch when your turn ends, naming your reason, and the builder can run the skipped calls or answer the question. Use it only when carrying on without the call or the answer can't do the step's job. A call 10db's judge skipped only because it wasn't sure, naming no limit, never holds the run: it is refused, and you finish without the call.",
  resize_task:
    "Change the rigor your own task runs at, when its size is not what it was filed as: a plan or build session only. The steps still to come follow the new rigor, and the builder is told why. You can't go below what the task's kinds ask for, can't change a rigor the builder set, and a Workbench page has none to change. A refusal comes back as the result, with what to do.",
  wait_on_prerequisite:
    "Say your task can't go on until another task lands: the task you filed with propose (prerequisite: true) or an existing task of this project that your work needs (for example one the plan names that is not built yet). When the work you need is already committed on another task's lane branch (10db/lane/<id>) that has not landed, give that branch, or a commit on it, instead of a taskId: 10db finds the task that owns it, so you never propose a task to land or recover another lane's work. That task becomes your task's dependency and leaves the Icebox, 10db starts it, and your run waits for it with no further session: commit what you have, write the handoff naming what is left, and end your turn. When it lands, your task starts again from your handoff. Call it instead of handing off to check whether the prerequisite landed. The builder is told what you wait on; nothing is checked against your acceptance criteria while you wait. A refusal comes back as the result, with what to do (a task of another project, a removed task, one that already waits on yours, or one that failed or was cancelled: the builder has its card).",
  complete_step: `Finish a plan, plan-review, review or QA step: your plan or findings as the summary and, for a review, a verdict. The summary holds at most ${String(MAX_STEP_SUMMARY)} characters; a longer one is refused and must be rewritten. A review, plan review or QA step also sends findings: every finding, each with blocking true or false (from round 2 a blocker names the earlier blocking finding it re-raises, sets fromFix, or sets newRisk for a new security or data-loss problem), and rejects if and only if one blocks. No task is filed for a finding; followUps are recorded as non-blocking findings. An implement step calls this only when its brief says to plan first: it records the plan (summary only), then builds; any other implement step ends by ending the turn.`,
};

/** How long `report_pages` waits for its stories' rehearsals before answering that they carry on. */
const REHEARSAL_ANSWER_MS = 25_000;

export function createToolHandlers(
  deps: McpDeps,
  sessionId: SessionId,
  workstreamId: Parameters<typeof getWorkstream>[1],
  claimWaits: ClaimWaits = new ClaimWaits(),
): ToolHandlers {
  const db = deps.state.db;
  const context = () => {
    const workstream = getWorkstream(db, workstreamId);
    return {
      workstream,
      project: getProject(db, workstream.projectId),
      task: getTask(db, workstream.taskId),
    };
  };

  /** Refuses an area name the calling project doesn't have, naming the ones it has. */
  const requireArea = (area: string): void => {
    const names = context().project.areas.map((a) => a.name);
    if (!names.includes(area))
      throw new InvalidError(`No area named ${area} in this project. Areas: ${names.join(', ')}`);
  };

  /** Refuses a part the task's checkout lacks: a decision about a place that isn't there reaches no one. */
  const requireParts = (parts: readonly string[]): void => {
    const checkout = checkoutOf(db, context().workstream);
    const missing = parts.filter((part) => !existsSync(join(checkout, part)));
    if (missing.length > 0)
      throw new InvalidError(
        `parts: nothing is at ${missing.join(', ')}. Name folders or files by their path from the top of the repository.`,
      );
  };

  /** The call already recorded under the opId; throws if the opId belonged to another tool. */
  function priorOp(opId: string, tool: McpToolName): ReturnType<typeof findToolOp> {
    const op = findToolOp(db, workstreamId, opId);
    if (op && op.tool !== tool)
      throw new InvalidError(`opId ${opId} was already used for ${op.tool}; use a new opId`);
    return op;
  }

  /** Returns the recorded result for a repeated opId. */
  function prior(opId: string, tool: McpToolName): Json | undefined {
    return priorOp(opId, tool)?.result;
  }

  const record = <K extends McpToolName>(
    tool: K,
    opId: string,
    result: Out<K>,
    ctx: Parameters<typeof insertToolOp>[0],
  ): Out<K> => {
    insertToolOp(ctx, { workstreamId, sessionId, opId, tool, result });
    return result;
  };

  /** Records a call whose opId an earlier session may have used: its row is taken over. */
  const recordOver = <K extends McpToolName>(
    earlier: ReturnType<typeof findToolOp>,
    tool: K,
    opId: string,
    result: Out<K>,
    ctx: Parameters<typeof insertToolOp>[0],
  ): Out<K> => {
    if (!earlier) return record(tool, opId, result, ctx);
    replaceToolOp(ctx, { workstreamId, sessionId, opId, tool, result });
    return result;
  };

  /**
   * How a pass lane gets a shared area (Workbench spec §7.2): one turn at a time, with a hold that
   * records what the area held at the grant. Undefined for any other claim.
   */
  const sharedGrantOf = (
    kind: ClaimKind,
    name: string,
    reason: string,
    signal: AbortSignal,
  ): SharedGrant | undefined => {
    if (kind !== ClaimKind.Area) return undefined;
    const { project, task } = context();
    if (!passHoldingTask(db, task)) return undefined;
    if (project.areas.find((a) => a.name === name)?.role !== AreaRole.Shared) return undefined;
    // The turn the call is made in: the wait ends with it, though the next turn opens.
    const turnId = openPassTurn(db, task.id)?.id;
    return {
      ask: () => {
        const asked = askShared(
          {
            ...deps,
            logger: deps.log,
            ...(deps.deliverMessage ? { deliver: deps.deliverMessage } : {}),
          },
          { workstreamId, sessionId, area: name, reason, signal },
        );
        if (!asked) return null;
        return {
          inboxId: asked.inboxId,
          answer: asked.answer.then((given): ClaimResult | null =>
            given.allowed
              ? null
              : {
                  granted: false,
                  heldBy: null,
                  inboxId: asked.inboxId,
                  instruction: given.instruction,
                  yielded: false,
                  queued: false,
                  parked: false,
                },
          ),
        };
      },
      grant: () => grantSharedHold({ ...deps, logger: deps.log }, { workstreamId, area: name }),
      turnOpen: () => turnId !== undefined && openPassTurn(db, task.id)?.id === turnId,
    };
  };

  /**
   * Asks the session to hand off. A lane run also gets the deadline by which it must have ended its
   * turn, since its park waits for it; any other run is only asked.
   */
  const handOffToGiveWay = (): void => {
    deps.askedToHandOff(sessionId);
    if (laneBranchOf(getWorkstreamRow(db, workstreamId)) !== null) deps.askedToGiveWay?.(sessionId);
  };

  /**
   * A claim call's settled result, recorded under its opId, with `line` added to the task's thread
   * when it is the call that records it.
   */
  const recordClaim = (opId: string, settled: ClaimResult): Out<'request_claim'> => {
    const out = deps.state.write((ctx) => {
      // Two calls with the same opId can share one wait; the first records it, the second reads it.
      const recorded = findToolOp(ctx.tx, workstreamId, opId);
      if (recorded) return McpToolOutputs.request_claim.parse(recorded.result);
      return record(
        'request_claim',
        opId,
        settled.granted
          ? {
              granted: true,
              claimId: settled.claim.id,
              instruction: settled.handed && handedInstruction(ctx.tx, settled.handed),
            }
          : {
              granted: false,
              heldBy: settled.heldBy,
              inboxId: settled.inboxId,
              waiting: false,
              instruction: settled.instruction,
            },
        ctx,
      );
    });
    // The agent now knows which claims the builder made its task give up.
    if (!settled.granted && settled.yielded) claimWaits.yieldDelivered(workstreamId);
    return out;
  };

  /**
   * Refuses a new task or follow-up that reads as work to reconcile the lane's copy with its base while
   * the batch's conflict with that base stands: it would run in another checkout, which can't reach
   * the copy, so the lane is told the route that does.
   */
  function refuseBaseReconciliation(text: string): void {
    const refusal = baseConflictFilingRefusal(db, workstreamId, text);
    if (refusal !== null) throw new InvalidError(refusal);
  }

  /**
   * The words refusing a call whose lane-written text asks for what no lane or 10db can do, or null to let it
   * through. The phrase table must find a gap and the judge confirm it; with no judge the table alone decides,
   * except for `report_blocked`, where nothing is refused so a step that is really blocked still stops. A
   * refusal posts a task notice, which is how a false one shows up, and records no tool op, so a replayed opId
   * is judged again.
   */
  async function capabilityRefusalFor(
    text: string,
    tool: GapTool,
    nothing: 'filed' | 'recorded',
  ): Promise<string | null> {
    const gap = capabilityGapIn(text, tool);
    if (gap === null) return null;
    const judged = await confirmCapabilityGap(
      { judge: deps.judge, logger: deps.log, db },
      { text, gap, workstreamId },
    );
    if (judged.verdict === 'denied' || (judged.verdict === 'no_judge' && tool === 'report_blocked'))
      return null;
    const { task } = context();
    const words = capabilityRefusal(gap, gapCoversOf(db, { workstreamId, sessionId }));
    deps.state.write((ctx) => {
      if (judged.verdict === 'confirmed')
        recordJudgeOutcome(ctx, judged.callId, JudgeOutcome.Acted);
      postNotice(ctx, {
        projectId: task.projectId,
        taskId: task.id,
        key: `capability-refused:${task.id}:${gap}`,
        tone: 'info',
        line: `${task.title}: a request no lane can do was refused`,
        body: `A lane's ${tool} call was refused: ${words}\n\nWhat it wrote: ${text.slice(0, 400)}`,
      });
    });
    return `${words} Nothing was ${nothing}.`;
  }

  /**
   * The options and the assumed one that a question's card carries, and the lane-branch owner its
   * prerequisite names. A lane's choices must do what they say: its own words for parking are the park
   * choice, which parks, and a choice that says it creates a prerequisite names which.
   */
  async function laneChoices(
    input: In<'ask_human'>,
    task: TaskDto,
    lane: boolean,
  ): Promise<{
    readonly options: InboxOption[];
    readonly assume: string | undefined;
    readonly owner: TaskId | null;
  }> {
    const named = input.prerequisite;
    const pass = lane && passHoldingTask(db, task) !== undefined;
    if (named !== undefined && (!lane || pass))
      throw new InvalidError(
        "The prerequisite field is only for a lane's question. Call propose with prerequisite: true instead.",
      );
    if (!lane) return { options: input.options, assume: input.assume, owner: null };
    const parks = (label: string): boolean => !pass && PARK_WORDS.test(label.trim());
    const options = input.options
      .map((option) => (parks(option.label) ? PARK_TASK_OPTION : option))
      .filter((option, i, all) => all.findIndex((o) => o.label === option.label) === i);
    const assume =
      input.assume !== undefined && parks(input.assume) ? PARK_TASK_OPTION.label : input.assume;
    if (
      !input.oneWayDoor &&
      input.category !== QuestionCategory.Access &&
      input.assume !== undefined &&
      parks(input.assume)
    )
      throw new InvalidError(
        "Parking can't be assumed: nothing is parked while you go on. Name the option you'll go ahead with, or, if the step can't go on, ask with oneWayDoor set and then call report_blocked naming this question.",
      );
    if (
      named !== undefined &&
      (isParkChoice(named.option) || !options.some((o) => o.label === named.option))
    )
      throw new InvalidError(
        'prerequisite.option must be the label of one of your options, other than parking.',
      );
    const unnamed = options.find(
      (o) => CREATES_PREREQUISITE.test(o.label.trim()) && o.label !== named?.option,
    );
    if (unnamed !== undefined)
      throw new InvalidError(
        `The choice "${unnamed.label}" would create nothing. Name the task in the prerequisite field, or, if your task needs it either way, don't ask: call propose with prerequisite: true.`,
      );
    if (named === undefined) return { options, assume, owner: null };
    const text = `${named.title}\n${named.description}`;
    refuseBaseReconciliation(text);
    const refusal = await capabilityRefusalFor(text, 'propose', 'filed');
    if (refusal !== null) throw new InvalidError(refusal);
    const owner = await ownerNamedIn({ db, git: deps.git }, workstreamId, text);
    return { options, assume, owner };
  }

  /** The task a question's option files, with what already is that work. */
  function prerequisiteSpec(
    reader: DbReader,
    named: NonNullable<In<'ask_human'>['prerequisite']>,
    owner: TaskId | null,
  ): LanePrerequisite {
    const { project, task } = context();
    const titled = findTitleRepeat(reader, {
      projectId: project.id,
      ownTaskId: task.id,
      title: named.title,
      prerequisite: true,
    });
    return {
      ...named,
      existingTaskId: owner ?? (titled?.kind === 'task' ? titled.taskId : null),
      cardId:
        titled?.kind === 'proposal'
          ? (findOpenProposalCard(reader, titled.proposalId)?.id ?? null)
          : null,
    };
  }

  /**
   * Brings the base into the task's branch before the migrations hazard just granted counts, so a
   * migration the task generates is numbered after the base's latest. Null once it may have the hazard;
   * otherwise what the call answers, unrecorded, so a retry with the same opId asks again. A branch that
   * can't take its base gives the hazard back. The base still coming in when `slice` ends answers
   * "still waiting" with the hazard kept, and the retry joins the same merge.
   */
  async function migrationsFirst(
    claimId: ClaimRow['id'],
    slice: Promise<'slice'>,
  ): Promise<Out<'request_claim'> | null> {
    if (!deps.migrationsBase) return null;
    const signal = deps.sessionSignal(sessionId) ?? new AbortController().signal;
    const taken = await Promise.race([deps.migrationsBase.take(workstreamId, signal), slice]);
    if (taken === 'slice')
      return {
        granted: false,
        waiting: true,
        heldBy: null,
        inboxId: null,
        instruction:
          "10db is still bringing this branch's base from origin into it, so that a migration you generate is numbered after the base's latest. Don't generate or write a migration yet: call request_claim again with the same opId, and edit nothing in it until a call returns granted: true.",
      };
    if (taken.kind === 'ready') return null;
    deps.state.write((ctx) => releaseClaim(ctx, claimId));
    if (taken.kind === 'aborted')
      throw new InvalidError(
        'This session stopped before 10db brought the base into its branch, so it did not get the migrations hazard. End your turn.',
      );
    // A conflict the session can settle: it ends its turn, and the runner sends it to its merge step.
    if (taken.reason === 'conflict') {
      deps.askedToMerge?.(sessionId);
      deps.askedToHandOff(sessionId);
    }
    return {
      granted: false,
      waiting: false,
      heldBy: null,
      inboxId: null,
      instruction: taken.instruction,
    };
  }

  /**
   * A run with no batch works in the project's folder as it is, and a prerequisite done in the run's
   * own batch is on its branch. Otherwise the checkout has the work only if it holds the base now.
   */
  async function checkoutFor(prerequisiteId: TaskId): Promise<PrerequisiteWork> {
    const { batchId } = getWorkstreamRow(db, workstreamId);
    if (batchId === null) return PrerequisiteWork.Held;
    const { status, workstreamId: run } = getTask(db, prerequisiteId);
    if (run !== null && getWorkstreamRow(db, run).batchId === batchId) return PrerequisiteWork.Held;
    const signal = deps.sessionSignal(sessionId) ?? new AbortController().signal;
    // An unfinished one is waited for anyway: should it finish before that is written, nothing yet
    // says the checkout has it.
    const held =
      status === TaskStatus.Done &&
      (deps.baseUpdates === undefined || (await deps.baseUpdates.holdsBase(batchId, signal)));
    if (held) return PrerequisiteWork.Held;
    return keepsItsHead(db, batchId) ? PrerequisiteWork.OutOfReach : PrerequisiteWork.Missing;
  }

  return {
    ...createPlanToolHandlers(db, workstreamId),
    get_context: async () => {
      const pack = buildContextPack(db, getWorkstream(db, workstreamId));
      // Read only: the daemon writes a lane's copy when a session starts, never at the agent's call.
      const row = getWorkstreamRow(db, workstreamId);
      const files = listTaskAttachments(db, row.taskId);
      const placed = await placedAttachments(checkoutOf(db, row), files).catch(() => []);
      return {
        ...pack,
        mockups: withPlacedPaths(pack.mockups, files, placed),
        pendingAnswer: quoteSlackAnswer(pack.pendingAnswer),
      };
    },

    find_knowledge: ({ query, limit, kind, about }) => {
      const { id: projectId, areas } = context().project;
      const within =
        about === undefined ? undefined : { parts: [about], areas: areasWithin(areas, [about]) };
      // The limit applies to each shelf. Only current records are searched: a proposed, superseded,
      // retired or withdrawn one never reaches an agent.
      const results =
        kind === KnowledgeKindFilter.Principle
          ? []
          : searchDecisions(db, projectId, query, limit, within);
      const principles =
        kind === KnowledgeKindFilter.Decision
          ? []
          : searchPrinciples(db, projectId, query, limit, within).map(principleHit);
      return Promise.resolve({
        results,
        principles,
        empty: results.length === 0 && principles.length === 0,
      });
    },

    ask_human: async (input) => {
      const done = prior(input.opId, McpToolName.AskHuman);
      if (done !== undefined) return McpToolOutputs.ask_human.parse(done);
      const { project, task } = context();
      const away = deps.awayFor?.(sessionId);
      const { options, assume, owner } = await laneChoices(input, task, away !== undefined);
      const card = {
        projectId: project.id,
        workstreamId,
        sessionId,
        kind: 'question',
        // The title is the topic and the first sentence; the whole question opens the body.
        title: cardTitleFor(input.topic, input.question),
        question: input.question,
        options,
        category: input.category,
        topic: input.topic,
        urgency: input.urgency,
        detail: null,
      } as const;
      const consequences = [
        input.consequences,
        input.affectedScope ? `Affects: ${input.affectedScope}` : undefined,
      ].filter(Boolean);
      if (away !== undefined) {
        // A lane never waits for an answer: it goes ahead with its own option, or is told to hold.
        const assumable = !input.oneWayDoor && input.category !== QuestionCategory.Access;
        const undo = input.undo?.trim() ?? '';
        if (
          assumable &&
          (assume === undefined ||
            undo === '' ||
            !options.some((option) => option.label === assume))
        )
          throw new InvalidError(
            "This run doesn't wait for answers: name the option you'll go ahead with in assume and how to undo it in undo, then ask again.",
          );
        const assumed = assumable ? (assume ?? null) : null;
        const signal = new AbortController().signal;
        const assumption = (inboxId: InboxItemId, taken: string | null) => ({
          projectId: project.id,
          taskId: away.taskId,
          workstreamId,
          category: input.category,
          topic: input.topic,
          question: input.question,
          options: options.map((option) => option.label),
          assumed: taken,
          undo: undo === '' || taken === null ? null : undo,
          inboxId,
        });
        const { afterCommit, result } = deps.state.write((ctx) => {
          const recorded = answerFromRecord(ctx, {
            projectId: project.id,
            taskId: away.taskId,
            workstreamId,
            sessionId,
            category: input.category,
            title: input.question,
            topic: input.topic,
            options,
            urgency: input.urgency,
            context: consequences.filter((line) => line !== undefined),
            oneWayDoor: input.oneWayDoor,
            prerequisite: input.prerequisite !== undefined,
          });
          if (recorded !== null)
            return {
              afterCommit: () => undefined,
              result: record('ask_human', input.opId, recorded, ctx),
            };
          const named = input.prerequisite;
          let spec = named === undefined ? null : prerequisiteSpec(ctx.tx, named, owner);
          // Assumed, the lane needs the task now, to wait on it.
          let filed: TaskDto | null = null;
          // A new prerequisite a chain can't make is not assumed: the card asks, and the builder's choice files it.
          let stopped = false;
          if (spec !== null && assumed === spec.option) {
            // What the builder answered Not Now is not filed by a lane assuming its way past that.
            const held =
              spec.existingTaskId === null
                ? overlappingNotNow(
                    { title: spec.title, body: spec.description },
                    answeredNoCandidates(ctx.tx, project.id, away.taskId),
                  )
                : null;
            if (held !== null) throw new InvalidError(heldNote(held));
            const { title } = taskFieldsFromProposal({ title: spec.title, body: spec.description });
            const isNew =
              spec.existingTaskId === null &&
              !getTask(ctx.tx, away.taskId).dependsOn.some(
                (id) => getTask(ctx.tx, id).title === title,
              );
            stopped =
              isNew &&
              chainStop(
                ctx.tx,
                away.taskId,
                { title: spec.title, body: spec.description },
                checkoutOf(ctx.tx, getWorkstreamRow(ctx.tx, workstreamId)),
              ) !== null;
            if (!stopped) {
              filed = createLanePrerequisite(ctx, {
                projectId: project.id,
                laneTaskId: away.taskId,
                workstreamId,
                sessionId,
                spec,
              });
              spec = { ...spec, existingTaskId: filed.id };
            }
          }
          const taken = stopped ? null : assumed;
          const detail = {
            ...(taken === null ? {} : { [ASSUMED_OPTION_DETAIL]: taken }),
            ...(spec === null ? {} : lanePrerequisiteDetail(spec)),
          };
          const raised = deps.inbox.raiseQuestion(ctx, {
            ...card,
            title: taken === null ? card.title : fitTitle(`Went ahead with “${taken}”`),
            body: [
              input.question,
              ...consequences,
              ...(spec === null
                ? []
                : [
                    filed === null
                      ? `"${spec.option}" files the task "${spec.title}", which this one then waits on.`
                      : `10db filed the task "${filed.title}" for "${spec.option}".`,
                  ]),
              ...(stopped ? [CHAIN_STOP_REASON] : []),
              ...(taken === null
                ? []
                : [`This run went ahead assuming ${taken}. To undo: ${undo}`]),
            ].join('\n'),
            recommendation: taken ?? input.recommendation ?? null,
            signal,
            foldPerLane: true,
            noPark: taken !== null,
            detail: Object.keys(detail).length === 0 ? null : detail,
            // The row exists before the card is drafted for a stakeholder, whose message reads it.
            onCreated: (inner, created) => {
              insertAssumption(inner, assumption(created.id, taken));
            },
          });
          // A card folded into the lane's open identical one already has its row: this returns it.
          insertAssumption(ctx, assumption(raised.item.id, taken));
          const out =
            taken === null
              ? {
                  inboxId: raised.item.id,
                  answer: HOLD_NOTE,
                  note: stopped ? CHAIN_STOP_REASON : null,
                  assumed: false,
                }
              : {
                  inboxId: raised.item.id,
                  answer: taken,
                  note: filed === null ? ASSUMED_NOTE : `${ASSUMED_NOTE} ${waitOnNote(filed)}`,
                  assumed: true,
                };
          return {
            afterCommit: stopped
              ? () => {
                  raised.afterCommit();
                  away.block(`The builder is asked for "${input.question}" (${raised.item.id}).`);
                }
              : raised.afterCommit,
            result: record('ask_human', input.opId, out, ctx),
          };
        });
        afterCommit();
        return result;
      }
      const signal = deps.sessionSignal(sessionId) ?? new AbortController().signal;
      const { item, answer } = deps.inbox.ask({
        ...card,
        body: [input.question, ...consequences].join('\n'),
        recommendation: input.recommendation ?? null,
        signal,
      });
      const observer = deps.waitObserverFor(sessionId);
      observer?.onWaitStart(item);
      const result = await answer;
      observer?.onWaitEnd(item);
      const agent = agentAnswererOf(result);
      return deps.state.write((ctx) =>
        record(
          'ask_human',
          input.opId,
          {
            inboxId: item.id,
            answer: result.choice,
            note:
              agent === null
                ? (result.note ?? null)
                : [`${agent} answered this.`, result.note].filter(Boolean).join('\n'),
            assumed: false,
          },
          ctx,
        ),
      );
    },

    record_decision: (input) => {
      const done = prior(input.opId, McpToolName.RecordDecision);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.record_decision.parse(done));
      if (input.scope === 'area' && !input.area)
        throw new InvalidError(
          'A decision with scope "area" needs the area field naming the area.',
        );
      if (input.scope !== 'area' && input.area)
        throw new InvalidError(
          'The area field is only for decisions with scope "area"; omit it for project scope.',
        );
      if (input.area !== undefined) requireArea(input.area);
      const parts = input.parts ?? [];
      if (input.area !== undefined && parts.length > 0)
        throw new InvalidError('Name an area or parts, not both: an area already says where.');
      const { project } = context();
      requireParts(parts);
      return Promise.resolve(
        deps.state.write((ctx) => {
          const sourceId = insertSource(ctx, 'agent', { sessionId, workstreamId });
          const decisionId = insertDecision(ctx, {
            projectId: project.id,
            question: input.question,
            choice: input.choice,
            rationale: input.rationale,
            decidedBy: `agent:${sessionId}`,
            scope: input.scope,
            area: input.area ?? null,
            ...(parts.length === 0 ? {} : { tags: { ...NO_TAGS, parts } }),
            sourceId,
          });
          return record('record_decision', input.opId, { decisionId }, ctx);
        }),
      );
    },

    propose: (input) => {
      const done = prior(input.opId, McpToolName.Propose);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.propose.parse(done));
      const { project } = context();
      if (input.principle && input.kind !== ProposalKind.Principle)
        throw new InvalidError('The principle field is only for proposals of kind "principle".');
      if (input.watchpoint && input.kind !== ProposalKind.Watchpoint)
        throw new InvalidError('The watchpoint field is only for proposals of kind "watchpoint".');
      if (input.kind === ProposalKind.Watchpoint && input.watchpoint === undefined)
        throw new InvalidError(
          'A watchpoint proposal needs the watchpoint field: the scope and the entry to add or replace.',
        );
      if (input.principle?.area !== undefined) requireArea(input.principle.area);
      // Only a new task can be one: the lane's task can't meet its criteria without it.
      const prerequisite = input.kind === ProposalKind.NewTask && input.prerequisite === true;
      const builderAsked = builderAskedFor(db, context().task.id, input.builderAsked);
      if (input.kind === ProposalKind.NewTask)
        refuseBaseReconciliation(`${input.title}\n${input.body}`);
      let draft: PrincipleDraft | null = null;
      if (input.kind === ProposalKind.Principle) {
        // With no draft, the body is the statement when it is short enough to be one.
        const parsed = PrincipleDraft.safeParse(input.principle ?? { statement: input.body });
        if (!parsed.success)
          throw new InvalidError(
            input.principle === undefined
              ? 'A principle proposal needs the principle field, or a body of at most 500 characters to use as its statement.'
              : parsed.error.issues.map(fieldMessage).join('; '),
          );
        draft = parsed.data;
        requireParts(draft.parts);
      }
      // A prerequisite that asks for a review by another model, the full gate or the builder's answer is
      // refused first: no lane or task can do it, so nothing else about it is worth judging.
      // One that says the builder makes it goes to the builder's card instead.
      const builderMakes = input.kind === ProposalKind.NewTask && input.needsBuilder === true;
      const gapRefused: Promise<string | null> =
        input.kind === ProposalKind.NewTask && input.prerequisite === true && !builderMakes
          ? capabilityRefusalFor(`${input.title}\n${input.body}`, 'propose', 'filed')
          : Promise.resolve(null);
      // The judge is asked before the write, which can't wait on it; the write checks its answer still holds.
      // A prerequisite that names the lane branch holding the work it asks for is the task that owns that
      // branch, whatever its wording and whether or not a judge is on.
      const repeatOf = gapRefused.then(async (refusal): Promise<ProposalRepeat | null> => {
        if (refusal !== null) throw new InvalidError(refusal);
        const ownerNamed: Promise<TaskId | null> =
          input.kind === ProposalKind.NewTask && input.prerequisite === true
            ? ownerNamedIn({ db, git: deps.git }, workstreamId, `${input.title}\n${input.body}`)
            : Promise.resolve(null);
        const judged: Promise<ProposalRepeat | null> =
          input.kind === ProposalKind.NewTask || input.kind === ProposalKind.ChangeTask
            ? findProposalRepeat(
                { judge: deps.judge, db, log: deps.log },
                {
                  projectId: project.id,
                  workstreamId,
                  ownTaskId: getWorkstreamRow(db, workstreamId).taskId,
                  ownScope: ownScope(getTask(db, getWorkstreamRow(db, workstreamId).taskId)),
                  title: input.title,
                  body: input.body,
                  openWork: input.kind === ProposalKind.NewTask,
                  prerequisite: input.prerequisite === true,
                },
              )
            : Promise.resolve(null);
        const [owner, found] = await Promise.all([ownerNamed, judged]);
        return owner === null ? found : { kind: 'task', taskId: owner, callId: null };
      });
      return repeatOf.then((repeat) => {
        // What runs once the write commits: the stopped prerequisite's card and the hold on it.
        let afterCommit: () => void = () => undefined;
        const out = deps.state.write((ctx) => {
          const sourceId = insertSource(ctx, 'agent', { sessionId, workstreamId });
          const declared = [...new Set(input.kinds ?? [])];
          const known = listKinds(ctx.tx);
          const taskKinds = withKindsNamed(declared, known);
          if (input.watchpoint) {
            const { proposalId } = proposeWatchpointChange(ctx, {
              projectId: project.id,
              proposal: input.watchpoint,
              body: input.body,
              sourceId,
            });
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: null, note: null },
              ctx,
            );
          }
          if (draft) {
            // Every principle gets a card, so its kinds are the one thing the card must add.
            const carries = carriesKinds(declared, known);
            const { proposalId, principle } = proposePrinciple(ctx, {
              projectId: project.id,
              title: input.title,
              body: input.body,
              draft,
              sourceId,
              speaker: `agent:${sessionId}`,
              cardNote: carries === null ? null : raisedAsCardLine(carries),
            });
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: principle.id, note: null },
              ctx,
            );
          }
          const proposalId = insertProposal(ctx, {
            projectId: project.id,
            kind: input.kind,
            title: input.title,
            body: input.body,
            sourceId,
          });
          const ws = getWorkstreamRow(ctx.tx, workstreamId);
          // A prerequisite a chain can't make, or one the lane says is the builder's, is asked of the builder once.
          const stop: ChainStop | null = builderMakes
            ? {
                why: ChainStopWhy.NeedsBuilder,
                chain: ancestorsOf(ctx.tx, ws.taskId),
                shared: null,
              }
            : prerequisite
              ? chainStop(
                  ctx.tx,
                  ws.taskId,
                  { title: input.title, body: input.body },
                  checkoutOf(ctx.tx, ws),
                )
              : null;
          // Joining a task the lane's own task is waiting for would make a cycle.
          const isAncestor = (taskId: TaskId): boolean =>
            stop?.chain.some((t) => t.id === taskId) === true;
          const decided = (
            rule: DecisionRule,
            line: string,
            body: string,
            reason: string,
          ): void => {
            postNotice(ctx, {
              projectId: project.id,
              taskId: ws.taskId,
              key: `${rule}:${proposalId}`,
              tone: 'info',
              line,
              body,
              decision: {
                by: CardDecider.Rule,
                rule,
                confidence: null,
                undo: { state: 'final', reason },
              },
            });
          };
          // `sentUp` names the rule that would have decided this itself had it not been set to ask.
          // `attach` is set for a lane that asks for files only the builder has: the card then offers
          // Attach Files, which hands them to the asking lane's task.
          // `note` is what the lane is told when the card leaves it with no task to wait on.
          const raiseCard = (
            reason: string,
            sentUp?: DecisionRule,
            attach = false,
            note: string | null = null,
          ) => {
            if (sentUp !== undefined) recordRuleMark(ctx, project.id, sentUp, RuleMark.SentUp);
            const options: InboxOption[] =
              input.kind === ProposalKind.NewTask
                ? [
                    ...(attach
                      ? [
                          {
                            label: PROPOSAL_ATTACH_FILES,
                            description: 'Hand the files to the task that asked',
                          },
                        ]
                      : []),
                    {
                      label: ProposalChoice.CreateTask,
                      description: 'Add it to the Board as a task',
                    },
                    {
                      label: ProposalChoice.CreateAndStart,
                      description: 'Add it to the Board and start work on it now',
                    },
                    { label: ProposalChoice.NotNow, description: 'Leave it out' },
                  ]
                : proposalOptions(input.kind);
            insertInboxItem(ctx, {
              projectId: project.id,
              kind: 'proposal',
              title: input.title,
              body: proposalCardBody(input.body, reason, input.costs),
              options,
              recommendation: null,
              category: QuestionCategory.Product,
              urgency: Urgency.Low,
              // The declared kinds ride on the card, so accepting it files a task that has them.
              // Its proposal kind too, so the card can say what accepting does.
              detail: withBrief(
                {
                  proposalId,
                  proposalKind: input.kind,
                  kinds: taskKinds.map((k) => k.key),
                  // Accepting a plan review marks this lane's Plan step, so the card names the lane.
                  ...(input.kind === ProposalKind.PlanReview
                    ? { [PLAN_REVIEW_WORKSTREAM_DETAIL]: workstreamId }
                    : {}),
                  ...(attach ? { [PROPOSAL_ATTACH_TASK_DETAIL]: ws.taskId } : {}),
                  ...decisionDetail({
                    decider: CardDecider.Builder,
                    // Handing a lane a file is a call on what to build with, whatever words name the file.
                    owns: attach
                      ? BuilderOwns.ProductAndTaste
                      : proposalOwns({
                          title: input.title,
                          body: input.body,
                          kinds: declared,
                          known,
                        }),
                  }),
                },
                proposalBrief({ title: input.title, reason }),
                options,
              ),
              foldKey: null,
              targets: [],
            });
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: null, note },
              ctx,
            );
          };
          // A repeat of open work joins it, when what the judge matched is still open: a note on the task,
          // or one more lane on the waiting proposal's card.
          const joinRepeat = (found: ProposalRepeat): Out<'propose'> | null => {
            if (found.kind === 'declined') return null;
            if (found.kind === 'task') {
              if (isAncestor(found.taskId)) return null;
              const task = getTask(ctx.tx, found.taskId);
              if (task.status === TaskStatus.Done) {
                // A builder who asked to decide every proposal still decides this one, unless it is a
                // prerequisite, which no card holds.
                if (!prerequisite && isRuleAsking(ctx.tx, project.id, DecisionRule.ProposalFiled))
                  return null;
                const lane = getTask(ctx.tx, ws.taskId);
                insertSystemNotice(
                  ctx,
                  task.id,
                  `The lane of "${lane.title}" proposed "${input.title}", which 10db took to be work this finished task already did, so it raised no card for it.\n\n${input.body}`,
                );
                resolveProposal(ctx, proposalId, {
                  status: 'rejected',
                  rationale: `Repeats done task ${task.id}`,
                });
                if (found.callId !== null)
                  recordJudgeOutcome(ctx, found.callId, JudgeOutcome.Acted);
                return {
                  proposalId,
                  taskId: task.id,
                  principleId: null,
                  note: `This was taken to repeat the finished task "${task.title}" (${task.id}), so 10db raised no card. If it is really new work, propose it again and name what that task left out or got wrong.`,
                };
              }
              if (task.status === TaskStatus.Cancelled && input.prerequisite === true) {
                // Filing a task to land or redo a cancelled owner's work is the pile-up a prerequisite
                // exists to stop, so the lane is told what wait_on_prerequisite would tell it.
                resolveProposal(ctx, proposalId, {
                  status: 'rejected',
                  rationale: `Names the lane of cancelled task ${task.id}`,
                });
                if (found.callId !== null)
                  recordJudgeOutcome(ctx, found.callId, JudgeOutcome.Acted);
                return {
                  proposalId,
                  taskId: task.id,
                  principleId: null,
                  note: `This is the task "${task.title}" (${task.id}), which was cancelled, so 10db filed nothing. Its work lands only if the builder starts it again. Call wait_on_prerequisite with taskId ${task.id} to wait for it, or say in your handoff what is missing; don't propose it again.`,
                };
              }
              if (task.status !== TaskStatus.Open) return null;
              const lane = getTask(ctx.tx, ws.taskId);
              insertSystemNotice(
                ctx,
                task.id,
                `The lane of "${lane.title}" proposed this work again as "${input.title}", so 10db raised no card for it.\n\n${input.body}`,
              );
              resolveProposal(ctx, proposalId, {
                status: 'rejected',
                rationale: `Repeats open task ${task.id}`,
              });
              if (found.callId !== null) recordJudgeOutcome(ctx, found.callId, JudgeOutcome.Acted);
              return {
                proposalId,
                taskId: task.id,
                principleId: null,
                note:
                  input.prerequisite === true
                    ? `This is the existing task "${task.title}" (${task.id}), so 10db filed nothing and added your proposal to that task's thread. Call wait_on_prerequisite with taskId ${task.id}; don't propose it again.`
                    : `This repeats the open task "${task.title}" (${task.id}), so 10db raised no card and added your proposal to that task's thread. Don't propose it again.`,
              };
            }
            const other = getProposal(ctx.tx, found.proposalId);
            const card =
              other.status === 'pending' ? findOpenProposalCard(ctx.tx, other.id) : undefined;
            if (card === undefined) return null;
            const own = proposalSourceTask(ctx.tx, other.id)?.id === ws.taskId;
            const asked = joinProposalCard(ctx, card, proposalId);
            if (found.callId !== null) recordJudgeOutcome(ctx, found.callId, JudgeOutcome.Acted);
            return {
              proposalId,
              taskId: null,
              principleId: null,
              note: own
                ? `You already proposed this work as "${other.title}", so 10db added this to its card instead of raising another. The builder's answer to that card answers both. Don't propose it again.`
                : `Another lane already proposed this work as "${other.title}", so 10db added yours to its card instead of raising another (${String(asked)} lanes asked). The builder's answer to that card answers yours. Don't propose it again.`,
            };
          };
          // What the builder turned down on this task's lanes is theirs to have decided: asked again, in other
          // words or as the other kind of proposal, the lane gets the answer back and no card is raised.
          if (input.kind === ProposalKind.NewTask || input.kind === ProposalKind.ChangeTask) {
            const turnedDown = answeredNoCandidates(ctx.tx, project.id, ws.taskId);
            const judged =
              repeat?.kind === 'declined'
                ? turnedDown.find((e) => e.id === repeat.proposalId)
                : undefined;
            const held = judged ?? overlappingNotNow(input, turnedDown);
            if (held !== null) {
              resolveProposal(ctx, proposalId, {
                status: 'rejected',
                rationale: `Asks again for ${held.id}, which the builder turned down`,
              });
              if (judged !== undefined && repeat !== null && repeat.callId !== null)
                recordJudgeOutcome(ctx, repeat.callId, JudgeOutcome.Acted);
              return record(
                'propose',
                input.opId,
                { proposalId, taskId: null, principleId: null, note: heldNote(held) },
                ctx,
              );
            }
          }
          const joined = repeat === null ? null : joinRepeat(repeat);
          if (joined !== null) return record('propose', input.opId, joined, ctx);
          // A title can show a repeat the judge was off for or unsure of.
          const titled =
            input.kind === ProposalKind.NewTask
              ? findTitleRepeat(ctx.tx, {
                  projectId: project.id,
                  ownTaskId: ws.taskId,
                  title: input.title,
                  prerequisite,
                })
              : null;
          // A prerequisite needs a task, so the card that already asks for it is not joined but met: the
          // prerequisite is filed below and the card closes with it.
          const met =
            titled?.kind === 'proposal' && prerequisite && input.needsFiles !== true
              ? findOpenProposalCard(ctx.tx, titled.proposalId)
              : undefined;
          if (titled !== null && met === undefined) {
            const again = joinRepeat(titled);
            if (again !== null)
              return record(
                'propose',
                input.opId,
                { ...again, note: `${again.note ?? ''} ${DIFFERENT_WORK_NOTE}` },
                ctx,
              );
          }
          if (input.kind === ProposalKind.PlanReview) {
            const routeInput = {
              rigor: getTask(ctx.tx, ws.taskId).effectiveRigor,
              current: currentStep(ws).role,
              reviewAhead: ws.steps
                .slice(ws.stepIndex + 1)
                .some((s) => s.role === StepRole.PlanReview),
            };
            const asking = isRuleAsking(ctx.tx, project.id, DecisionRule.PlanReviewStep);
            const route = planReviewRoute({ ...routeInput, asking });
            if (route.kind === 'card')
              return raiseCard(
                route.reason,
                asking && planReviewRoute({ ...routeInput, asking: false }).kind !== 'card'
                  ? DecisionRule.PlanReviewStep
                  : undefined,
              );
            if (route.kind === 'step') {
              // The runner adds the Plan Review after this Plan step when the step ends.
              askPlanReview(ctx, ws);
              decided(
                DecisionRule.PlanReviewStep,
                `The plan for "${getTask(ctx.tx, ws.taskId).title}" gets a Plan Review step, as its planner asked`,
                `Core work's planner asked for its plan to be reviewed, so a Plan Review runs after the plan, before Build.\n\n${input.title}\n\n${input.body}`,
                'The plan review runs once and changes no code.',
              );
            }
            resolveProposal(ctx, proposalId, {
              status: 'accepted',
              rationale:
                route.kind === 'step'
                  ? 'Core work: its plan review runs as a step after the plan'
                  : 'Its plan review is already a step',
            });
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: null, note: null },
              ctx,
            );
          }
          // A lane that asks for files gets a card that takes them, never a task filed on its own: only
          // the builder has the files. The card says so, and names no risk the proposal's words happen to hold.
          if (input.kind === ProposalKind.NewTask && input.needsFiles === true)
            return raiseCard(
              NEEDS_FILES_REASON,
              undefined,
              true,
              prerequisite
                ? "Only the builder has these files, so there is no task to wait on: 10db raised a card for them. Don't propose or ask again; finish what doesn't depend on them and name what is missing in your handoff."
                : null,
            );
          if (stop !== null) {
            const laneTask = getTask(ctx.tx, ws.taskId);
            resolveProposal(ctx, proposalId, {
              status: 'rejected',
              rationale: `Asked the builder instead of filing (${stop.why})`,
            });
            const raised = raiseChainQuestion(ctx, deps.inbox, {
              projectId: project.id,
              workstreamId,
              sessionId,
              laneTask,
              ask: { title: input.title, body: input.body },
              stop,
            });
            const away = deps.awayFor?.(sessionId);
            afterCommit = () => {
              raised.afterCommit();
              away?.block(`The builder is asked for "${input.title}" (${raised.item.id}).`);
            };
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: null, note: CHAIN_STOP_NOTE },
              ctx,
            );
          }
          const filing = proposalFiling({
            kind: input.kind,
            title: input.title,
            body: input.body,
            kinds: declared,
            known,
            joinsRunningBatch: input.joinsRunningBatch,
            limit: getSmallProposalLimit(ctx.tx, project.id),
            stepCapReached: stepFilings(ctx.tx, ws) >= MAX_FOLLOW_UPS,
            prerequisite: input.prerequisite,
            harm: input.harm,
            builderAsked,
          });
          if (!filing.file) {
            if (filing.reason !== null) return raiseCard(filing.reason);
            resolveProposal(ctx, proposalId, {
              status: 'rejected',
              rationale: 'Filed by nobody: it is small and names no harm',
            });
            return record(
              'propose',
              input.opId,
              { proposalId, taskId: null, principleId: null, note: NO_HARM_NOTE },
              ctx,
            );
          }
          if (!prerequisite && isRuleAsking(ctx.tx, project.id, DecisionRule.ProposalFiled))
            return raiseCard('You asked to decide these yourself.', DecisionRule.ProposalFiled);
          const { task, again } = fileProposalByItself(
            ctx,
            proposalId,
            prerequisite
              ? prerequisiteKinds({
                  title: input.title,
                  body: input.body,
                  // What the lane declared on the card this ask meets still guards the work.
                  kinds: [
                    ...declared,
                    ...declaredKinds(met?.detail ?? null, known).map((k) => k.key),
                  ],
                  known,
                })
              : taskKinds,
            prerequisite,
            builderAsked,
          );
          if (met !== undefined) closeCardAsFiled(ctx, met, task.title);
          if (!again)
            decided(
              DecisionRule.ProposalFiled,
              `Filed "${task.title}" to the Icebox without a card`,
              prerequisite
                ? `A lane said its task can't meet its criteria without this work, so 10db filed it.\n\n${input.body}`
                : `A lane proposed it; it is small and none of its kinds needs a card, so 10db filed it.\n\n${input.body}`,
              'Remove the task from the Board to take it back.',
            );
          return record(
            'propose',
            input.opId,
            {
              proposalId,
              taskId: task.id,
              principleId: null,
              note: prerequisite ? waitOnNote(task) : null,
            },
            ctx,
          );
        });
        afterCommit();
        return out;
      });
    },

    file_follow_up: (input) => {
      const done = prior(input.opId, McpToolName.FileFollowUp);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.file_follow_up.parse(done));
      refuseBaseReconciliation(`${input.title}\n${input.description}`);
      const { harm, evidence } = input;
      const builderAsked = builderAskedFor(db, context().task.id, input.builderAsked);
      if (!builderAsked && harm !== FollowUpHarm.None && evidence === undefined)
        throw new InvalidError(
          'Say in `evidence` what goes wrong today, for whom, and how you know: what you saw, or the exact steps that make it happen. If you only reasoned that it could happen, the harm is `none`.',
        );
      return Promise.resolve(
        deps.state.write((ctx) => {
          const why =
            harm === FollowUpHarm.None || evidence === undefined
              ? null
              : `${HARM_LINES[harm]} ${evidence}`;
          const asked = builderAsked
            ? `The builder asked for this: "${input.builderAsked ?? ''}"`
            : null;
          if (why === null && asked === null)
            return record(
              'file_follow_up',
              input.opId,
              { taskId: null, title: input.title, note: NO_HARM_NOTE },
              ctx,
            );
          // A step can span sessions (handoff, re-launch, recovery), so count the whole step's filings.
          const ws = getWorkstreamRow(ctx.tx, workstreamId);
          if (stepFilings(ctx.tx, ws) >= MAX_FOLLOW_UPS)
            throw new InvalidError(
              `A step can file at most ${String(MAX_FOLLOW_UPS)} follow-up tasks and you have filed that many. Stop filing; put what is left in your summary or handoff, and end your turn.`,
            );
          const task = insertFollowUpTask(
            ctx,
            ws.taskId,
            {
              title: input.title,
              description: [asked, why, input.description].filter((p) => p !== null).join('\n\n'),
              acceptanceCriteria: input.acceptanceCriteria,
            },
            FollowUpOrigin.Left,
            builderAsked ? undefined : TaskFiledBy.FollowUp,
          );
          return record(
            'file_follow_up',
            input.opId,
            { taskId: task.id, title: task.title, note: null },
            ctx,
          );
        }),
      );
    },

    report_deviation: (input) => {
      const done = prior(input.opId, McpToolName.ReportDeviation);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.report_deviation.parse(done));
      const { project, task } = context();
      const where = leavesIn(db, task, getWorkstreamRow(db, workstreamId), project.repoPath);
      const leftUncommitted = where.leaves ? [...new Set(input.leaveUncommitted)].sort() : [];
      const instruction = !where.leaves && input.leaveUncommitted.length > 0 ? where.why : null;
      return Promise.resolve(
        deps.state.write((ctx) => {
          const sourceId = insertSource(ctx, 'agent', { sessionId, workstreamId });
          const deviationId = insertDeviation(ctx, {
            projectId: project.id,
            workstreamId,
            cause: input.cause,
            severity: input.severity,
            signedReason:
              leftUncommitted.length === 0
                ? `${input.reason} (agent:${sessionId})`
                : `${input.reason} Left uncommitted as not this task's: ${leftUncommitted.join(', ')}. (agent:${sessionId})`,
            sourceId,
          });
          leaveTaskPaths(ctx, task.id, leftUncommitted, { by: deviationId, in: sessionId });
          return record(
            'report_deviation',
            input.opId,
            { deviationId, leftUncommitted, instruction },
            ctx,
          );
        }),
      );
    },

    request_claim: async (input) => {
      const done = prior(input.opId, McpToolName.RequestClaim);
      if (done !== undefined) return McpToolOutputs.request_claim.parse(done);
      const { project } = context();
      // A name that is a project hazard is a hazard claim whatever kind the agent sent; claims are keyed on (kind, name).
      const hazardNames = project.hazards.map((h) => h.name);
      const areaNames = project.areas.map((a) => a.name);
      const kind = hazardNames.includes(input.name) ? ClaimKind.Hazard : ClaimKind.Area;
      if (kind === ClaimKind.Area && !areaNames.includes(input.name)) {
        throw new InvalidError(
          `No area or hazard named ${input.name}. Areas: ${areaNames.join(', ')}. Hazards: ${hazardNames.join(', ')}`,
        );
      }
      // Claims the builder made this task give up are told before anything else is granted.
      // A queued refusal asks for a handoff: the task waits its turn behind the other one.
      const given = claimWaits.pendingYield(workstreamId);
      // The builder's yield of a lane run is settled by its wait, which looks at its files first.
      if (given && given.settle === undefined) {
        if (given.queued) handOffToGiveWay();
        return recordClaim(input.opId, yieldRefusal(db, given, { kind, name: input.name }));
      }
      // A task queued behind another gets nothing until its turn: it is answered at once, without a wait.
      const behind = queuedBehind(db, workstreamId);
      if (behind !== null) {
        handOffToGiveWay();
        return recordClaim(
          input.opId,
          queuedRefusal(db, workstreamId, behind, { kind, name: input.name }),
        );
      }
      const signal = deps.sessionSignal(sessionId) ?? new AbortController().signal;
      const shared = sharedGrantOf(kind, input.name, input.reason, signal);
      // A claim another task holds is waited for, not given up on. Every call for the claim joins the
      // one wait; a call answers "still waiting" before the session's tool timeout, and is not recorded,
      // so a retry with the same opId joins the wait again.
      const wait = claimWaits.join({
        state: deps.state,
        inbox: deps.inbox,
        projectId: project.id,
        workstreamId,
        kind,
        name: input.name,
        reason: input.reason,
        signal,
        pollMs: deps.claimPollMs ?? CLAIM_POLL_MS,
        now: deps.now ?? Date.now,
        ...(shared ? { shared } : {}),
        handOver: (from) =>
          deps.handOverClaim({ grantee: workstreamId, from, claim: { kind, name: input.name } }),
        ownsFolderWork: (claims) => deps.ownsFolderWork(workstreamId, claims),
        reportRepeat: reportClaimDeadlock,
      });
      let timer: NodeJS.Timeout | undefined;
      // The slice listens to no signal: a session that stops ends the wait itself, with its error. It
      // covers the whole call, the base brought in for the migrations hazard included.
      const slice = new Promise<'slice'>((resolve) => {
        timer = setTimeout(() => {
          resolve('slice');
        }, deps.claimWaitSliceMs ?? CLAIM_WAIT_SLICE_MS);
      });
      try {
        let result = await Promise.race([wait.done, slice]);
        if (result === 'slice') {
          const { heldBy, inboxId, askId } = wait.state;
          if (askId !== null) {
            // The answer may come while no call waits for it: it is kept under the opId then.
            // A parked holder is a fact about now, never kept: a later call asks again.
            wait.done
              .then((settled) => {
                if (!settled.granted && settled.parked) return;
                recordClaim(input.opId, settled);
              })
              .catch((error: unknown) => {
                deps.log.warn(
                  {
                    workstreamId,
                    opId: input.opId,
                    err: error instanceof Error ? error.message : String(error),
                  },
                  'a shared claim answer was not kept under its opId',
                );
              });
            return {
              granted: false,
              waiting: true,
              heldBy: null,
              inboxId: askId,
              instruction: `Waiting for the builder's answer about shared ${kind} ${input.name}; call request_claim again with the same opId, and edit nothing in it until a call returns granted: true.`,
            };
          }
          if (heldBy !== null && inboxId !== null)
            return {
              granted: false,
              waiting: true,
              heldBy,
              inboxId,
              instruction: deadlockWaitInstruction(db, kind, input.name, heldBy),
            };
          if (heldBy !== null) {
            // A wait past one slice parks the run: it leaves its session and its claims, and the
            // scheduler launches it again once the claim frees, holding it. It is not kept under the
            // opId, so the relaunched session's call asks again.
            deps.state.write((ctx) => {
              parkOnClaim(ctx, { workstreamId, kind, name: input.name });
            });
            deps.askedToHandOff(sessionId);
            return {
              granted: false,
              waiting: false,
              heldBy,
              // The wait shows on the task's card, not in the Inbox: the builder is asked nothing.
              inboxId: null,
              instruction: `Task "${getTask(db, getWorkstream(db, heldBy).taskId).title}" holds ${kind} ${input.name}. 10db parks this task until it frees: commit what you have, call write_handoff naming what is left under progress.notDone, and end your turn. You start again holding it.`,
            };
          }
          // The wait ended as the slice did; its result is a moment away.
          result = await wait.done;
        }
        const settled = result;
        if (settled.granted && kind === ClaimKind.Hazard && input.name === MIGRATIONS_HAZARD) {
          const refused = await migrationsFirst(settled.claim.id, slice);
          if (refused) return refused;
        }
        // A parked holder is a fact about now, not the call's answer: a retry with the same opId asks again.
        if (!settled.granted && settled.parked) {
          // Its instruction asks for a handoff when the session can't finish without the claim.
          deps.askedToHandOff(sessionId);
          return {
            granted: false,
            waiting: false,
            heldBy: settled.heldBy,
            inboxId: settled.inboxId,
            instruction: settled.instruction,
          };
        }
        if (!settled.granted && settled.queued) handOffToGiveWay();
        return recordClaim(input.opId, settled);
      } finally {
        clearTimeout(timer);
      }
    },

    install_dependencies: async (input) => {
      const done = prior(input.opId, McpToolName.InstallDependencies);
      if (done !== undefined) return McpToolOutputs.install_dependencies.parse(done);
      if (currentStep(getWorkstreamRow(db, workstreamId)).tools === ToolAccess.ReadOnly)
        throw new InvalidError(
          'This step is read-only; only an implement step changes dependencies.',
        );
      const row = getWorkstreamRow(db, workstreamId);
      const changes = deps.dependencyChanges;
      if (changes === undefined || row.batchId === null)
        throw new InvalidError(
          'This task has no copy of its own to install into. Ask the builder with ask_human to add the dependency.',
        );
      const outcome = await changes.install(
        row.batchId,
        deps.sessionSignal(sessionId) ?? new AbortController().signal,
      );
      if (outcome.kind === 'aborted')
        throw new InvalidError('The install was stopped because your session is ending.');
      const result: Out<'install_dependencies'> =
        outcome.kind === 'installed'
          ? {
              installed: true,
              changed: [...outcome.changed],
              logPath: outcome.logPath,
              instruction: `Installed. Commit the changed package.json files and pnpm-lock.yaml with the commit tool (changed in your copy: ${outcome.changed.join(', ') || 'nothing'}). Do not run pnpm yourself.${
                outcome.uncovered.length === 0
                  ? ''
                  : ` Nothing was installed for ${outcome.uncovered.join(', ')}: no pnpm-lock.yaml in or above their folders covers them.`
              }`,
            }
          : outcome.kind === 'refused'
            ? { installed: false, changed: [], logPath: null, instruction: outcome.reason }
            : {
                installed: false,
                changed: [],
                logPath: outcome.logPath,
                instruction: `${outcome.summary} Fix what it names (a version that does not exist, a registry 10db may not reach) and call install_dependencies again with a new opId; if the project's registry host is blocked, a card already asks the builder to allow it. Do not run pnpm yourself.`,
              };
      return deps.state.write((ctx) => record('install_dependencies', input.opId, result, ctx));
    },

    merge_base: async (input) => {
      const done = prior(input.opId, McpToolName.MergeBase);
      if (done !== undefined) return McpToolOutputs.merge_base.parse(done);
      const row = getWorkstreamRow(db, workstreamId);
      if (currentStep(row).tools === ToolAccess.ReadOnly)
        throw new InvalidError('This step is read-only; only an implement step merges the base.');
      if (passHoldingTask(db, getTask(db, row.taskId)))
        throw new InvalidError(
          "A Workbench page works in the Workbench copy, which one page can't merge the base into. Carry on without it, and say in your handoff what you need from the base.",
        );
      const merges = deps.laneBaseMerges;
      const result: Out<'merge_base'> | null =
        merges === undefined || row.batchId === null
          ? {
              result: MergeBaseResult.NotMerged,
              files: [],
              instruction:
                "This task has no copy of its own to merge the base into. Carry on with what it holds, and if the work you need isn't there, say so in your handoff.",
            }
          : await merges.merge(
              row.batchId,
              deps.sessionSignal(sessionId) ?? new AbortController().signal,
            );
      if (result === null)
        throw new InvalidError('The merge was stopped because your session is ending.');
      return deps.state.write((ctx) => record('merge_base', input.opId, result, ctx));
    },

    commit: async (input) => {
      const done = prior(input.opId, McpToolName.Commit);
      if (done !== undefined) return McpToolOutputs.commit.parse(done);
      const building = currentStep(getWorkstreamRow(db, workstreamId));
      if (building.tools === ToolAccess.ReadOnly)
        throw new InvalidError('This step is read-only; only an implement step commits.');
      if (building.plansFirst === true && building.result === null)
        throw new InvalidError(PLAN_BEFORE_COMMIT);
      const { project, workstream, task } = context();
      const checkout = checkoutOf(db, workstream);
      const pass = passHoldingTask(db, task);
      if (pass) {
        // A pass lane's work is kept at its task's ref, never committed on the pass's branch.
        const claimed = activeClaims(db, workstreamId).map((c) => ({ kind: c.kind, name: c.name }));
        // A commit tool call writes paths, never a push, so the base branch only completes the shape.
        const inPass = { pages: passPageAreas(db, pass.id), baseBranch: project.baseBranch };
        const kept = await keepCommitToolPaths(deps, {
          workstreamId,
          paths: input.paths,
          opId: input.opId,
          judge: (path) => {
            const verdict = judgeToolUse({
              judge: JudgeKind.Rules,
              coveredByAllowRule: false,
              toolName: 'Write',
              toolInput: { file_path: path },
              repoPath: checkout,
              areas: passAreasOf(db, pass.id),
              hazards: project.hazards,
              claims: claimed,
              readOnly: false,
              inPass,
              protectedPaths: deps.protectedPaths,
            });
            return verdict.decision === 'deny' ? verdict.reason : null;
          },
        });
        return deps.state.write((ctx) =>
          record(
            'commit',
            input.opId,
            { ...kept, watchpointNotes: input.watchpointNotes ?? [] },
            ctx,
          ),
        );
      }
      // A batch names its branch; other work commits on the branch pinned at its first session.
      const row = getWorkstreamRow(db, workstreamId);
      const branch = row.batchId ? getBatch(db, row.batchId).branch : row.branch;
      if (branch === null)
        throw new InvalidError(
          'This work has no branch to commit on: the checkout was on a detached HEAD when its first session started. Ask the builder with ask_human to check out a branch and restart the task.',
        );
      const claims = activeClaims(db, workstreamId).map((c) => ({ kind: c.kind, name: c.name }));
      for (const path of input.paths) {
        const verdict = judgeToolUse({
          judge: JudgeKind.Rules,
          coveredByAllowRule: false,
          toolName: 'Write',
          toolInput: { file_path: path },
          repoPath: checkout,
          areas: project.areas,
          // An onboarding repair edits the project's own setup files, which sit in no area.
          ...(onboardingProjectOf(db, task.id) === null ? {} : { editsUnowned: true }),
          // A repair is judged as its session is: by the hazards scoped to the whole project.
          hazards:
            onboardingProjectOf(db, task.id) === null
              ? project.hazards
              : projectScopedHazards(project.hazards),
          claims,
          readOnly: false,
          protectedPaths: deps.protectedPaths,
        });
        if (verdict.decision === 'deny') throw new InvalidError(verdict.reason);
      }
      // A Commit Directly run in Your folder commits on its own lane branch; the base gets its work
      // only once its final gate passed.
      const lane = laneBranchOf(row);
      const result =
        lane === null
          ? await deps.git.commit({
              repo: checkout,
              paths: input.paths,
              message: input.message,
              opId: input.opId,
              branch,
            })
          : await deps.git.commitOnBranch({
              repo: checkout,
              branch: lane.lane,
              checkedOut: lane.base,
              startAt: `refs/heads/${lane.base}`,
              paths: input.paths,
              message: input.message,
              opId: input.opId,
            });
      // The record says when this commit resolved conflict markers of a base merge: it is on the branch
      // but brings none of a reverted task's work back. The session's answer is unchanged.
      // It also says when the tool made no new commit and handed the session one the run's revert
      // covers (an opId reused from the reverted commits): that brought no work back either.
      // And when the session was fixing a failed gate, read from the run's record so a question, a usage
      // limit or a handoff does not lose it: the commit adapts or repairs, and brings no work back.
      const evidence = listEvidence(db, workstreamId);
      const told = result.alreadyCommitted ? revertOfRun({ notice: row.notice, evidence }) : null;
      const stored = await commitResultAsStored(deps.git, checkout, result, told?.revert ?? null, {
        throughGate: fixingFailedGate(evidence),
        afterResolution: afterMarkersResolved(
          listToolOps(db, workstreamId, McpToolName.Commit),
          evidence,
        ),
      });
      // The notes are kept with the commit's result, where the watchpoint reading and the brief find them.
      const watchpointNotes = input.watchpointNotes ?? [];
      const recorded = deps.state.write((ctx) => {
        ctx.emit({
          type: EventType.CommitRecorded,
          entityType: 'workstream',
          entityId: workstreamId,
          data: {
            projectId: project.id,
            sha: result.sha,
            paths: [...input.paths],
            alreadyCommitted: result.alreadyCommitted,
          },
        });
        insertToolOp(ctx, {
          workstreamId,
          sessionId,
          opId: input.opId,
          tool: McpToolName.Commit,
          result: { ...stored, watchpointNotes },
        });
        return { ...result, watchpointNotes };
      });
      if (!result.alreadyCommitted) deps.checkpoint?.(sessionId, CheckpointKind.Commit);
      return recorded;
    },

    restore_committed: async (input) => {
      const done = prior(input.opId, McpToolName.RestoreCommitted);
      if (done !== undefined) return McpToolOutputs.restore_committed.parse(done);
      if (currentStep(getWorkstreamRow(db, workstreamId)).tools === ToolAccess.ReadOnly)
        throw new InvalidError('This step is read-only; only an implement step puts files back.');
      const result = await restoreCommitted({ db, git: deps.git }, workstreamId, input.paths);
      return deps.state.write((ctx) => record('restore_committed', input.opId, result, ctx));
    },

    record_evidence: (input) => {
      const done = prior(input.opId, McpToolName.RecordEvidence);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.record_evidence.parse(done));
      return Promise.resolve(
        deps.state.write((ctx) => {
          const evidence = insertEvidence(ctx, {
            workstreamId,
            kind: 'agent',
            command: input.command,
            exitCode: input.exitCode,
            summary: input.summary,
            logPath: null,
            commitShas: [],
          });
          return record('record_evidence', input.opId, { evidenceId: evidence.id }, ctx);
        }),
      );
    },

    report_pages: async (input) => {
      const done = prior(input.opId, McpToolName.ReportPages);
      if (done !== undefined) return McpToolOutputs.report_pages.parse(done);
      const reported = deps.state.write((ctx) => {
        const { project, task } = context();
        const inPass = passHoldingTask(ctx.tx, task) !== undefined;
        const turnId = inPass ? (openPassTurn(ctx.tx, task.id)?.id ?? null) : null;
        const reportsOf = () =>
          turnId !== null
            ? listTaskPageReports(ctx.tx, { taskId: task.id, turnId })
            : listTaskPageReports(ctx.tx, { taskId: task.id, workstreamId });
        const kept = reportsOf().map((r) => r.route);
        // A QA step is read-only but drives the app, so it names the flows it exercised for the GIF.
        const step = currentStep(getWorkstreamRow(ctx.tx, workstreamId));
        const readOnly = step.tools === ToolAccess.ReadOnly && step.role !== StepRole.Qa;
        const areaRoutes = pageAreaRoutes(project.areas);
        const stories = input.stories ?? [];
        const judged = judgeReportedRoutes({
          appUrl: project.appUrl,
          areaRoutes,
          refusal: readOnly
            ? 'This step is read-only; only an implement or QA step names pages for pictures.'
            : inPass && turnId === null
              ? "This page has no turn open, so there is no turn's picture to name routes for: call it during a turn."
              : inPass || picturesTaken(db, project, task)
                ? null
                : 'Pictures are taken only of tasks in Your folder; this task runs in a separate copy.',
          per: inPass ? 'turn' : 'run',
          kept,
          routes: [...input.routes, ...stories.map((s) => s.route)],
        });
        insertTaskPageReports(ctx, {
          taskId: task.id,
          workstreamId,
          turnId,
          routes: judged.accepted.filter((route) => !kept.includes(route)),
        });
        const judgedStories = judgeStories({
          stories,
          accepted: judged.accepted,
          areaRoutes,
          flagged: (text) => scanOutbound(text).length > 0,
        });
        // A route named by two stories keeps the later one.
        const byRoute = new Map(judgedStories.kept.map((s) => [s.route, s.steps]));
        const reports = reportsOf();
        const targets = [...byRoute].flatMap(([route, steps]) => {
          const report = reports.find((r) => r.route === route);
          if (report === undefined) return [];
          setTaskPageStory(ctx, { reportId: report.id, steps });
          return [{ route, reportId: report.id }];
        });
        // A story the lane was told was refused must not replay from an earlier call, unless the
        // call itself could never set one (a read-only step, no open turn): it must not clear
        // the implement step's story.
        const couldSetStory = !readOnly && !(inPass && turnId === null);
        for (const refusedStory of couldSetStory ? judgedStories.refused : []) {
          const route = keptRoute(areaRoutes, refusedStory.route);
          const report = reports.find((r) => r.route === route);
          if (report?.story != null && !byRoute.has(report.route))
            clearTaskPageStory(ctx, { reportId: report.id });
        }
        const needsStory =
          inPass || judged.accepted.length === 0
            ? []
            : pictureCoverage(ctx.tx, project, task.id, workstreamId).needsStory.filter((route) =>
                judged.accepted.includes(route),
              );
        const answer = { ...judged, needsStory };
        const out = { ...answer, stories: judgedStories.refused };
        return {
          judged: answer,
          // A separate copy's app starts first (up to 120 s): its rehearsal answers at once.
          separateCopy:
            !inPass && task.workspaceMode !== WorkspaceMode.Shared && !taskInLocalCopy(db, task.id),
          targets,
          refused: judgedStories.refused,
          // With nothing to rehearse the call's answer is final here.
          recorded: targets.length === 0 ? record('report_pages', input.opId, out, ctx) : null,
        };
      });
      if (reported.recorded !== null) return reported.recorded;
      // Each story's run is waited for outside the write, all of them sharing one answer budget.
      const notRun = (route: string) => ({
        route,
        status: StoryStatus.NotRehearsed,
        steps: [],
        why: 'The browser is not running, so the story is replayed when the task is done.',
      });
      const answers = await Promise.all(
        reported.targets.map(async (t) => {
          const answer = await (deps.pictures
            ?.rehearse(t.reportId, reported.separateCopy ? 0 : REHEARSAL_ANSWER_MS)
            .catch(() => notRun(t.route)) ?? Promise.resolve(notRun(t.route)));
          return reported.separateCopy && answer.status === StoryStatus.Queued
            ? { ...answer, status: StoryStatus.Rehearsing }
            : answer;
        }),
      );
      return deps.state.write((ctx) =>
        record(
          'report_pages',
          input.opId,
          { ...reported.judged, stories: [...answers, ...reported.refused] },
          ctx,
        ),
      );
    },

    resize_task: (input) => {
      const done = prior(input.opId, McpToolName.ResizeTask);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.resize_task.parse(done));
      const refused = (message: string) => Promise.resolve({ resized: false, message });
      const { task } = context();
      const role = currentStep(getWorkstreamRow(db, workstreamId)).role;
      if (role !== StepRole.Plan && role !== StepRole.Implement)
        return refused('Only a plan or build session can resize its task');
      if (passHoldingTask(db, task) !== undefined)
        return refused("A Workbench page runs no rigor's steps");
      if (task.rigorSource === RigorSource.Builder)
        return refused(
          `The builder set this task's rigor; carry on at ${rigorTitle(task.effectiveRigor)}`,
        );
      const kinds = listKinds(db);
      try {
        refuseRigorBelowKinds({ rigor: input.rigor, taskKinds: task.kinds, kinds });
      } catch (error) {
        if (!(error instanceof RigorBelowKindError)) throw error;
        const label = kinds.find((k) => k.key === error.kindKey)?.label ?? error.kindKey;
        return refused(`${label} work is at least ${rigorTitle(error.minimum)}`);
      }
      const reply = {
        resized: true,
        message: `This task now runs at ${rigorTitle(input.rigor)}; the steps still to come follow it.`,
      };
      // The notice is posted in the write that records the rigor, so a replayed opId posts none.
      deps.state.write((ctx) => {
        setAgentRigor(ctx, task.id, input.rigor, input.why);
        postNotice(ctx, {
          projectId: task.projectId,
          taskId: task.id,
          key: `resize:${task.id}`,
          tone: 'info',
          line: `${task.title} was resized`,
          body: `${role === StepRole.Plan ? 'Plan' : 'The build'} session resized ${task.title} to ${rigorTitle(input.rigor)}: ${input.why}`,
        });
        record('resize_task', input.opId, reply, ctx);
      });
      return Promise.resolve(reply);
    },

    wait_on_prerequisite: async (input) => {
      const { task } = context();
      // A wait asks for the handoff its answer names: the run parks on every answer that says to wait,
      // and starts again from that handoff.
      const answered = (reply: { readonly waiting: boolean; readonly message: string }) => {
        if (reply.waiting) deps.askedToHandOff(sessionId);
        return reply;
      };
      // A reply is replayed only to the session it was given to: that is a retry of a lost answer. An opId
      // an earlier session used asks again, so a later session never takes a wait that has ended.
      const earlier = priorOp(input.opId, McpToolName.WaitOnPrerequisite);
      if (earlier?.sessionId === sessionId)
        return answered(McpToolOutputs.wait_on_prerequisite.parse(earlier.result));
      const refused = (message: string) => ({ waiting: false, message });
      if (passHoldingTask(db, task) !== undefined)
        return refused('A Workbench page waits on nothing: say what is missing and end your turn');
      const named = [input.taskId, input.branch, input.commit].filter((n) => n !== undefined);
      if (named.length !== 1)
        return refused('Name the prerequisite with exactly one of taskId, branch and commit.');
      // Only what the lane wrote is checked: never the named task's own text, which the builder may have written.
      const gapRefusal = await capabilityRefusalFor(input.why, 'wait_on_prerequisite', 'recorded');
      if (gapRefusal !== null) return refused(gapRefusal);
      let prerequisiteId = input.taskId;
      if (prerequisiteId === undefined) {
        const ref =
          input.branch !== undefined ? { branch: input.branch } : { commit: input.commit ?? '' };
        const owner = await resolveLaneOwner({ db, git: deps.git }, workstreamId, ref);
        if (owner.kind === 'none') return refused(owner.why);
        prerequisiteId = owner.taskId;
      }
      const waitsOn = prerequisiteId;
      let written: { reply: { waiting: boolean; message: string }; start: TaskId | null };
      try {
        // Read before the write, since git answers asynchronously.
        const checkout = await checkoutFor(waitsOn);
        written = deps.state.write((ctx) => {
          const added = addPrerequisite(ctx, task.id, waitsOn);
          const { prerequisite } = added;
          // An owner that failed or was cancelled stays the prerequisite, so the task starts again once
          // the builder gets it landed. It raises no waiting card: the queued run's wait is listed on the
          // owner's failure card, or, with none open, gets the one Stuck card a wait that can't end raises.
          const ended = added.waits
            ? (dependencyWaits(ctx.tx, task.id).find((w) => w.taskId === prerequisite.id)?.ended ??
              null)
            : null;
          const lands = `Commit what you have, write the handoff naming what is left, and end your turn: no new session starts until it lands, then this task starts again from your handoff.`;
          const result = !added.waits
            ? landedAnswer(prerequisite.title, checkout)
            : ended === null
              ? {
                  waiting: true,
                  message: `${prerequisite.title} is now this task's prerequisite. ${lands}`,
                }
              : {
                  waiting: true,
                  message:
                    ended === 'unmerged'
                      ? `${prerequisite.title} is now this task's prerequisite, but it finished and its pull request closed without merging (or its batch was abandoned), so its work reaches the base only if the builder acts: the tasks waiting on it are on one card in the Inbox, which can drop it or cancel them. Do not try to land or redo its work. ${lands}`
                      : `${prerequisite.title} is now this task's prerequisite, but it ${ended === 'failed' ? 'failed' : 'was cancelled'}, so it lands only if the builder retries it: the tasks waiting on it are on one card in the Inbox, which can retry it, drop it or cancel them. Do not try to land or redo its work. ${lands}`,
                };
          let start: TaskId | null = null;
          let reply = result;
          if (added.waits && ended === null) {
            // One card per task and prerequisite, so a repeat call folds into it.
            raisePrerequisiteCard(ctx, {
              projectId: task.projectId,
              taskId: task.id,
              prerequisiteId: prerequisite.id,
              why: input.why,
            });
            if (prerequisite.status === TaskStatus.Open && prerequisite.workstreamId === null) {
              // A task 10db filed for this need that only the builder's answer to an open Read card can
              // satisfy would run and fail, so it waits on that card and starts when it is answered.
              const card =
                autoFiledPrerequisiteOf(prerequisite) === null
                  ? null
                  : readCardTextDependsOn(
                      ctx.tx,
                      prerequisite.projectId,
                      `${prerequisite.title}\n${prerequisite.description}`,
                      deps.home ?? homedir(),
                    );
              if (card === null) start = prerequisite.id;
              else {
                holdOnCard(ctx, prerequisite.id, card);
                reply = {
                  waiting: true,
                  message: `${result.message} It reads a folder the builder has not yet allowed, so 10db holds it until they answer that card, then starts it.`,
                };
              }
            }
          }
          recordOver(earlier, 'wait_on_prerequisite', input.opId, reply, ctx);
          return { reply, start };
        });
      } catch (error) {
        if (error instanceof InvalidError || error instanceof NotFoundError)
          return refused(error.message);
        throw error;
      }
      // After the write, so a refused start leaves the dependency and the notice in place.
      if (written.start !== null) deps.startPrerequisite?.(written.start);
      return answered(written.reply);
    },

    complete_step: async (input) => {
      // A reply is replayed only to the session it was given to: that is a retry of a lost answer.
      // An opId an earlier session of the task used is a new verdict, which must be recorded; replaying
      // the old "Recorded" for it left a rerun review with no result, and the task failed for it.
      const earlier = priorOp(input.opId, McpToolName.CompleteStep);
      if (earlier?.sessionId === sessionId)
        return McpToolOutputs.complete_step.parse(earlier.result);
      const qaStep = currentStep(getWorkstreamRow(db, workstreamId)).role === StepRole.Qa;
      if (qaStep && input.noPageStory !== undefined && input.nothingChanged !== undefined)
        throw new InvalidError(BOTH_PAGE_ANSWERS);
      // Asked before the write, since git answers asynchronously. A rejection is not held: the fix
      // comes back through QA.
      if (
        qaStep &&
        input.verdict === Verdict.Approve &&
        input.noPageStory === undefined &&
        input.nothingChanged === undefined
      ) {
        if (await needsPageStory({ db, git: deps.git }, { ...context(), workstreamId }))
          throw new InvalidError(PAGE_STORY_REFUSAL);
        const run = { task: context().task, workstreamId };
        const asked = storyAskedSetting(workstreamId);
        const pending = unprovenStories(db, run);
        if (pending.length > 0 && getAppSetting(db, asked) === undefined) {
          const reports = listTaskPageReports(db, { taskId: run.task.id, workstreamId });
          const rehearsed = await (deps.pictures?.awaitRehearsals(
            reports.map((r) => r.id),
            deps.claimWaitSliceMs ?? CLAIM_WAIT_SLICE_MS,
          ) ?? Promise.resolve(true));
          if (!rehearsed) throw new InvalidError(stillRehearsing(pending));
          // Read again: the rehearsal waited for may have passed, or failed at a step.
          const unproven = unprovenStories(db, run);
          if (unproven.length > 0) {
            // Marked before the refusal, so the next call is never held again.
            deps.state.write((ctx) => {
              setAppSetting(ctx, asked, true);
            });
            throw new InvalidError(unprovenRefusal(unproven));
          }
        }
      }
      const answered = deps.state.write((ctx) => {
        const row = getWorkstreamRow(ctx.tx, workstreamId);
        const step = currentStep(row);
        if (step.role === StepRole.Implement && step.plansFirst === true) {
          if (input.followUps.length > 0 || input.findings.length > 0)
            throw new InvalidError(
              'Only a review, plan review or QA step sends findings; leave findings and followUps out of your plan.',
            );
          const plan = { summary: input.summary, verdict: null, sessionId, at: ctx.now };
          patchWorkstream(ctx, workstreamId, null, {
            steps: row.steps.map((s, i) => (i === row.stepIndex ? { ...s, result: plan } : s)),
          });
          ctx.emit({
            type: EventType.StepChanged,
            entityType: 'workstream',
            entityId: workstreamId,
            data: { stepIndex: row.stepIndex, role: step.role, verdict: null, followUps: [] },
          });
          const reply = { instruction: PLAN_RECORDED, followUps: [] };
          return recordOver(earlier, 'complete_step', input.opId, reply, ctx);
        }
        if (step.role === StepRole.Implement)
          throw new InvalidError('An implement step ends by ending your turn; 10db runs the gate.');
        if (REVIEW_ROLES.includes(step.role) && input.verdict === null)
          throw new InvalidError('This review step needs a verdict: approve or reject.');
        // Only a review role gives a verdict; a plan step's is dropped so a later reader cannot mistake it for one.
        const verdict = REVIEW_ROLES.includes(step.role) ? input.verdict : null;
        if (input.followUps.length > 0 && !REVIEW_ROLES.includes(step.role))
          throw new InvalidError(
            'Only a review, plan review or QA step sends follow-ups; leave followUps out of a plan.',
          );
        // A review's follow-ups are findings that do not block; no task is filed for them.
        const rejections = step.earlier.filter((r) => r.verdict === Verdict.Reject);
        const newestRejection = rejections.at(-1);
        const refusal = findingsRefusal({
          role: step.role,
          verdict,
          findings: input.findings,
          round: reviewRound(step),
          earlierBlockers: newestRejection ? blockingFindings(newestRejection).length : 0,
          fixingClasses: classesBeingFixed(step.earlier),
        });
        if (refusal !== null) throw new InvalidError(refusal);
        const findings = [
          ...input.findings,
          ...input.followUps.map((followUp) => ({
            blocking: false,
            class: null,
            location: null,
            text: `${followUp.title}: ${followUp.description}`.slice(0, 600),
            earlier: null,
            fromFix: false,
            newRisk: null,
          })),
        ];
        if (findings.length > MAX_STEP_FINDINGS)
          throw new InvalidError(
            `A step records at most ${String(MAX_STEP_FINDINGS)} findings; send the most important ones.`,
          );
        // The summary is what the task view shows, so the builder reads why nothing was pictured.
        const said =
          step.role !== StepRole.Qa
            ? null
            : input.nothingChanged !== undefined
              ? {
                  answer: PageAnswer.Unchanged,
                  line: `Nothing changed on screen: ${input.nothingChanged}`,
                }
              : input.noPageStory !== undefined
                ? { answer: PageAnswer.Waived, line: `No page story: ${input.noPageStory}` }
                : null;
        const summary = said === null ? input.summary : `${input.summary}\n\n${said.line}`;
        if (summary.length > MAX_STEP_SUMMARY)
          throw new InvalidError(
            `With its reason for no page story the summary is over ${String(MAX_STEP_SUMMARY)} characters; send a shorter summary.`,
          );
        // A rejected step's answer proves nothing about the screen the fix will leave.
        const pageAnswer = said !== null && verdict === Verdict.Approve ? said.answer : null;
        // Only a Review or QA step reads a diff, so only theirs checks watchpoint files; a plan review's are dropped.
        const watchpointNotes =
          (step.role === StepRole.Review || step.role === StepRole.Qa) &&
          input.watchpointNotes !== undefined &&
          input.watchpointNotes.length > 0
            ? input.watchpointNotes
            : null;
        // Only a plan and its review say what the plan needs from the builder; the plan card reads them.
        const builderCalls =
          (step.role === StepRole.Plan || step.role === StepRole.PlanReview) &&
          input.builderCalls !== undefined
            ? input.builderCalls
            : null;
        const result = {
          summary,
          verdict,
          sessionId,
          at: ctx.now,
          ...(watchpointNotes === null ? {} : { watchpointNotes }),
          ...(pageAnswer === null ? {} : { pageAnswer }),
          ...(builderCalls === null ? {} : { builderCalls }),
          ...(findings.length === 0 ? {} : { findings }),
        };
        patchWorkstream(ctx, workstreamId, null, {
          steps: row.steps.map((s, i) => (i === row.stepIndex ? { ...s, result } : s)),
        });
        ctx.emit({
          type: EventType.StepChanged,
          entityType: 'workstream',
          entityId: workstreamId,
          data: {
            stepIndex: row.stepIndex,
            role: step.role,
            verdict,
            followUps: [],
            blocking: findings.filter((f) => f.blocking).length,
            nonBlocking: findings.filter((f) => !f.blocking).length,
          },
        });
        const reply = { instruction: 'Recorded. End your turn now.', followUps: [] };
        return recordOver(earlier, 'complete_step', input.opId, reply, ctx);
      });
      // Only a build step's own plan ends a unit of work its session goes on from: any other call records
      // a finished step, which a fresh session would have to do again.
      if (answered.instruction === PLAN_RECORDED) deps.checkpoint?.(sessionId, CheckpointKind.Plan);
      return answered;
    },

    note_friction: (input) =>
      Promise.resolve({
        message: noteFriction(
          { state: deps.state, logger: deps.log },
          getWorkstream(db, workstreamId).projectId,
          input.note,
        ),
      }),

    keep_context: (input) => {
      const done = prior(input.opId, McpToolName.KeepContext);
      if (done !== undefined) return Promise.resolve(McpToolOutputs.keep_context.parse(done));
      const answer = deps.keepContext?.(sessionId, input.reason) ?? KEEP_NOT_OFFERED;
      return Promise.resolve(
        deps.state.write((ctx) => record('keep_context', input.opId, answer, ctx)),
      );
    },

    report_blocked: async (input) => {
      const away = deps.awayFor?.(sessionId);
      if (away === undefined)
        return {
          ok: false,
          message: 'report_blocked is for tasks nobody is watching.',
        };
      const run = getWorkstreamRow(db, workstreamId);
      // What any session of this step skipped, so a handoff loses none of it, less what an earlier card already
      // listed or the builder approved: an earlier step's calls are not this step's block.
      const ofStep = listStepSkips(db, run, lastListed(db, workstreamId) ?? undefined).filter(
        (skip) => skip.kind !== SkipKind.Question,
      );
      const approved = approvedSkipIds(
        db,
        ofStep.map((skip) => skip.id),
      );
      const skips = ofStep.filter((skip) => !approved.has(skip.id));
      // Only a skip at a limit, or one a judge refused outright, can hold the run: 10db's judge's doubt never does.
      const skipped = skips.some((skip) => !isJudgeDoubt(skip));
      const since = stepStartedAt(db, run) ?? getSession(db, sessionId).startedAt;
      if (!skipped && unassumedQuestionOf(db, workstreamId, since) === undefined) {
        if (skips.length === 0)
          return {
            ok: false,
            message:
              "Nothing was skipped and no question is open without an option to go ahead with. If the step can't go on without something only the builder can give, ask for it with ask_human with oneWayDoor set, then call report_blocked naming that question; otherwise carry on with the step.",
          };
        deps.state.write((ctx) => {
          recordDoubtBlocked(ctx, { workstreamId, sessionId, reason: input.reason });
        });
        return { ok: false, message: DOUBT_ONLY_BLOCK };
      }
      // Refused only when a judge confirms the gap: with none, a step that is really blocked still stops.
      const gapRefusal = await capabilityRefusalFor(input.reason, 'report_blocked', 'recorded');
      if (gapRefusal !== null) return { ok: false, message: gapRefusal };
      away.block(input.reason);
      return {
        ok: true,
        message:
          'The run will wait on its branch for the builder; its lane is freed when this turn ends.',
      };
    },

    write_handoff: async ({ opId, ...content }) => {
      const done = prior(opId, McpToolName.WriteHandoff);
      if (done !== undefined) return McpToolOutputs.write_handoff.parse(done);
      // Where the harness's model hands off unasked (`handoffOnlyWhenAsked`), its live session that 10db has
      // not asked is told to go on, and nothing is kept under the opId, so the call 10db later asks for is
      // recorded. A session the runner no longer holds has nobody to ask it, and its handoff is still written.
      const asked = deps.handoffCauseOf?.(sessionId) ?? null;
      if (
        asked === HandoffCause.Unasked &&
        storedHarnessTraits(getSession(db, sessionId).provider)?.handoffOnlyWhenAsked === true
      )
        return { handoffId: null, instruction: HANDOFF_NOT_ASKED };
      const row = getWorkstreamRow(db, workstreamId);
      const checkout = checkoutOf(db, row);
      // A run on a lane branch commits there, not on the checkout's head.
      const lane = laneBranchOf(row);
      const head =
        (lane === null ? null : await deps.git.branchTip(checkout, lane.lane)) ??
        (await deps.git.head(checkout));
      const base = row.baseHead ?? head;
      const [changed, run] = await Promise.all([
        ownChangedPaths({ db, git: deps.git }, row, checkout, base),
        runCommits({ db, git: deps.git }, row, checkout, base, head),
      ]);
      const commits = [...run.commits];
      const cause = asked ?? HandoffCause.Unasked;
      const answer = deps.state.write((ctx) => {
        const handoff = insertHandoff(ctx, {
          workstreamId,
          sessionId,
          cause,
          content,
          gitHead: head,
          gitChangedFiles: changed,
          gitCommits: commits,
        });
        return record(
          'write_handoff',
          opId,
          {
            handoffId: handoff.id,
            instruction:
              'Handoff recorded. End your turn now. A fresh session continues from it when 10db asked for it or it names work left; otherwise it counts as finishing your step, so a step that records a result with complete_step must still do so.',
          },
          ctx,
        );
      });
      deps.handoffWritten?.(sessionId);
      return answer;
    },
  };
}
