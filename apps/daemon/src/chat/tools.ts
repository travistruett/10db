import {
  Answerer,
  BoardStatus,
  BuilderToolName,
  ChatToolInputs,
  ChatToolName,
  ChatTitleSource,
  ConflictError,
  ConversationState,
  cutTitle,
  DecisionId,
  IN_TURN_STATES,
  InboxState,
  isTerminal,
  KnowledgeScope,
  NO_TAGS,
  PermissionChoice,
  PrincipleId,
  PrincipleKind,
  QuestionCategory,
  TaskEditPrevious,
  TaskStatus,
  WorkstreamState,
  type BatchId,
  type ChatToolResult,
  type InboxAnswer,
  type InboxItemDto,
  type InboxItemId,
  type InboxOption,
  type ProjectId,
  TaskId,
  type TaskDto,
} from '@10db/contracts';
import {
  chatMadeTask,
  chatView,
  dependencyWaits,
  getConversation,
  getDecision,
  getGoal,
  getInboxItem,
  getPrinciple,
  getProject,
  latestWorkstreamOf,
  listResearchFindings,
  requireResearchFinding,
  requireResearchRun,
  toResearchFindingDto,
  recordChatTask,
  setChatTitle,
} from '@10db/db';
import type { ApiServices, TaskRemovalServices } from '../api';
import type { SecondOpinions } from '../second-opinion';
import { createTopicDraftTools, untrustedFindingBlock, untrustedReportBlock } from '../radar';
import type { Clock } from '../clock';
import type { EventBus, StateStore } from '../events';
import { noteFriction } from '../friction';
import { ParkedError, type GivenInChat, type InboxService } from '../inbox';
import type { Judge } from '../judge';
import type { Logger } from '../log';
import type { ChatToolHandlers, ChatToolsFor } from '../mcp';
import { z } from 'zod';
import { ruleLine } from '../knowledge';
import type { ChatLiveSessions } from './live-sessions';
import { chatGitTools, type ChatGitToolsDeps } from './git-tools';
import { cardForChat } from './card-view';
import { taskForChat } from './task-view';
import { answerAsk, createToldAnswer, sameCard, Told } from './told-answer';

// Sessions spec §6.6: a chat's tools. Each is the builder's own tool held to the chat's project.
// Removing a task the chat didn't file, and retiring, withdrawing or superseding a record, ask the
// builder on a card first; a filed task, an edit, a start and a rename answer a row the tab draws.

/** What the tools on the Board, the Inbox and Knowledge answer, by name, over the daemon's services, for who the call acts as. */
export type BuilderTools = Record<BuilderToolName, (args: unknown, by: Answerer) => unknown>;

/** The services the window and the CLI use that a chat's tools drive themselves. */
export type ChatServices = Pick<
  ApiServices,
  | 'startTask'
  | 'settleSizing'
  | 'cancelWorkstream'
  | 'holdTask'
  | 'retryWorkstream'
  | 'shipBatch'
  | 'abandonBatch'
  | 'answerInbox'
> &
  Pick<TaskRemovalServices, 'closeTask'>;

export interface ChatToolsDeps {
  readonly services: ChatServices;
  readonly state: StateStore;
  readonly bus: Pick<EventBus, 'subscribe'>;
  readonly inbox: Pick<InboxService, 'ask' | 'withdraw' | 'isBuildersToGive'>;
  /** Answers a card as the builder, who told the chat to or allowed it here; the note is theirs or the agent's. */
  readonly answerForBuilder: (
    id: InboxItemId,
    answer: InboxAnswer,
    noteBy: GivenInChat['noteBy'],
  ) => void;
  /** Reads whether the builder told a card's chat to give an answer; absent, they are always asked. */
  readonly judge?: Judge | undefined;
  readonly clock: Clock;
  readonly live: ChatLiveSessions;
  readonly builder: BuilderTools;
  readonly getTask: (id: TaskId) => TaskDto;
  /** The second opinion's Draft the agent fills; it sends nothing. */
  readonly secondOpinions: Pick<SecondOpinions, 'fillDraft'>;
  /** What the tools that change git in Your folder act through. */
  readonly gitTools: ChatGitToolsDeps;
  readonly logger: Pick<Logger, 'warn'>;
}

