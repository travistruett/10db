import { z } from 'zod';
import { ConversationDto } from './conversation-dto';
import {
  ChatId,
  ConversationId,
  InboxItemId,
  PassId,
  ProjectId,
  ResearchFindingId,
  ResearchRunId,
  ShapeId,
  TaskId,
} from './ids';
import { ShapeModelOption } from './shape-view';
import { Effort } from './states';
import { ChatWork } from './chat-work';
import { TerminalApp, TerminalAppSchema } from './takeover';

// Sessions spec §7.1, §10, §11: a chat (a tab of its own over an attended conversation), what the
// Sessions screen reads about it, and the routes that serve its `@` files and its Start from lines.

type ValueOf<T> = T[keyof T];

const Timestamp = z.iso.datetime();

/** Who named a chat: the agent (its first line, or `set_title`), or the builder, whose name always wins. */
export const ChatTitleSource = { Agent: 'agent', Builder: 'builder' } as const;
export type ChatTitleSource = ValueOf<typeof ChatTitleSource>;

/** Whether a chat reads the checkout (explore) or works in it (hands on, from Do It). */
export const ChatMode = { Explore: 'explore', HandsOn: 'hands_on' } as const;
export type ChatMode = ValueOf<typeof ChatMode>;

/** The name of a chat before the agent or the builder gives it one. */
export const CHAT_DEFAULT_TITLE = 'New session';

/** Most characters of a builder's name for a chat. */
export const CHAT_RENAME_MAX = 120;

/** What made a chat the builder did not start in Sessions: a Radar report's or a finding's discussion, a task's or an Inbox card's. */
export const ChatOriginKind = {
  RadarReport: 'radar_report',
  RadarFinding: 'radar_finding',
  Task: 'task',
  InboxCard: 'inbox_card',
} as const;
export type ChatOriginKind = ValueOf<typeof ChatOriginKind>;

export const RadarChatOrigin = z.object({
  kind: z.enum([ChatOriginKind.RadarReport, ChatOriginKind.RadarFinding]),
  /** The report; a finding's own report too, which is where its link goes. */
  runId: ResearchRunId,
  /** The finding a finding's discussion is about; null for a report's. */
  findingId: ResearchFindingId.nullable(),
  /** The report's name or the finding's title. */
  title: z.string(),
});
export type RadarChatOrigin = z.infer<typeof RadarChatOrigin>;

/** A chat started from a task's drawer, to ask about that task. */
export const TaskChatOrigin = z.object({
  kind: z.literal(ChatOriginKind.Task),
  taskId: TaskId,
  title: z.string(),
});
export type TaskChatOrigin = z.infer<typeof TaskChatOrigin>;

/** A chat started under a card in the Inbox, to ask about that card. */
export const InboxCardChatOrigin = z.object({
  kind: z.literal(ChatOriginKind.InboxCard),
  cardId: InboxItemId,
  title: z.string(),
});
export type InboxCardChatOrigin = z.infer<typeof InboxCardChatOrigin>;

export const ChatOrigin = z.discriminatedUnion('kind', [
  RadarChatOrigin,
  TaskChatOrigin,
  InboxCardChatOrigin,
]);
export type ChatOrigin = z.infer<typeof ChatOrigin>;

/**
 * How much of its context a chat uses before it continues in a fresh session. Longer also raises the window the
 * agent compacts at by itself, where 10db can (`capabilities.raisesContextWindow`).
 */
export const ChatContextLimit = { Standard: 'standard', Longer: 'longer' } as const;
export type ChatContextLimit = (typeof ChatContextLimit)[keyof typeof ChatContextLimit];

/** What a nested session starts with: a copy of its parent's conversation so far, or nothing of it. */
export const NestedKnows = { Conversation: 'conversation', Nothing: 'nothing' } as const;
export type NestedKnows = ValueOf<typeof NestedKnows>;

/** Most levels a tree of sessions has: a session, one nested in it, and one nested in that. */
export const NESTED_LEVELS_MAX = 3;

/** The session another was nested in, as the nested one reads it. */
export const ChatParent = z.object({
  chatId: ChatId,
  title: z.string(),
  knows: z.enum(NestedKnows),
  /** The last of the parent's items the nested session knows; null until its first start, and where it knows nothing. */
  seq: z.int().nonnegative().nullable(),
  /** The sessions the parent is itself nested in, nearest first. */
  above: z.array(ChatId),
});
export type ChatParent = z.infer<typeof ChatParent>;

