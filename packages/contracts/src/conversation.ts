import { z } from 'zod';
import { Answerer } from './entities';
import { InvalidError } from './errors';
import { ConversationFileId, InboxItemId, TaskId } from './ids';
import { ReviewNoteId } from './review';
import { SecondOpinionBody } from './second-opinion';
import { ToolCallView } from './tool-call-view';

// Sessions spec ~/Agents/notes/10db/specs/2026-11-11-10db-sessions-design.md §6.2, §6.7, §9.1: a
// conversation (a chat's, a Plan's or a task's) and the items its transcript holds.

type ValueOf<T> = T[keyof T];

const Timestamp = z.iso.datetime();

export const ConversationOwnerKind = {
  Chat: 'chat',
  Task: 'task',
  /** A task's Linear reporter: 10db's own errand, not a chat. `ownerId` is the TaskId. */
  Reporter: 'reporter',
  /**
   * One of a Plan's reviewers on an account whose sessions run no subagents: 10db's own errand, not a chat.
   * `ownerId` is `<ShapeId>:<reviewer>`, one conversation per plan and lens.
   */
  Reviewer: 'reviewer',
  /** A Radar run: 10db's own research errand, not a chat. `ownerId` is the ResearchRunId. */
  Radar: 'radar',
  /** A second opinion's reviewer: 10db's own errand on the account the builder picked. `ownerId` is the SecondOpinionId. */
  SecondOpinion: 'second_opinion',
} as const;
export type ConversationOwnerKind = ValueOf<typeof ConversationOwnerKind>;

/** Which session profile a conversation runs: a read-only explore session, or a task's lane. */
export const ConversationProfile = { Explore: 'explore', Lane: 'lane' } as const;
export type ConversationProfile = ValueOf<typeof ConversationProfile>;

/** An explore conversation's state (§6.7). A task's conversation has none: its state is the runner's. */
export const ConversationState = {
  IdleCold: 'idle_cold',
  IdleWarm: 'idle_warm',
  Starting: 'starting',
  Running: 'running',
  WaitingCard: 'waiting_card',
  Stopping: 'stopping',
  TakenOver: 'taken_over',
  PausedAccount: 'paused_account',
  EndedError: 'ended_error',
  Sealed: 'sealed',
} as const;
export type ConversationState = ValueOf<typeof ConversationState>;

/** The states a turn is under way in. */
export const IN_TURN_STATES: ReadonlySet<ConversationState> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

export const ConversationItemAuthor = {
  Builder: 'builder',
  Agent: 'agent',
  System: 'system',
} as const;
export type ConversationItemAuthor = ValueOf<typeof ConversationItemAuthor>;

/** What a transcript item is (§6.2). */
export const ConversationItemKind = {
  Message: 'message',
  AgentMessage: 'agent_message',
  Reasoning: 'reasoning',
  ToolCall: 'tool_call',
  Notice: 'notice',
  Digest: 'digest',
  Card: 'card',
  Plan: 'plan',
  /** A Plan row with no other kind: a proposal, a rehearsal, an edit, an engine event or a screen. */
  ShapeEvent: 'shape_event',
  TurnMarker: 'turn_marker',
  /** A second opinion asked of another model; the item's id is the SecondOpinionId. */
  SecondOpinion: 'second_opinion',
} as const;
export type ConversationItemKind = ValueOf<typeof ConversationItemKind>;

/** The notice a compaction leaves in the transcript. */
export const COMPACTED_NOTICE = 'Conversation compacted';

/** A mark in the transcript that waits on the builder: "Send now" after a restart left messages queued. */
export const TurnMarker = { SendNow: 'send_now' } as const;
export type TurnMarker = ValueOf<typeof TurnMarker>;

/** The Plan row kinds a `shape_event` keeps in its body. */
export const ShapeEventKind = {
  Propose: 'propose',
  Rehearse: 'rehearse',
  Review: 'review',
  DesignReview: 'design_review',
  FigmaOpen: 'figma_open',
  FigmaBringBack: 'figma_bring_back',
  Edit: 'edit',
  Event: 'event',
  Screen: 'screen',
} as const;
export type ShapeEventKind = ValueOf<typeof ShapeEventKind>;

const TextBody = z.object({ text: z.string() });

/** A notice that the conversation's model changed: the model's display name and its id. */
export const ModelChangeNotice = z.object({
  kind: z.literal('model_change'),
  label: z.string(),
  model: z.string(),
});
export type ModelChangeNotice = z.infer<typeof ModelChangeNotice>;

