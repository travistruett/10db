import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  mintId,
  PASS_SIGN_OFF_CHOICE,
  type ChatId,
  type PassId,
  WorkstreamState,
  type PassTurnDto,
  type ProjectInput,
  type TaskDto,
  type WorkstreamId,
  type PassOpenedDto,
} from '@10db/contracts';
import {
  createStore,
  endPassTurn,
  getBatch,
  getTask,
  getWorkstreamRow,
  insertChat,
  insertConversation,
  insertInboxItem,
  insertPassTurn,
  listPassTasks,
  openDatabase,
  openHolds,
  openPassTurn,
  transitionWorkstream,
} from '@10db/db';
import {
  createDeliveryJobs,
  createPassCopyRuns,
  type PassCopyRuns,
  type PutBackKeptWork,
} from '../src/delivery';
import { createEventBus, createStateStore } from '../src/events';
import { createGit } from '../src/git';
import { createInboxService } from '../src/inbox';
import { silentLogger } from '../src/log';
import {
  grantSharedHold,
  keepHold,
  keepTurnWork,
  type PassWorkDeps,
  type SignOffDeps,
} from '../src/pass';
import { createDeliveryHarness, type DeliveryHarness } from './delivery-harness';
import { copyFolderOf, openPassInCopy as openPass, QUIET_COPY_DEPS } from './open-pass-in-copy';
import { SetupPhase, timedSetup } from './setup-timing';
import { writeIn } from './fixtures';

// A Workbench pass in its own copy of a real repository, with a real database: two pages, Settings and
// People, a shared `src` area and a `deps` hazard, for the tests of a pass's work in its copy.

export const PASS_PROJECT: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'people', globs: ['src/people/**'], role: 'page', route: '/people' },
    { name: 'src', globs: ['src/**'], role: 'shared' },
  ],
  hazards: [{ name: 'deps', globs: ['pnpm-lock.yaml'], commands: ['pnpm install'] }],
};

/** The files a pass of one finds on `main`. */
const WHOLE_PROJECT_FILES = {
  'src/settings/page.tsx': 'settings\n',
  'src/people/page.tsx': 'people\n',
  'src/shared.ts': 'shared\n',
  'pnpm-lock.yaml': 'lock: 1\n',
} as const;

/** The same, with a second Settings file for a turn to delete. */
const PAGE_FILES = { ...WHOLE_PROJECT_FILES, 'src/settings/old.tsx': 'old\n' } as const;

