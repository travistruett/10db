import { withCardNote } from './card-note';
import { fitTitle } from './card-words';
import { createHash, randomUUID } from 'node:crypto';
import {
  agentWordsOf,
  fromAgent,
  visibleLine,
  ConversationId,
  type DecisionRule,
  capCardBody,
  CARD_CLOSES_ITSELF,
  BuilderOwns,
  CardDecider,
  decisionDetail,
  DELEGATED_ANSWER_KEY,
  EventType,
  isBuilderCard,
  isWaitingCard,
  type CardDecision,
  CARD_PROPOSED_PRINCIPLES,
  CARD_RESOLVES_WHEN,
  CARD_WAITS_UNASKED,
  CARD_WAITS_UNTIL,
  CARD_RELEASED_WORKSTREAMS,
  CARD_RESOLUTION,
  ReleasedWorkstreams,
  AcceptanceChoice,
  Answerer,
  type CardBrief,
  withBrief,
  WatchpointChoice,
  CheckChoice,
  PlanChoice,
  ConflictError,
  ForbiddenError,
  DomainError,
  FeedbackChoice,
  InboxAnswer,
  InboxAnswerRefused,
  InboxKind,
  InboxState,
  JudgeDecision,
  RecordedAnswer,
  type PersonId,
  InvalidError,
  LimitName,
  isParkChoice,
  kindsOfTask,
  MCP_TOOL_GRANT_DETAIL,
  McpToolGrant,
  PermissionChoice,
  ProposalId,
  PROPOSAL_ATTACH_FILES,
  PROPOSAL_ATTACH_TASK_DETAIL,
  TaskId,
  ProposalKind,
  QuestionCategory,
  RETRY_NOTE_DETAIL,
  RetryNote,
  SHARED_ASK_REPLY_CHOICE,
  SharedAskDetail,
  Urgency,
  type CardResolution,
  type InboxItemDto,
  type InboxItemId,
  type InboxOption,
  type InboxTarget,
  type ProjectId,
  type SessionId,
  type ShapeId,
  type WorkstreamId,
  withParkedTasks,
  withParkOption,
  ProjectWatchpointEntry,
  WatchpointProposal,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  hasRecentCardByFoldKey,
  recordRuleMark,
  RuleMark,
  getInboxItem,
  getJudgeConfig,
  getPerson,
  sendForCard,
  areasForProposal,
  getProject,
  getProposal,
  getProposalDto,
  getTask,
  getWorkstreamRow,
  passHoldingTask,
  insertDecision,
  insertInboxItem,
  assigneesFor,
  targetTaskIds,
  insertPermissionRule,
  insertSource,
  insertTaskFromProposal,
  listKinds,
  listInbox,
  openItemsForWorkstream,
  resolveProposal,
  insertSystemNotice,
  listTaskAttachments,
  listTaskLinks,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
  insertTrustGrant,
  applyWatchpointProposal,
  BUILDER_HANDLE,
  assumptionOfCard,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { applyPrincipleCard, proposeStandingRules, recordAnswerDecision } from '../knowledge';
import type { Logger } from '../log';
import { ESCALATED_KEY, EXACT_WRITE_KEY, mcpGrantRules, storableRule } from '../permissions';
import { CARD_WAIT_REPEAT_MS, waitsUntilFrom } from './card-waits';
import { readCardsBeneath } from './read-card-fold';
import { proposePlacement } from '../placement';
import { grantTargetOf } from '../trust';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  type CardClosesWhen,
  type StoredTier,
} from './card-tier';
import { applyDockerChoice } from './docker-card';
import { agentAnswerOf } from './agent-answers';
import { delegationCovers, readDelegation } from './delegation';
import { LATER_CHOICE, refuseLaterWhileWaitedOn } from './failed-card-choices';
import { applyPassLocalhostChoice } from './pass-localhost-card';
import { applyTrustChoice, isSensitiveStray } from './trusted-writes';
import { postNotice, type NoticeInput } from './notice';
import {
  escalationDetail,
  hasEscalated,
  STATUS_ESCALATION,
  type StatusEscalation,
} from './status-escalation';
import { applyGateHostChoice } from './gate-host-card';
import { applyHazardChoice } from './hazard-card';
import { GRANT_CALL_DETAIL, LIMIT_DETAIL, PLAIN_CALL_DETAIL } from './limit-card';
import { applyMcpApproval } from './mcp-approval';
import { applyHookApproval } from './hook-approval';
import {
  acceptPlanReview,
  declaredKinds,
  isProposalYes,
  ProposalChoice,
  taskFieldsFromProposal,
} from './proposal-task';
import { joinedProposalIds } from './proposal-join';
import { splitRetryNote } from './failure-words';
import { storedBody } from './cause-detail';

/** The detail key, and fold key prefix, of the flag that offers to deliver a stored answer again. */
const REDELIVER_KEY = 'redeliverCard';

/** A status card that names the builder as its decider: the raiser's bug, since a status asks nothing. */
export class StatusCardError extends Error {
  override readonly name = 'StatusCardError';
}

/** Rejects an answer promise when the asking session stops waiting. */
export class ParkedError extends Error {
  override readonly name = 'ParkedError';
  constructor() {
    super('The session stopped waiting for this answer');
  }
}

/**
 * A dismiss of a card that closes when its cause clears. The API answers 409: the card leaves by its
 * closer, so a dismissal never hides a later real ask.
 */
class CardClosesItselfError extends DomainError {
  override readonly name = 'CardClosesItselfError';
  constructor() {
    super('conflict', 'This card closes itself when its cause is gone, so it cannot be dismissed');
  }
}

/**
 * Who waits on a card: a lane's workstream, or a conversation, whose card has no target and names the
 * conversation in its detail (`CONVERSATION_CARD_KEY`), and Plan's shape too (`SHAPE_CARD_KEY`).
 */
export type AskOwner =
  | {
      readonly workstreamId: WorkstreamId;
      readonly conversationId?: never;
      readonly shapeId?: never;
    }
  | {
      readonly workstreamId: null;
      readonly conversationId: ConversationId;
      readonly shapeId?: ShapeId;
    };

type AskInput = AskOwner & {
  readonly projectId: ProjectId;
  readonly sessionId: SessionId;
  readonly kind: 'question' | 'permission';
  readonly title: string;
  readonly body: string;
  readonly options: readonly InboxOption[];
  readonly recommendation: string | null;
  readonly category: QuestionCategory;
  readonly urgency: Urgency;
  readonly detail: Record<string, Json> | null;
  readonly signal: AbortSignal;
  /** The card folds only with the same lane's identical asks, never with another lane's. */
  readonly foldPerLane?: boolean;
  /** Claude Code's classifier handed the call to a person: the card folds only with other escalated asks. */
  readonly escalated?: boolean;
  /** The card folds with the open card under this key alone, whatever it says. */
  readonly foldKey?: string;
  /** The topic the lane named from the project's topics; a topic route can match it. */
  readonly topic?: string;
  /** The lane's whole question, which `body` opens with; kept in the card's detail, since its title is only the first sentence. */
  readonly question?: string;
  /** Nothing waits on the card, so it offers no "Park the task" choice. */
  readonly noPark?: boolean;
  /** Runs in the write once a new card exists and before it is routed or drafted, so a draft can read what it adds. */
  readonly onCreated?: (ctx: WriteContext, card: InboxItemDto) => void;
};

/** The detail key naming the Plan conversation whose session asked a card. */
const SHAPE_CARD_KEY = 'shapeId';
/** The detail key naming the conversation whose session asked a card. */
const CONVERSATION_CARD_KEY = 'conversationId';

