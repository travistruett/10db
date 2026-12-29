import {
  BackgroundTaskKind,
  BuilderOwns,
  Answerer,
  CHAT_DEFAULT_TITLE,
  ChatId as ChatIdSchema,
  ConflictError,
  ForbiddenError,
  ConversationItemAuthor,
  ConversationItemKind,
  Urgency,
  WorkPlace,
  type ChatId,
  type ChatWork,
  type ChatWorkStateDto,
  FirstChangeKind,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
} from '@10db/contracts';
import {
  chatsInPlace,
  chatView,
  findOpenByFoldKey,
  getChat,
  getProject,
  insertItem,
  setChatWork,
  type ChatRow,
  type WriteContext,
} from '@10db/db';
import { BUSY, type ExploreEngine } from '../conversation';
import type { StateStore } from '../events';
import type { FolderHold } from '../folder-hold';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  fitSentence,
  fitTitle,
  flagCard,
  withdrawCard,
} from '../inbox';
import type { Logger } from '../log';

import type { ChatCall } from './confinement';
import { applyHeldEdits, heldEditsOf, heldFiles } from './held-edits';
import {
  forgetAskedFor,
  holdEdit,
  readAskedBoth,
  readAskedFor,
  recordAskedBoth,
  recordAskedFor,
  rememberChoice,
  takeHeldEdits,
} from './last-choice';
import { carryOnText, refusedOf } from './work-note';
import { chatWorkCardKey, CHAT_WORK_CARD_DETAIL } from './work-card';
import type { ChatWorkStateReader } from './work-state';
import { enterHere, takeHereForGitTool } from './work-takes-checkout';
import { checkoutBranchNow } from './checkout-branch';

// Where a session's work happens (the place table in the sessions plan): the question a first change asks, and the
// choice that answers it, applied to the store and the engine.

export interface ChatWorkServiceDeps {
  readonly state: StateStore;
  readonly engine: ExploreEngine;
  readonly folderHold: FolderHold;
  /** Posts the message that resumes a session after the builder's choice, and asks for its turn. */
  /** The agent reads `text`; the builder reads `shown`. */
  readonly carryOn: (chatId: ChatId, text: string, shown: string, by: Answerer) => void;
  readonly log: Logger;
  readonly now: () => Date;
  /** What the move to a new branch needs of git and the worktree root. */
  readonly move: ChatMoveDeps;
  /** The git and GitHub facts the strip reads. */
  readonly facts: ChatWorkStateReader;
  /** The sessions whose next start says they moved: the move adds a chat, the session's start takes it. */
  readonly firstStartAfterMove: Set<ChatId>;
}

/** Where a move's branch starts: the commit, and in words that follow "from" when this run cut it. */
interface MovedTo {
  readonly baseHead: string;
  readonly from: string | null;
}

export interface ChatMoveDeps {
  /** Picks the branch and the worktree path a session's title claims, unique among git's and the recorded ones. */
  pick(
    project: ProjectDto,
    title: string,
  ): Promise<{ readonly branch: string; readonly path: string }>;
  /** A free worktree path for a branch that already exists, for a session reopened from it. */
  pathFor(project: ProjectDto, branch: string): Promise<string>;
  /** Cuts the worktree the row names; null when the daemon is stopping, with everything left for the restart. */
  cut(chat: ChatRow, project: ProjectDto, signal: AbortSignal): Promise<MovedTo | null>;
  /** How many commits the builder's checkout is behind its base on origin; 0 when it is not, or nobody can say. */
  behind(project: ProjectDto): Promise<number>;
  /** Aborts when the daemon stops. */
  readonly signal: AbortSignal;
}