/** Puts `files` on `main` and on origin as one commit: no test reads how they got there. */
function publish(h: DeliveryHarness, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    const file = join(h.repo, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  h.git$('add', ...Object.keys(files));
  h.git$('commit', '-q', '-m', 'Add the pages');
  h.git$('push', '-q', 'origin', 'main');
}

/** A put-back for tasks with no kept work. */
export const nothingKept: PutBackKeptWork = () => Promise.resolve({ applied: [], left: [] });

/** What a world's work in the folder needs, a sign-off's included. */
export type WorldDeps = PassWorkDeps &
  Pick<SignOffDeps, 'describePage'> & { readonly committed: (passId: PassId) => void };

/** A sign-off with no model to ask, as one whose account can't take a question. */
const undescribed: SignOffDeps['describePage'] = () => Promise.resolve(null);

export interface PassWorld {
  readonly h: DeliveryHarness;
  readonly opened: PassOpenedDto;
  readonly branch: string;
  /** The folder of the pass's copy, where its pages' files are. */
  readonly copy: string;
  /** The runs of the pass's copy, as start-up and a discard use them. */
  readonly copies: PassCopyRuns;
  /** Names `settings`, the shared `src` and the `deps` hazard. */
  readonly settings: TaskDto;
  readonly people: TaskDto;
  /** The pass's work in the folder, and a sign-off's `committed`, which records the pass it names. */
  readonly deps: WorldDeps;
  /** Each pass a sign-off asked to push, in order. */
  readonly committed: readonly PassId[];
  /** Writes `content` at `path` in the pass's copy. */
  write(path: string, content: string): void;
  /**
   * Runs code that only arranges a test as one git operation, so the daemon's git reads each checkout's
   * pin once rather than before every call. The behaviour under test never runs inside it.
   */
  arrange<T>(run: () => Promise<T>): Promise<T>;
  /** Runs git in the pass's copy. */
  git$(...args: string[]): string;
  /** Commits a file on the pass's branch in the copy, as the builder's own hand commit does; the commit. */
  commit(path: string, content?: string): string;
  runOf(task: TaskDto): WorkstreamId;
  /** Starts the task's next turn, as a message going into its session does, or answers the open one. */
  startTurn(task: TaskDto): PassTurnDto;
  /** Ends the turn as Ready. */
  endTurn(turn: PassTurnDto): void;
  /** `task` takes a turn in which `edit` writes; holding `src` when `shared`, kept at the turn's end. */
  turn(task: TaskDto, edit: () => void, shared?: boolean): Promise<void>;
  /** The subjects of the commits the pass's branch has since its start, oldest first. */
  landed(): string[];
  /** The page's run waits on the builder with an open `check` item, as a Ready page does. */
  ready(task: TaskDto): void;
  /**
   * What a daemon started again on the same database and folder works with: a new connection to the
   * database file, and a new event bus, inbox, job queue and git, so nothing the last one held in
   * memory carries over. The world's own `h` reads the same file.
   */
  restart(): WorldDeps;
  close(): void;
}

/** Commits the pages' files, publishes them to origin, and opens a pass on both pages. */
export async function openPassWorld(
  opts: {
    readonly putBack?: PutBackKeptWork;
    /** Laid over the pass project's areas and hazards. */
    readonly project?: Partial<ProjectInput>;
    /** The pass's page cap; else the default. */
    readonly pageCap?: number;
    /** The harness's `outlivesTest`, for a world a suite opens once. */
    readonly outlivesTest?: boolean;
    /** Join the Board task (default), create the page in the pass, or leave it on the Board. */
    readonly people?: 'join' | 'create' | 'park';
  } = {},
): Promise<PassWorld> {
  const { h, settings, boardPeople } = timedSetup(SetupPhase.World, () => {
    const h = createDeliveryHarness(
      { ...PASS_PROJECT, ...opts.project },
      { outlivesTest: opts.outlivesTest ?? false },
    );
    publish(h, PAGE_FILES);
    const settings = h.addTask('Settings: UI work', { areas: ['settings', 'src', 'deps'] });
    const boardPeople =
      opts.people === 'create' ? null : h.addTask('People: UI work', { areas: ['people'] });
    return { h, settings, boardPeople };
  });
  const copies = createPassCopyRuns(h.ctx, QUIET_COPY_DEPS);
  // One git operation, as `arrange` runs one: no test here is about how a pass opens.
  const opened = await timedSetup(SetupPhase.Open, () =>
    h.git.operation(() =>
      openPass(
        h.ctx,
        {
          projectId: h.project.id,
          name: 'Polish',
          taskIds:
            boardPeople === null || opts.people === 'park'
              ? [settings.id]
              : [settings.id, boardPeople.id],
          ...(boardPeople === null ? { pages: ['people'] } : {}),
          ...(opts.pageCap === undefined ? {} : { pageCap: opts.pageCap }),
        },
        { leaseMs: 60_000, putBack: opts.putBack ?? nothingKept },
        copies,
      ),
    ),
  );
  const people =
    boardPeople ??
    listPassTasks(h.store.db, opened.pass.id).find((t) => t.areas.includes('people'));
  if (!people) throw new Error('the pass made no People task');
  return {
    ...bindWorld(h, opened, copies),
    settings: getTask(h.store.db, settings.id),
    people: getTask(h.store.db, people.id),
  };
}

/** What a pass world shares whatever its pages: the copy's writes, the turns and the restart. */
function bindWorld(
  h: DeliveryHarness,
  opened: PassOpenedDto,
  copies: PassCopyRuns,
): Omit<PassWorld, 'settings' | 'people'> {
  const copy = copyFolderOf(h.ctx, opened);
  const branch = getBatch(h.store.db, opened.batch.id).branch;
  if (branch === null) throw new Error('the pass copy has no branch');
  const write = (rel: string, text: string) => writeIn(copy, rel, text);
  const reopened: (() => void)[] = [];
  const committed: PassId[] = [];
  const record = (passId: PassId): void => {
    committed.push(passId);
  };
  const runOf = (task: TaskDto): WorkstreamId => {
    const id = getTask(h.store.db, task.id).workstreamId;
    if (id === null) throw new Error(`${task.title} has no run`);
    return id;
  };
  const startTurn = (task: TaskDto): PassTurnDto =>
    h.state.write(
      (c) =>
        openPassTurn(c.tx, task.id) ??
        insertPassTurn(c, {
          taskId: task.id,
          workstreamId: runOf(task),
          sessionId: null,
          messageId: null,
        }),
    );
  const endTurn = (turn: PassTurnDto): void => {
    h.state.write((c) => endPassTurn(c, turn.id, { ending: 'ready', replyBody: null }));
  };
  const deps: WorldDeps = {
    state: h.state,
    git: h.git,
    inbox: h.inbox,
    jobs: h.jobs,
    logger: silentLogger,
    clock: h.ctx.clock,
    describePage: undescribed,
    committed: record,
  };
  return {
    h,
    opened,
    branch,
    copy,
    copies,
    deps,
    committed,
    write,
    arrange: (run) => h.git.operation(run),
    git$: (...args) => h.gitAt(copy, ...args),
    commit(path, content = `${path}\n`) {
      write(path, content);
      h.gitAt(copy, 'add', path);
      h.gitAt(copy, 'commit', '-q', '-m', `Add ${path}`);
      return h.gitAt(copy, 'rev-parse', 'HEAD');
    },
    runOf,
    startTurn,
    endTurn,
    async turn(task, edit, shared = false) {
      const open = startTurn(task);
      const ws = runOf(task);
      if (shared) {
        const granted = await grantSharedHold(deps, { workstreamId: ws, area: 'src' });
        if (!granted?.ok) throw new Error('src was not granted');
      }
      edit();
      for (const hold of openHolds(h.store.db, opened.pass.id))
        if (hold.taskId === task.id) await keepHold(deps, { claimId: hold.claimId });
      endTurn(open);
      await keepTurnWork(deps, { workstreamId: ws, turnId: open.id });
    },
    landed: () =>
      h
        .git$('log', '--reverse', '--format=%s', `${opened.pass.startSha}..${branch}`)
        .split('\n')
        .filter(Boolean),
    ready: (task) => {
      const ws = runOf(task);
      h.state.write((ctx) => {
        // A page waiting on the builder runs again when a message starts its next turn.
        const path =
          getWorkstreamRow(ctx.tx, ws).state === WorkstreamState.WaitingHuman
            ? [WorkstreamState.Running]
            : [WorkstreamState.Starting, WorkstreamState.Running];
        for (const to of path) transitionWorkstream(ctx, ws, { to, fence: null });
        const item = insertInboxItem(ctx, {
          projectId: h.project.id,
          kind: 'check',
          title: `Ready: ${task.title}`,
          body: 'Ready.',
          options: [{ label: PASS_SIGN_OFF_CHOICE, description: 'The page is right' }],
          recommendation: null,
          category: 'product',
          urgency: 'normal',
          detail: null,
          foldKey: null,
          targets: [{ workstreamId: ws, sessionId: null }],
        });
        transitionWorkstream(ctx, ws, {
          to: WorkstreamState.WaitingHuman,
          fence: null,
          patch: { nextAction: { kind: 'pass_review', inboxId: item.id } },
        });
      });
    },
    restart: () => {
      const db = openDatabase(h.store.db.$client.name);
      reopened.push(() => {
        db.$client.close();
      });
      const state = createStateStore(createStore(db), createEventBus());
      return {
        state,
        git: createGit(),
        inbox: createInboxService({ state, onParkedAnswer: () => undefined }),
        jobs: createDeliveryJobs(silentLogger),
        logger: silentLogger,
        clock: h.ctx.clock,
        describePage: undescribed,
        committed: record,
      };
    },
    close: () => {
      timedSetup(SetupPhase.Close, () => {
        for (const close of reopened) close();
        h.close();
      });
    },
  };
}

export interface WholeProjectWorld extends PassWorld {
  /** The pass's one task, whose page is the whole project; `settings` and `people` are it too. */
  readonly task: TaskDto;
  readonly chatId: ChatId;
}

/**
 * A pass of one in its own copy of a real repository and database, opened for a chat as Do It opens it. The
 * project has the Settings, People and shared `src` areas and the `deps` hazard, but the pass holds none of them.
 */
export async function openWholeProjectWorld(
  opts: {
    readonly project?: Partial<ProjectInput>;
  } = {},
): Promise<WholeProjectWorld> {
  const chatId = mintId('Chat');
  const h = timedSetup(SetupPhase.World, () => {
    const h = createDeliveryHarness({ ...PASS_PROJECT, ...opts.project });
    publish(h, WHOLE_PROJECT_FILES);
    h.store.write((ctx) => {
      const conv = insertConversation(ctx, {
        projectId: h.project.id,
        owner: { kind: ConversationOwnerKind.Chat, id: chatId },
        profile: ConversationProfile.Explore,
        state: ConversationState.IdleCold,
      });
      insertChat(ctx, {
        id: chatId,
        projectId: h.project.id,
        conversationId: conv.id,
        title: 'A chat',
        tabPosition: 0,
      });
    });
    return h;
  });
  const copies = createPassCopyRuns(h.ctx, QUIET_COPY_DEPS);
  // One git operation, as `arrange` runs one: no test here is about how a pass opens.
  const opened = await timedSetup(SetupPhase.Open, () =>
    h.git.operation(() =>
      openPass(
        h.ctx,
        {
          projectId: h.project.id,
          name: 'Knock it out',
          taskIds: [],
          wholeProject: { title: 'Knock it out', brief: 'Do the thing.', chatId },
        },
        { leaseMs: 60_000, putBack: nothingKept },
        copies,
      ),
    ),
  );
  const [task] = listPassTasks(h.store.db, opened.pass.id);
  if (!task) throw new Error('the pass of one made no task');
  return { ...bindWorld(h, opened, copies), settings: task, people: task, task, chatId };
}