/** A flag card, as `InboxService.flag` and `flagCard` raise it. */
export interface FlagInput {
  readonly projectId: ProjectId;
  /** What the card asks of the builder; a notice is never stored, so it is not a choice here. */
  readonly tier: StoredTier;
  /** How soon the builder should look (§4.4): work stopped is high, a choice is normal, an undo offer is low. */
  readonly urgency: Urgency;
  /** How the open card closes; an event closer is stored in the detail, where `resolveStaleCards` finds it. */
  readonly closesWhen: CardClosesWhen;
  /**
   * Who decides the card: a builder card names which of the seven things only the builder owns, and only a
   * builder card is in Open and pushed. Another decider's card is never in Open.
   */
  readonly decision: CardDecision;
  readonly workstreamId: WorkstreamId | null;
  readonly title: string;
  readonly body: string;
  readonly detail?: Record<string, Json>;
  readonly foldKey?: string;
  /**
   * A repeat that folds replaces the open card's title, body, options and detail, so one with no
   * options or detail clears them. That tells clients it changed.
   * Without it a repeat is a silent no-op, which callers that raise on every poll rely on.
   */
  readonly refresh?: boolean;
  /**
   * What a status card turns into if its cause stands for `afterMs`: the same card, now the builder's ask with
   * these answers. Only a status card has one.
   */
  readonly escalation?: StatusEscalation;
  /**
   * The rule that would have decided this itself had it not been set to ask: a card raised new records
   * it as sent up to the builder, once per card.
   */
  readonly sentUp?: DecisionRule;
  readonly options?: readonly InboxOption[];
  /** The label of the option the card recommends. */
  readonly recommendation?: string | null;
  /** What a builder card opens with; a repo test refuses a builder card that has none. */
  readonly brief?: CardBrief;
  /**
   * A failure that 10db and the agents get `CARD_WAIT_MS` to settle before it is the builder's: the new card
   * carries `waitsUntil`, which keeps it out of Open, the count and the push until the status sweep ends the
   * wait. A card with this key open or closed within a day is raised for the builder at once. `unasked` is a failure
   * that needs nothing for now: its wait has no end, and a card already the builder's stays theirs.
   */
  readonly waits?: boolean | typeof CARD_WAITS_UNASKED;
}

/** What a reword changes besides the body. */
interface Rewording {
  readonly title?: string;
  readonly options?: readonly InboxOption[];
  readonly detail?: Record<string, Json>;
}

/** What a stakeholder's reply came to once read against the card's options. */
export interface SlackAnswerInput {
  readonly readAs: 'option' | 'own_words' | 'approved';
  /** The option picked or approved; null for words that match none. */
  readonly answer: InboxAnswer | null;
  readonly words: string;
  readonly conversation: readonly { readonly name: string; readonly text: string }[];
}

/** An answer's note is cut here; the words are kept to the schema's limit. */
const NOTE_LIMIT = 4000;
const WORDS_LIMIT = 20_000;

/** The builder's answer, given by a chat's agent: whose words its note is. An agent's keep their mark. */
export interface GivenInChat {
  readonly noteBy: typeof Answerer.Builder | typeof Answerer.Agent;
}

export interface InboxService {
  /** Folds into an open identical card; the returned promise never causes an unhandled rejection. */
  ask(input: AskInput): { item: InboxItemDto; answer: Promise<RecordedAnswer> };
  /**
   * The insert `ask` makes (routing, assignees, folding into an open identical card), inside the
   * caller's write and with no waiter: a lane that goes ahead on its own asks this way. Its
   * `afterCommit` starts triage and the Slack send, and runs once the write has committed.
   */
  raiseQuestion(
    ctx: WriteContext,
    input: AskInput,
  ): { readonly item: InboxItemDto; readonly afterCommit: () => void };
  /**
   * Answers an open card and stores who gave the answer. The in-process callers act for the builder
   * (their own Settings pages), so that is the default; the API names the caller's, and 10db's own rules
   * name `rule`. `chat` is the builder's answer given by a chat's agent they told to, and says whose words its
   * note is.
   */
  answer(
    id: InboxItemId,
    answer: InboxAnswer,
    answerer?: Answerer,
    chat?: GivenInChat,
  ): InboxItemDto;
  /** Whether an open card takes this answer from the builder alone: no agent may give it, by the table or for them. */
  isBuildersToGive(id: InboxItemId, choice: string): boolean;
  /**
   * Answers a question as a stakeholder who replied in Slack (spec §8.3). It refuses a park choice and a
   * person who is not a recipient of the card's send, accepts words that match no option, and stores who
   * answered. It never resolves a live waiter: their sessions are parked and the words reach the lane only
   * in the quoted resume. `inTx` runs in the same transaction, so what it writes stands or falls with the
   * answer. An answered card is a `ConflictError` that changes nothing.
   */
  answerAs(
    id: InboxItemId,
    input: SlackAnswerInput,
    by: { personId: PersonId; permalink: string; with: string[] },
    inTx: (ctx: WriteContext, item: InboxItemDto) => void,
  ): InboxItemDto;
  flag(input: FlagInput): InboxItemDto;
  /** Posts a notice as an event, in one write. */
  notice(input: NoticeInput): void;
  cancelForWorkstream(workstreamId: WorkstreamId): void;
  /**
   * Rewrites an open card's body (a cap card's running overshoot), and its title, options and detail
   * when given, in one write; a closed card is left as it was.
   */
  reword(id: InboxItemId, body: string, card?: Rewording): void;
  /** Closes an open card whose question a later change made moot; a closed card is left as it was. */
  withdraw(id: InboxItemId): void;
  /**
   * Closes an open card as RESOLVED by 10db, because the action it reports as failed has succeeded
   * since. The reason goes in `detail.resolution`, where the resolved view shows it; a card that is
   * no longer open is returned as it was.
   */
  resolve(id: InboxItemId, reason: string): InboxItemDto;
  redeliver(id: InboxItemId): InboxItemDto;
}

/**
 * `InboxService.flag`'s write, inside the caller's transaction: a caller that raises a card for a
 * change it records commits both together, or neither.
 */
export function flagCard(ctx: WriteContext, given: FlagInput): InboxItemDto {
  // The ceiling and the title's limit apply before a repeat is compared with the stored card, or each repeat would rewrite it.
  const input: FlagInput = {
    ...given,
    // A card 10db words itself cuts its title through `fitTitle`; none may add a line or hide a character.
    title: visibleLine(given.title),
    body: storedBody(given.body, given.detail),
  };
  const builderDecides = input.decision.decider === CardDecider.Builder;
  // A status shows what 10db is handling and asks nothing, so it is never the builder's: a builder card is an ask.
  if (input.tier === CardTier.Status && builderDecides)
    throw new StatusCardError(`the status card "${input.title}" names the builder as its decider`);
  const closesItself = input.closesWhen.by === 'event';
  // The brief is part of what the card says, so a repeat that keeps the builder's card keeps the new brief too.
  const said: Record<string, Json> | undefined =
    input.brief === undefined ? input.detail : withBrief(input.detail, input.brief, input.options);
  const stored: Record<string, Json> = {
    ...said,
    ...decisionDetail(input.decision),
    ...(input.escalation === undefined || builderDecides
      ? {}
      : { [STATUS_ESCALATION]: escalationDetail(input.escalation) }),
    ...(closesItself
      ? { [CARD_RESOLVES_WHEN]: input.closesWhen.when, [CARD_CLOSES_ITSELF]: true }
      : {}),
  };
  if (input.foldKey) {
    const existing = findOpenByFoldKey(ctx.tx, input.projectId, input.foldKey);
    // A repeat of a failure that still waits keeps its wait: the refresh writes the detail whole. A repeat that
    // is not a waiting failure, such as one that needs the builder at once, ends it.
    const waiting = existing?.detail?.[CARD_WAITS_UNTIL];
    if (waiting !== undefined && input.waits === CARD_WAITS_UNASKED)
      stored[CARD_WAITS_UNTIL] = CARD_WAITS_UNASKED;
    else if (waiting !== undefined && waiting !== CARD_WAITS_UNASKED && input.waits === true)
      stored[CARD_WAITS_UNTIL] = waiting;
    // A status that stood long enough is the builder's ask now: a repeat of the status says what holds
    // now in its words and detail, and leaves the ask, its answers and its decider as they are.
    if (existing && !builderDecides && hasEscalated(existing)) {
      if (input.refresh)
        updateInboxItem(ctx, existing.id, {
          title: input.escalation?.title ?? input.title,
          body: input.body,
          detail: { ...existing.detail, ...said },
        });
      return getInboxItem(ctx.tx, existing.id);
    }
    // A condition card is never dismissed, so a repeat is its only way to say something new: it updates
    // in place, and one that says what the card already says changes nothing.
    if (existing && closesItself && !input.refresh && sameCard(existing, input, stored))
      return existing;
    if (existing && !input.refresh && !closesItself) return existing;
    // The repeat says what is in the way now, and a board that watches the card learns the
    // cause came back. It replaces the whole card: one that folds into another with a different
    // cause must not keep the old title or options, or the old detail its answers act on, which a
    // client still showing the old card could otherwise answer.
    if (existing) {
      // A builder's card stays the builder's: a repeat that is a status says what holds now in the
      // builder's own card, and never hands it back to a rule.
      const keepsBuilder = isBuilderCard(existing) && !builderDecides;
      const item = updateInboxItem(ctx, existing.id, {
        title: input.title,
        body: input.body,
        options: keepsBuilder ? existing.options : (input.options ?? []),
        detail: keepsBuilder ? { ...existing.detail, ...said } : stored,
        ...(keepsBuilder
          ? {}
          : {
              recommendation: input.recommendation ?? null,
              urgency: input.urgency,
              tier: input.tier,
              decider: input.decision.decider,
            }),
      });
      // A status that became the builder's, or a held-back failure that now is, is as new to them as a card
      // that just opened.
      if (
        (builderDecides && !isBuilderCard(existing)) ||
        (isWaitingCard(existing) && !isWaitingCard(item))
      )
        ctx.emit({
          type: EventType.InboxTriaged,
          entityType: 'inbox',
          entityId: item.id,
          data: { routedBy: item.routedBy, toBuilder: true },
        });
      return item;
    }
  }
  if (input.sentUp) recordRuleMark(ctx, input.projectId, input.sentUp, RuleMark.SentUp);
  if (input.waits === CARD_WAITS_UNASKED) stored[CARD_WAITS_UNTIL] = CARD_WAITS_UNASKED;
  else if (input.waits === true && input.foldKey !== undefined && !failedRecently(ctx, input))
    stored[CARD_WAITS_UNTIL] = waitsUntilFrom(ctx.now);
  // A status is not in Open, so a new one says so in Activity, where the builder can read it, under the task of the
  // run it is about.
  if (input.tier === CardTier.Status)
    postNotice(ctx, {
      projectId: input.projectId,
      taskId: input.workstreamId ? getWorkstreamRow(ctx.tx, input.workstreamId).taskId : null,
      key: `status:${input.foldKey ?? input.title}`,
      tone: 'info',
      line: input.title,
      body: input.body,
    });
  return insertInboxItem(ctx, {
    projectId: input.projectId,
    kind: InboxKind.Flag,
    title: input.title,
    body: input.body,
    options: input.options ? [...input.options] : [],
    recommendation: input.recommendation ?? null,
    category: QuestionCategory.Other,
    urgency: input.urgency,
    detail: stored,
    foldKey: input.foldKey ?? null,
    tier: input.tier,
    decider: input.decision.decider,
    targets: input.workstreamId ? [{ workstreamId: input.workstreamId, sessionId: null }] : [],
  });
}

