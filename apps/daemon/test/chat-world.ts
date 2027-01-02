import {
  AccountKind,
  Answerer,
  JudgeKind,
  Provider,
  signInHarnessOf,
  type SupportedAccountKind,
  type ChatDto,
  type ChatId,
  type DaemonEvent,
  type Effort,
  type ProjectDto,
  type ProjectInput,
} from '@10db/contracts';
import { join } from 'node:path';
import { createTestStore, seedProject, setChatWork, type Store } from '@10db/db';
import { ManualClock } from '../src/clock';
import {
  chatHooks,
  createChatLiveSessions,
  isBuildersAnswer,
  createChatService,
  applyChatWorkAnswer,
  createChatWorkService,
  type ChatLiveSessions,
  type ChatMoveDeps,
  type ChatWorkService,
  type ChatWorkStateReader,
  type ChatHooksDeps,
  type ChatService,
} from '../src/chat';
import { createFolderHold, type FolderHold } from '../src/folder-hold';
import { createExploreEngine, pictureLimitsFor, type ExploreEngine } from '../src/conversation';
import {
  createEventBus,
  createLiveFrames,
  createStateStore,
  type EventBus,
  type StateStore,
} from '../src/events';
import { createInboxService, type InboxService } from '../src/inbox';
import type { Judge } from '../src/judge';
import { silentLogger } from '../src/log';
import { mintSessionToken } from '../src/mcp';
import { fileAccessJudge } from '../src/sandbox';
import { FakeAdapter } from '../src/sessions';
import type { ShapeLaunch } from '../src/shape';
import { shapeAgentModels } from '../src/shape';
import { tempDir } from './fixtures';

// A project's chats on a real store, the explore engine and the fake adapter: the chat service and
// its hooks as the daemon wires them, with a launch that needs no account on disk.

/** A world made with no git for the move: choosing a new branch there fails like a worktree that can't be made. */
const NO_MOVE: ChatMoveDeps = {
  signal: new AbortController().signal,
  pick: () => Promise.reject(new Error('This world has no git for a move.')),
  pathFor: () => Promise.reject(new Error('This world has no git for a move.')),
  cut: () => Promise.reject(new Error('This world has no git for a move.')),
  behind: () => Promise.resolve(0),
};

/** A world made with no git or GitHub for the title row's facts. */
const NO_FACTS: ChatWorkStateReader = {
  read: () => Promise.reject(new Error('This world reads no git state.')),
  forgetPullRequest: () => undefined,
};

export interface ChatWorld {
  readonly store: Store;
  readonly state: StateStore;
  readonly engine: ExploreEngine;
  readonly adapter: FakeAdapter;
  readonly clock: ManualClock;
  readonly chat: ChatService;
  readonly work: ChatWorkService;
  readonly folderHold: FolderHold;
  readonly inbox: InboxService;
  readonly bus: EventBus;
  /** The sessions open now, as the chat's tools find them. */
  readonly live: ChatLiveSessions;
  /** What `opts.judge` made. */
  readonly judge: Judge | undefined;
  readonly project: ProjectDto;
  readonly dataDir: string;
  readonly events: DaemonEvent[];
  /** Moves the project to an account of this kind: the next launch and the next `models` see it. */
  launchOn(kind: SupportedAccountKind): void;
  /** Puts a chat where it works in the builder's checkout, as a choice of Here does. */
  here(chatId: ChatDto['id']): void;
  /** Holds the next turn until `release`; the turns after it answer "Done.". */
  holdNextTurn(): { readonly started: Promise<void>; readonly release: () => void };
  /** A chat in its tab at `tabPosition`. */
  open(tabPosition?: number): ChatDto;
  close(): Promise<void>;
}