/** What a tool says when the builder kept their work. */
export const BUILDER_KEPT_TASK = 'The builder kept this task.';
export const BUILDER_KEPT_RECORD = 'The builder kept this record as it is.';
export const BUILDER_KEPT_CARD = 'The builder said no, so the card still waits for their answer.';
/** What `answer_card` says while a no to that answer is the builder's last word. */
const BUILDER_SAID_NO =
  'The builder was just asked for this answer and said no. Ask them what they want instead.';
const CARD_CHANGED =
  'The card changed or closed while the builder was asked, so nothing was answered. Read it again with get_inbox_card.';
/** What a chat is told when the builder didn't want its rule in every project. */
export const BUILDER_KEPT_TO_PROJECT =
  'The builder did not make it a rule for every project. Record it for this project if it holds here.';
/** What a card says of a rule for every project: where it then holds. */
const EVERY_PROJECT =
  'Agents get it in every project, and so do your own Claude Code and Codex sessions.';
/** What a card says of a principle whose weight a change would move. */
const KIND_CHANGE: Readonly<Record<PrincipleKind, string>> = {
  [PrincipleKind.Policy]: 'Agents would have to follow it.',
  [PrincipleKind.Heuristic]: 'Agents would prefer it, not have to follow it.',
  [PrincipleKind.Belief]: 'Agents would read it as background only.',
};
/** What a tool waiting on a card says once the turn was stopped or the session ended. */
export const BUILDER_STOPPED = 'The builder stopped the turn.';
/** What a tool says once its card waited out the project's human wait and was withdrawn. */
export const BUILDER_NO_ANSWER = 'The builder did not answer in time, so nothing changed.';

const STOPPING = ConversationState.Stopping;

/** The Inbox card an ask is for: the ask goes once that card changes or is answered some other way. */
interface AskedAbout {
  readonly card: InboxItemDto;
  readonly detail: InboxItemDto['detail'];
}

/** What came of asking the builder on a card, and what a Deny's note said. */
interface Asked {
  readonly verdict: 'allow' | 'deny' | 'stopped' | 'timed_out' | 'changed';
  readonly note?: string | undefined;
}

/** A card a chat's tool raises can be allowed once or denied. */
const ASK_OPTIONS: readonly InboxOption[] = [
  { label: PermissionChoice.AllowOnce, description: 'Allow this once' },
  { label: PermissionChoice.Deny, description: 'Deny; your note is passed to the agent' },
];

const BOARD_WORDS: Readonly<Record<BoardStatus, string>> = {
  [BoardStatus.Backlog]: 'Backlog',
  [BoardStatus.Ready]: 'Ready',
  [BoardStatus.InProgress]: 'In Progress',
  [BoardStatus.InReview]: 'In Review',
  [BoardStatus.Blocked]: 'Needs You',
  [BoardStatus.Done]: 'Done',
};

const EDITED_FIELDS = [
  'title',
  'why',
  'description',
  'acceptanceCriteria',
  'rigor',
  'kinds',
  'areas',
  'dependsOn',
  'landing',
  'builderChecks',
] as const;

/** What the builder's `create_task` answers: the filed task's summary. */
const FiledTask = z.object({ id: TaskId });

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The old value of each field an edit names and changes, for its Undo. */
function previousOf(before: TaskDto, edit: Record<string, unknown>): TaskEditPrevious {
  const previous: Record<string, unknown> = {};
  for (const field of EDITED_FIELDS) {
    if (!(field in edit) || edit[field] === undefined) continue;
    const old = before[field];
    const now = field === 'kinds' ? before.kinds.map((k) => ({ key: k.key })) : old;
    if (!same(now, edit[field])) previous[field] = old;
  }
  // A builder's edit of the kinds also moves the kinds they took off, so Undo puts those back too.
  if ('kinds' in previous) previous['kindsOff'] = before.kindsOff;
  return TaskEditPrevious.parse(previous);
}

/** The arguments as an object, with any project they name replaced by the chat's own. */
function inProject(args: unknown, projectId: ProjectId): Record<string, unknown> {
  const fields = typeof args === 'object' && args !== null ? { ...args } : {};
  return { ...fields, projectId };
}