/** Whether the project's card with this fold key was open or closed within a day: the failure is back. */
function failedRecently(ctx: WriteContext, input: FlagInput): boolean {
  const since = new Date(Date.parse(ctx.now) - CARD_WAIT_REPEAT_MS).toISOString();
  return (
    input.foldKey !== undefined &&
    hasRecentCardByFoldKey(ctx.tx, input.projectId, input.foldKey, since)
  );
}

/** Whether the open card already says what a repeat of `input` would write. */
function sameCard(
  existing: InboxItemDto,
  input: FlagInput,
  detail: Record<string, Json> | null,
): boolean {
  return (
    existing.title === input.title &&
    existing.body === input.body &&
    JSON.stringify(existing.options) === JSON.stringify(input.options ?? []) &&
    JSON.stringify(existing.detail) === JSON.stringify(detail)
  );
}

/** `InboxService.reword`'s write, inside the caller's transaction. */
export function rewordCard(
  ctx: WriteContext,
  id: InboxItemId,
  body: string,
  card?: Rewording,
): void {
  const item = getInboxItem(ctx.tx, id);
  if (item.state === InboxState.Open)
    updateInboxItem(ctx, id, { body: storedBody(body, card?.detail ?? item.detail), ...card });
}

/** `InboxService.resolve`'s write, inside the caller's transaction: closes an open card as resolved by 10db. */
export function resolveCard(ctx: WriteContext, id: InboxItemId, reason: string): InboxItemDto {
  const item = getInboxItem(ctx.tx, id);
  if (item.state !== InboxState.Open) return item;
  const resolution: CardResolution = { by: '10db', reason };
  return updateInboxItem(ctx, id, {
    state: InboxState.Resolved,
    detail: { ...item.detail, [CARD_RESOLUTION]: resolution },
  });
}

/** `InboxService.withdraw`'s write, inside the caller's transaction. */
export function withdrawCard(ctx: WriteContext, id: InboxItemId): void {
  if (getInboxItem(ctx.tx, id).state === InboxState.Open)
    updateInboxItem(ctx, id, { state: InboxState.Cancelled });
}

/**
 * A question card's options, with Park the task worded for the tasks the card's targets belong to:
 * parking stops every target's run, so a card more than one lane raised says which tasks it parks.
 */
function optionsForTargets(
  ctx: WriteContext,
  options: readonly InboxOption[],
  targets: readonly InboxTarget[],
): InboxOption[] {
  const taskIds = new Set(targets.map((t) => getWorkstreamRow(ctx.tx, t.workstreamId).taskId));
  return withParkedTasks(
    options,
    [...taskIds].map((id) => getTask(ctx.tx, id).title),
  );
}

/** Whether a lane's run is of a task that a pass holds as a page. */
function askedByPassPage(db: DbReader, workstreamId: WorkstreamId | null): boolean {
  if (workstreamId === null) return false;
  const task = getTask(db, getWorkstreamRow(db, workstreamId).taskId);
  return passHoldingTask(db, task) !== undefined;
}

/** Identical open questions fold into one card; with `foldPerLane`, only one lane's. */
function foldKeyFor(
  input: Pick<
    AskInput,
    | 'projectId'
    | 'workstreamId'
    | 'conversationId'
    | 'kind'
    | 'title'
    | 'body'
    | 'options'
    | 'foldPerLane'
    | 'escalated'
    | 'detail'
  >,
  recipients: readonly string[],
): string {
  const norm = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const parts = [
    input.projectId,
    // A conversation's card never folds, with a lane's or with its own: two calls a session makes at once
    // each wait on their own card, so one answer can't leave the other waiting.
    ...(input.conversationId === undefined
      ? []
      : [`conversation:${input.conversationId}`, randomUUID()]),
    ...(input.foldPerLane === true && input.workstreamId !== null ? [input.workstreamId] : []),
    // A call Claude Code handed to a person never shares a card with an ordinary ask.
    ...(input.escalated === true ? ['escalated'] : []),
    // Who the rules give a question is part of what it is: one asked of Mark never answers Dana's.
    ...(input.kind === InboxKind.Question ? [[...recipients].sort().join(',')] : []),
    // A call an agent may be let to allow never shares a card with the same call where it is the builder's.
    ...(input.detail?.[PLAIN_CALL_DETAIL] === true ? [PLAIN_CALL_DETAIL] : []),
    input.kind,
    norm(input.title),
    norm(input.body),
    ...input.options.map((o) => norm(o.label)),
  ];
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

/** A Feedback card's answer is one of its two options; `assertKnownChoice` has checked it against them. */
function feedbackChoiceOf(answer: InboxAnswer): FeedbackChoice {
  const choice = Object.values(FeedbackChoice).find((value) => value === answer.choice);
  if (choice === undefined) throw new InvalidError(`${answer.choice} is not a Feedback choice`);
  return choice;
}

/** A card with options takes one of them as its choice. */
function assertKnownChoice(item: InboxItemDto, answer: InboxAnswer): void {
  if (item.options.length > 0 && !item.options.some((o) => o.label === answer.choice)) {
    throw new InvalidError(`Choose one of: ${item.options.map((o) => o.label).join(', ')}`);
  }
}

/**
 * Whether the answer to a lane's question is the choice that parks the task. A pass's shared-area
 * question never parks its page: its asking call takes the choice as Keep It to This Page.
 */
function parksTask(item: InboxItemDto, answer: InboxAnswer): boolean {
  return (
    item.kind === InboxKind.Question &&
    isParkChoice(answer.choice) &&
    !SharedAskDetail.safeParse(item.detail).success
  );
}

interface Waiter {
  resolve(answer: RecordedAnswer): void;
}

/**
 * "Every tool of this server": one project rule for each tool name the server had listed when the card was
 * raised, each tied to the config hash the builder had approved. Nothing is stored when the card carries no
 * grant, so a card that never offered the choice cannot create one.
 */
function applyMcpServerChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
  answerer: Answerer,
): void {
  const grant = McpToolGrant.safeParse(item.detail?.[MCP_TOOL_GRANT_DETAIL]);
  if (!grant.success) return;
  const rules = mcpGrantRules(grant.data);
  for (const rule of rules) {
    insertPermissionRule(ctx, {
      projectId: item.projectId,
      workstreamId: null,
      toolName: rule.toolName,
      pattern: rule.pattern,
      sourceInboxId: item.id,
    });
  }
  const sourceId = insertSource(ctx, 'inbox_answer', { inboxId: item.id });
  insertDecision(ctx, {
    projectId: item.projectId,
    question: `Allow every ${grant.data.name} tool in this project?`,
    choice: 'Always allow',
    rationale:
      answer.note ??
      `Allowed from the inbox for the ${String(rules.length)} tools the server listed (${rules.map((r) => r.toolName).join(', ')}), while its approved config was ${grant.data.configHash}`,
    decidedBy: answerer === Answerer.Builder ? BUILDER_HANDLE : answerer,
    scope: 'project',
    area: null,
    sourceId,
  });
}

