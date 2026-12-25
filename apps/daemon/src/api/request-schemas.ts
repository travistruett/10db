import {
  AccountId,
  AgentCopy,
  ChangesScope,
  ChatId,
  EvalSuiteKey,
  FolderWhileHeldInput,
  GoalId,
  InboxState,
  Month,
  PersonId,
  PickSize,
  PostConversationMessage,
  ProjectId,
  REVIEW_MAIL_MAX,
  ReviewNoteId,
  ScreenClaimInput,
  TaskId,
  TaskMessageInput,
} from '@10db/contracts';
import { z } from 'zod';

// The bodies and queries only a route reads: `app.ts` parses with them, and the table of actions shows an agent
// the same ones.

export const EvalLiveModelsWire = z.strictObject({ models: z.string().optional() });
// The picked models, comma-separated; each is checked against the suite when it is used.
export const EvalLiveModelsQuery = z.strictObject({
  models: z
    .string()
    .max(1100)
    .transform((v) => (v === '' ? [] : v.split(',')))
    .pipe(z.array(z.string().min(1).max(100)).max(10))
    .optional(),
});
// The account the Run window's billing figures are for; absent is the project's own.
export const EvalLiveBillingQuery = z.strictObject({ account: AccountId.optional() });
export type EvalLiveBillingQuery = z.infer<typeof EvalLiveBillingQuery>;
export const EvalLiveRunsQuery = z.strictObject({ suite: EvalSuiteKey.optional() });

/** A page of a conversation's items starts after this `seq`. */
export const ConversationItemsQuery = z.object({
  afterSeq: z.coerce.number().int().nonnegative().optional(),
});

const Cursor = z.coerce.number().int().min(0).catch(0);
const Limit = z.coerce.number().int().min(1).max(1000).catch(500);
export const EventsQuery = z.object({ after: Cursor, limit: Limit });
export const EventsAfter = EventsQuery.pick({ after: true });

/** `recheck` is `1` or absent; anything else is a 400. */
export const SystemQuery = z.object({ recheck: z.literal('1').optional() });
export const AgentToolParam = z.object({ tool: AgentCopy.shape.tool });

export const InboxListQuery = z.object({
  state: z
    .string()
    .optional()
    // InboxState is an `as const` object, not a schema, so wrap it in z.enum to parse.
    .transform((s) => (s ? s.split(',').map((x) => z.enum(InboxState).parse(x)) : null)),
});
export const InboxComposeQuery = z.object({
  personIds: z
    .string()
    .default('')
    .transform((ids) => ids.split(',').filter((id) => id !== ''))
    .pipe(z.array(PersonId)),
});

export const ShapeFileQuery = z.object({ name: z.string().min(1).max(255) });
export type ShapeFileQuery = z.infer<typeof ShapeFileQuery>;

/** A builder's message as a multipart form: a `text` part and a `picture` part for each picture. */
const TaskMessageForm = z.object({
  text: TaskMessageInput.shape.text.default(''),
  picture: z
    .union([z.instanceof(File), z.array(z.instanceof(File))])
    .optional()
    .transform((parts) => (parts === undefined ? [] : [parts].flat())),
});

/** A multipart field that may be sent once, many times or not at all. */
const RepeatedField = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((parts) => (parts === undefined ? [] : [parts].flat()));

export const TaskThreadForm = TaskMessageForm.extend({
  mention: RepeatedField.pipe(PostConversationMessage.shape.mentions.unwrap()),
  reviewNoteId: RepeatedField.pipe(z.array(ReviewNoteId).max(REVIEW_MAIL_MAX)),
  redo: z.literal('true').optional(),
}).refine(
  (form) => form.redo === undefined || form.reviewNoteId.length > 0,
  'Review redo needs a note',
);
export type TaskThreadForm = z.infer<typeof TaskThreadForm>;

/**
 * A conversation message as a multipart form: its text, a `mention` part per path, a `fileId` part per
 * dropped file, and its pictures.
 */
export const ConversationMessageForm = TaskMessageForm.extend({
  folder: FolderWhileHeldInput.optional(),
  mention: RepeatedField,
  fileId: RepeatedField,
});

/** `GET /chats?open=1`: the open tabs. `GET /chats?nestedIn=<id>`: the chats nested in one, open or not. */
export const OpenChatsQuery = z.union([
  z.strictObject({ open: z.literal('1') }),
  z.strictObject({ nestedIn: ChatId }),
]);
export const RecentChatsQuery = z.strictObject({
  projectId: ProjectId,
  limit: z.coerce.number().int().min(1).max(50).default(6),
});
export const ChatModelsQuery = z.object({ account: AccountId.optional() });
export const PlanningSwitch = z.object({ on: z.boolean() });

export const RadarRecommendationsQuery = z.object({ project: ProjectId });
export const RadarSearchQuery = z.object({ q: z.string().default('') });

export const ReviewLinksQuery = z.object({ projectId: ProjectId.optional() });
export const ReviewShareQuery = z.object({ taskId: TaskId });

/** Only the live list of passes is served. */
export const PassesQuery = z.object({ live: z.literal('true') });
export const TurnDiffQuery = z.object({ path: z.string().min(1).max(1024) });
export const WorkstreamChangesQuery = z.object({ scope: z.enum(ChangesScope).optional() });
/** `?routine=true` is Run and Make Routine. */
export const SkipsRunQuery = z.object({ routine: z.enum(['true', 'false']).optional() });

export const AccountUsageQuery = z.object({ month: Month.optional() });
/** With no goal the whole project is the pool; a malformed id is a 400, not the whole project. */
export const CandidatesQuery = z.object({ size: PickSize, goalId: GoalId.optional() });

/** A window that says nothing, with no body, asks as a visible one. */
export const ScreenClaimAsk = ScreenClaimInput.partial().transform(({ visible }) => ({
  visible: visible ?? true,
}));

/** What `GET /actions` looks for: every word must be in an action's name or in what it says it does. */
export const ActionsQuery = z.object({ q: z.string().max(200).default('') });
