import {
  ConflictError,
  ConversationState,
  ShapeFindingState,
  Effort,
  harnessesOf,
  InvalidError,
  mintId,
  projectHarness,
  SecondOpinionInclude,
  SecondOpinionLens,
  SecondOpinionState,
  type AccountId,
  type ChatId,
  type DraftSecondOpinionInput,
  type SecondOpinionBody,
  type SecondOpinionId,
  type SecondOpinionPatch,
} from '@10db/contracts';
import {
  findAccountRow,
  getChat,
  getConversation,
  getProject,
  getShapeFinding,
  settleShapeFinding,
  listAccounts,
  listAccountModels,
  listAttachmentsOfKinds,
  planOfChat,
  type ChatRow,
} from '@10db/db';
import type { ChatService } from '../chat';
import { CHAT_ARCHIVED, SEALED_NO_MESSAGES } from '../chat';
import type { StateStore } from '../events';
import type { SecondOpinionRuns } from './runs';
import {
  builderTypedAfter,
  chatOfOpinion,
  draftOf,
  insertOpinion,
  newestOpinionSeq,
  opinionsOf,
  readOpinion,
  saveOpinion,
} from './store';

// Sessions spec "M3: Second Opinion": a second opinion is asked of another model on an account the builder picks.
// The agent only drafts the brief; nothing is sent until the builder asks. This is the opinion's state machine
// over its item in the chat's transcript; the reviewer session is `SecondOpinionRuns`.

/** What the agent is asked when the builder opens the dialog. */
const FILL_REQUEST =
  "The builder wants a second opinion. Call draft_second_opinion with a brief another model can act on without this conversation: the goal, what's decided, what's open, what you're worried about, and the ask. Keep it under 300 words.";
const FILL_SHOWN = 'Drafting a brief for a second opinion';

export interface SecondOpinions {
  /** The route: the chat's Draft, made with defaults and an empty brief when none, and a turn that asks the agent to fill it. */
  openDraft(chatId: ChatId): SecondOpinionBody;
  /** The agent's tool: creates the Draft when none, else fills it while the builder has not edited the brief. */
  fillDraft(chatId: ChatId, input: DraftSecondOpinionInput): SecondOpinionBody;
  /** Draft only; a brief patch sets `briefEdited`. */
  edit(id: SecondOpinionId, patch: SecondOpinionPatch): SecondOpinionBody;
  ask(id: SecondOpinionId): SecondOpinionBody;
  cancel(id: SecondOpinionId): Promise<SecondOpinionBody>;
  again(id: SecondOpinionId, question: string | null): SecondOpinionBody;
  get(id: SecondOpinionId): SecondOpinionBody;
}