/**
 * Whether an agent gives this answer to an open card for the builder, on a kind they handed over. False is an
 * answer that is the agent's own; one that is the builder's alone throws.
 */
function answersForBuilder(
  db: DbReader,
  now: string,
  item: InboxItemDto,
  answer: InboxAnswer,
): boolean {
  const verdict = agentAnswerOf(item, answer.choice);
  if (verdict.may) return false;
  if (delegationCovers(readDelegation(db, now), item, answer.choice)) return true;
  // A choice the card never offered is a slip, and the error names the ones it does.
  assertKnownChoice(item, answer);
  throw new InboxAnswerRefused(verdict.refusal);
}

/** An agent's answer for the builder is posted to Activity on the card's task, or its project when it has none. */
function postDelegatedAnswerNotice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  const [taskId = null] = targetTaskIds(ctx.tx, item.targets);
  postNotice(ctx, {
    projectId: item.projectId,
    taskId,
    key: `${DELEGATED_ANSWER_KEY}${item.id}`,
    tone: 'info',
    line: `An agent answered for you: ${item.title}: ${answer.choice}`,
    body: [
      'You let a coordinating agent answer this kind of card in Settings › Lane Permissions.',
      ...(answer.note === undefined ? [] : [`Its note: ${agentWordsOf(answer.note)}`]),
    ].join('\n'),
  });
}

/**
 * A failure that was still waiting for 10db and was settled by someone else, by answering it, retrying its run,
 * closing its task or abandoning its batch, before the builder was told: one notice says what was done and by
 * whom, so the builder who never saw the card can read it in Activity.
 */
export function postWaitingSettledNotice(
  ctx: WriteContext,
  item: InboxItemDto,
  settled: { readonly what: string; readonly by: Answerer; readonly note?: string | undefined },
): void {
  const [taskId = null] = targetTaskIds(ctx.tx, item.targets);
  const by = settled.by === Answerer.Agent ? 'An agent' : `A ${settled.by}`;
  postNotice(ctx, {
    projectId: item.projectId,
    taskId,
    key: `waiting-answer:${item.id}`,
    tone: 'info',
    line: `${by} ${settled.what}: ${item.title}`,
    body: [
      'The card was still waiting for 10db to settle it, so it never reached your Inbox.',
      ...(settled.note === undefined ? [] : [`Its note: ${settled.note}`]),
    ].join('\n'),
  });
}

/**
 * A permission card's choice becomes rules in the answer's own transaction, so the choice holds even
 * when the asking session was parked before the builder answered. A Bash command with no storable
 * prefix, and a sandboxed file path that holds a glob character, get no rule: the choice then
 * behaves as allow-once.
 */
function applyPermissionChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
  answerer: Answerer,
): void {
  const toolName = item.detail?.['toolName'];
  const summary = item.detail?.['summary'];
  if (typeof toolName !== 'string' || typeof summary !== 'string') return;
  if (answer.choice === PermissionChoice.AllowMcpServer) {
    applyMcpServerChoice(ctx, item, answer, answerer);
    return;
  }
  if (answer.choice === PermissionChoice.AlwaysInProject) {
    applyGrantChoice(ctx, item, answer, toolName);
    return;
  }
  const rule = storableRule(toolName, summary);
  if (rule === undefined) return;
  if (answer.choice === PermissionChoice.AllowWorkstream) {
    for (const target of item.targets) {
      insertPermissionRule(ctx, {
        projectId: item.projectId,
        workstreamId: target.workstreamId,
        toolName: rule.toolName,
        pattern: rule.pattern,
        sourceInboxId: item.id,
      });
    }
  }
  if (answer.choice === PermissionChoice.AllowProject) {
    insertPermissionRule(ctx, {
      projectId: item.projectId,
      workstreamId: null,
      toolName: rule.toolName,
      pattern: rule.pattern,
      sourceInboxId: item.id,
    });
    const sourceId = insertSource(ctx, 'inbox_answer', { inboxId: item.id });
    insertDecision(ctx, {
      projectId: item.projectId,
      question: `Allow ${rule.toolName}${rule.pattern ? ` (${rule.pattern})` : ''} in this project?`,
      choice: 'Always allow',
      rationale: agentWordsOf(answer.note ?? 'Allowed for the project from the inbox'),
      // An agent's delegated answer is still its own decision: the builder only let it answer.
      decidedBy: answerer === Answerer.Builder ? BUILDER_HANDLE : answerer,
      scope: 'project',
      area: null,
      sourceId,
    });
  }
}

/**
 * Always in this project on a limit or an escalation card: a grant of the card's limit, whose target is the
 * builder's note or the call quoted with its tool. A call that can't be kept as written (too long, or holding
 * `$defaults`) needs a note, so the answer is refused without one.
 */
function applyGrantChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
  toolName: string,
): void {
  const call = item.detail?.[GRANT_CALL_DETAIL];
  const target = grantTargetOf(answer.note ?? null, typeof call === 'string' ? call : '', toolName);
  if (target === null || (typeof call !== 'string' && (answer.note ?? '').trim() === ''))
    throw new InvalidError("Say in the note what to allow: this call can't be kept as it is.");
  // The detail is JSON the broker wrote; read the limit back by its schema.
  const limit = z.enum(LimitName).safeParse(item.detail?.[LIMIT_DETAIL]);
  insertTrustGrant(ctx, {
    projectId: item.projectId,
    limit: limit.success ? limit.data : null,
    target,
    sourceInboxId: item.id,
  });
}

/**
 * Attach Files on a card whose lane asked for files: the proposal is met by what the builder attached or
 * linked to the asking task, so no task is filed, and the task's thread says the files are there. Refused,
 * with the card left open, while the task carries nothing: the answer would hand the lane nothing.
 */
function applyAttachFiles(ctx: WriteContext, item: InboxItemDto, proposalId: ProposalId): void {
  const taskId = TaskId.safeParse(item.detail?.[PROPOSAL_ATTACH_TASK_DETAIL]);
  if (!taskId.success) throw new InvalidError('This card takes no files');
  const carried =
    listTaskAttachments(ctx.tx, taskId.data).length + listTaskLinks(ctx.tx, taskId.data).length;
  if (carried === 0)
    throw new InvalidError('Attach or link at least one file first, then answer the card');
  const rationale = 'The builder attached the files the lane asked for';
  for (const id of [proposalId, ...joinedProposalIds(item.detail)]) {
    if (getProposal(ctx.tx, id).status !== 'pending') continue;
    resolveProposal(ctx, id, { status: 'accepted', rationale });
  }
  insertSystemNotice(
    ctx,
    taskId.data,
    `The builder attached files in answer to "${item.title}". Every session on this task from now on finds them listed in its brief, read-only at .10db/attachments/ or linked in place.`,
  );
}

/**
 * A proposal keeps its status and the builder's accept/reject rationale; a resolved one is final. Accepting
 * a new-task proposal files its task in the same transaction, so a task that cannot be filed leaves the
 * proposal pending. Answers the task to start once the write commits.
 */
