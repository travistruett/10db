import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ClaimKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  mintId,
  TaskMessageAuthor,
  WorkspaceMode,
  WorkstreamState,
  type ProjectInput,
  type TaskDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  acquireClaims,
  claimRequestsForTask,
  getProject,
  insertChat,
  insertConversation,
  getBatch,
  getTask,
  getTaskKeptWork,
  getWorkstream,
  listTaskThread,
  setTaskKeptWork,
  transitionBatch,
  transitionWorkstream,
  type WriteContext,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { startTaskWithPlan } from '../team';
import { createKeptWorkGate, putBackAtStart, subscribeKeptWorkLanding } from './index';

// Workbench spec §5.4, call 33: an ordinary start of a task taken out of a pass puts its saved work
// back in the checkout it runs in once the run holds its lane and claims, names a file that did not
// go back on its thread, and the saved work's ref goes once the work lands.

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const keptRef = (task: TaskDto) => `refs/10db/kept/${task.id}`;

/**
 * A task with saved work, as a take-out leaves it: a commit on the base holding its edit to
 * `src/api/a.ts` and a file it added, at its kept ref. With `noRef`, as a lane's park records it: the
 * lane's tip, with no kept ref.
 */
function taskWithSavedWork(
  opts: {
    readonly workspaceMode?: WorkspaceMode;
    readonly alsoUi?: boolean;
    readonly noRef?: boolean;
  } = {},
): TaskDto {
  h.commit('src/api/a.ts', 'a\n');
  h.git$('push', '-q', 'origin', 'main');
  const base = h.git$('rev-parse', 'HEAD');
  const task = h.addTask('Settings page', {
    areas: ['api'],
    ...(opts.workspaceMode === undefined ? {} : { workspaceMode: opts.workspaceMode }),
  });
  h.git$('switch', '-q', '-c', 'saved');
  h.commit('src/api/a.ts', 'kept\n');
  h.commit('src/api/new.ts', 'new\n');
  const kept = opts.alsoUi === true ? h.commit('src/ui/b.ts', 'ui\n') : h.git$('rev-parse', 'HEAD');
  h.git$('switch', '-q', 'main');
  h.git$('branch', '-q', '-D', 'saved');
  if (opts.noRef !== true) h.git$('update-ref', keptRef(task), kept);
  h.state.write((ctx) => {
    setTaskKeptWork(ctx, task.id, { keptSha: kept, keptBaseSha: base, claims: [] });
  });
  return task;
}

/** The claims the scheduler grants a run at its launch: its task's areas. */
function holdAreas(ctx: WriteContext, run: WorkstreamDto, task: TaskDto): void {
  const claimed = acquireClaims(ctx, {
    projectId: run.projectId,
    workstreamId: run.id,
    requests: claimRequestsForTask(getTask(ctx.tx, task.id), getProject(ctx.tx, run.projectId)),
    leaseExpiresAt: '2999-01-01T00:00:00.000Z',
  });
  if (!claimed.ok) throw new Error('the run could not claim its areas');
}

const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
const notices = (task: TaskDto) =>
  listTaskThread(h.store.db, task.id)
    .filter((m) => m.author === TaskMessageAuthor.System)
    .map((m) => m.body);