/** A notice that Do It handed the chat's work to a task. */
export const HandedToNotice = z.object({
  kind: z.literal('handed_to'),
  taskId: TaskId,
  title: z.string(),
  place: z.enum(['worktree', 'here']),
});
export type HandedToNotice = z.infer<typeof HandedToNotice>;

/**
 * A notice that the session's browser took a picture: what it shows in words, and the conversation file
 * holding the PNG.
 */
export const PictureNotice = z.object({
  kind: z.literal('picture'),
  text: z.string(),
  fileId: ConversationFileId,
  width: z.int().positive(),
  height: z.int().positive(),
});
export type PictureNotice = z.infer<typeof PictureNotice>;

/** What a notice reads as text: its own, the model change or the handover in words. */
export function noticeText(body: { text: string } | ModelChangeNotice | HandedToNotice): string {
  if ('text' in body) return body.text;
  if (body.kind === 'handed_to')
    return body.place === 'here'
      ? `Handed to ‘${body.title}’ in the UI Workbench in Your folder`
      : `Handed to the task ‘${body.title}’ in its own copy`;
  return `Now on ${body.label} · ${body.model}`;
}

/**
 * Set on a line 10db worded that an agent asked for. It takes its turns as an agent's own message does: never one of
 * the builder's, and never one with Full access.
 */
const AskedBy = z.literal(Answerer.Agent).optional();

/**
 * Set on a message 10db worded, whoever asked for it: it can hold text someone else wrote (an imported issue, a
 * goal's title), so nothing in it is the builder asking for anything.
 */
const Ours = z.literal(true).optional();

/** Each item kind's body, as it is stored in `conversation_items.body`. */
export const ConversationItemBody = {
  /** A builder's message, with the paths its `@` mentions name (the `@path` stays in the text). */
  message: z.object({
    text: z.string(),
    mentions: z.array(z.string()).optional(),
    /** The review notes accepted with this page message, kept with the message across restarts. */
    reviewNoteIds: z.array(ReviewNoteId).optional(),
    /**
     * The conversation's dropped files this message was sent with. The text names none of their paths: delivery
     * adds each file's path to what the agent is sent.
     */
    attached: z.array(ConversationFileId).optional(),
    /**
     * Set on the request that asks the agent for a task's brief, which no digest or brief repeats; `carry_on` marks
     * the message that resumes a turn after the builder's choice; `handoff` marks the request for the note a session
     * leaves the fresh one that follows it, which no digest repeats either.
     */
    purpose: z.enum(['brief', 'carry_on', 'handoff']).optional(),
    /**
     * Set once a `handoff` request is over: true when the reply to it is the note, false when none was written.
     * Absent while the request is open.
     */
    noted: z.boolean().optional(),
    /** What the builder reads in the thread in place of `text`, for a line 10db wrote to the agent. */
    shown: z.string().optional(),
    askedBy: AskedBy,
    ours: Ours,
  }),
  agent_message: TextBody,
  reasoning: TextBody,
  tool_call: ToolCallView,
  // A picture's body holds `text` too, so it is read before a plain one, which would drop its picture.
  notice: z.union([PictureNotice, TextBody, ModelChangeNotice, HandedToNotice]),
  digest: TextBody,
  card: z.object({ inboxItemId: InboxItemId }),
  plan: z.object({
    steps: z.array(
      z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) }),
    ),
  }),
  shape_event: z.object({
    kind: z.enum(ShapeEventKind),
    text: z.string(),
    /** What the press asks the session to do: a Propose or Rehearse is a turn starter (queued). */
    prompt: z.string().optional(),
    /** The tasks a Rehearse turn rehearses, each with the hash it was proposed at. */
    rehearsing: z.array(z.object({ taskKey: z.string(), hash: z.string() })).optional(),
    askedBy: AskedBy,
  }),
  turn_marker: z.object({ marker: z.enum(TurnMarker), resolvedAt: Timestamp.nullable() }),
  second_opinion: SecondOpinionBody,
} as const satisfies Record<ConversationItemKind, z.ZodType>;
export type ConversationItemBody = {
  [K in ConversationItemKind]: z.infer<(typeof ConversationItemBody)[K]>;
};

/** An item's body read as its kind's; throws `InvalidError` naming the kind when it isn't one. */
export function parseItemBody<K extends ConversationItemKind>(
  kind: K,
  json: unknown,
): ConversationItemBody[K] {
  const parsed = ConversationItemBody[kind].safeParse(json);
  if (!parsed.success) throw new InvalidError(`not a ${kind} item body`);
  // The schema for K has just accepted the value, so the cast is the boundary.
  return parsed.data as ConversationItemBody[K];
}