function applyProposalVerdict(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): TaskId | null {
  const proposalId = ProposalId.safeParse(item.detail?.['proposalId']);
  if (!proposalId.success) return null;
  // A principle proposal's choices are verdicts on its principle, which the knowledge module applies.
  const withPrinciple = getProposalDto(ctx.tx, proposalId.data);
  if (withPrinciple.principle) {
    applyPrincipleCard(ctx, withPrinciple, answer);
    return null;
  }
  const proposal = getProposal(ctx.tx, proposalId.data);
  if (proposal.status !== 'pending') {
    throw new ConflictError(`Proposal ${proposal.id} is already ${proposal.status}`);
  }
  if (answer.choice === PROPOSAL_ATTACH_FILES) {
    applyAttachFiles(ctx, item, proposal.id);
    return null;
  }
  const accepted = isProposalYes(answer.choice);
  // Refused while nothing is written when the plan step that asked has ended.
  if (accepted && proposal.kind === ProposalKind.PlanReview) acceptPlanReview(ctx, item.detail);
  resolveProposal(ctx, proposalId.data, {
    status: accepted ? 'accepted' : 'rejected',
    rationale: answer.note ?? null,
  });
  // Other lanes' proposals for the same work joined this card, so its answer is theirs too.
  for (const joined of joinedProposalIds(item.detail)) {
    if (getProposal(ctx.tx, joined).status !== 'pending') continue;
    resolveProposal(ctx, joined, {
      status: accepted ? 'accepted' : 'rejected',
      rationale: `Joined proposal ${proposal.id}'s card`,
    });
  }
  if (accepted && proposal.kind === ProposalKind.Watchpoint) {
    const change = WatchpointProposal.safeParse(item.detail?.['watchpoint']);
    const shown = ProjectWatchpointEntry.nullable().safeParse(item.detail?.['watchpointBefore']);
    if (!change.success || !shown.success)
      throw new InvalidError('This card no longer holds the watchpoint change');
    applyWatchpointProposal(ctx, proposal.projectId, change.data, shown.data);
  }
  if (accepted && proposal.kind === ProposalKind.NewTask) {
    // The task is stored with the areas of the lane that raised it, so the placement rule sees those, as it
    // does the kinds the lane declared, which are kept on the card and the task has.
    const all = listKinds(ctx.tx);
    const kinds = declaredKinds(item.detail, all);
    const project = getProject(ctx.tx, proposal.projectId);
    const fields = taskFieldsFromProposal(proposal);
    const task = insertTaskFromProposal(
      ctx,
      {
        proposalId: proposal.id,
        projectId: proposal.projectId,
        ...fields,
        description: withCardNote(fields.description, answer.note),
        kinds,
      },
      proposePlacement(project, {
        areas: areasForProposal(ctx.tx, proposal.id, project),
        kinds: kindsOfTask(kinds, all),
      }),
    );
    return answer.choice === ProposalChoice.CreateAndStart ? task.id : null;
  }
  return null;
}

/**
 * The answer as it is recorded and acted on, with only the answerer's words in its note, and an agent's under
 * their mark (`fromAgent`), so no reader takes them for the builder's. A failed run's card starts its note field
 * with 10db's own text, which comes back as `context` (`splitRetryNote`).
 */
function ownWords(
  item: InboxItemDto,
  sent: InboxAnswer,
  answerer: Answerer,
): { readonly answer: InboxAnswer; readonly context: string | undefined } {
  if (sent.note === undefined) return { answer: sent, context: undefined };
  const byAgent = answerer === Answerer.Agent;
  const words = (own: string): string => (byAgent ? fromAgent(own) : own);
  const retry = RetryNote.safeParse(item.detail?.[RETRY_NOTE_DETAIL]);
  if (!retry.success) return { answer: { ...sent, note: words(sent.note) }, context: undefined };
  let { own, context } = splitRetryNote(sent.note, retry.data.note);
  // 10db's words in an agent's note are its note whole: a line that quotes a few of them is the agent's.
  if (byAgent && context !== retry.data.note.replace(/\r\n?/g, '\n').trim())
    ({ own, context } = { own: sent.note, context: '' });
  const answer = { ...sent, note: words(own) };
  if (own === '') Reflect.deleteProperty(answer, 'note');
  return { answer, context: context === '' ? undefined : context };
}