export function createChatTools(deps: ChatToolsDeps): ChatToolsFor {
  const { state, builder, services } = deps;

  return (session): ChatToolHandlers => {
    const { projectId, chatId, conversationId, sessionId } = session;

    /** The task, when it is the chat's project's; any other is refused. */
    const ownTask = (taskId: TaskId): TaskDto => {
      const task = deps.getTask(taskId);
      if (task.projectId !== projectId)
        throw new ConflictError('That task is in another project; this chat works in its own.');
      return task;
    };
    /** The card, when it is the chat's project's; any other is refused. */
    const ownCard = (cardId: InboxItemId): InboxItemDto => {
      const card = getInboxItem(state.db, cardId);
      if (card.projectId !== projectId)
        throw new ConflictError('That card is in another project; this chat works in its own.');
      return card;
    };
    /** The task and its latest run, when it is the chat's project's. */
    const ownRun = (taskId: TaskId) => ({
      task: ownTask(taskId),
      run: latestWorkstreamOf(state.db, taskId),
    });
    /** The batch the task's latest run is in. */
    const ownBatch = (taskId: TaskId): { task: TaskDto; batchId: BatchId } => {
      const { task, run } = ownRun(taskId);
      if (run?.batchId == null) throw new ConflictError(`“${task.title}” is in no batch.`);
      return { task, batchId: run.batchId };
    };
    /** Refuses a goal of another project, as `ownTask` refuses a task. */
    const ownGoal = (args: unknown): void => {
      const { goalId } = ChatToolInputs[ChatToolName.GetGoal].parse(args);
      if (getGoal(state.db, goalId).projectId !== projectId)
        throw new ConflictError('That goal is in another project; this chat works in its own.');
    };
    /**
     * The record a knowledge tool names, as its card quotes it: its words and its id. A record of
     * another project is refused; one that holds everywhere (scope you) has no project and is the chat's too.
     */
    const named = (id: string): string => {
      const decision = DecisionId.safeParse(id);
      const record = decision.success
        ? getDecision(state.db, decision.data)
        : getPrinciple(state.db, PrincipleId.parse(id));
      if (record.projectId !== null && record.projectId !== projectId)
        throw new ConflictError('That record is in another project; this chat works in its own.');
      const text = 'statement' in record ? ruleLine(record) : `${record.question} ${record.choice}`;
      return `“${text}” (${id}).`;
    };
    /** What a change to a record comes to, as its card says it: its new words, its weight and where it then holds. */
    const changeWords = (edit: z.output<typeof ChatToolInputs.supersede_knowledge>): string[] => {
      const decision = DecisionId.safeParse(edit.id);
      if (decision.success) {
        const words = [edit.question, edit.choice].filter((text) => text !== undefined).join(' ');
        return words === '' ? [] : [`It would say: “${words}”`];
      }
      const { statement, tags, kind, scope } = getPrinciple(state.db, PrincipleId.parse(edit.id));
      return [
        ...(edit.statement === undefined || edit.statement === statement
          ? []
          : [`It would say: “${ruleLine({ statement: edit.statement, tags })}”`]),
        ...(edit.kind === undefined || edit.kind === kind ? [] : [KIND_CHANGE[edit.kind]]),
        ...((edit.scope ?? scope) === KnowledgeScope.You ? [EVERY_PROJECT] : []),
      ];
    };
    /** Runs a tool as the chat's agent; `by` is the builder only for what they allowed on a card. */
    const run = (
      name: BuilderToolName,
      args: unknown,
      by: Answerer = Answerer.Agent,
    ): Promise<unknown> => Promise.resolve(builder[name](args, by));

    const toldAnswer = createToldAnswer({ state, judge: deps.judge, log: deps.logger }, chatId);

    /**
     * Asks the builder on a card owned by the conversation; answers whether they allowed it, and the note a Deny
     * carried, which the card says the agent is given. The card
     * waits the project's human wait, inside the call's own timeout of that wait plus 5 minutes
     * (`hooks.ts`), so it is withdrawn before the agent is told the call timed out and a late Allow
     * finds it closed.
     */
    const ask = async (
      title: string,
      body: string,
      about: AskedAbout | null = null,
    ): Promise<Asked> => {
      const live = deps.live.get(conversationId, sessionId);
      if (live === null) return { verdict: 'stopped' };
      const waitMs = getProject(state.db, projectId).humanWaitMinutes * 60_000;
      const { item, answer } = deps.inbox.ask({
        workstreamId: null,
        conversationId,
        projectId,
        sessionId,
        kind: 'permission',
        title,
        body,
        options: ASK_OPTIONS,
        recommendation: null,
        category: QuestionCategory.Access,
        urgency: 'normal',
        detail: about?.detail ?? null,
        signal: live.signal,
      });
      let off: () => void = () => undefined;
      let settle: (why: 'stopped' | 'timed_out' | 'changed') => void = () => undefined;
      // A card withdrawn (a Stop, an archive, the wait passing, the card it is about changing) answers the call:
      // nothing waits on it any more. The first reason given wins.
      const withdrawn = new Promise<'stopped' | 'timed_out' | 'changed'>((resolve) => {
        settle = resolve;
        off = deps.bus.subscribe((event) => {
          if (
            about !== null &&
            event.entityId === about.card.id &&
            !sameCard(getInboxItem(state.db, about.card.id), about.card)
          ) {
            resolve('changed');
            deps.inbox.withdraw(item.id);
          }
          if (event.entityId !== item.id) return;
          if (getInboxItem(state.db, item.id).state === InboxState.Cancelled) resolve('stopped');
        });
      });
      const deadline = deps.clock.setTimeout(() => {
        settle('timed_out');
        deps.inbox.withdraw(item.id);
      }, waitMs);
      try {
        live.observer.onWaitStart(item);
        const answered = await Promise.race([answer, withdrawn]);
        if (typeof answered === 'string') return { verdict: answered };
        if (answered.choice === PermissionChoice.AllowOnce) return { verdict: 'allow' };
        return { verdict: 'deny', note: answered.note };
      } catch (error) {
        if (error instanceof ParkedError) return { verdict: 'stopped' };
        throw error;
      } finally {
        deadline.cancel();
        off();
        live.observer.onWaitEnd(item);
      }
    };

    /** A tool that takes the builder's work away, or answers for them, runs once they allow it. */
    const asked = async (
      title: string,
      body: string,
      kept: string,
      act: () => Promise<unknown>,
      about: AskedAbout | null = null,
    ): Promise<unknown> => {
      const { verdict, note = '' } = await ask(title, body, about);
      if (verdict === 'allow') return act();
      const notes = {
        deny: kept,
        stopped: BUILDER_STOPPED,
        timed_out: BUILDER_NO_ANSWER,
        changed: CARD_CHANGED,
      } as const;
      const said = note.trim() === '' ? '' : ` They said: ${note}`;
      return { done: false, note: `${notes[verdict]}${said}` };
    };

    /**
     * Gives a card the answer that is the builder's alone: when they told this chat to, or once they allow it here.
     * The card is read again before they are asked and at the end, so they are asked about the card as it stands and an
     * answer is never given to one that changed while they were asked.
     */
    const answerForBuilder = async (card: InboxItemDto, answer: InboxAnswer): Promise<unknown> => {
      const done = { done: true, note: `Answered “${answer.choice}”, as the builder said.` };
      const signal = deps.live.get(conversationId, sessionId)?.signal;
      if (signal === undefined) return { done: false, note: BUILDER_STOPPED };
      const told = await toldAnswer.told(card, answer, signal);
      // A Stop ends the turn and may leave the session open, so nothing is given or asked for after one.
      const now = getConversation(state.db, conversationId).state;
      if (signal.aborted || now === null || !IN_TURN_STATES.has(now) || now === STOPPING)
        return { done: false, note: BUILDER_STOPPED };
      if (told === Told.No) return { done: false, note: BUILDER_SAID_NO };
      if (told === Told.Yes) {
        const own = answer.note !== undefined && toldAnswer.wrote(answer.note);
        deps.answerForBuilder(card.id, answer, own ? Answerer.Builder : Answerer.Agent);
        return done;
      }
      const asIs = getInboxItem(state.db, card.id);
      if (!deps.inbox.isBuildersToGive(asIs.id, answer.choice))
        return { done: false, note: CARD_CHANGED };
      const { title, body, detail } = answerAsk(asIs, answer);
      return asked(
        title,
        body,
        BUILDER_KEPT_CARD,
        () => {
          if (!sameCard(getInboxItem(state.db, asIs.id), asIs))
            return Promise.resolve({ done: false, note: CARD_CHANGED });
          // They read the note before they allowed it, so it is theirs.
          deps.answerForBuilder(asIs.id, answer, Answerer.Builder);
          return Promise.resolve(done);
        },
        { card: asIs, detail },
      );
    };

    const handlers: Record<ChatToolName, (input: unknown) => Promise<unknown>> = {
      [ChatToolName.DraftSecondOpinion]: (args) => {
        const opinion = deps.secondOpinions.fillDraft(
          chatId,
          ChatToolInputs.draft_second_opinion.parse(args),
        );
        return Promise.resolve({
          done: true,
          note:
            opinion.state === 'draft'
              ? 'The brief is on the builder’s screen. Nothing is sent until they press Ask.'
              : `The builder already moved this second opinion on (${opinion.state}); nothing changed.`,
        });
      },
      [ChatToolName.ListProjects]: (args) => run(BuilderToolName.ListProjects, args),
      [ChatToolName.ListKinds]: (args) => run(BuilderToolName.ListKinds, args),
      [ChatToolName.ListTasks]: (args) =>
        run(BuilderToolName.ListTasks, inProject(args, projectId)),
      [ChatToolName.ListGoals]: () => run(BuilderToolName.ListGoals, { projectId }),
      [ChatToolName.GetGoal]: (args) => {
        ownGoal(args);
        return run(BuilderToolName.GetGoal, args);
      },
      [ChatToolName.CreateTask]: async (args) => {
        const { id } = FiledTask.parse(
          await run(BuilderToolName.CreateTask, inProject(args, projectId)),
        );
        state.write((ctx) => {
          recordChatTask(ctx, chatId, id);
        });
        const task = deps.getTask(id);
        const result: ChatToolResult = {
          kind: 'task',
          taskId: id,
          title: task.title,
          column: BOARD_WORDS[task.boardStatus],
        };
        return result;
      },
      [ChatToolName.EditTask]: async (args) => {
        const edit = ChatToolInputs.edit_task.parse(args);
        const before = ownTask(edit.taskId);
        await run(BuilderToolName.EditTask, edit);
        const result: ChatToolResult = {
          kind: 'task_edit',
          taskId: before.id,
          title: deps.getTask(before.id).title,
          previous: previousOf(before, edit),
        };
        return result;
      },
      [ChatToolName.RemoveTask]: async (args) => {
        const { taskId } = ChatToolInputs.remove_task.parse(args);
        const { task, run: latest } = ownRun(taskId);
        // Said before any card, in the words of the tools a chat has.
        if (task.status === TaskStatus.Open && latest !== undefined) {
          if (latest.state === WorkstreamState.Failed)
            throw new ConflictError(`“${task.title}” has a failed run: call close_task.`);
          if (!isTerminal(latest.state) && latest.state !== WorkstreamState.Held)
            throw new ConflictError(`“${task.title}” has a run going: call cancel_run first.`);
        }
        if (!chatMadeTask(state.db, chatId, taskId))
          return asked(
            `Remove “${task.title}”?`,
            'The chat asks to remove a task it did not file. Removing it takes it off the Board.',
            BUILDER_KEPT_TASK,
            () => run(BuilderToolName.RemoveTask, { taskId }),
          );
        return run(BuilderToolName.RemoveTask, { taskId });
      },
      [ChatToolName.StartTask]: async (args) => {
        const { taskId, fresh } = ChatToolInputs.start_task.parse(args);
        ownTask(taskId);
        // Before any read, so two quick starts of one task run their checks one after the other.
        await services.settleSizing([taskId]);
        services.startTask(taskId, fresh === undefined ? {} : { fresh }, {
          refusalAnswered: true,
          byAgent: true,
          afterDependencies: true,
        });
        const waits = dependencyWaits(state.db, taskId);
        if (waits.length > 0)
          return { done: true, queued: true, waitingOn: waits.map((wait) => wait.title) };
        const result: ChatToolResult = { kind: 'start', taskId, started: true };
        return result;
      },
      [ChatToolName.CancelRun]: async (args) => {
        const { task, run } = ownRun(ChatToolInputs.cancel_run.parse(args).taskId);
        if (run === undefined || isTerminal(run.state))
          throw new ConflictError(`“${task.title}” has no run to cancel.`);
        await services.cancelWorkstream(run.id);
        return { done: true, note: `Cancelled the run of “${task.title}”.` };
      },
      [ChatToolName.CloseTask]: (args) => {
        const { task, run } = ownRun(ChatToolInputs.close_task.parse(args).taskId);
        if (run !== undefined && !isTerminal(run.state))
          throw new ConflictError(
            `“${task.title}” has a run going: call cancel_run first, then remove_task.`,
          );
        services.closeTask(task.id, {}, Answerer.Agent);
        return Promise.resolve({ done: true, note: `Closed “${task.title}”.` });
      },
      [ChatToolName.HoldTask]: (args) => {
        const task = ownTask(ChatToolInputs.hold_task.parse(args).taskId);
        services.holdTask(task.id, true);
        return Promise.resolve({ done: true, note: `Held “${task.title}”.` });
      },
      [ChatToolName.RetryTask]: (args) => {
        const { taskId, note } = ChatToolInputs.retry_task.parse(args);
        const { task, run } = ownRun(taskId);
        if (run === undefined) throw new ConflictError(`“${task.title}” has no run to retry.`);
        services.retryWorkstream(run.id, note, Answerer.Agent);
        return Promise.resolve({ done: true, note: `Retrying “${task.title}”.` });
      },
      [ChatToolName.ShipBatch]: (args) => {
        const { task, batchId } = ownBatch(ChatToolInputs.ship_batch.parse(args).taskId);
        services.shipBatch(batchId, Answerer.Agent);
        return Promise.resolve({ done: true, note: `Shipping the batch of “${task.title}”.` });
      },
      [ChatToolName.AbandonBatch]: (args) => {
        const { task, batchId } = ownBatch(ChatToolInputs.abandon_batch.parse(args).taskId);
        services.abandonBatch(batchId, Answerer.Agent);
        return Promise.resolve({ done: true, note: `Abandoned the batch of “${task.title}”.` });
      },
      [ChatToolName.AnswerCard]: (args) => {
        const { cardId, ...answer } = ChatToolInputs.answer_card.parse(args);
        const card = ownCard(cardId);
        if (deps.inbox.isBuildersToGive(cardId, answer.choice))
          return answerForBuilder(card, answer);
        services.answerInbox(cardId, answer, Answerer.Agent);
        return Promise.resolve({ done: true, note: `Answered “${answer.choice}”.` });
      },
      [ChatToolName.MoveTask]: (args) => {
        ownTask(ChatToolInputs.move_task.parse(args).taskId);
        return run(BuilderToolName.MoveTask, args);
      },
      [ChatToolName.RunNext]: (args) => {
        ownTask(ChatToolInputs.run_next.parse(args).taskId);
        return run(BuilderToolName.RunNext, args);
      },
      [ChatToolName.ListInbox]: (args) => run(BuilderToolName.ListInbox, args),
      [ChatToolName.StartShape]: (args) =>
        run(BuilderToolName.StartShape, inProject(args, projectId)),
      [ChatToolName.ImportPlan]: (args) =>
        run(BuilderToolName.ImportPlan, inProject(args, projectId)),
      [ChatToolName.SearchKnowledge]: (args) =>
        run(BuilderToolName.SearchKnowledge, inProject(args, projectId)),
      [ChatToolName.SaveDecision]: (args) =>
        run(BuilderToolName.SaveDecision, inProject(args, projectId)),
      // A rule for every project also reaches the builder's own sessions, which no sandbox of 10db's holds, so a chat
      // that read a hostile page can't write one alone.
      [ChatToolName.SavePrinciple]: async (args) => {
        const { scope, statement, tags } = ChatToolInputs.save_principle.parse(args);
        const save = (by?: Answerer) =>
          run(BuilderToolName.SavePrinciple, inProject(args, projectId), by);
        if (scope !== KnowledgeScope.You) return save();
        return asked(
          'Make this a rule for every project?',
          `“${ruleLine({ statement, tags: tags ?? NO_TAGS })}” ${EVERY_PROJECT}`,
          BUILDER_KEPT_TO_PROJECT,
          () => save(Answerer.Builder),
        );
      },
      [ChatToolName.SupersedeKnowledge]: async (args) => {
        const edit = ChatToolInputs.supersede_knowledge.parse(args);
        return asked(
          'Change a recorded decision or principle?',
          [
            named(edit.id),
            'The chat asks to supersede this record. The old one stays in history.',
            ...changeWords(edit),
          ].join(' '),
          BUILDER_KEPT_RECORD,
          () => run(BuilderToolName.SupersedeKnowledge, args, Answerer.Builder),
        );
      },
      [ChatToolName.RetireKnowledge]: async (args) =>
        asked(
          'Retire a principle?',
          `${named(ChatToolInputs.retire_knowledge.parse(args).id)} The chat asks to retire this principle, which then stops applying anywhere.`,
          BUILDER_KEPT_RECORD,
          () => run(BuilderToolName.RetireKnowledge, args, Answerer.Builder),
        ),
      [ChatToolName.WithdrawKnowledge]: async (args) =>
        asked(
          'Withdraw a recorded decision or principle?',
          `${named(ChatToolInputs.withdraw_knowledge.parse(args).id)} The chat asks to withdraw this record as a mistake.`,
          BUILDER_KEPT_RECORD,
          () => run(BuilderToolName.WithdrawKnowledge, args, Answerer.Builder),
        ),
      [ChatToolName.ListProposals]: (args) =>
        run(BuilderToolName.ListProposals, inProject(args, projectId)),
      [ChatToolName.GetTask]: (args) =>
        Promise.resolve(
          taskForChat(state.db, ownTask(ChatToolInputs[ChatToolName.GetTask].parse(args).taskId)),
        ),
      [ChatToolName.GetInboxCard]: (args) =>
        Promise.resolve(
          cardForChat(
            state.db,
            ownCard(ChatToolInputs[ChatToolName.GetInboxCard].parse(args).cardId),
          ),
        ),
      [ChatToolName.OfferTaskActions]: (args) => {
        const { taskId, actions } = ChatToolInputs[ChatToolName.OfferTaskActions].parse(args);
        const result: ChatToolResult = {
          kind: 'task_offer',
          taskId: ownTask(taskId).id,
          actions,
        };
        return Promise.resolve(result);
      },
      [ChatToolName.SuggestCriteria]: (args) => {
        const { taskId, criteria } = ChatToolInputs[ChatToolName.SuggestCriteria].parse(args);
        const result: ChatToolResult = {
          kind: 'task_criteria',
          taskId: ownTask(taskId).id,
          criteria,
        };
        return Promise.resolve(result);
      },
      [ChatToolName.GetRadarFinding]: (args) => {
        const { findingId } = ChatToolInputs[ChatToolName.GetRadarFinding].parse(args);
        const finding = requireResearchFinding(state.db, findingId);
        const run = requireResearchRun(state.db, finding.runId);
        if (!run.projectIds.includes(projectId))
          throw new ConflictError(
            'That finding is from a report on other projects; this chat works in its own.',
          );
        return Promise.resolve({
          finding: untrustedFindingBlock(toResearchFindingDto(finding), run.input),
        });
      },
      [ChatToolName.GetRadarReport]: (args) => {
        const { runId } = ChatToolInputs[ChatToolName.GetRadarReport].parse(args);
        const run = requireResearchRun(state.db, runId);
        if (!run.projectIds.includes(projectId))
          throw new ConflictError('That report is on other projects; this chat works in its own.');
        return Promise.resolve({
          report: untrustedReportBlock(
            run,
            listResearchFindings(state.db, runId).map(toResearchFindingDto),
          ),
        });
      },
      [ChatToolName.GetTopicDraft]: (args) =>
        Promise.resolve(createTopicDraftTools(state, chatId)[ChatToolName.GetTopicDraft](args)),
      [ChatToolName.UpdateTopicDraft]: (args) =>
        Promise.resolve(createTopicDraftTools(state, chatId)[ChatToolName.UpdateTopicDraft](args)),
      ...chatGitTools(deps.gitTools, session),
      [ChatToolName.NoteFriction]: (args) => {
        const { note } = ChatToolInputs[ChatToolName.NoteFriction].parse(args);
        return Promise.resolve({
          message: noteFriction({ state, logger: deps.logger }, projectId, note),
        });
      },
      [ChatToolName.SetTitle]: (args) => {
        const title = cutTitle(ChatToolInputs.set_title.parse(args).title);
        const previousTitle = chatView(state.db, chatId).title;
        const renamed = state.write((ctx) =>
          setChatTitle(ctx, chatId, title, ChatTitleSource.Agent),
        );
        if (!renamed)
          return Promise.resolve({
            renamed: false,
            title: previousTitle,
            note: 'The builder named this session, so the name stays.',
          });
        const result: ChatToolResult = { kind: 'title', title, previousTitle };
        return Promise.resolve(result);
      },
    };
    return handlers;
  };
}
