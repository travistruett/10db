import { rmdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { copyFiles, planningSwitch } from '../shape';
import {
  ACTIVE_STATES,
  agentWordsOf,
  Answerer,
  CHAT_DEFAULT_TITLE,
  ChatTitleSource,
  ConflictError,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  ShapeOrigin,
  cutTitle,
  FolderAsker,
  FolderWhileHeld,
  InvalidError,
  mintId,
  NESTED_LEVELS_MAX,
  NestedKnows,
  TASK_MESSAGE_MAX_CHARS,
  TaskStatus,
  TASK_MESSAGE_PICTURES_MAX,
  TASK_MESSAGE_PICTURES_MAX_BYTES,
  type AccountId,
  type ChatCreateInput,
  type ChatSearchPage,
  type ChatSearchQuery,
  type ChatDto,
  type ChatOrigin,
  type ChatId,
  type ChatModelsDto,
  type ArchivePreviewDto,
  type ArchiveRequest,
  type ChatPatchInput,
  type FullAccessPreviewDto,
  type ConversationFileId,
  type ConversationId,
  type ConversationItemId,
  type InboxItemId,
  type ProjectId,
  type ShapeModelOption,
  type TaskId,
  WorkPlace,
} from '@10db/contracts';
import {
  archiveChat,
  chatOfConversation,
  deleteAppSetting,
  findOpenByFoldKey,
  chatOrigins,
  cardDiscussion,
  taskDiscussion,
  chatView,
  getChat,
  getTask,
  getConversation,
  getProject,
  hasItemOfKind,
  insertChat,
  insertConversation,
  insertFiles,
  insertItem,
  insertPlanSession,
  latestWorkstreamOf,
  listFiles,
  markFilesTold,
  nestedChats,
  nestedLevel,
  nestedTabPosition,
  moveChatTab,
  listActiveProjects,
  openChats,
  patchConversation,
  recentChats,
  searchChats,
  ensurePlanOfChat,
  setChatContextLimit,
  setChatFullAccess,
  setChatTitle,
  setChatWork,
  touchChat,
  unarchiveChat,
  type ChatRow,
  type ConversationFileRow,
  type ConversationItemRow,
  type ConversationRow,
  type DbReader,
  planIdOfChat,
  planOfChat,
  planWaitingOfChat,
} from '@10db/db';
import { BUSY, keepBuilderMessage, type ExploreEngine, type PastedFile } from '../conversation';
import type { StateStore } from '../events';
import { chatWorktreePinKey } from '../git';
import { withdrawCard } from '../inbox';
import { refuseArchived } from '../projects';
import type { FolderHold, ServeResult } from '../folder-hold';
import type { Logger } from '../log';
import { chatFolder } from './hooks';
import { forgetHeldEdits } from './last-choice';
import type { ChatWorkService } from './work-service';
import { discussCard, discussTask } from './discussion';
import { chatWorkCardKey } from './work-card';

// Sessions spec §7.1, §10: a chat's life on the daemon. It is made with its conversation on the
// project's account, named from its first message, moved in the strip, and given a model between
// turns. The engine runs its session; this keeps the chat's own row.

/** Most characters of the title a chat's first message gives it. */
const FIRST_LINE_TITLE_MAX = 40;

/** What Archive reads and removes of a session's worktree: git's side, which the daemon supplies. */
export interface ChatWorktrees {
  /** The files removing the worktree at `path` would lose: uncommitted changes, and ignored files 10db did not seed. */
  losses(chat: ChatRow): Promise<{ readonly uncommitted: string[]; readonly ignored: string[] }>;
  /** Removes the worktree and its git entry; one already gone is fine. */
  remove(chat: ChatRow): Promise<void>;
}

/** Archive found more files at risk than the builder was warned about; `preview` is the fresh list. */
export class ChatArchiveWarning extends ConflictError {
  readonly preview: ArchivePreviewDto;
  constructor(preview: ArchivePreviewDto) {
    super('More files changed since Archive warned you. Check the list and archive again.');
    this.preview = preview;
  }
}

export const CHAT_ARCHIVED = 'This session is archived.';
export const SEALED_NO_MESSAGES =
  'This session’s work moved to a task, so it takes no more messages.';
/** What a session nested deeper than the panel shows is refused with. */
export const NESTED_TOO_DEEP = 'Sessions nest two levels deep at most.';
/** What Show Plan Tasks is refused with on a chat whose work moved to a task. */
export const SEALED_NO_PLAN = 'This session’s work moved to a task, so it has no Plan.';
/** What archive is refused with while the task a chat was handed to is unfinished. */
export const HANDED_TASK_RUNNING = 'The task this session was handed to is still running';
/** What a model change while a turn runs is refused with. */
export const CHANGE_MODEL_BETWEEN_TURNS = 'Change the model between turns.';
/** What a model the account doesn't offer is refused with. */
export const MODEL_NOT_OFFERED = 'Not available on this account';

/**
 * Removes a folder only while it is empty; one that is missing or holds files stays as it is. Any other
 * failure is logged, not thrown: the folder is housekeeping and the archive it follows has committed.
 */
function removeEmptyFolder(path: string, log: Logger): void {
  try {
    rmdirSync(path);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY')
      log.warn({ err: error, path }, 'an archived chat’s empty plan folder could not be removed');
  }
}

/**
 * The ids, each once, when every one is a file dropped into this conversation. A pasted picture belongs to its
 * message and another conversation's file is not this one's: both are refused.
 */
function droppedFilesOf(
  db: DbReader,
  conversationId: ConversationId,
  ids: readonly ConversationFileId[],
): ConversationFileId[] {
  if (ids.length === 0) return [];
  const dropped = new Set(
    listFiles(db, conversationId)
      .filter((file) => file.itemId === null)
      .map((file) => file.id),
  );
  if (ids.some((id) => !dropped.has(id)))
    throw new InvalidError('That file is not one of this session’s');
  return [...new Set(ids)];
}

/** Matches a panel search returns at a time. */
const CHAT_SEARCH_PAGE = 30;

/** The title a chat's first message gives it: its first line cut at a word, or the default for a picture alone. */
export function firstMessageTitle(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const title = cutTitle(line, FIRST_LINE_TITLE_MAX);
  return title === '' ? CHAT_DEFAULT_TITLE : title;
}

export interface ChatMessageInput {
  readonly text: string;
  readonly mentions: readonly string[];
  readonly pictures: readonly PastedFile[];
  /** The chat's dropped files the message is sent with; absent for none. */
  readonly fileIds?: readonly ConversationFileId[];
  /** The words are 10db's own, whoever asked for them: kept with no agent's mark on them, only a note that one asked. */
  readonly ours?: true;
}

export interface ChatService {
  create(input: ChatCreateInput): ChatDto;
  /** The chat the builder asks about the task in; null while there is none open. */
  taskDiscussion(taskId: TaskId): ChatDto | null;
  /** The same chat, made when there is none. It starts no turn and opens no tab. */
  discussTask(taskId: TaskId): ChatDto;
  /** The chat the builder asks about the Inbox card in; null while there is none open. */
  cardDiscussion(cardId: InboxItemId): ChatDto | null;
  /** The same chat, made when there is none, on the account of the card's project. */
  discussCard(cardId: InboxItemId): ChatDto;
  get(id: ChatId): ChatDto;
  open(): ChatDto[];
  /** The chats nested in this one, oldest first, closed and archived ones included. */
  nested(id: ChatId): ChatDto[];
  recent(projectId: ProjectId, limit?: number): ChatDto[];
  search(query: ChatSearchQuery): ChatSearchPage;
  patch(id: ChatId, input: ChatPatchInput): Promise<ChatDto>;
  /** The setup lines of the Full access confirmation: where this chat's settings, plugins and servers come from. */
  fullAccessPreview(id: ChatId): FullAccessPreviewDto;
  /** What a chat in the project may run on; `accountId` asks for another account's list (Radar's picker). */
  models(projectId: ProjectId, accountId?: AccountId): ChatModelsDto;
  /**
   * Archives the chat. On a branch with a worktree the request carries the files the builder was warned Archive
   * would lose; a later list that holds more is a `ChatArchiveWarning` with the fresh preview, and nothing changes.
   */
  archive(id: ChatId, request?: ArchiveRequest): Promise<ChatDto>;
  unarchive(id: ChatId): ChatDto;
  /** Makes the chat's Plan when it has none (nothing is run), and answers the chat with its `planId`. */
  showPlan(id: ChatId): ChatDto;
  /**
   * The chat branch of the message route: the message stored queued, the chat touched, a turn asked for.
   * With `wait`, a turn Your folder keeps out waits for it to free, ahead of any task that hasn't started;
   * the latest send's choice applies to everything queued. An agent's message is stored under its mark, and
   * refused (ForbiddenError) where the session has Full access, as its redo and send-now are.
   */
  send(
    conversationId: ConversationId,
    input: ChatMessageInput,
    by: Answerer,
    folder?: FolderWhileHeld,
  ): ConversationItemRow;
  /** Stops the turn, or drops what waits for Your folder. */
  stop(conversationId: ConversationId): Promise<void>;
  /** Runs what waits for Your folder now, reading only. Refused with the engine's words when nothing waits. */
  sendNow(conversationId: ConversationId, by: Answerer): void;
  /** Start Fresh Now: the session writes its hand-off note, and a fresh one follows. Refused with the engine's words. */
  startFresh(conversationId: ConversationId, by: Answerer): void;
  /**
   * A turn that needs Your folder found it taken as it began: its starters park, and run once the folder can be
   * the chat's, as a blocked Here send's do.
   */
  parkForFolder(chatId: ChatId): void;
  /** Whether the conversation's message waits for Your folder. */
  waiting(conversationId: ConversationId): boolean;
  /** Stop, then the edited message as the next turn, with its own choice for a folder in use. */
  redo(
    conversationId: ConversationId,
    input: ChatMessageInput,
    by: Answerer,
    folder?: FolderWhileHeld,
  ): Promise<ConversationItemRow>;
  /**
   * The line that resumes a session after the builder chose where it works, as a system line in the thread (the
   * builder reads `shown`, the agent `text`), and the turn it asks for: held behind the checkout when this session works there and a Board task has it.
   * `by` is who chose. An agent's isn't sent where the session has Full access by now, and the thread says so.
   */
  carryOn(chatId: ChatId, text: string, shown: string, by: Answerer): void;
  /**
   * Waits for Your folder on the chat's behalf: each time it can be the chat's, its parked starters run. What
   * Hand Back does for the messages held while the chat was in the builder's terminal.
   */
  watchFolder(conversationId: ConversationId): void;
}

/** What a takeover does to a chat's archive: runs it in order with the takeover's own calls, and ends the takeover. */
export interface ArchiveTakeover {
  /** Runs `job` after the chat's earlier takeover calls, before its later ones. */
  serialized<T>(chatId: ChatId, job: () => Promise<T>): Promise<T>;
  /** The chat is archived: its hold is released, waiters served and its files removed. */
  ended(chatId: ChatId): Promise<void>;
}

export interface ChatServiceDeps {
  readonly state: StateStore;
  readonly engine: ExploreEngine;
  readonly folderHold: FolderHold;
  readonly dataDir: string;
  /** Where each plan's folder lives, `<shapesDir>/<plan>`. */
  readonly shapesDir: string;
  readonly log: Logger;
  /** The models a project's account offers for a conversation, and its default. */
  modelsOf(
    projectId: ProjectId,
    accountId?: AccountId,
  ): { default: string | null; offered: readonly ShapeModelOption[] };
  /** Removes what the chat's second opinions read from; run when the chat is archived. */
  readonly dropContexts?: (chat: ChatRow) => Promise<void>;
  /** The takeover service, read when a chat is archived (it is made after this service). */
  readonly takeover?: () => ArchiveTakeover | null;
  /** The worktrees of sessions on their own branch; absent where nothing makes one. */
  readonly worktrees?: ChatWorktrees;
  /** Records a reading or choosing session as Here, read when Full access is turned on (made after this service). */
  readonly work?: () => Pick<ChatWorkService, 'enterHere'>;
  /** What the confirmation says of a project's account: how its agent gets the builder's setup under Full access. */
  readonly fullAccessNotes: (projectId: ProjectId) => string[];
  /** Remakes the worktree of a branch session that has none, once it is open again. */
  readonly reopenBranch?: (chatId: ChatId) => Promise<void>;
  /** Told of each builder message a chat takes, for what listens to a plan's talk (Jev's shadow); it never throws. */
  readonly planHeard?: (conversationId: ConversationId, itemId: ConversationItemId) => void;
}

export function createChatService(deps: ChatServiceDeps): ChatService {
  const { state, engine } = deps;
  const dtoOf = (id: ChatId, origins?: ReadonlyMap<ChatId, ChatOrigin>): ChatDto => {
    const view = chatView(state.db, id);
    const planId = planOfChat(state.db, id);
    return {
      ...view,
      from: (origins ?? chatOrigins(state.db, [view])).get(id) ?? null,
      conversation: engine.view(view.conversationId),
      planId,
      planWaiting: planWaitingOfChat(state.db, id),
      planning: planId !== null && !planningSwitch.isOff(id),
      fullAccessPending: accessPending(getChat(state.db, id)),
    };
  };

  /** The origins of a listed set of chats, read for all of them at once. */
  const originsOf = (
    rows: readonly { readonly id: ChatId; readonly title: string | null }[],
  ): Map<ChatId, ChatOrigin> =>
    chatOrigins(
      state.db,
      rows.map((row) => ({ id: row.id, title: row.title ?? CHAT_DEFAULT_TITLE })),
    );

  const offered = (projectId: ProjectId, model: string): void => {
    if (!deps.modelsOf(projectId).offered.some((m) => m.model === model))
      throw new InvalidError(MODEL_NOT_OFFERED);
  };

  /** What a new session takes from the one it is nested in: its model and effort, and the files it is to know of. */
  const nestedIn = (
    projectId: ProjectId,
    parent: NonNullable<ChatCreateInput['parent']>,
  ): Pick<ConversationRow, 'model' | 'effort'> & { files: readonly ConversationFileRow[] } => {
    const chat = getChat(state.db, parent.chatId);
    if (chat.projectId !== projectId)
      throw new InvalidError('A session nests in one of its own project’s.');
    if (chat.archivedAt !== null) throw new ConflictError(CHAT_ARCHIVED);
    if (nestedLevel(state.db, chat.id) >= NESTED_LEVELS_MAX)
      throw new InvalidError(NESTED_TOO_DEEP);
    const { model, effort } = getConversation(state.db, chat.conversationId);
    // The account may have changed since the parent chose its model: the default runs where it isn't offered now.
    const runs = deps.modelsOf(projectId).offered.some((m) => m.model === model);
    return {
      model: runs ? model : null,
      effort: runs || model === null ? effort : null,
      files:
        parent.knows === NestedKnows.Conversation
          ? listFiles(state.db, chat.conversationId).filter((file) => file.itemId === null)
          : [],
    };
  };

  // The words a refused action gives while a session is moving to its branch.
  const MOVING_WORDS = 'Wait for the move to finish.';
  // Whether the chat has a worktree of its own that Archive removes: a branch session that still has one.
  const ownsWorktree = (chat: ChatRow): boolean =>
    chat.workPlace === WorkPlace.Branch &&
    chat.worktreePath !== null &&
    deps.worktrees !== undefined;
  const previewOf = async (chat: ChatRow): Promise<ArchivePreviewDto> => {
    if (!ownsWorktree(chat) || deps.worktrees === undefined)
      return { branch: chat.branch, uncommitted: [], ignored: [] };
    const losses = await deps.worktrees.losses(chat);
    return { branch: chat.branch, ...losses };
  };
  const refuseUnwarned = async (
    chat: ChatRow,
    request: ArchiveRequest | undefined,
  ): Promise<void> => {
    if (!ownsWorktree(chat)) return;
    const preview = await previewOf(chat);
    const told = {
      uncommitted: new Set(request?.uncommitted ?? []),
      ignored: new Set(request?.ignored ?? []),
    };
    if (
      preview.uncommitted.some((path) => !told.uncommitted.has(path)) ||
      preview.ignored.some((path) => !told.ignored.has(path))
    )
      throw new ChatArchiveWarning(preview);
  };
  const reopen = (chatId: ChatId): void => {
    deps.reopenBranch?.(chatId).catch((error: unknown) => {
      deps.log.warn({ err: error, chatId }, 'a reopened session’s worktree could not be remade');
    });
  };
  // Full access applies from the next turn. Outside a turn it is stored and the warm session closes so the next
  // start reads it; during a turn it is only stored, and the engine closes the session that ran the turn before the
  // next one starts. Turning it on while the session only reads records Here first, as Open in Terminal does.
  const isBusy = (conversationId: ConversationId): boolean => {
    const conv = getConversation(state.db, conversationId);
    return conv.state !== null && BUSY.has(conv.state);
  };
  // The open session says what the turn runs with; before one opens, what the turn was given as it started.
  const runningAccess = (conversationId: ConversationId): boolean | null => {
    const launch = engine.openLaunch(conversationId);
    return launch === null ? engine.turnAccess(conversationId) : (launch.fullAccess ?? false);
  };
  // A change is pending while the session that runs the turn was opened with other access than the stored choice.
  const accessPending = (chat: ChatRow): boolean => {
    const running = runningAccess(chat.conversationId);
    return running !== null && running !== chat.fullAccess;
  };
  const refuseFullAccessChange = (chat: ReturnType<typeof getChat>, on: boolean): void => {
    const conv = getConversation(state.db, chat.conversationId);
    if (chat.workPlace === WorkPlace.Moving) throw new ConflictError(MOVING_WORDS);
    if (
      on &&
      (conv.state === ConversationState.TakenOver || conv.state === ConversationState.Sealed)
    )
      throw new ConflictError(
        'Full access isn’t available while the session is in your terminal or handed off.',
      );
  };
  const changeFullAccess = async (chat: ReturnType<typeof getChat>, on: boolean): Promise<void> => {
    if (isBusy(chat.conversationId)) {
      // The running turn keeps its access: its session is neither relocated nor its place changed (the session
      // reads the place live); the next turn's start records Here and opens a session with the stored choice.
      state.write((ctx) => {
        setChatFullAccess(ctx, chat.id, on);
      });
      return;
    }
    if (on) deps.work?.().enterHere(chat.id);
    state.write((ctx) => {
      setChatFullAccess(ctx, chat.id, on);
    });
    await engine.relocate(chat.conversationId);
  };

  // A chat sealed into a task of its own has nothing left to archive until that task ends: the tab it
  // closed is the builder's only link to it.
  const refuseWhileHandedTaskRuns = (chat: ChatRow): void => {
    if (chat.taskId === null || chat.passId !== null) return;
    // A task the builder removed or finished is over, whatever its last run reads.
    if (getTask(state.db, chat.taskId).status !== TaskStatus.Open) return;
    const run = latestWorkstreamOf(state.db, chat.taskId);
    if (run === undefined || ACTIVE_STATES.includes(run.state))
      throw new ConflictError(HANDED_TASK_RUNNING);
  };

  return {
    create(input) {
      getProject(state.db, input.projectId);
      if (input.model !== null) offered(input.projectId, input.model);
      if (input.plan === true) {
        const planned = state.write(
          (ctx) =>
            insertPlanSession(ctx, {
              projectId: input.projectId,
              title: null,
              origin: ShapeOrigin.App,
              tabPosition: input.tabPosition,
              model: input.model,
              effort: input.effort ?? null,
            }).chat.id,
        );
        return dtoOf(planned);
      }
      const nested = input.parent === undefined ? null : nestedIn(input.projectId, input.parent);
      const model = input.model ?? nested?.model ?? null;
      // An effort is its model's: one picked without the other runs at the model's own.
      const effort = input.effort ?? (input.model === null ? nested?.effort : null) ?? null;
      const chatId = mintId('Chat');
      const copies = copyFiles(deps.shapesDir, nested?.files ?? [], planIdOfChat(chatId));
      const id = state.write((ctx) => {
        const conv = insertConversation(ctx, {
          projectId: input.projectId,
          owner: { kind: ConversationOwnerKind.Chat, id: chatId },
          profile: ConversationProfile.Explore,
          state: ConversationState.IdleCold,
        });
        if (model !== null || effort !== null) patchConversation(ctx, conv.id, { model, effort });
        const files = insertFiles(ctx, conv.id, null, copies);
        // Its first message names them, so a plan made later does not tell the agent of them again.
        markFilesTold(
          ctx,
          files.map((file) => file.id),
        );
        return insertChat(ctx, {
          id: chatId,
          projectId: input.projectId,
          conversationId: conv.id,
          title: CHAT_DEFAULT_TITLE,
          tabPosition:
            input.parent === undefined
              ? input.tabPosition
              : (nestedTabPosition(ctx.tx, input.parent.chatId) ?? input.tabPosition),
          ...(input.parent === undefined ? {} : { parent: input.parent }),
        }).id;
      });
      return dtoOf(id);
    },

    taskDiscussion(taskId) {
      const id = taskDiscussion(state.db, taskId);
      return id === null ? null : dtoOf(id);
    },

    discussTask: (taskId) => dtoOf(discussTask(state, taskId)),

    cardDiscussion(cardId) {
      const id = cardDiscussion(state.db, cardId);
      return id === null ? null : dtoOf(id);
    },

    discussCard: (cardId) => dtoOf(discussCard(state, cardId)),

    get: dtoOf,

    open: () => {
      const live = new Set(listActiveProjects(state.db).map((p) => p.id));
      const rows = openChats(state.db).filter((row) => live.has(row.projectId));
      const origins = originsOf(rows);
      return rows.map((row) => dtoOf(row.id, origins));
    },

    nested(id) {
      const rows = nestedChats(state.db, id);
      const origins = originsOf(rows);
      return rows.map((row) => dtoOf(row.id, origins));
    },

    search(query) {
      const page = searchChats(state.db, {
        text: query.q,
        after: query.after ?? null,
        limit: CHAT_SEARCH_PAGE,
      });
      const origins = originsOf(page.rows);
      return { rows: page.rows.map((row) => dtoOf(row.id, origins)), next: page.next };
    },

    recent: (projectId, limit = 6) => {
      const rows = recentChats(state.db, projectId, limit);
      const origins = originsOf(rows);
      return rows.map((row) => dtoOf(row.id, origins));
    },

    async patch(id, input) {
      const chat = getChat(state.db, id);
      // Refused before anything is applied, so a patch that carries a model and Full access never half-applies.
      const fullAccess =
        input.fullAccess !== undefined && input.fullAccess !== chat.fullAccess
          ? input.fullAccess
          : undefined;
      if (fullAccess !== undefined) refuseFullAccessChange(chat, fullAccess);
      if (input.model !== undefined || input.effort !== undefined) {
        const conv = getConversation(state.db, chat.conversationId);
        if (conv.state !== null && BUSY.has(conv.state))
          throw new ConflictError(CHANGE_MODEL_BETWEEN_TURNS);
        if (input.model !== undefined && input.model !== null) offered(chat.projectId, input.model);
        const model = input.model === undefined ? conv.model : input.model;
        const effort = input.effort === undefined ? conv.effort : input.effort;
        if (model !== conv.model || effort !== conv.effort) {
          // The effort is stored first, so the engine's launch for the next turn reads it; a switch
          // the engine refuses puts the old effort back with the old model.
          if (effort !== conv.effort)
            state.write((ctx) => {
              patchConversation(ctx, chat.conversationId, { effort });
            });
          try {
            await engine.modelChanged(chat.conversationId, model);
          } catch (error) {
            state.write((ctx) => {
              patchConversation(ctx, chat.conversationId, { effort: conv.effort });
            });
            throw error;
          }
        }
      }
      if (fullAccess !== undefined) await changeFullAccess(chat, fullAccess);
      const { contextLimit } = input;
      if (contextLimit !== undefined && contextLimit !== chat.contextLimit) {
        state.write((ctx) => {
          setChatContextLimit(ctx, id, contextLimit);
        });
        engine.limitChanged(chat.conversationId);
      }
      const wasClosed = getChat(state.db, id).tabPosition === null;
      state.write((ctx) => {
        if (input.title !== undefined) setChatTitle(ctx, id, input.title, ChatTitleSource.Builder);
        if (input.tabPosition !== undefined) moveChatTab(ctx, id, input.tabPosition);
      });
      // Reopened from Recently closed: a branch session with no worktree gets it back. A tab that only moves
      // is already open, and its worktree was tried when it opened.
      if (wasClosed && input.tabPosition !== undefined && input.tabPosition !== null) reopen(id);
      return dtoOf(id);
    },

    fullAccessPreview(id) {
      return { notes: deps.fullAccessNotes(getChat(state.db, id).projectId) };
    },

    models(projectId, accountId) {
      const models = deps.modelsOf(projectId, accountId);
      return {
        default: models.default,
        offered: [...models.offered],
      };
    },

    async archive(id, request) {
      const takeover = deps.takeover?.() ?? null;
      const archive = async (): Promise<ChatDto> => {
        const chat = getChat(state.db, id);
        if (chat.archivedAt !== null) return dtoOf(id);
        if (chat.workPlace === WorkPlace.Moving) throw new ConflictError(MOVING_WORDS);
        refuseWhileHandedTaskRuns(chat);
        // Refused before anything is stopped when more is at risk than the builder was told.
        await refuseUnwarned(chat, request);
        // The session ends first (a start cancelled, a turn stopped, a card withdrawn), so nothing it
        // does lands after the chat is archived; then the folder made only from its id goes.
        deps.folderHold.cancelWait(id);
        await engine.retire(chat.conversationId);
        const worktree = ownsWorktree(chat);
        if (worktree) {
          // The turn has ended: this is the final list, and a file written since the first check refuses too.
          try {
            await refuseUnwarned(chat, request);
            await deps.worktrees?.remove(chat);
          } catch (error) {
            // Nothing was archived, so the session must take messages again.
            engine.unretire(chat.conversationId);
            throw error;
          }
        }
        state.write((ctx) => {
          if (chat.workPlace === WorkPlace.Choosing) {
            const card = findOpenByFoldKey(ctx.tx, chat.projectId, chatWorkCardKey(id));
            if (card !== undefined) withdrawCard(ctx, card.id);
          }
          // The pin and the row's path go with the worktree, together; the branch stays.
          if (worktree) {
            deleteAppSetting(ctx, chatWorktreePinKey(id));
            setChatWork(ctx, id, chat.workPlace, { place: chat.workPlace, worktreePath: null });
          }
          archiveChat(ctx, id, ctx.now);
          forgetHeldEdits(ctx, id);
        });
        // A chat in the builder's terminal gives the folder back and its files go.
        await takeover?.ended(id);
        await rm(chatFolder(deps.dataDir, chat.conversationId), { recursive: true, force: true });
        await deps.dropContexts?.(chat);
        // A chat with no plan has nothing in its derived plan folder (uploads and screens need a plan), so it is
        // empty; the next session of a reopened chat makes it again.
        if (planOfChat(state.db, id) === null)
          removeEmptyFolder(join(deps.shapesDir, planIdOfChat(id)), deps.log);
        return dtoOf(id);
      };
      return takeover === null ? archive() : takeover.serialized(id, archive);
    },

    unarchive(id) {
      state.write((ctx) => {
        unarchiveChat(ctx, id);
      });
      engine.unretire(getChat(state.db, id).conversationId);
      reopen(id);
      return dtoOf(id);
    },

    showPlan(id) {
      const chat = getChat(state.db, id);
      if (chat.archivedAt !== null) throw new ConflictError(CHAT_ARCHIVED);
      if (getConversation(state.db, chat.conversationId).state === ConversationState.Sealed)
        throw new ConflictError(SEALED_NO_PLAN);
      state.write((ctx) => ensurePlanOfChat(ctx, id, ShapeOrigin.App));
      return dtoOf(id);
    },

    send(conversationId, input, by, folder) {
      const chat = requireChat(conversationId);
      refuseArchived(state.db, chat.projectId);
      const item = post(conversationId, input, by);
      dispatch(chat, conversationId, folder);
      if (by === Answerer.Builder) deps.planHeard?.(conversationId, item.id);
      return item;
    },

    async stop(conversationId) {
      const chat = requireChat(conversationId);
      // A move holds the chat's starts, and finishes on its own.
      if (chat.workPlace === WorkPlace.Moving) return;
      // The parked start is dropped by the stop; the hold on new starts goes with the wait.
      deps.folderHold.cancelWait(chat.id);
      await engine.stop(conversationId);
      engine.releaseStarts(conversationId);
    },

    sendNow(conversationId, by) {
      const chat = requireChat(conversationId);
      engine.refuseAgent(conversationId, by);
      if (deps.folderHold.waiting(chat.id)) {
        stopWaiting(chat);
        return;
      }
      engine.sendNow(conversationId);
    },

    startFresh(conversationId, by) {
      const chat = requireChat(conversationId);
      refuseArchived(state.db, chat.projectId);
      // A move restarts the session itself, on the same agent session.
      if (chat.workPlace === WorkPlace.Moving) throw new ConflictError(MOVING_WORDS);
      engine.startFresh(conversationId, by);
    },

    waiting: (conversationId) => deps.folderHold.waiting(requireChat(conversationId).id),

    async redo(conversationId, input, by, folder) {
      const chat = requireChat(conversationId);
      refuseArchived(state.db, chat.projectId);
      // Before the stop, so a refused redo stops nothing.
      engine.refuseAgent(conversationId, by);
      if (chat.workPlace === WorkPlace.Moving) throw new ConflictError(MOVING_WORDS);
      deps.folderHold.cancelWait(chat.id);
      await engine.stop(conversationId);
      engine.releaseStarts(conversationId);
      const wait =
        (folder !== undefined || getChat(state.db, chat.id).fullAccess) && mustWait(chat);
      if (wait) engine.holdStarts(conversationId);
      const edit = await engine.redo(conversationId, by === Answerer.Agent, () =>
        post(conversationId, input, by),
      );
      if (wait) watchFolder(chat);
      if (by === Answerer.Builder) deps.planHeard?.(conversationId, edit.id);
      return edit;
    },

    carryOn(chatId, text, shown, by) {
      const chat = getChat(state.db, chatId);
      post(
        chat.conversationId,
        { text, mentions: [], pictures: [], ours: true },
        by,
        'carry_on',
        shown,
      );
      dispatch(getChat(state.db, chatId), chat.conversationId, FolderWhileHeld.Wait);
    },

    parkForFolder(chatId) {
      const chat = getChat(state.db, chatId);
      engine.holdStarts(chat.conversationId);
      watchFolder(chat);
    },

    watchFolder: (conversationId) => {
      watchFolder(requireChat(conversationId));
    },
  };

  /** The queue's half of a send: the folder choice, the wait for the folder, and the turn asked for. */
  function dispatch(
    chat: ChatRow,
    conversationId: ConversationId,
    folder: FolderWhileHeld | undefined,
  ): boolean {
    const waiting = deps.folderHold.waiting(chat.id);
    // A request to read only (an old client's) is read as wait, and a Full access chat never runs read-only.
    const choice =
      folder ?? (getChat(state.db, chat.id).fullAccess ? FolderWhileHeld.Wait : undefined);
    const parks = choice !== undefined && (waiting || mustWait(chat));
    if (!parks && waiting) deps.folderHold.cancelWait(chat.id);
    // Starts are held before the queue is asked, so the message parks.
    if (parks) engine.holdStarts(conversationId);
    engine.queued(conversationId);
    if (parks) watchFolder(chat);
    else if (waiting) engine.releaseStarts(conversationId);
    return parks;
  }

  function requireChat(conversationId: ConversationId): ChatRow {
    const chat = chatOfConversation(state.db, conversationId);
    if (chat === null) throw new ConflictError('This conversation is no chat’s');
    return chat;
  }

  /** Whether a turn of this chat can't take Your folder now: something other than an attended chat holds it. */
  function mustWait(chat: ChatRow): boolean {
    // Only a session working in the checkout takes the hold; one that reads, or has its own branch, never waits.
    // A Full access chat takes it wherever it works, so it waits wherever it works.
    const row = getChat(state.db, chat.id);
    if (row.workPlace !== WorkPlace.Here && !(row.fullAccess && row.workPlace !== WorkPlace.Moving))
      return false;
    return (
      !deps.folderHold.holdsTurn(chat.id) &&
      deps.folderHold.blockers(chat.projectId, { kind: FolderAsker.ChatTurn, chatId: chat.id })
        .length > 0
    );
  }

  /** Registers the wait: each time the folder can be this chat's, its parked starters run. */
  function watchFolder(chat: ChatRow): void {
    const serve = (): ServeResult => {
      if (getChat(state.db, chat.id).archivedAt !== null) {
        engine.releaseStarts(chat.conversationId);
        return 'dropped';
      }
      if (engine.releaseStarts(chat.conversationId)) return 'began';
      if (!engine.parked(chat.conversationId)) return 'dropped';
      // Nothing could start (the update hold is on): keep waiting, and keep the starters parked.
      engine.holdStarts(chat.conversationId);
      return 'kept';
    };
    deps.folderHold.wait(chat.projectId, chat.id, serve);
  }

  function stopWaiting(chat: ChatRow): void {
    deps.folderHold.cancelWait(chat.id);
    if (!engine.releaseStarts(chat.conversationId)) engine.sendNow(chat.conversationId);
  }

  /** The message stored queued and the chat touched, with no turn asked for: what a Redo posts. */
  function post(
    conversationId: ConversationId,
    input: ChatMessageInput,
    by: Answerer,
    purpose?: 'carry_on',
    shown?: string,
  ): ConversationItemRow {
    const chat = chatOfConversation(state.db, conversationId);
    if (chat === null) throw new ConflictError('This conversation is no chat’s');
    if (chat.archivedAt !== null) throw new ConflictError(CHAT_ARCHIVED);
    // A sealed chat runs no turn again: a message kept in it would wait for ever.
    if (getConversation(state.db, conversationId).state === ConversationState.Sealed)
      throw new ConflictError(SEALED_NO_MESSAGES);
    return keepBuilderMessage(
      { ...input, by: input.ours === true ? Answerer.Builder : by },
      {
        limits: {
          maxChars: TASK_MESSAGE_MAX_CHARS,
          maxPictures: TASK_MESSAGE_PICTURES_MAX,
          maxPicturesBytes: TASK_MESSAGE_PICTURES_MAX_BYTES,
        },
        filesDir: join(chatFolder(deps.dataDir, conversationId), 'pictures'),
        write: (body, files) =>
          state.write((ctx) => {
            // A choice already made is not refused its line: the engine leaves one it may not send unsent.
            if (purpose === undefined) engine.refuseAgent(conversationId, by);
            const first = !hasItemOfKind(ctx.tx, conversationId, ConversationItemKind.Message);
            const attached = droppedFilesOf(ctx.tx, conversationId, input.fileIds ?? []);
            const row = insertItem(ctx, conversationId, {
              author: ConversationItemAuthor.Builder,
              kind: ConversationItemKind.Message,
              body: {
                text: body,
                ...(input.mentions.length === 0 ? {} : { mentions: [...input.mentions] }),
                ...(attached.length === 0 ? {} : { attached }),
                ...(purpose === undefined ? {} : { purpose }),
                ...(shown === undefined ? {} : { shown }),
                ...(input.ours === true ? { ours: true as const } : {}),
                ...(input.ours === true && by === Answerer.Agent ? { askedBy: by } : {}),
              },
            });
            insertFiles(ctx, conversationId, row.id, files);
            if (first && purpose === undefined)
              setChatTitle(
                ctx,
                chat.id,
                firstMessageTitle(agentWordsOf(body)),
                ChatTitleSource.Agent,
              );
            touchChat(ctx, chat.id, ctx.now);
            return row;
          }),
      },
    );
  }
}