export function createInboxService(deps: {
  readonly state: StateStore;
  onParkedAnswer(target: InboxTarget, item: InboxItemDto): void;
  /**
   * Acts on an open flag card's answer before it is recorded; throwing keeps the card open. `context` is what
   * a try-again note held that the builder did not write: it is for the lane, never recorded as theirs.
   */
  onFlagAnswer?(item: InboxItemDto, answer: InboxAnswer, context?: string): void;
  /**
   * Acts on an open check card's answer inside the write that closes the card, so the workstream and
   * the card change together; throwing keeps the card open and changes nothing. The result runs once
   * that write has committed. A check card closes with its answer and never reaches `onParkedAnswer`.
   */
  onCheckAnswer?(ctx: WriteContext, item: InboxItemDto, answer: InboxAnswer): () => void;
  /**
   * Acts on an open acceptance card's answer inside the write that closes the card: Send back files a follow-up
   * task. Throwing keeps the card open. The card never reaches `onParkedAnswer`. A function it returns runs once
   * the write has committed.
   */
  onAcceptanceAnswer?(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
  ): (() => void) | undefined;
  /**
   * Settles the assumption a lane's question card carries, inside the write that records the answer
   * (the builder's, a delegate's, or a stakeholder's from Slack). A function it returns runs once the
   * write has committed; a card with no assumption returns null.
   */
  onAssumptionAnswer?(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
  ): (() => void) | null;
  /**
   * Acts on an open Look card's answer as `onAcceptanceAnswer` does an acceptance card's. A card that holds a
   * pull request answers with what runs once that write has committed: arming it, or closing it.
   */
  onWatchpointAnswer?(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
    answerer: Answerer,
  ): (() => void) | undefined;
  /** Acts on an open plan card's answer as `onCheckAnswer` does a check card's, and closes the card the same way. */
  onPlanAnswer?(ctx: WriteContext, item: InboxItemDto, answer: InboxAnswer): () => void;
  /**
   * Refuses an agent an answer that a conversation's session waits on, inside the write that records it. The session
   * may be one whose turns only the builder starts or goes on with.
   */
  refuseAgentTurn?(conversationId: ConversationId): void;
  /**
   * Runs inside the answer's write for a flag whose choice writes rows of its own (Run these now): a
   * throw refuses the answer and keeps the flag open. What it answers runs once the write committed.
   */
  onFlagAnswerInWrite?(
    ctx: WriteContext,
    item: InboxItemDto,
    answer: InboxAnswer,
  ): (() => void) | undefined;
  /** Starts the task a proposal's Create and Start made, once that write has committed. It must not throw. */
  startTask?(taskId: TaskId): void;
  /**
   * Runs inside the answer's write for a Feedback card: Make Task or Dismiss. A throw refuses the answer and
   * keeps the card open.
   */
  onFeedbackAnswerInWrite?(ctx: WriteContext, card: InboxItemDto, choice: FeedbackChoice): void;
  /**
   * Runs once the builder answered a lane's question with "Park the task" and the card closed with the
   * answer: the run stops and the task is parked. The asking session is not handed the answer, since
   * it is stopped, not told. It must not throw; it logs what it could not do.
   */
  onParkAnswer?(item: InboxItemDto): void;
  /** Where a failure that must not fail the builder's answer is logged. */
  readonly log?: Logger;
  /**
   * Runs inside the write that inserts a new question card. The result runs once that write has
   * committed: it starts the judge's triage, so the network call never sits inside a transaction.
   */
  onQuestionOpened?(ctx: WriteContext, item: InboxItemDto): (() => void) | null;
  /**
   * Parks every session waiting on the card (`Runner.parkFor`). `answerAs` calls it so a stakeholder's
   * words are never handed to a live `ask_human` call.
   */
  parkWaiting?(id: InboxItemId): void;
  /** The daemon was started with `TENDB_JUDGE=off`: no question is left waiting for triage. */
  readonly judgeOff?: boolean;
}): InboxService {
  const waiters = new Map<InboxItemId, Map<SessionId, Waiter>>();

  /** Moves a card to `to` only from one of `from`, checked in the same transaction as the write. */
  function transition(id: InboxItemId, from: readonly InboxState[], to: InboxState): InboxItemDto {
    return deps.state.write((ctx) => {
      const current = getInboxItem(ctx.tx, id);
      if (!from.includes(current.state)) {
        throw new ConflictError(`Inbox item ${id} is already ${current.state}`);
      }
      return updateInboxItem(ctx, id, { state: to });
    });
  }

  function deliver(item: InboxItemDto, resolveWaiters = true): InboxItemDto {
    const answer = item.answer;
    if (answer === null) throw new ConflictError(`Inbox item ${item.id} has no answer to deliver`);
    if (item.state === InboxState.Answered) {
      transition(item.id, [InboxState.Answered], InboxState.Delivering);
    }
    // The workstream it concerns acted on the answer when it was given; there is nothing to hand on.
    if (
      item.kind === InboxKind.Check ||
      item.kind === InboxKind.Plan ||
      item.kind === InboxKind.Acceptance ||
      item.kind === InboxKind.Watchpoint
    ) {
      return transition(item.id, [InboxState.Delivering], InboxState.Resolved);
    }
    // A lane's assumption card has no run waiting on it: its answer was settled when it was recorded.
    if (
      item.kind === InboxKind.Question &&
      !waiters.has(item.id) &&
      assumptionOfCard(deps.state.db, item.id)?.assumed != null
    ) {
      waiters.delete(item.id);
      return transition(item.id, [InboxState.Delivering], InboxState.Resolved);
    }
    const live = resolveWaiters ? waiters.get(item.id) : undefined;
    waiters.delete(item.id);
    for (const target of item.targets) {
      const waiter = target.sessionId ? live?.get(target.sessionId) : undefined;
      if (waiter) waiter.resolve(answer);
      else deps.onParkedAnswer(target, item);
    }
    // A conversation's session (a Plan's, a chat's) waits with no target, so it is handed the answer
    // here. Its card never folds, so the one waiter is the call that raised it; one that stopped waiting
    // withdrew its card, and a stored rule from the answer still holds.
    if (item.detail?.[CONVERSATION_CARD_KEY] !== undefined)
      for (const waiter of live?.values() ?? []) waiter.resolve(answer);
    return transition(item.id, [InboxState.Delivering], InboxState.Resolved);
  }

  /**
   * An edit card folds only within its lane, so two lanes asking for the same edit have a card each. The
   * builder's allow-for-project answer to one stores a rule that covers the other's, so those cards are
   * answered allow_once here: each lane's broker, handed that answer, records the hash of the write its own
   * call makes, as it does for any allowed edit. It stores no rule and no decision of its own. A card that
   * was answered meanwhile is left as it is.
   */
  function releaseCoveredEditCards(answered: InboxItemDto): void {
    const ruleOf = (card: InboxItemDto): ReturnType<typeof storableRule> => {
      const toolName = card.detail?.['toolName'];
      const summary = card.detail?.['summary'];
      return typeof toolName === 'string' && typeof summary === 'string'
        ? storableRule(toolName, summary)
        : undefined;
    };
    const rule = ruleOf(answered);
    if (rule === undefined) return;
    let covered: InboxItemDto[];
    try {
      covered = listInbox(deps.state.db, {
        states: [InboxState.Open],
        projectId: answered.projectId,
      }).filter((card) => {
        if (card.id === answered.id || card.kind !== InboxKind.Permission) return false;
        if (card.detail?.[EXACT_WRITE_KEY] !== true) return false;
        // The classifier handed that call to a person; the stored rule would not have answered it either.
        if (card.detail[ESCALATED_KEY] === true) return false;
        const theirs = ruleOf(card);
        return theirs?.toolName === rule.toolName && theirs.pattern === rule.pattern;
      });
    } catch (error) {
      // Same as a failed release below: the builder's answer is stored and delivered, so it stands. The
      // other lanes' cards stay open for the builder.
      deps.log?.warn({ err: error, cardId: answered.id }, 'could not list the covered edit cards');
      return;
    }
    for (const card of covered) {
      try {
        service.answer(
          card.id,
          {
            choice: PermissionChoice.AllowOnce,
            note: 'Covered by the project rule just allowed on another lane’s card',
          },
          Answerer.Rule,
        );
      } catch (error) {
        // Answered meanwhile: nothing to release. Nothing here may fail the answer the builder already
        // gave, which is stored and delivered.
        if (error instanceof ConflictError) continue;
        deps.log?.warn({ err: error, cardId: card.id }, 'could not release a covered edit card');
        // Two outcomes. A failure before the answer committed leaves that card OPEN, still in the
        // builder's list. A failure in delivery, after it committed, leaves it ANSWERED or DELIVERING:
        // out of their list and redelivered only at a daemon start, so a flag card surfaces it, and
        // answering the flag redelivers.
        flagStuckDelivery(card);
      }
    }
  }

  /**
   * Allowing a folder for the project, or for the task, covers the open Read cards of paths beneath it: each
   * closes as answered by the rule, which hands its waiting Claude lane the yes (and wakes a Codex session's
   * parked lane as any answer does). It stores no rule or decision of its own. A project-wide allow covers
   * every such card; a task's covers only the cards raised by the tasks' lanes it was given for. A card
   * answered meanwhile is left as it is.
   */
  function closeCoveredReadCards(answered: InboxItemDto, choice: string): void {
    const toolName = answered.detail?.['toolName'];
    const summary = answered.detail?.['summary'];
    if (typeof toolName !== 'string' || typeof summary !== 'string') return;
    const rule = storableRule(toolName, summary);
    if (rule?.toolName !== 'Read' || rule.pattern === null) return;
    const folder = rule.pattern;
    const lanes = new Set(answered.targets.map((t) => t.workstreamId));
    try {
      for (const { id } of readCardsBeneath(deps.state.db, answered.projectId, folder)) {
        const card = getInboxItem(deps.state.db, id);
        if (
          card.kind !== InboxKind.Permission ||
          (choice === PermissionChoice.AllowWorkstream &&
            !card.targets.every((t) => lanes.has(t.workstreamId)))
        )
          continue;
        const closed = deps.state.write((ctx) => {
          if (getInboxItem(ctx.tx, id).state !== InboxState.Open) return undefined;
          return updateInboxItem(ctx, id, {
            state: InboxState.Answered,
            answer: {
              choice: PermissionChoice.AllowOnce,
              note: `Covered by ${folder}, which was just allowed`,
              answerer: Answerer.Rule,
            },
          });
        });
        if (closed !== undefined) deliver(closed);
      }
    } catch (error) {
      // The builder's answer is stored and delivered; a covered card that stays open is asked again.
      deps.log?.warn({ err: error, cardId: answered.id }, 'could not close the covered Read cards');
    }
  }

  /**
   * Raises a card for the builder when `card` was answered but its delivery did not finish, so the
   * lane's wait does not outlast the failure unseen. A card still open needs none.
   */
  function flagStuckDelivery(card: InboxItemDto): void {
    try {
      const now = getInboxItem(deps.state.db, card.id);
      if (now.state !== InboxState.Answered && now.state !== InboxState.Delivering) return;
      deps.state.write((ctx) =>
        flagCard(ctx, {
          projectId: now.projectId,
          workstreamId: now.targets[0]?.workstreamId ?? null,
          tier: CardTier.Ask,
          urgency: Urgency.High,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.OutOfMoves),
          title: fitTitle("Your answer didn't reach the task. Send it again?"),
          brief: {
            happened: '10db saved your answer, but handing it to the agent failed.',
            yours:
              'The task may still be waiting for it, and only you can send it again once the cause is fixed.',
            did: ['Saved your answer.', 'Tried to hand it to the agent, and it failed.'],
            ifLeft: 'The task may keep waiting for an answer it never got.',
          },
          body: `The answer to “${now.title}” was recorded, but handing it to the agent failed, so the task may still be waiting. Send it again once the cause is fixed.`,
          detail: { [REDELIVER_KEY]: now.id },
          foldKey: `${REDELIVER_KEY}:${now.id}`,
          options: [
            { label: 'Retry delivery', description: 'Hands your saved answer to the agent again.' },
          ],
          recommendation: 'Retry delivery',
        }),
      );
    } catch (error) {
      deps.log?.warn({ err: error, cardId: card.id }, 'could not flag an undelivered answer');
    }
  }

  /**
   * Whether a question could be triaged now: something is wired to run triage and the judge is on. If
   * not, the lane's tags decide at insert and the card is never pending.
   */
  function judgeCanTriage(db: DbReader): boolean {
    if (deps.onQuestionOpened === undefined || deps.judgeOff === true) return false;
    const config = getJudgeConfig(db);
    return config.enabled && config.decisions[JudgeDecision.QuestionRoute].enabled;
  }

  const service: InboxService = {
    raiseQuestion(ctx, asked) {
      // A permission's title is 10db's words around what the agent chose, so it is one visible line within the limit.
      const raw = asked.kind === 'permission' ? { ...asked, title: fitTitle(asked.title) } : asked;
      // A callback that throws must not fail the ask: the card is stored.
      const done = (
        item: InboxItemDto,
        after?: (() => void) | null,
      ): { readonly item: InboxItemDto; readonly afterCommit: () => void } => ({
        item,
        afterCommit: () => {
          try {
            after?.();
          } catch (error) {
            deps.log?.warn({ err: error, cardId: item.id }, 'could not start triage');
          }
        },
      });
      // Whatever the lane wrote, a question can be answered by parking the task, except a pass
      // page's: a page leaves its pass by Take Out, never by parking, and a card nothing waits on
      // has no run to park.
      const passPage = askedByPassPage(ctx.tx, raw.workstreamId);
      const input =
        raw.kind === 'question' && !passPage && raw.noPark !== true
          ? { ...raw, options: withParkOption(raw.options) }
          : raw;
      // A conversation's card has no target: no workstream waits on it, and its session's waiter is
      // how the answer reaches it.
      const target: InboxTarget | null =
        input.workstreamId === null
          ? null
          : { workstreamId: input.workstreamId, sessionId: input.sessionId };
      const detail =
        input.conversationId === undefined
          ? input.detail
          : {
              ...input.detail,
              [CONVERSATION_CARD_KEY]: input.conversationId,
              ...(input.shapeId === undefined ? {} : { [SHAPE_CARD_KEY]: input.shapeId }),
            };
      const routed = assigneesFor(ctx.tx, {
        projectId: input.projectId,
        kind: input.kind,
        category: input.category,
        topic: input.topic ?? null,
        taskIds: targetTaskIds(ctx.tx, target === null ? [] : [target]),
        passPage,
      });
      // A conversation's card never takes a caller's fold key either: its one waiter is the call that raised it.
      const foldKey =
        input.conversationId === undefined
          ? (input.foldKey ?? foldKeyFor(input, routed.handles))
          : foldKeyFor(input, routed.handles);
      const existing = findOpenByFoldKey(ctx.tx, input.projectId, foldKey);
      if (existing) {
        if (target === null) return done(existing);
        const others = existing.targets.filter((t) => t.workstreamId !== target.workstreamId);
        const targets = [...others, target];
        return done(
          updateInboxItem(ctx, existing.id, {
            targets,
            ...(existing.kind === InboxKind.Question
              ? { options: optionsForTargets(ctx, existing.options, targets) }
              : {}),
          }),
        );
      }
      const created = insertInboxItem(ctx, {
        projectId: input.projectId,
        kind: input.kind,
        title: input.title,
        // The fold key above hashed the whole body: only what is stored is cut. A permission's body is the
        // command the answer allows, so it is never cut, and a lane's question stays whole: only what follows goes.
        body:
          input.kind === InboxKind.Permission
            ? input.body
            : capCardBody(input.body, input.question),
        options: input.options,
        recommendation: input.recommendation,
        category: input.category,
        urgency: input.urgency,
        detail,
        foldKey,
        targets: target === null ? [] : [target],
        topic: input.topic ?? null,
        question: input.question ?? null,
        passPage,
        pendingTriage: judgeCanTriage(ctx.tx),
      });
      input.onCreated?.(ctx, created);
      return done(
        created,
        created.kind === InboxKind.Question ? deps.onQuestionOpened?.(ctx, created) : undefined,
      );
    },

    ask(raw) {
      const { item, afterCommit } = deps.state.write((ctx) => service.raiseQuestion(ctx, raw));
      afterCommit();
      const input = raw;
      const answer = new Promise<RecordedAnswer>((resolve, reject) => {
        const forItem = waiters.get(item.id) ?? new Map<SessionId, Waiter>();
        const onAbort = (): void => {
          forItem.delete(input.sessionId);
          reject(new ParkedError());
        };
        forItem.set(input.sessionId, { resolve });
        waiters.set(item.id, forItem);
        if (input.signal.aborted) onAbort();
        else input.signal.addEventListener('abort', onAbort, { once: true });
      });
      // A caller may never await this (onWaitStart threw, or the session parked), and an unhandled
      // rejection would take the daemon down. Awaiting callers still see the rejection.
      answer.catch(() => undefined);
      return { item, answer };
    },

    answer(id, raw, answerer = Answerer.Builder, chat) {
      const sent = InboxAnswer.parse(raw);
      const current = getInboxItem(deps.state.db, id);
      const { answer, context } = ownWords(current, sent, chat?.noteBy ?? answerer);
      const flagActed = current.kind === InboxKind.Flag && current.state === InboxState.Open;
      if (
        flagActed &&
        current.detail?.[CARD_CLOSES_ITSELF] === true &&
        !current.options.some((option) => option.label === answer.choice)
      )
        throw new CardClosesItselfError();
      // Before anything acts on the answer: one that is the builder's alone changes nothing.
      const onBehalf =
        answerer === Answerer.Agent &&
        current.state === InboxState.Open &&
        answersForBuilder(deps.state.db, deps.state.now(), current, answer);
      if (flagActed) {
        // Before anything acts: a refused Later, or a choice the card never offered, redelivers nothing.
        if (answer.choice === LATER_CHOICE) refuseLaterWhileWaitedOn(deps.state.db, current);
        // Throwing keeps the flag open, as it does for any flag whose answer cannot be acted on.
        const stuck = current.detail?.[REDELIVER_KEY];
        if (typeof stuck === 'string') {
          assertKnownChoice(current, answer);
          service.redeliver(stuck as InboxItemId);
        }
        deps.onFlagAnswer?.(current, answer, context);
      }
      if (current.kind === InboxKind.Check && current.state === InboxState.Open) {
        assertKnownChoice(current, answer);
        // Send Back is the builder's note to the agent; without one the agent has nothing to act on.
        if (answer.choice === CheckChoice.SendBack && (answer.note ?? '').trim() === '') {
          throw new InboxAnswerRefused('Send Back needs a note saying what to change');
        }
      }
      if (current.kind === InboxKind.Acceptance && current.state === InboxState.Open) {
        assertKnownChoice(current, answer);
        if (answer.choice === AcceptanceChoice.SendBack && (answer.note ?? '').trim() === '') {
          throw new InboxAnswerRefused('Send back needs a note saying what to change');
        }
        // Accepting a criterion without proof, or dropping it, lowers the bar: no rule or stakeholder does either.
        if (
          (answer.choice === AcceptanceChoice.Accept || answer.choice === AcceptanceChoice.Drop) &&
          answerer !== Answerer.Builder &&
          answerer !== Answerer.Agent
        )
          throw new InboxAnswerRefused(
            'Only the builder can accept a criterion without proof or drop it',
          );
      }
      if (current.kind === InboxKind.Watchpoint && current.state === InboxState.Open) {
        assertKnownChoice(current, answer);
        if (answer.choice === WatchpointChoice.SendBack && (answer.note ?? '').trim() === '') {
          throw new InboxAnswerRefused('Send back needs a note saying what to change');
        }
      }
      if (current.kind === InboxKind.Plan && current.state === InboxState.Open) {
        assertKnownChoice(current, answer);
        if (answer.choice === PlanChoice.SendBack && (answer.note ?? '').trim() === '') {
          throw new InboxAnswerRefused('Send Back needs a note saying what to change in the plan');
        }
      }
      // A reply to a shared-area question is the builder's words to the agent: it needs some.
      if (
        current.kind === InboxKind.Question &&
        current.state === InboxState.Open &&
        answer.choice === SHARED_ASK_REPLY_CHOICE &&
        SharedAskDetail.safeParse(current.detail).success &&
        (answer.note ?? '').trim() === ''
      )
        throw new InboxAnswerRefused('Reply needs a note saying what to tell the agent');
      let afterCommit: (() => void) | undefined;
      const answered = deps.state.write((ctx) => {
        const item = getInboxItem(ctx.tx, id);
        // A flag's answer may close the card itself (a retry cancels its run's cards, an abandon its
        // batch's): the answer is still the builder's, so it is recorded on the card it closed.
        if (item.state !== InboxState.Open && !(flagActed && item.kind === InboxKind.Flag)) {
          throw new ConflictError(`Inbox item ${id} is already ${item.state}`);
        }
        const asker = ConversationId.safeParse(item.detail?.[CONVERSATION_CARD_KEY]);
        if (answerer === Answerer.Agent && asker.success) deps.refuseAgentTurn?.(asker.data);
        assertKnownChoice(item, answer);
        if (item.kind === InboxKind.Check) afterCommit = deps.onCheckAnswer?.(ctx, item, answer);
        if (item.kind === InboxKind.Plan) afterCommit = deps.onPlanAnswer?.(ctx, item, answer);
        if (item.kind === InboxKind.Acceptance)
          afterCommit = deps.onAcceptanceAnswer?.(ctx, item, answer);
        if (item.kind === InboxKind.Watchpoint)
          afterCommit = deps.onWatchpointAnswer?.(ctx, item, answer, answerer);
        // Parking ends the run, so no session is handed the answer: the card closes with it. It is
        // 10db's control over the run, not the builder's answer to the question, so it is no decision
        // either: the question and answer live only on the parked run's notice.
        const parks = parksTask(item, answer);
        const closesDirectly =
          parks || (item.kind !== InboxKind.Question && item.kind !== InboxKind.Permission);
        let updated = updateInboxItem(ctx, id, {
          state: closesDirectly ? InboxState.Resolved : InboxState.Answered,
          answer: {
            ...answer,
            answerer,
            ...(onBehalf ? { onBehalfOf: Answerer.Builder } : {}),
            ...(chat === undefined ? {} : { via: 'chat' as const }),
          },
        });
        if (item.kind === InboxKind.Question) {
          // The stored answer carries who gave it, so the settling quotes anyone's words but the builder's.
          const settled = deps.onAssumptionAnswer?.(ctx, item, updated.answer ?? answer);
          if (settled) afterCommit = settled;
        }
        if (!parks && item.kind === InboxKind.Question) {
          // Inside this transaction: an area the project lacks refuses the answer and the card stays open.
          recordAnswerDecision(ctx, updated, answer, getProject(ctx.tx, item.projectId));
          // Only the builder's own words state a rule of theirs: an agent's never do, delegated or not.
          const proposed =
            answerer === Answerer.Builder ? proposeStandingRules(ctx, updated, answer) : [];
          // The resolved card says a principle was proposed and links to it.
          if (proposed.length > 0) {
            updated = updateInboxItem(ctx, id, {
              detail: { ...updated.detail, [CARD_PROPOSED_PRINCIPLES]: proposed },
            });
          }
        }
        if (item.kind === InboxKind.Feedback)
          deps.onFeedbackAnswerInWrite?.(ctx, updated, feedbackChoiceOf(answer));
        if (item.kind === InboxKind.Permission)
          applyPermissionChoice(ctx, updated, answer, answerer);
        if (onBehalf) postDelegatedAnswerNotice(ctx, updated, answer);
        else if (answerer !== Answerer.Builder && isWaitingCard(item))
          postWaitingSettledNotice(ctx, updated, {
            what: `answered ${answer.choice}`,
            by: answerer,
            note: answer.note === undefined ? undefined : agentWordsOf(answer.note),
          });
        if (item.kind === InboxKind.Proposal) {
          const start = applyProposalVerdict(ctx, updated, answer);
          if (start !== null) afterCommit = () => deps.startTask?.(start);
        }
        if (item.kind === InboxKind.Flag) {
          applyMcpApproval(ctx, updated, answer);
          applyHookApproval(ctx, updated, answer);
          applyGateHostChoice(ctx, updated, answer);
          applyDockerChoice(ctx, updated, answer);
          applyPassLocalhostChoice(ctx, updated, answer);
          applyHazardChoice(ctx, updated, answer);
          // A file that changed under a Trust answer trusts nothing: its card comes back with the new stamp.
          const again = applyTrustChoice(ctx, updated, answer);
          if (again) flagCard(ctx, again);
          afterCommit = deps.onFlagAnswerInWrite?.(ctx, updated, answer);
        }
        return updated;
      });
      if (answered.state === InboxState.Open) return answered;
      afterCommit?.();
      if (parksTask(answered, answer)) {
        // The waiting sessions are stopped by the park, never handed the answer.
        waiters.delete(id);
        deps.onParkAnswer?.(answered);
      }
      const delivered = answered.state === InboxState.Resolved ? answered : deliver(answered);
      if (
        answered.kind === InboxKind.Permission &&
        answer.choice === PermissionChoice.AllowProject
      ) {
        releaseCoveredEditCards(answered);
      }
      if (
        answered.kind === InboxKind.Permission &&
        (answer.choice === PermissionChoice.AllowProject ||
          answer.choice === PermissionChoice.AllowWorkstream)
      ) {
        closeCoveredReadCards(answered, answer.choice);
      }
      return delivered;
    },

    isBuildersToGive(id, choice) {
      const { db } = deps.state;
      const item = getInboxItem(db, id);
      const offered = item.options.length === 0 || item.options.some((o) => o.label === choice);
      if (item.state !== InboxState.Open || !offered) return false;
      if (
        !agentAnswerOf(item, choice).may &&
        !delegationCovers(readDelegation(db, deps.state.now()), item, choice)
      )
        return true;
      const asker = ConversationId.safeParse(item.detail?.[CONVERSATION_CARD_KEY]);
      if (!asker.success) return false;
      try {
        deps.refuseAgentTurn?.(asker.data);
        return false;
      } catch (error) {
        if (error instanceof ForbiddenError) return true;
        throw error;
      }
    },

    answerAs(id, input, by, inTx) {
      if (input.answer !== null && isParkChoice(input.answer.choice))
        throw new InvalidError('A stakeholder cannot park the task');
      const current = getInboxItem(deps.state.db, id);
      const send = sendForCard(deps.state.db, id);
      if (!send?.people.some((p) => p.recipient && p.personId === by.personId))
        throw new InvalidError('Only a person the question was sent to can answer it');
      const person = getPerson(deps.state.db, by.personId);
      const words = input.words.slice(0, WORDS_LIMIT);
      let given: InboxAnswer;
      if (input.readAs === 'own_words') {
        given = { choice: `In ${person.name}'s words`, note: input.words.slice(0, NOTE_LIMIT) };
      } else {
        if (input.answer === null) throw new InvalidError('There is no option to record');
        given = { ...input.answer };
        assertKnownChoice(current, given);
      }
      const recorded = RecordedAnswer.parse({
        ...given,
        answeredBy: person.handle,
        via: 'slack',
        words,
        with: by.with,
        conversation: input.conversation.slice(0, 100).map((m) => ({
          name: m.name.slice(0, 200),
          text: m.text.slice(0, 4000),
        })),
      });
      let afterSettled: (() => void) | undefined;
      const answered = deps.state.write((ctx) => {
        const item = getInboxItem(ctx.tx, id);
        if (item.state !== InboxState.Open)
          throw new ConflictError(`Inbox item ${id} is already ${item.state}`);
        const updated = updateInboxItem(ctx, id, {
          state: InboxState.Answered,
          answer: { ...recorded, answerer: Answerer.Stakeholder },
        });
        if (item.kind === InboxKind.Question && input.readAs !== 'own_words') {
          recordAnswerDecision(ctx, updated, recorded, getProject(ctx.tx, item.projectId), {
            handle: person.handle,
            permalink: by.permalink,
            with: by.with,
          });
        }
        inTx(ctx, updated);
        if (item.kind === InboxKind.Question)
          afterSettled = deps.onAssumptionAnswer?.(ctx, updated, recorded) ?? undefined;
        return updated;
      });
      afterSettled?.();
      // Their sessions park first, so each answer reaches the lane through the card and the resume.
      waiters.delete(id);
      deps.parkWaiting?.(id);
      return deliver(answered, false);
    },

    flag(input) {
      return deps.state.write((ctx) => flagCard(ctx, input));
    },

    notice(input) {
      deps.state.write((ctx) => {
        postNotice(ctx, input);
      });
    },

    cancelForWorkstream(workstreamId) {
      deps.state.write((ctx) => {
        for (const item of openItemsForWorkstream(ctx.tx, workstreamId)) {
          if (item.state !== InboxState.Open) continue;
          // A stray write to a sensitive path is the builder's to decide, whatever becomes of the lane.
          if (isSensitiveStray(item)) continue;
          const targets = item.targets.filter((t) => t.workstreamId !== workstreamId);
          updateInboxItem(
            ctx,
            item.id,
            // A cancelled card keeps its target: the Factory's figures attribute its open time by it.
            targets.length === 0
              ? { state: InboxState.Cancelled }
              : {
                  targets,
                  // The lane leaves the card but keeps the minutes it waited on it.
                  detail: {
                    ...item.detail,
                    [CARD_RELEASED_WORKSTREAMS]: [
                      ...new Set([
                        ...(ReleasedWorkstreams.safeParse(item.detail?.[CARD_RELEASED_WORKSTREAMS])
                          .data ?? []),
                        workstreamId,
                      ]),
                    ],
                  },
                  ...(item.kind === InboxKind.Question
                    ? { options: optionsForTargets(ctx, item.options, targets) }
                    : {}),
                },
          );
        }
      });
    },

    reword(id, body, card) {
      deps.state.write((ctx) => {
        rewordCard(ctx, id, body, card);
      });
    },

    withdraw(id) {
      deps.state.write((ctx) => {
        withdrawCard(ctx, id);
      });
    },

    resolve(id, reason) {
      return deps.state.write((ctx) => resolveCard(ctx, id, reason));
    },

    redeliver(id) {
      const item = getInboxItem(deps.state.db, id);
      return item.state === InboxState.Answered || item.state === InboxState.Delivering
        ? deliver(item)
        : item;
    },
  };
  return service;
}