export const ChatDto = z.object({
  id: ChatId,
  projectId: ProjectId,
  conversationId: ConversationId,
  /** The conversation as the engine reads it; a tab's state is `conversation.state`. */
  conversation: ConversationDto,
  title: z.string(),
  titleSource: z.enum(ChatTitleSource),
  mode: z.enum(ChatMode),
  /** The task and pass Do It made; null until then. */
  taskId: TaskId.nullable(),
  passId: PassId.nullable(),
  /** The tab's place in the strip; null when it is closed. */
  tabPosition: z.int().nonnegative().nullable(),
  createdAt: Timestamp,
  /** When the builder last sent or the agent last finished a turn; null before the first message. */
  lastActivityAt: Timestamp.nullable(),
  archivedAt: Timestamp.nullable(),
  /** When the agent's latest reply was stored. */
  lastReplyAt: Timestamp.nullable(),
  /** Where the session works; null while it is only reading. */
  work: ChatWork.nullable(),
  /** The session's Plan; null while it has none. */
  planId: ShapeId.nullable(),
  /** How many of the Plan's rows wait for Accept; 0 without a Plan. */
  planWaiting: z.int().nonnegative(),
  /** Whether the chat has a plan and the builder has Planning on: the agent may draft. */
  planning: z.boolean(),
  /** Whether the chat runs outside 10db's sandbox, as Claude Code does in a terminal. */
  fullAccess: z.boolean(),
  /** Whether `fullAccess` was switched during a turn and starts with the next message; the running turn keeps its access. */
  fullAccessPending: z.boolean(),
  /** How much of its context the chat uses before it continues in a fresh session. */
  contextLimit: z.enum(ChatContextLimit),
  /** What the chat was started to discuss, from Radar, a task's drawer or an Inbox card; null for one started in Sessions. */
  from: ChatOrigin.nullable(),
  /** The session it is nested in; null for one that stands on its own. */
  parent: ChatParent.nullable(),
});
export type ChatDto = z.infer<typeof ChatDto>;

/**
 * `GET /tasks/:taskId/discussion` and `GET /inbox/:id/discussion`: the chat the builder asks about the task or the
 * card in; null before the first question.
 */
export const DiscussionDto = z.object({ chat: ChatDto.nullable() });
export type DiscussionDto = z.infer<typeof DiscussionDto>;

/** What the Full access confirmation tells the builder about where this chat's setup comes from. */
export const FullAccessPreviewDto = z.object({ notes: z.array(z.string()) });
export type FullAccessPreviewDto = z.infer<typeof FullAccessPreviewDto>;

/** A new chat; the daemon titles it from its first message. */
export const ChatCreateInput = z
  .strictObject({
    projectId: ProjectId,
    model: z.string().min(1).nullable(),
    effort: z.enum(Effort).nullable().optional(),
    tabPosition: z.int().nonnegative(),
    /** New Plan: the session starts with its Plan. */
    plan: z.boolean().optional(),
    /**
     * The session it is nested in. Its tab then goes below the parent's last nested one, whatever `tabPosition`
     * says, and a model or effort left null is the parent's.
     */
    parent: z.strictObject({ chatId: ChatId, knows: z.enum(NestedKnows) }).optional(),
  })
  .refine((input) => input.plan !== true || input.parent === undefined, {
    error: 'A nested session starts without a Plan',
  });
export type ChatCreateInput = z.infer<typeof ChatCreateInput>;

export const ChatPatchInput = z
  .strictObject({
    title: z.string().trim().min(1).max(CHAT_RENAME_MAX).optional(),
    tabPosition: z.int().nonnegative().nullable().optional(),
    model: z.string().min(1).nullable().optional(),
    effort: z.enum(Effort).nullable().optional(),
    fullAccess: z.boolean().optional(),
    contextLimit: z.enum(ChatContextLimit).optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { error: 'Change at least one field' });
export type ChatPatchInput = z.infer<typeof ChatPatchInput>;

/** What a chat may run on: the account's models and its default. */
export const ChatModelsDto = z.object({
  default: z.string().nullable(),
  offered: z.array(ShapeModelOption),
});
export type ChatModelsDto = z.infer<typeof ChatModelsDto>;

/** The most file matches one `@` query answers. */
export const PROJECT_FILES_MAX = 50;
/** Most characters of an `@` query. */
export const FILE_QUERY_MAX = 200;

/** A tracked file an `@` query matched, with the index ranges of `path` the query's characters hit. */
export const ProjectFileMatchDto = z.object({
  path: z.string(),
  matches: z.array(z.tuple([z.int().nonnegative(), z.int().nonnegative()])),
});
export type ProjectFileMatchDto = z.infer<typeof ProjectFileMatchDto>;

/** `GET /conversations/:id/files`: the query only; the client never names a folder. */
export const ConversationFilesQuery = z.strictObject({
  q: z.string().max(FILE_QUERY_MAX).default(''),
});
export type ConversationFilesQuery = z.infer<typeof ConversationFilesQuery>;

/** The app Open in Editor opens a pass's copy in; `default` is Launch Services' choice for source files. */
export const EditorApp = {
  Default: 'default',
  Cursor: 'cursor',
  VsCode: 'vscode',
  Zed: 'zed',
  Windsurf: 'windsurf',
  Sublime: 'sublime',
  Nova: 'nova',
  BBEdit: 'bbedit',
  Finder: 'finder',
} as const;
export type EditorApp = (typeof EditorApp)[keyof typeof EditorApp];
export const EditorAppSchema = z.enum(EditorApp);

/** Settings › Sessions. */
export const SessionsSettingsDto = z.object({
  notifyReplies: z.boolean(),
  /** A value that is not one of the three choices reads as Terminal. */
  terminalApp: TerminalAppSchema.catch(TerminalApp.Terminal),
  /** A value that is not one of the choices reads as the default. */
  editorApp: EditorAppSchema.catch(EditorApp.Default),
});
export type SessionsSettingsDto = z.infer<typeof SessionsSettingsDto>;

/** Settings › Sessions as a change: only the fields given are set. */
export const SessionsSettingsPatch = z.strictObject({
  notifyReplies: z.boolean().optional(),
  terminalApp: TerminalAppSchema.optional(),
  editorApp: EditorAppSchema.optional(),
});
export type SessionsSettingsPatch = z.infer<typeof SessionsSettingsPatch>;