describe('an ordinary start of a task with saved UI Workbench work', () => {
  /** The task's run, once its start has cut its batch. */
  const runOf = (task: TaskDto) => {
    const id = getTask(h.store.db, task.id).workstreamId;
    if (id === null) throw new Error('the task has no run');
    return getWorkstream(h.store.db, id);
  };

  /** The run holds its lane and claims: the scheduler has started it. */
  function starting(task: TaskDto): WorkstreamDto {
    const run = runOf(task);
    h.state.write((ctx) => {
      holdAreas(ctx, run, task);
      transitionWorkstream(ctx, run.id, { to: WorkstreamState.Starting, fence: null });
    });
    return runOf(task);
  }

  /** What a run does as it starts, once it holds its lane and claims. */
  async function putBack(task: TaskDto): Promise<void> {
    const run = starting(task);
    await putBackAtStart(h.ctx, run.id, new AbortController().signal);
  }

  it('puts the work back in Your folder as its run starts, and changes nothing before', async () => {
    h = createDeliveryHarness({}, { trigger: false });
    const task = taskWithSavedWork();

    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe('OPEN');
    // The cut wrote nothing of the saved work: a start refused there would leave it as it was.
    expect(read(h.repo, 'src/api/a.ts')).toBe('a\n');
    expect(getTaskKeptWork(h.store.db, task.id)).not.toBeNull();
    // A run waiting in the queue is asked about and writes nothing, however often.
    const gate = createKeptWorkGate(h.ctx);
    expect(gate.ready(runOf(task))).toBe(true);
    await putBackAtStart(h.ctx, runOf(task).id, new AbortController().signal);
    await h.jobs.idle();
    expect(read(h.repo, 'src/api/a.ts')).toBe('a\n');

    await putBack(task);

    expect(read(h.repo, 'src/api/a.ts')).toBe('kept\n');
    expect(read(h.repo, 'src/api/new.ts')).toBe('new\n');
    expect(getTaskKeptWork(h.store.db, task.id)).toBeNull();
    expect(notices(task)).toEqual(['Put back its saved UI Workbench work: 2 files.']);
  });

  it('waits for a chat’s turn before it writes in Your folder, and goes back at the next start', async () => {
    h = createDeliveryHarness({ delivery: 'local' } satisfies Partial<ProjectInput>);
    const task = taskWithSavedWork();
    const queued = startTaskWithPlan(h.state, task.id);
    const chat = h.state.write((ctx) => {
      const id = mintId('Chat');
      const conv = insertConversation(ctx, {
        projectId: queued.projectId,
        owner: { kind: ConversationOwnerKind.Chat, id },
        profile: ConversationProfile.Explore,
        state: ConversationState.IdleCold,
      });
      return insertChat(ctx, {
        id,
        projectId: queued.projectId,
        conversationId: conv.id,
        title: 'Retry login',
        tabPosition: 0,
      }).id;
    });
    h.ctx.folderHold.takeTurn(queued.projectId, chat);
    const run = starting(task);

    // A start stopped while it waits for the chat's turn writes nothing and leaves the work saved.
    const stopped = new AbortController();
    const waiting = putBackAtStart(h.ctx, run.id, stopped.signal);
    stopped.abort();
    await waiting;
    expect(read(h.repo, 'src/api/a.ts')).toBe('a\n');
    expect(getTaskKeptWork(h.store.db, task.id)).not.toBeNull();

    h.ctx.folderHold.releaseTurn(chat);
    await putBackAtStart(h.ctx, run.id, new AbortController().signal);
    expect(read(h.repo, 'src/api/a.ts')).toBe('kept\n');
  });

  // Value: protects=saved work goes back whole or not at all, at most once, and a refusal keeps it at
  // its ref; fails_when=a put-back writes some files, then fails on the ref and leaves them in the
  // folder for the next start to merge in again; why_new=escaped bug (a lane's saved work, recorded with
  // no kept ref, left half-applied files in the builder's folder and a copy's ship dirty); no_claim=how
  // the session reads the notice.
  it('writes no file when one does not merge, keeps the work saved at its ref, and says so once', async () => {
    h = createDeliveryHarness({}, { trigger: false });
    const task = taskWithSavedWork({ noRef: true });
    const saved = getTaskKeptWork(h.store.db, task.id);
    // The base moved on the same line since the work was kept: it does not merge.
    h.teammatePush('main', 'src/api/a.ts', 'moved on\n');

    h.starter.startTask(task.id);
    await h.jobs.idle();
    await putBack(task);
    // A later session's start tries again.
    await putBackAtStart(h.ctx, runOf(task).id, new AbortController().signal);

    expect(read(h.repo, 'src/api/a.ts')).toBe('moved on\n');
    expect(existsSync(join(h.repo, 'src/api/new.ts'))).toBe(false);
    expect(h.git$('status', '--porcelain')).toBe('');
    expect(getTaskKeptWork(h.store.db, task.id)).toEqual(saved);
    expect(h.git$('rev-parse', keptRef(task))).toBe(saved?.keptSha);
    expect(notices(task)).toEqual([
      `Its saved work (${(saved?.keptSha ?? '').slice(0, 8)}) was not put back: it no longer applies cleanly here, so no file was written and it stays saved at ${keptRef(task)}.\nThe saved work does not merge with:\n- src/api/a.ts`,
    ]);
  });

  it('puts the work back in a separate copy as its run starts', async () => {
    h = createDeliveryHarness({}, { trigger: false });
    const task = taskWithSavedWork({ workspaceMode: WorkspaceMode.Worktree });

    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    await putBack(task);

    const path = getBatch(h.store.db, batch.id).worktreePath ?? '';
    expect(read(path, 'src/api/a.ts')).toBe('kept\n');
    expect(existsSync(join(h.repo, 'src/api/new.ts'))).toBe(false);
  });

  // Value: protects=a run puts back only the saved files its claims own in Your folder, and the rest
  // stay saved and named; fails_when=a put-back writes a file another area owns into the shared
  // folder; why_new=claims and recovery (core); no_claim=what a later run holding that area does.
  it('puts back only the files its claims own in Your folder, and names the rest', async () => {
    h = createDeliveryHarness({ delivery: 'local' } satisfies Partial<ProjectInput>);
    const task = taskWithSavedWork({ alsoUi: true });
    startTaskWithPlan(h.state, task.id);

    await putBack(task);

    expect(read(h.repo, 'src/api/a.ts')).toBe('kept\n');
    expect(existsSync(join(h.repo, 'src/ui/b.ts'))).toBe(false);
    expect(getTaskKeptWork(h.store.db, task.id)).not.toBeNull();
    expect(notices(task)).toEqual([
      'Put back its saved UI Workbench work: 2 files.\nStill saved, because this run does not hold the claim that owns them:\n- src/ui/b.ts (held by area ui)',
    ]);
  });

  it('puts a local run’s saved work back once, and a start after a restart finds it back', async () => {
    h = createDeliveryHarness({ delivery: 'local' } satisfies Partial<ProjectInput>);
    const task = taskWithSavedWork();
    startTaskWithPlan(h.state, task.id);
    expect(read(h.repo, 'src/api/a.ts')).toBe('a\n');

    await putBack(task);
    expect(read(h.repo, 'src/api/a.ts')).toBe('kept\n');
    expect(notices(task)).toEqual(['Put back its saved UI Workbench work: 2 files.']);

    // The run starts again after a restart: the saved work is gone from the record, so nothing more is written.
    await putBackAtStart(h.ctx, runOf(task).id, new AbortController().signal);
    expect(notices(task)).toEqual(['Put back its saved UI Workbench work: 2 files.']);
  });

  it.each([
    {
      name: 'its run was cancelled',
      local: true,
      act: (task: TaskDto) => {
        const run = getTask(h.store.db, task.id).workstreamId;
        if (run === null) throw new Error('the task has no run');
        h.state.write((ctx) => transitionWorkstream(ctx, run, { to: 'CANCELLED', fence: null }));
      },
    },
    {
      name: 'its batch was abandoned',
      local: false,
      act: (task: TaskDto) => {
        const run = getTask(h.store.db, task.id).workstreamId;
        const batch = run === null ? null : getWorkstream(h.store.db, run).batchId;
        if (batch === null) throw new Error('the run has no batch');
        h.state.write((ctx) => transitionBatch(ctx, batch, { to: 'ABANDONED' }));
      },
    },
  ])(
    'writes nothing back, and keeps the work saved, when $name before the put-back ran',
    async ({ local, act }) => {
      h = local
        ? createDeliveryHarness({ delivery: 'local' } satisfies Partial<ProjectInput>)
        : createDeliveryHarness({}, { trigger: false });
      const task = taskWithSavedWork();
      if (local) startTaskWithPlan(h.state, task.id);
      else {
        h.starter.startTask(task.id);
        await h.jobs.idle();
      }
      const run = starting(task);

      // The run or its batch changes before the start's put-back runs.
      act(task);
      await putBackAtStart(h.ctx, run.id, new AbortController().signal);

      expect(read(h.repo, 'src/api/a.ts')).toBe('a\n');
      expect(existsSync(join(h.repo, 'src/api/new.ts'))).toBe(false);
      expect(getTaskKeptWork(h.store.db, task.id)).not.toBeNull();
      expect(notices(task)).toEqual([]);
    },
  );

  // Value: protects=saved work put back into a copy and never committed stays saved with its task, at
  // its ref and with its claims, when the copy ships; fails_when=the landing deletes the ref as if the
  // work had landed, or records it with no claims; why_new=escaped bug (review of the set-aside: the
  // work left its task), recovery/data loss; no_claim=what the next start does with it.
  it('keeps the saved work, its ref and its claims when its copy ships without it', async () => {
    h = createDeliveryHarness();
    const unsubscribe = subscribeKeptWorkLanding(h.bus, h.ctx);
    const task = taskWithSavedWork({ workspaceMode: WorkspaceMode.Worktree });
    const claims = [{ kind: ClaimKind.Area, name: 'api' }];
    const saved = getTaskKeptWork(h.store.db, task.id);
    if (saved === null) throw new Error('the task has no saved work');
    h.state.write((ctx) => {
      setTaskKeptWork(ctx, task.id, { ...saved, claims });
    });
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    await putBack(task);
    expect(read(getBatch(h.store.db, batch.id).worktreePath ?? '', 'src/api/a.ts')).toBe('kept\n');
    expect(getTaskKeptWork(h.store.db, task.id)).toBeNull();

    // The run ends without committing what went back, and the batch ships.
    const run = getTask(h.store.db, task.id).workstreamId;
    if (run !== null) h.settle(run, 'DONE');
    await h.jobs.idle();
    unsubscribe();

    expect(['SHIPPED', 'CLOSED']).toContain(getBatch(h.store.db, batch.id).state);
    expect(getTaskKeptWork(h.store.db, task.id)).toEqual({ ...saved, claims });
    expect(h.git$('rev-parse', keptRef(task))).toBe(saved.keptSha);
  });

  // Value: protects=at a landing the saved files the shipped branch never held stay saved, with those
  // that never went back; fails_when=work the run committed and went on editing is saved again (its
  // next start then refuses whole), or work it discarded or committed and reverted is dropped, from a
  // put-back of all or of part of it; why_new=escaped bug (review of the set-aside), recovery/data
  // loss; no_claim=a file the run rewrote on the same lines before its first commit, which stays saved.
  it.each<{
    readonly name: string;
    /** The saved work also holds a file the run's claims do not own, so it goes back in part. */
    readonly alsoUi?: boolean;
    readonly run: (task: TaskDto) => void | Promise<void>;
    readonly saved: readonly string[];
  }>([
    {
      name: 'committed and then edited again',
      run: () => {
        h.commit('src/api/a.ts', 'kept\n');
        h.commit('src/api/new.ts', 'new\n');
        h.commit('src/api/a.ts', 'refined\n');
      },
      saved: [],
    },
    {
      name: 'discarded in part',
      run: () => {
        h.commit('src/api/new.ts', 'new\n');
        h.git$('checkout', '--', 'src/api/a.ts');
      },
      saved: ['src/api/a.ts'],
    },
    {
      name: 'committed and then reverted in part',
      run: () => {
        h.commit('src/api/a.ts', 'kept\n');
        h.commit('src/api/new.ts', 'new\n');
        h.commit('src/api/a.ts', 'a\n');
      },
      saved: ['src/api/a.ts'],
    },
    {
      name: 'put back in part and committed',
      alsoUi: true,
      run: () => {
        h.commit('src/api/a.ts', 'kept\n');
        h.commit('src/api/new.ts', 'new\n');
      },
      saved: ['src/ui/b.ts'],
    },
    {
      name: 'put back in part and discarded',
      alsoUi: true,
      run: () => {
        h.commit('src/api/new.ts', 'new\n');
        h.git$('checkout', '--', 'src/api/a.ts');
      },
      saved: ['src/api/a.ts', 'src/ui/b.ts'],
    },
    {
      name: 'put back in two goes, the first discarded in part',
      alsoUi: true,
      run: async (task) => {
        h.commit('src/api/new.ts', 'new\n');
        h.git$('checkout', '--', 'src/api/a.ts');
        const run = runOf(task);
        h.state.write((ctx) => {
          acquireClaims(ctx, {
            projectId: run.projectId,
            workstreamId: run.id,
            requests: [{ kind: ClaimKind.Area, name: 'ui' }],
            leaseExpiresAt: '2999-01-01T00:00:00.000Z',
          });
        });
        await putBackAtStart(h.ctx, run.id, new AbortController().signal);
        h.commit('src/ui/b.ts', 'ui\n');
      },
      saved: ['src/api/a.ts'],
    },
  ])('keeps only what did not land of saved work $name', async ({ alsoUi, run, saved }) => {
    h = createDeliveryHarness();
    const unsubscribe = subscribeKeptWorkLanding(h.bus, h.ctx);
    const task = taskWithSavedWork({ alsoUi: alsoUi === true });
    const base = getTaskKeptWork(h.store.db, task.id)?.keptBaseSha ?? '';
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    await putBack(task);

    await run(task);
    h.settle(runOf(task).id, 'DONE');
    await h.jobs.idle();
    unsubscribe();

    expect(getBatch(h.store.db, batch.id).state).toBe('SHIPPED');
    const kept = getTaskKeptWork(h.store.db, task.id);
    // No ref of the task's is left beside the one its record names.
    expect(h.git$('for-each-ref', '--format=%(refname)', 'refs/10db/kept/')).toBe(
      saved.length === 0 ? '' : keptRef(task),
    );
    if (saved.length === 0) {
      expect(kept).toBeNull();
      return;
    }
    expect(kept?.keptSha).toBe(h.git$('rev-parse', keptRef(task)));
    expect(h.git$('diff', '--name-only', base, kept?.keptSha ?? '')).toBe(saved.join('\n'));
  });

  it("deletes the saved work's ref once the batch holding the work ships", async () => {
    h = createDeliveryHarness();
    const unsubscribe = subscribeKeptWorkLanding(h.bus, h.ctx);
    const task = taskWithSavedWork();
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    await putBack(task);
    expect(h.git$('for-each-ref', keptRef(task))).not.toBe('');

    // The run commits the work that went back, as its commit tool would.
    h.commit('src/api/a.ts', 'kept\n');
    h.commit('src/api/new.ts', 'new\n');
    const run = getTask(h.store.db, task.id).workstreamId;
    if (run !== null) h.settle(run, 'DONE');
    await h.jobs.idle();
    unsubscribe();

    expect(getBatch(h.store.db, batch.id).state).toBe('SHIPPED');
    expect(h.git$('for-each-ref', keptRef(task))).toBe('');
  });
});

describe('a local run of a task with saved UI Workbench work', () => {
  it("deletes the saved work's ref once the run is done", async () => {
    h = createDeliveryHarness({ delivery: 'local' } satisfies Partial<ProjectInput>);
    const unsubscribe = subscribeKeptWorkLanding(h.bus, h.ctx);
    const task = taskWithSavedWork();
    const run = startTaskWithPlan(h.state, task.id);
    h.state.write((ctx) => {
      holdAreas(ctx, run, task);
      transitionWorkstream(ctx, run.id, { to: WorkstreamState.Starting, fence: null });
    });
    await putBackAtStart(h.ctx, run.id, new AbortController().signal);
    expect(h.git$('for-each-ref', keptRef(task))).not.toBe('');

    h.settle(run.id, 'DONE');
    await h.jobs.idle();
    unsubscribe();

    expect(h.git$('for-each-ref', keptRef(task))).toBe('');
  });
});