export interface ChatWorkService {
  /**
   * A reading session's first change: asks where, once, and keeps the refused call's edit; a later one only
   * raises `askedAt`.
   */
  firstChange(chatId: ChatId, kind: FirstChangeKind, call: ChatCall): void;
  /**
   * The builder's choice of where the work happens. A repeat of the settled choice answers it; any other
   * choice is a `ChatWorkConflict` carrying the settled state.
   */
  choose(chatId: ChatId, place: 'here' | 'branch', by: Answerer): Promise<ChatWork>;
  /** A push, pull request or merge the judge allowed: Here, and the turn takes the checkout. */
  takeHereForGitTool(chatId: ChatId): void;
  /** A reading or choosing session works Here from now on, its card withdrawn; any other place is untouched. */
  enterHere(chatId: ChatId): void;
  /** The facts the strip and the bar are drawn from, read now from the session's root. */
  state(chatId: ChatId, signal: AbortSignal): Promise<ChatWorkStateDto>;
  /** A pull request of the session's branch was opened or merged: its next read asks GitHub afresh. */
  forgetPullRequest(chatId: ChatId, branch?: string): void;
  /**
   * A branch session with no worktree (archived, swept) is reopened: it records a fresh path and remakes the
   * worktree from its branch, with no turn, notice or carry-on. One that is not such a session is left alone.
   */
  reopen(chatId: ChatId): Promise<void>;
  /** Holds the starts of every session a restart found moving, before the engine recovers. */
  holdMoving(): void;
  /** Runs each session's interrupted move again, idempotent by path, and waits for them. */
  finishMoves(): Promise<void>;
}

/** A choice that arrived after another one won, or that the session's place does not take. */
export class ChatWorkConflict extends ConflictError {
  readonly work: ChatWork | null;
  constructor(message: string, work: ChatWork | null) {
    super(message);
    this.work = work;
  }
}

const NOT_ASKED_WORDS = 'This session has not asked where to work.';
const SETTLED_WORDS = 'Where this session works is already chosen.';

/**
 * Acts on the answer to the card a first change raised, inside the write that closes it: the choice is read from
 * the answered option's position, never from its label. The card's choice runs once that write has committed,
 * since naming a branch needs git; a choice the bar already made is ignored.
 */
export function applyChatWorkAnswer(
  work: Pick<ChatWorkService, 'choose'>,
  log: Logger,
  _ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): (() => void) | undefined {
  const named = ChatIdSchema.safeParse(item.detail?.[CHAT_WORK_CARD_DETAIL]);
  if (!named.success) return undefined;
  const index = item.options.findIndex((o) => o.label === answer.choice);
  const place = index === 0 ? 'here' : index === 1 ? 'branch' : null;
  if (place === null) return undefined;
  return () => {
    work
      .choose(named.data, place, item.answer?.answerer ?? Answerer.Agent)
      .catch((error: unknown) => {
        if (error instanceof ConflictError) return;
        log.warn({ err: error, chatId: named.data }, 'the answer to a session’s question failed');
      });
  };
}

/** The options of the card a first change raises, in the order a card's answer maps them. */
export function chatWorkOptions(branch: string | null): readonly InboxOption[] {
  return [
    {
      label: 'Your Checkout',
      description:
        branch === null
          ? "The session changes files in the project's folder, as a chat does today."
          : `The session changes files in the project's folder, on ${branch}.`,
    },
    {
      label: 'A New Branch',
      description:
        'The same conversation goes on in its own copy of the project, on a new branch from the newest base.',
    },
  ];
}

/** Raises the card that asks where a session's work goes; one per session, folded by its key. */
function raiseChoiceCard(
  ctx: WriteContext,
  chat: ChatRow,
  project: ProjectDto,
  branch: string | null,
  kind: FirstChangeKind,
  /** Rewrites an open card that says another thing. */
  refresh = false,
): void {
  flagCard(ctx, {
    ...(refresh ? { refresh: true } : {}),
    projectId: chat.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    title: fitTitle('Where should this session change files?'),
    brief: {
      happened: fitSentence(
        kind === FirstChangeKind.Command
          ? 'A session wants to run a command outside its sandbox, and has only read so far.'
          : 'A session wants to change files, and has only read so far.',
      ),
      yours:
        "Where its changes go decides whether they touch the project's folder, so only you can choose.",
      did: ['Held the session until you choose.'],
      ifLeft: 'The session waits and changes nothing.',
    },
    body:
      kind === FirstChangeKind.Command
        ? `The session “${chat.title ?? 'New session'}” wants to run a command outside its sandbox in ${project.name}. It has only read so far, and a command outside the sandbox runs only in the project's folder.`
        : `The session “${chat.title ?? 'New session'}” wants to change files in ${project.name}. It has only read so far.`,
    foldKey: chatWorkCardKey(chat.id),
    options: chatWorkOptions(branch),
    detail: { [CHAT_WORK_CARD_DETAIL]: chat.id, conversationId: chat.conversationId },
  });
}