export function chatWorld(
  opts: {
    readonly prepare?: ChatHooksDeps['prepare'];
    /** 10db's judge, which then judges every session's calls; a world with none leaves them to auto mode. */
    readonly judge?: (world: { readonly state: StateStore; readonly clock: ManualClock }) => Judge;
    /** The branch checked out in a folder; a world with none has no folder on a branch. */
    readonly branchIn?: ChatHooksDeps['currentBranch'];
    /** A pull request's checks as GitHub lists them; a world with none can't read them. */
    readonly checksIn?: ChatHooksDeps['pullRequestChecks'];
    /** The judge answers what the builder asked for while Claude's auto mode judges the session's calls. */
    readonly judgeKind?: JudgeKind;
    /** A daemon restart: a new engine, hold and service over the earlier world's store and folders. */
    readonly over?: ChatWorld;
    /** The project's checkout the session works in: a real repository, where a test reads what landed. */
    readonly checkout?: string;
    /** The folder the project names for its notes; a world with none has none. */
    readonly notesFolder?: ChatHooksDeps['notesFolder'];
    /** The project's own fields, such as the real `repoPath` a git-reading test needs. */
    readonly project?: Partial<ProjectInput>;
    /** What cuts a chosen branch's worktree; a world with none fails the move. */
    readonly move?: ChatMoveDeps;
    /** What the title row's facts read of git and GitHub; a world with none refuses them. */
    readonly facts?: (world: {
      readonly state: StateStore;
      readonly folderHold: FolderHold;
      readonly clock: ManualClock;
    }) => ChatWorkStateReader;
  } = {},
): ChatWorld {
  const { store, close } =
    opts.over === undefined
      ? createTestStore()
      : { store: opts.over.store, close: () => undefined };
  const project = opts.over?.project ?? seedProject(store, { name: 'alpha', ...opts.project });
  const bus = createEventBus();
  const events: DaemonEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const state = createStateStore(store, bus);
  const folderHold = createFolderHold({ state, bus });
  const firstStartAfterMove = new Set<ChatId>();
  const adapter = new FakeAdapter({});
  const clock = new ManualClock();
  const dir =
    opts.over === undefined
      ? tempDir('chat')
      : { path: opts.over.dataDir, cleanup: () => undefined };
  const live = createChatLiveSessions();
  const judge = opts.judge?.({ state, clock });
  let workRef: ChatWorkService | null = null;
  const inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    refuseAgentTurn: (conversationId) => {
      engine.refuseAgent(conversationId, Answerer.Agent);
    },
    onFlagAnswerInWrite: (ctx, item, answer) =>
      workRef === null ? undefined : applyChatWorkAnswer(workRef, silentLogger, ctx, item, answer),
  });
  const launched: { kind: SupportedAccountKind; harness: Provider } = {
    kind: AccountKind.ClaudeSubscription,
    harness: Provider.Claude,
  };
  const engine = createExploreEngine({
    state,
    adapter,
    clock,
    log: silentLogger,
    dataDir: dir.path,
    frames: createLiveFrames(),
    bus,
    mintToken: mintSessionToken,
    accountBlocked: () => null,
    defaultPauseMs: 30 * 60_000,
    withdrawCard: (id) => {
      inbox.withdraw(id);
    },
  });
  const launch = (model: string | null, effort: Effort | null): ShapeLaunch => ({
    cwd: opts.checkout ?? '/repo',
    model: model ?? 'claude-opus-5-5',
    modelId: model ?? 'claude-opus-5-5',
    effort: effort ?? 'high',
    agentModels: shapeAgentModels(launched.kind, launched.harness),
    env: {},
    account: {
      accountId: project.accountId,
      label: 'Claude plan',
      kind: launched.kind,
      harness: launched.harness,
      identity: null,
    },
    access: {
      checkout: opts.checkout ?? '/repo',
      home: '/home',
      protectedReads: [],
      sandboxRoots: ['/tmp/10db'],
      // A real checkout is judged on its real paths, as a session's file access is.
      ...(opts.checkout === undefined
        ? {}
        : {
            commands: {
              protectedPaths: [],
              fileAccess: fileAccessJudge({
                checkout: opts.checkout,
                home: '/home',
                protectedReads: [],
                readList: [],
                systemDocRoots: [],
                configDir: join(dir.path, 'no-claude-config'),
                providerSessionId: null,
                sandboxTemp: { roots: ['/tmp/10db'], own: '/tmp/10db/own' },
              }),
            },
          }),
    },
  });
  // The chat service is made after the hooks, so the work service reaches it through this.
  let chatService: ChatService | null = null;
  const work = createChatWorkService({
    state,
    engine,
    folderHold,
    firstStartAfterMove,
    move: opts.move ?? NO_MOVE,
    facts: opts.facts === undefined ? NO_FACTS : opts.facts({ state, folderHold, clock }),
    carryOn: (chatId, text, shown, by) => {
      chatService?.carryOn(chatId, text, shown, by);
    },
    log: silentLogger,
    now: () => clock.now(),
  });
  workRef = work;
  engine.register(
    'chat',
    chatHooks({
      live,
      state,
      folderHold,
      checkoutState: () => Promise.resolve('unchanged'),
      currentBranch: (folder) => (opts.branchIn ?? (() => Promise.resolve(null)))(folder),
      pullRequestChecks: (folder, number, signal) =>
        (opts.checksIn ?? (() => Promise.resolve(null)))(folder, number, signal),
      firstStartAfterMove,
      log: silentLogger,
      dataDir: dir.path,
      now: () => clock.now(),
      mcp: { url: 'http://127.0.0.1:4317/mcp' },
      launch: (_projectId, model, effort) => launch(model, effort),
      ...(opts.prepare === undefined ? {} : { prepare: opts.prepare }),
      ...(opts.notesFolder === undefined ? {} : { notesFolder: opts.notesFolder }),
      limitsFor: pictureLimitsFor,
      judgeOf: () =>
        opts.judgeKind ?? (opts.judge === undefined ? JudgeKind.Native : JudgeKind.Tendb),
      ...(judge === undefined ? {} : { judge }),
      buildersAnswer: (input) => isBuildersAnswer(inbox, input),
      webSearchOf: (account, model) => adapter.capabilities(account, model).webSearch,
      subagentsOf: (account, model) => adapter.capabilities(account, model).subagents,
      clock,
      backgroundTasks: (conversationId) => engine.backgroundTasks(conversationId),
      composeServices: () => Promise.resolve(null),
      readCommitted: () => null,
      firstChange: (chatId, call) => {
        work.firstChange(chatId, call);
      },
    }),
  );
  const chat = createChatService({
    fullAccessNotes: () => [],
    state,
    engine,
    folderHold,
    dataDir: dir.path,
    shapesDir: join(dir.path, 'shapes'),
    log: silentLogger,
    modelsOf: () => ({
      default: 'claude-opus-5-5',
      offered: [
        { model: 'claude-opus-5-5', tier: null },
        { model: 'claude-sonnet-5-5', tier: null },
      ],
    }),
    reopenBranch: (chatId) => work.reopen(chatId),
  });
  chatService = chat;
  return {
    store,
    state,
    engine,
    adapter,
    clock,
    chat,
    work,
    folderHold,
    inbox,
    bus,
    live,
    judge,
    project,
    dataDir: dir.path,
    events,
    launchOn(kind) {
      launched.kind = kind;
      launched.harness = signInHarnessOf(kind);
    },
    here(chatId) {
      store.write((ctx) => setChatWork(ctx, chatId, null, { place: 'here' }));
    },
    holdNextTurn() {
      let release: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        adapter.shapeBehaviour = async () => {
          resolve();
          await new Promise<void>((r) => {
            release = r;
          });
          adapter.shapeBehaviour = () => Promise.resolve({ text: 'Done.' });
          return { text: 'Understood.' };
        };
      });
      return {
        started,
        release: () => {
          release();
        },
      };
    },
    open: (tabPosition = 0) => chat.create({ projectId: project.id, model: null, tabPosition }),
    async close() {
      await engine.close();
      dir.cleanup();
      close();
    },
  };
}