export interface SecondOpinionsDeps {
  readonly state: StateStore;
  readonly chat: Pick<ChatService, 'carryOn' | 'models'>;
  readonly runs: Pick<SecondOpinionRuns, 'start' | 'stop'>;
  readonly now: () => Date;
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

export function createSecondOpinions(deps: SecondOpinionsDeps): SecondOpinions {
  const { state } = deps;

  /** A chat that is archived, or sealed into a task, asks nothing more. */
  const refuseClosed = (chat: ChatRow): void => {
    if (chat.archivedAt !== null) throw new ConflictError(CHAT_ARCHIVED);
    if (getConversation(state.db, chat.conversationId).state === ConversationState.Sealed)
      throw new ConflictError(SEALED_NO_MESSAGES);
  };

  /**
   * The account a new Draft goes to: the first one that runs an agent of another provider than the chat's own,
   * for a view that is independent of it; else the chat's own.
   */
  const defaultAccount = (chat: ChatRow): AccountId => {
    const project = getProject(state.db, chat.projectId);
    const own = getConversation(state.db, chat.conversationId).accountId;
    const ownRow = findAccountRow(state.db, own);
    const ownHarness = ownRow === undefined ? null : projectHarness(project, ownRow);
    const other = listAccounts(state.db).find((account) => {
      const harness = projectHarness(project, account);
      return harness !== null && harness !== ownHarness;
    });
    return other?.id ?? own;
  };

  const modelDefault = (chat: ChatRow, accountId: AccountId): string | null =>
    deps.chat.models(chat.projectId, accountId).default;

  /** High where the model offers it; otherwise null, which runs the model's own default. */
  const effortDefault = (accountId: AccountId, model: string | null): Effort | null =>
    listAccountModels(state.db, accountId)
      .find((m) => m.model === model)
      ?.efforts.includes(Effort.High) === true
      ? Effort.High
      : null;

  /** What a new Draft ticks; the agent may keep these and drop some, never add to them. */
  const defaultInclude = (chat: ChatRow): SecondOpinionInclude[] => {
    const plan = planOfChat(state.db, chat.id);
    const mockups =
      plan !== null &&
      listAttachmentsOfKinds(state.db, ['mockup']).some(
        (attachment) => attachment.shapeId === plan,
      );
    return [
      ...(plan === null ? [] : [SecondOpinionInclude.Plan]),
      ...(mockups ? [SecondOpinionInclude.Mockups] : []),
      SecondOpinionInclude.Repository,
      ...(chat.worktreePath === null ? [] : [SecondOpinionInclude.Diff]),
    ];
  };
  const fromAgent = (
    asked: readonly SecondOpinionInclude[],
    allowed: readonly SecondOpinionInclude[],
  ): SecondOpinionInclude[] => unique(asked.filter((item) => allowed.includes(item)));

  const newDraft = (chat: ChatRow, input: DraftSecondOpinionInput | null): SecondOpinionBody => {
    const accountId = defaultAccount(chat);
    const model = modelDefault(chat, accountId);
    const defaults = defaultInclude(chat);
    const include = input === null ? defaults : fromAgent(input.include, defaults);
    return {
      id: mintId('SecondOpinion'),
      state: SecondOpinionState.Draft,
      lens: input?.lens ?? SecondOpinionLens.Review,
      question: input?.question ?? null,
      brief: input?.brief ?? '',
      briefEdited: false,
      builderEdited: false,
      include,
      accountId,
      model,
      effort: effortDefault(accountId, model),
      weigh: true,
      verdict: null,
      findings: [],
      reply: null,
      error: null,
      omitted: [],
      landed: [],
      startedAt: null,
      finishedAt: null,
      usage: null,
    };
  };

  /** What Ask and Ask Again need to be true before anything is sent; each refusal says what to fix. */
  const refuseUnready = (body: SecondOpinionBody, chat: ChatRow): void => {
    refuseClosed(chat);
    if (body.brief.trim() === '') throw new InvalidError('Write the brief first: it is empty.');
    if (body.lens === SecondOpinionLens.Question && (body.question ?? '').trim() === '')
      throw new InvalidError('Write the question to ask first.');
    if (body.accountId === null) throw new InvalidError('Pick an account to ask.');
    const account = findAccountRow(state.db, body.accountId);
    if (account === undefined || account.archived)
      throw new InvalidError('That account no longer exists. Pick another.');
    if (harnessesOf(account.kind).length === 0)
      throw new InvalidError(`${account.label} runs no agent yet. Pick another account.`);
    const offered = deps.chat.models(chat.projectId, account.id).offered;
    if (body.model === null || !offered.some((m) => m.model === body.model))
      throw new InvalidError(`${account.label} doesn't offer that model. Pick another.`);
  };

  const requireState = (body: SecondOpinionBody, ...allowed: SecondOpinionState[]): void => {
    if (!allowed.includes(body.state))
      throw new ConflictError(`This second opinion is ${body.state}.`);
  };

  /** Starts the run for an opinion that is Running; a start that throws leaves it Failed, saying why. */
  const startRun = (
    running: SecondOpinionBody,
    chat: ChatRow,
    followUp: string | null = null,
  ): SecondOpinionBody => {
    try {
      deps.runs.start(running, chat, followUp);
      return running;
    } catch (error) {
      const failed: SecondOpinionBody = {
        ...running,
        state: SecondOpinionState.Failed,
        error: error instanceof Error ? error.message : String(error),
        finishedAt: deps.now().toISOString(),
      };
      state.write((ctx) => {
        saveOpinion(ctx, failed);
      });
      return failed;
    }
  };

  return {
    openDraft(chatId) {
      const chat = getChat(state.db, chatId);
      refuseClosed(chat);
      const existing = draftOf(state.db, chat.conversationId);
      if (existing !== null) return existing;
      const draft = newDraft(chat, null);
      state.write((ctx) => {
        insertOpinion(ctx, chat.conversationId, draft);
      });
      deps.chat.carryOn(chat.id, FILL_REQUEST, FILL_SHOWN);
      return draft;
    },

    fillDraft(chatId, input) {
      const chat = getChat(state.db, chatId);
      refuseClosed(chat);
      const draft = draftOf(state.db, chat.conversationId);
      if (draft !== null) {
        if (draft.briefEdited) return draft;
        // Once the builder has changed anything, the agent may write the brief and nothing else.
        const filled: SecondOpinionBody = draft.builderEdited
          ? { ...draft, brief: input.brief }
          : {
              ...draft,
              lens: input.lens,
              question: input.question,
              brief: input.brief,
              include: fromAgent(input.include, defaultInclude(chat)),
            };
        state.write((ctx) => {
          saveOpinion(ctx, filled);
        });
        return filled;
      }
      // The agent's late call after the builder asked or cancelled makes no second Draft: a new one needs the
      // builder to have said something since the newest opinion.
      const latest = opinionsOf(state.db, chat.conversationId).at(-1);
      const seq = newestOpinionSeq(state.db, chat.conversationId);
      if (
        latest !== undefined &&
        seq !== null &&
        !builderTypedAfter(state.db, chat.conversationId, seq)
      )
        return latest;
      const created = newDraft(chat, input);
      state.write((ctx) => {
        insertOpinion(ctx, chat.conversationId, created);
      });
      return created;
    },

    edit(id, patch) {
      const { body, conversationId } = readOpinion(state.db, id);
      requireState(body, SecondOpinionState.Draft);
      const chat = chatOfOpinion(state.db, conversationId);
      let next: SecondOpinionBody = { ...body, builderEdited: true };
      if (patch.lens !== undefined) next.lens = patch.lens;
      if (patch.question !== undefined) next.question = patch.question;
      if (patch.brief !== undefined) {
        next.brief = patch.brief;
        next.briefEdited = true;
      }
      if (patch.include !== undefined) next.include = unique(patch.include);
      if (patch.weigh !== undefined) next.weigh = patch.weigh;
      if (patch.accountId !== undefined) {
        if (patch.accountId !== null && findAccountRow(state.db, patch.accountId) === undefined)
          throw new InvalidError('That account no longer exists. Pick another.');
        // Another account has other models: its default model and effort take the old ones' place, unless
        // the patch names a model of its own.
        const moved = patch.accountId !== body.accountId;
        const model =
          patch.accountId === null
            ? null
            : (patch.model ?? (moved ? modelDefault(chat, patch.accountId) : next.model));
        next = {
          ...next,
          accountId: patch.accountId,
          model,
          effort:
            patch.effort ??
            (moved && patch.accountId !== null
              ? effortDefault(patch.accountId, model)
              : next.effort),
        };
      } else {
        if (patch.model !== undefined) next.model = patch.model;
        if (patch.effort !== undefined) next.effort = patch.effort;
      }
      state.write((ctx) => {
        saveOpinion(ctx, next);
      });
      return next;
    },

    ask(id) {
      const { body, conversationId } = readOpinion(state.db, id);
      requireState(body, SecondOpinionState.Draft);
      const chat = chatOfOpinion(state.db, conversationId);
      refuseUnready(body, chat);
      const running: SecondOpinionBody = {
        ...body,
        state: SecondOpinionState.Running,
        error: null,
        startedAt: deps.now().toISOString(),
        finishedAt: null,
      };
      state.write((ctx) => {
        saveOpinion(ctx, running);
      });
      return startRun(running, chat);
    },

    async cancel(id) {
      const { body } = readOpinion(state.db, id);
      requireState(body, SecondOpinionState.Draft, SecondOpinionState.Running);
      const cancelled: SecondOpinionBody = {
        ...body,
        state: SecondOpinionState.Cancelled,
        finishedAt: body.state === SecondOpinionState.Running ? deps.now().toISOString() : null,
      };
      // Settled first, so whatever the stopped session still reports reaches an opinion that is over.
      state.write((ctx) => {
        saveOpinion(ctx, cancelled);
      });
      if (body.state === SecondOpinionState.Running) await deps.runs.stop(id);
      return cancelled;
    },

    again(id, question) {
      const { body, conversationId } = readOpinion(state.db, id);
      requireState(body, SecondOpinionState.Done, SecondOpinionState.Failed);
      const chat = chatOfOpinion(state.db, conversationId);
      const asked: SecondOpinionBody = {
        ...body,
        question: question ?? body.question,
      };
      refuseUnready(asked, chat);
      // The rows and the card agree whatever the new run does: what the last answer stored on rows is withdrawn now.
      const earlier = body.landed;
      const running: SecondOpinionBody = {
        ...asked,
        state: SecondOpinionState.Running,
        verdict: null,
        findings: [],
        reply: null,
        error: null,
        landed: [],
        startedAt: deps.now().toISOString(),
        finishedAt: null,
        usage: null,
      };
      state.write((ctx) => {
        for (const stored of earlier)
          if (getShapeFinding(ctx.tx, stored.findingId).state === ShapeFindingState.Open)
            settleShapeFinding(
              ctx,
              stored.findingId,
              ShapeFindingState.Dismissed,
              'Replaced by Ask Again',
            );
        saveOpinion(ctx, running);
      });
      return startRun(running, chat, question);
    },

    get: (id) => readOpinion(state.db, id).body,
  };
}