export function createChatWorkService(deps: ChatWorkServiceDeps): ChatWorkService {
  const { state, engine, log } = deps;
  const choosing = new Set<ChatId>();
  const failures = new Map<ChatId, string>();
  const moves = new Map<ChatId, Promise<void>>();
  const workOf = (chatId: ChatId): ChatWork | null => chatView(state.db, chatId).work;
  /** The subagents the chat's open session reports as running. */
  const agentsOf = (chat: Pick<ChatRow, 'conversationId'>) =>
    engine
      .backgroundTasks(chat.conversationId)
      .filter((task) => task.kind === BackgroundTaskKind.Agent);

  async function chooseHere(chatId: ChatId, by: Answerer): Promise<ChatWork> {
    const chat = getChat(state.db, chatId);
    const project = getProject(state.db, chat.projectId);
    engine.holdStarts(chat.conversationId);
    try {
      const measured = deps.move.behind(project).catch((error: unknown) => {
        log.warn({ err: error, chatId }, 'how far the checkout is behind origin could not be read');
        return 0;
      });
      // The session restarts on the profile that can write, so a turn still running is stopped. Its subagents end
      // with it, which the engine says of a stop of 10db's own.
      if (BUSY.has(engine.view(chat.conversationId).state)) {
        await engine.stopOwn(chat.conversationId);
        await engine.settled(chat.conversationId);
      }
      const behind = await measured;
      const refused = refusedOf(readAskedFor(state.db, chatId), readAskedBoth(state.db, chatId));
      const applied = state.write((ctx) => {
        engine.refuseAgent(chat.conversationId, by);
        if (!setChatWork(ctx, chatId, WorkPlace.Choosing, { place: WorkPlace.Here })) return false;
        rememberChoice(ctx, chat.projectId, WorkPlace.Here);
        forgetAskedFor(ctx, chatId);
        const card = findOpenByFoldKey(ctx.tx, chat.projectId, chatWorkCardKey(chatId));
        if (card !== undefined) withdrawCard(ctx, card.id);
        return true;
      });
      if (!applied) throw new ChatWorkConflict(SETTLED_WORDS, workOf(chatId));
      const branch = checkoutBranchNow(project.repoPath);
      const lag =
        behind === 0
          ? ''
          : `${String(behind)} commit${behind === 1 ? '' : 's'} behind origin/${project.baseBranch}`;
      deps.carryOn(
        chatId,
        carryOnText(refused, { place: 'here', branch, lag }),
        `You chose your checkout${branch === null ? '' : ` (${branch})`}${lag === '' ? '' : `, which is ${lag}`}.`,
        by,
      );
    } finally {
      // A turn that waits for the checkout stays parked: its wait releases it.
      if (!deps.folderHold.waiting(chatId)) engine.releaseStarts(chat.conversationId);
    }
    const settled = workOf(chatId);
    if (settled === null) throw new ChatWorkConflict(NOT_ASKED_WORDS, null);
    return settled;
  }

  /** Records the move and starts it: the answer does not wait for the cut. */
  async function chooseBranch(chatId: ChatId, by: Answerer): Promise<ChatWork> {
    const chat = getChat(state.db, chatId);
    const project = getProject(state.db, chat.projectId);
    engine.holdStarts(chat.conversationId);
    let recorded = false;
    try {
      for (let attempt = 0; !recorded; attempt += 1) {
        const picked = await deps.move.pick(project, chat.title ?? CHAT_DEFAULT_TITLE);
        try {
          recorded = state.write((ctx) => {
            engine.refuseAgent(chat.conversationId, by);
            if (
              !setChatWork(ctx, chatId, WorkPlace.Choosing, {
                place: WorkPlace.Moving,
                branch: picked.branch,
                worktreePath: picked.path,
              })
            )
              return false;
            rememberChoice(ctx, chat.projectId, WorkPlace.Branch);
            const card = findOpenByFoldKey(ctx.tx, chat.projectId, chatWorkCardKey(chatId));
            if (card !== undefined) withdrawCard(ctx, card.id);
            return true;
          });
          if (!recorded) throw new ChatWorkConflict(SETTLED_WORDS, workOf(chatId));
        } catch (error) {
          // Another session took the same path between the pick and the write: pick again, once.
          if (error instanceof ChatWorkConflict || error instanceof ForbiddenError || attempt > 0)
            throw error;
        }
      }
      // A turn still running is stopped here, not waited for: the move's own step closes the warm session. One
      // whose subagents still run, or that reads a report of theirs, is left to end by itself, since an interrupt
      // ends them: the move waits for both.
      if (
        BUSY.has(engine.view(chat.conversationId).state) &&
        !engine.subagentsPending(chat.conversationId)
      )
        await engine.stopOwn(chat.conversationId);
    } catch (error) {
      if (!recorded) engine.releaseStarts(chat.conversationId);
      throw error;
    }
    failures.delete(chatId);
    startMove(chatId, by);
    const settled = workOf(chatId);
    if (settled === null) throw new ChatWorkConflict(NOT_ASKED_WORDS, null);
    return settled;
  }

  /**
   * Runs a recorded move on its own; the one run per chat is kept so nothing starts a second. `by` is who chose the
   * branch, which is not kept over a restart: a move finished then counts as an agent's.
   */
  function startMove(chatId: ChatId, by: Answerer): void {
    if (moves.has(chatId)) return;
    const run = runMove(chatId, by)
      .catch((error: unknown) => {
        log.warn({ err: error, chatId }, 'a session’s move failed');
      })
      .finally(() => {
        moves.delete(chatId);
      });
    moves.set(chatId, run);
  }

  async function runMove(chatId: ChatId, by: Answerer): Promise<void> {
    const chat = getChat(state.db, chatId);
    const project = getProject(state.db, chat.projectId);
    const reopen = chat.baseHead !== null;
    const refused = refusedOf(readAskedFor(state.db, chatId), readAskedBoth(state.db, chatId));
    try {
      let made: MovedTo | null;
      try {
        made = await deps.move.cut(chat, project, deps.move.signal);
      } catch (error) {
        failMove(chat, project, error instanceof Error ? error.message : String(error), reopen);
        return;
      }
      // A stopping daemon leaves the move for its restart: the row stays moving and the starts stay held.
      if (made === null) return;
      // The restart below stops what the old session runs, so its subagents finish and report first.
      const agents = agentsOf(chat);
      if (agents.length > 0)
        state.write((ctx) => {
          const who = agents.length === 1 ? 'a subagent' : `${String(agents.length)} subagents`;
          const what = agents.map((agent) => agent.description).join('; ');
          insertItem(ctx, chat.conversationId, {
            author: ConversationItemAuthor.System,
            kind: ConversationItemKind.Notice,
            body: { text: `Waiting for ${who} to finish before moving: ${what}.` },
          });
        });
      // A stopping daemon again: the restart finishes the move.
      if (!(await engine.awaitAgents(chat.conversationId))) return;
      try {
        await engine.relocate(chat.conversationId);
      } catch (error) {
        // The old session could not be closed, so the session is not in its worktree: back to where it was.
        failMove(chat, project, error instanceof Error ? error.message : String(error), reopen);
        return;
      }
      const from = made.from ?? made.baseHead.slice(0, 7);
      const branch = chat.branch ?? '';
      // Made once no session is open in the old folder, and before the agent is told what is left to it.
      const edits = makeHeldEdits(chat, project, reopen);
      const done = state.write((ctx) => {
        if (
          !setChatWork(ctx, chatId, WorkPlace.Moving, {
            place: WorkPlace.Branch,
            baseHead: made.baseHead,
          })
        )
          return false;
        // Kept until here so a move that fails asks the same question again.
        forgetAskedFor(ctx, chatId);
        if (!reopen)
          insertItem(ctx, chat.conversationId, {
            author: ConversationItemAuthor.System,
            kind: ConversationItemKind.Notice,
            body: { text: `Moved to a new branch, ${branch}, from ${from}.` },
          });
        if (edits.made.length > 0)
          insertItem(ctx, chat.conversationId, {
            author: ConversationItemAuthor.System,
            kind: ConversationItemKind.Notice,
            body: { text: `10db made the waiting change on ${branch}: ${edits.made.join(', ')}.` },
          });
        return true;
      });
      if (!done) {
        // The row changed under the move (it was archived, say): nothing more to finish, but the starts go back.
        engine.releaseStarts(chat.conversationId);
        return;
      }
      if (!reopen) {
        deps.firstStartAfterMove.add(chatId);
        deps.carryOn(
          chatId,
          carryOnText(refused, { place: 'branch', branch, from, ...edits }),
          `You chose a new branch (${branch}).`,
          by,
        );
      }
      engine.releaseStarts(chat.conversationId);
    } catch (error) {
      engine.releaseStarts(chat.conversationId);
      throw error;
    }
  }

  /**
   * Makes the session's held edits in its new worktree. They are taken in a write of its own first, so a move run
   * again after the daemon stopped in the middle makes none of them twice: every file is then the agent's to check.
   */
  function makeHeldEdits(
    chat: ChatRow,
    project: ProjectDto,
    reopen: boolean,
  ): { readonly made: string[]; readonly left: string[]; readonly unsure: boolean } {
    if (reopen || chat.worktreePath === null) return { made: [], left: [], unsure: false };
    const taken = state.write((ctx) => takeHeldEdits(ctx, chat.id));
    if (taken.before)
      return { made: [], left: heldFiles(taken.edits, project.repoPath), unsure: true };
    const roots = { checkout: project.repoPath, worktree: chat.worktreePath };
    return { ...applyHeldEdits(taken.edits, roots), unsure: false };
  }

  /** A move that could not make its worktree: back to the question, or for a reopen to a branch with none. */
  function failMove(chat: ChatRow, project: ProjectDto, words: string, reopen: boolean): void {
    failures.set(chat.id, words);
    const at = deps.now().toISOString();
    state.write((ctx) => {
      if (reopen) {
        setChatWork(ctx, chat.id, WorkPlace.Moving, {
          place: WorkPlace.Branch,
          worktreePath: null,
        });
        insertItem(ctx, chat.conversationId, {
          author: ConversationItemAuthor.System,
          kind: ConversationItemKind.Notice,
          body: { text: `This session's worktree could not be made again: ${words}` },
        });
        return;
      }
      if (
        setChatWork(ctx, chat.id, WorkPlace.Moving, {
          place: WorkPlace.Choosing,
          branch: null,
          worktreePath: null,
          askedAt: at,
        })
      )
        raiseChoiceCard(
          ctx,
          chat,
          project,
          checkoutBranchNow(project.repoPath),
          readAskedFor(ctx.tx, chat.id),
        );
    });
    engine.releaseStarts(chat.conversationId);
  }

  return {
    async reopen(chatId) {
      const chat = getChat(state.db, chatId);
      if (
        chat.workPlace !== WorkPlace.Branch ||
        chat.worktreePath !== null ||
        chat.branch === null ||
        chat.baseHead === null ||
        chat.archivedAt !== null ||
        moves.has(chatId)
      )
        return;
      const project = getProject(state.db, chat.projectId);
      engine.holdStarts(chat.conversationId);
      let recorded = false;
      try {
        for (let attempt = 0; !recorded && attempt < 2; attempt += 1) {
          const path = await deps.move.pathFor(project, chat.branch);
          try {
            recorded = state.write((ctx) =>
              setChatWork(ctx, chatId, WorkPlace.Branch, {
                place: WorkPlace.Moving,
                worktreePath: path,
              }),
            );
            if (!recorded) return;
          } catch {
            // Another session took the same path between the pick and the write: pick again, once.
          }
        }
      } finally {
        if (!recorded) engine.releaseStarts(chat.conversationId);
      }
      if (recorded) startMove(chatId, Answerer.Agent);
    },

    holdMoving() {
      for (const chat of chatsInPlace(state.db, WorkPlace.Moving))
        engine.holdStarts(chat.conversationId);
    },

    async finishMoves() {
      const moving = chatsInPlace(state.db, WorkPlace.Moving);
      for (const chat of moving) startMove(chat.id, Answerer.Agent);
      for (const chat of moving) await moves.get(chat.id);
    },

    state: (chatId, signal) => deps.facts.read(chatId, signal, failures.get(chatId) ?? null),
    forgetPullRequest(chatId, branch) {
      const chat = getChat(state.db, chatId);
      const named = branch ?? chat.branch;
      if (named !== null) deps.facts.forgetPullRequest(chat.projectId, named);
    },

    enterHere: (chatId) => {
      enterHere(state, chatId);
    },

    takeHereForGitTool: (chatId) => {
      takeHereForGitTool({ state, folderHold: deps.folderHold }, chatId);
    },

    async choose(chatId, place, by) {
      const chat = getChat(state.db, chatId);
      // Before a running turn is stopped for the choice.
      engine.refuseAgent(chat.conversationId, by);
      const current = workOf(chatId);
      if (chat.workPlace === null) throw new ChatWorkConflict(NOT_ASKED_WORDS, null);
      const settledChoice =
        place === 'here'
          ? chat.workPlace === WorkPlace.Here
          : chat.workPlace === WorkPlace.Moving || chat.workPlace === WorkPlace.Branch;
      if (settledChoice && current !== null) return current;
      if (chat.workPlace !== WorkPlace.Choosing || choosing.has(chatId))
        throw new ChatWorkConflict(SETTLED_WORDS, current);
      choosing.add(chatId);
      try {
        return place === 'branch' ? await chooseBranch(chatId, by) : await chooseHere(chatId, by);
      } finally {
        choosing.delete(chatId);
      }
    },

    firstChange(chatId, kind, call) {
      const at = deps.now().toISOString();
      const chat = getChat(state.db, chatId);
      const project = getProject(state.db, chat.projectId);
      const branch = checkoutBranchNow(project.repoPath);
      // Kept so that a new branch can have the edit made without the agent asking for it again.
      const edits = heldEditsOf(call, project.repoPath);
      const hold = (ctx: WriteContext): void => {
        for (const edit of edits) holdEdit(ctx, chatId, edit);
      };
      const place = state.write((ctx) => {
        if (setChatWork(ctx, chatId, null, { place: WorkPlace.Choosing, askedAt: at })) {
          hold(ctx);
          recordAskedFor(ctx, chatId, kind);
          raiseChoiceCard(ctx, chat, project, branch, kind);
          return WorkPlace.Choosing;
        }
        // Another first change while choosing only asks the bar to show again. An edit among the asks makes
        // it the question of an edit, which a branch can answer; the card is told the same.
        if (
          setChatWork(ctx, chatId, WorkPlace.Choosing, { place: WorkPlace.Choosing, askedAt: at })
        ) {
          hold(ctx);
          const before = readAskedFor(ctx.tx, chatId);
          const merged =
            before === FirstChangeKind.Edit || kind === FirstChangeKind.Edit
              ? FirstChangeKind.Edit
              : FirstChangeKind.Command;
          if (kind !== before) recordAskedBoth(ctx, chatId);
          if (merged !== before) {
            recordAskedFor(ctx, chatId, merged);
            raiseChoiceCard(ctx, chat, project, branch, merged, true);
          }
          return WorkPlace.Choosing;
        }
        return getChat(ctx.tx, chatId).workPlace;
      });
      if (place !== WorkPlace.Choosing) return;
      // The turn stops once the hook has answered: a stop from inside the call would cancel the call's answer,
      // and the denied call would read as cancelled instead of as waiting for the builder.
      setImmediate(() => {
        // A store closed since (a daemon stopping) has nothing left to stop.
        const stopping = (async () => {
          if (!BUSY.has(engine.view(chat.conversationId).state)) return;
          // An interrupt ends the session's subagents with the turn, so a turn that has one running, or whose
          // subagent made the call, is left to end by itself: the refused call already says to wait.
          if (call.agentId !== undefined || agentsOf(chat).length > 0) return;
          await engine.stopOwn(chat.conversationId);
        })();
        stopping.catch((error: unknown) => {
          log.warn({ err: error, chatId }, 'a session could not be stopped for its first change');
        });
      });
    },
  };
}
