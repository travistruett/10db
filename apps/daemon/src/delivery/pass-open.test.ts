import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  AccountKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  Effort,
  isPickableModel,
  mintId,
  ModelTier,
  signInHarnessOf,
  StepRole,
  OnboardingRunDto,
  OnboardingState,
  OnboardingWhy,
  PassCopyState,
  ProjectFileActions,
  WHOLE_PROJECT_PAGE,
  WorkstreamState,
  type PassId,
  type ProjectInput,
  type TaskDto,
} from '@10db/contracts';
import {
  activeClaims,
  getBatch,
  getPass,
  getChat,
  insertChat,
  insertConversation,
  listItems,
  listPassTasks,
  listTaskThread,
  madeByPass,
  patchPassCopy,
  passCopyFacts,
  patchProject,
  patchTask,
  getProject,
  seedAccount,
  getTask,
  getTaskKeptWork,
  setTaskKeptWork,
  getWorkstream,
  insertWorkstream,
  schema,
  setAppSetting,
  transitionWorkstream,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { waitFor } from '../../test/fixtures';
import { openPassInCopy } from '../../test/open-pass-in-copy';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { silentLogger } from '../log';
import { passAppProject, readPassApp } from '../project-file';
import { worktreeLockReason } from './worktree-cut';
import {
  joinPass,
  resumePassWork,
  startAbandon,
  type SignOffDeps,
  type TakeOutDeps,
} from '../pass';
import { systemProcesses } from '../recovery';
import { resolveStepPlan, routingInputs } from '../team';
import {
  createPassCopyRuns,
  openPass,
  passBranchName,
  recoverBatches,
  resumeReadyPasses,
  retryPassCopy,
  type PassCopyDeps,
  type PassOpenInput,
  type PutBackKeptWork,
} from './index';

// Workbench spec §5.1, §5.5: a pass opens in its own copy, with its batch and its page claims; its
// batch never ships itself. Your folder is not the pass's business.

const PAGES: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'people', globs: ['src/people/**'], role: 'page', route: '/people' },
    { name: 'src', globs: ['src/**'], role: 'shared' },
  ],
};

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** A put-back that puts nothing back: the tasks these tests open have no kept work. */
const nothingKept: PutBackKeptWork = () => Promise.resolve({ applied: [], left: [] });
const LEASE = { leaseMs: 60_000, putBack: nothingKept };

function harness(project: Partial<ProjectInput> = {}, trigger = true): DeliveryHarness {
  h = createDeliveryHarness({ ...PAGES, ...project }, { trigger });
  return h;
}

function open(tasks: readonly TaskDto[], extra: Partial<PassOpenInput> = {}) {
  return openPassInCopy(
    h.ctx,
    { projectId: h.project.id, name: 'Polish pages', taskIds: tasks.map((t) => t.id), ...extra },
    LEASE,
  );
}

const page = (title: string, areas: string[]) => h.addTask(title, { areas });

/** The task's latest run. */
function runOf(task: TaskDto) {
  const id = getTask(h.store.db, task.id).workstreamId;
  return id === null ? undefined : getWorkstream(h.store.db, id);
}

function write(path: string, content: string): void {
  const file = join(h.repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Start-up's batch recovery, as the daemon runs it after a restart. */
const recover = () =>
  recoverBatches({
    folderHold: h.ctx.folderHold,
    jobs: h.jobs,
    state: h.state,
    git: h.git,
    inbox: h.inbox,
    processes: systemProcesses,
    shipper: h.shipper,
    starter: h.starter,
    worktrees: { ctx: h.ctx, root: h.worktreeRoot },
    logger: silentLogger,
  });

describe('opening a pass', () => {
  it("runs every page on the pass's picked model and effort, one added later too, on a Claude and a ChatGPT plan, and refuses a model the account lacks", async () => {
    for (const [i, kind] of [AccountKind.ClaudeSubscription, AccountKind.CodexSignin].entries()) {
      if (i > 0) h.close();
      harness();
      if (kind === AccountKind.CodexSignin) {
        const account = seedAccount(h.store, { kind, label: 'ChatGPT plan' });
        h.state.write((w) => patchProject(w, h.project.id, { accountId: account.id }));
      }
      const settings = page('Settings: UI work', ['settings']);
      const people = page('People: UI work', ['people']);
      // The pass's pick is what runs, whatever a task asks for itself.
      h.state.write((w) =>
        patchTask(w, settings.id, {
          modelSetting: { kind: 'tier', tier: ModelTier.Balanced },
          effortPin: Effort.High,
        }),
      );
      const { profiles } = routingInputs(h.store.db, {
        accountId: getProject(h.store.db, h.project.id).accountId,
        harness: signInHarnessOf(kind),
      });
      const cell = resolveStepPlan(h.store.db, people.id).steps.find(
        (s) => s.role === StepRole.Implement,
      );
      const model = profiles.find(
        (p) => p.model !== cell?.model && p.effort === Effort.Low && isPickableModel(p.status),
      )?.model;
      if (model === undefined) throw new Error(`${kind} offers no second model`);

      await expect(open([settings], { model: 'no-such-model' })).rejects.toThrow(
        'no-such-model is not offered by',
      );
      const opened = await open([settings], { model, effort: Effort.Low });
      await joinPass(
        h.ctx,
        opened.pass.id,
        { pages: [], taskIds: [people.id], firstMessage: null },
        LEASE,
      );

      for (const task of [settings, people])
        expect
          .soft(runOf(task)?.steps, `${kind}: ${task.title}`)
          .toEqual([expect.objectContaining({ model, effort: Effort.Low }) as unknown]);
    }
  });

  it('marks the task it makes for a new page with its pass, and leaves a joined task unmarked', async () => {
    harness();
    const people = page('People: UI work', ['people']);

    const opened = await open([people], { pages: ['settings'] });

    const inPass = h.store.db
      .select({ id: schema.tasks.id, madeByPassId: schema.tasks.madeByPassId })
      .from(schema.tasks)
      .where(eq(schema.tasks.passId, opened.pass.id))
      .all();
    expect(inPass).toHaveLength(2);
    expect(inPass.find((t) => t.id === people.id)?.madeByPassId).toBeNull();
    expect(inPass.find((t) => t.id !== people.id)?.madeByPassId).toBe(opened.pass.id);
  });

  it('makes a page another task holds wait for it, naming the holder', async () => {
    harness({
      areas: [
        { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
        {
          name: 'people',
          globs: ['src/people/**'],
          role: 'page',
          route: '/people',
          label: 'Folks',
        },
        { name: 'src', globs: ['src/**'], role: 'shared' },
      ],
    });
    const holder = page('People: copy fix', ['people']);
    // A task waiting on a card with no session holds its claims and no lane in the folder.
    const held = h.state.write((w) => {
      const ws = insertWorkstream(w, holder.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      transitionWorkstream(w, ws.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(w, ws.id, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(w, ws.id, { to: WorkstreamState.WaitingHuman, fence: null });
      w.tx
        .insert(schema.claims)
        .values({
          id: mintId('Claim'),
          projectId: h.project.id,
          scope: h.project.id,
          workstreamId: ws.id,
          kind: 'area',
          name: 'people',
          exclusive: true,
          leaseExpiresAt: w.now,
          releasedAt: null,
          createdAt: w.now,
          updatedAt: w.now,
        })
        .run();
      return ws;
    });
    const settings = page('Settings: UI work', ['settings']);
    const people = page('People: UI work', ['people']);

    const opened = await open([settings, people]);

    expect(opened.waiting).toEqual([{ taskId: people.id, area: 'people', heldBy: holder.id }]);
    const waiting = runOf(people);
    expect(waiting?.notice?.line).toBe('Waiting for area Folks: task "People: copy fix" holds it');
    expect(activeClaims(h.store.db, waiting?.id ?? mintId('Workstream'))).toEqual([]);
    expect(activeClaims(h.store.db, held.id).map((c) => c.name)).toEqual(['people']);
  });

  it('refuses a second pass while the first is open', async () => {
    harness();
    await open([page('People: UI work', ['people'])]);
    await expect(open([page('Settings: UI work', ['settings'])])).rejects.toThrow(
      /Pass "Polish pages" is still open/,
    );
  });
});

describe("a pass's batch", () => {
  it('never ships itself when its last task is done, nor at start-up', async () => {
    harness();
    const task = page('People: UI work', ['people']);
    const opened = await open([task]);
    const ws = runOf(task);
    if (!ws) throw new Error('the pass task has no workstream');
    h.settle(ws.id, 'DONE');
    await h.jobs.idle();
    expect(getBatch(h.store.db, opened.batch.id).state).toBe('OPEN');
    h.restartShipper().checkOpenBatches();
    await h.jobs.idle();
    expect(getBatch(h.store.db, opened.batch.id).state).toBe('OPEN');
    expect(getWorkstream(h.store.db, ws.id).state).toBe('DONE');
  });

  it('is refused by Ship, Ship anyway, Ship without it and Abandon, which only its pass may do', async () => {
    harness({}, false);
    const task = page('People: UI work', ['people']);
    const opened = await open([task]);
    const ws = runOf(task);
    if (!ws) throw new Error('the pass task has no workstream');
    h.settle(ws.id, 'DONE');
    // Only its pass ships or abandons it: each refusal leaves the batch as it was.
    for (const { name, act } of [
      { name: 'Ship', act: () => h.shipper.ship(opened.batch.id) },
      { name: 'Ship anyway', act: () => h.shipper.shipAnyway(opened.batch.id) },
      { name: 'Ship without it', act: () => h.shipper.shipWithout(opened.batch.id, ws.id) },
      { name: 'Abandon', act: () => h.shipper.abandon(opened.batch.id) },
    ]) {
      expect.soft(act, name).toThrow(/UI Workbench pass/);
      await h.jobs.idle();
      expect.soft(getBatch(h.store.db, opened.batch.id).state, name).toBe('OPEN');
    }
  });
});

describe('a pass task', () => {
  it('starts as no ordinary work while its pass holds it', async () => {
    harness({}, false);
    const task = page('People: UI work', ['people']);
    await open([task]);
    const ws = runOf(task);
    if (!ws) throw new Error('the pass task has no workstream');
    h.settle(ws.id, 'CANCELLED');
    expect(() => h.starter.startTask(task.id)).toThrow(/in the UI Workbench pass "Polish pages"/);
    await h.jobs.idle();
    expect(runOf(task)?.id).toBe(ws.id);
  });
});

/** A chat of the project with a conversation, as Do It reads it. */
function chat() {
  return h.store.write((ctx) => {
    const id = mintId('Chat');
    const conv = insertConversation(ctx, {
      projectId: h.project.id,
      owner: { kind: ConversationOwnerKind.Chat, id },
      profile: ConversationProfile.Explore,
      state: ConversationState.IdleCold,
    });
    return insertChat(ctx, {
      id,
      projectId: h.project.id,
      conversationId: conv.id,
      title: 'A chat',
      tabPosition: 0,
    });
  }).value;
}

describe('a pass of one', () => {
  const wholeOf = (chatId: ReturnType<typeof chat>['id']) => ({
    projectId: h.project.id,
    name: 'Knock it out',
    taskIds: [],
    wholeProject: { title: 'Knock it out', brief: 'Do the thing.', chatId },
  });

  it('opens on a project with no page area, in a copy on its own branch, linking the chat, its task and the brief', async () => {
    harness({ areas: [{ name: 'src', globs: ['src/**'] }] });
    const startSha = h.commit('src/a.ts', 'a\n');
    h.git$('push', '-q', 'origin', 'main');
    const mine = chat();

    const opened = await openPassInCopy(h.ctx, wholeOf(mine.id), LEASE);

    const branch = passBranchName('Knock it out', opened.pass.id);
    expect(h.git$('rev-parse', branch)).toBe(startSha);
    expect(h.git$('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(opened.pass).toMatchObject({ returnBranch: 'main', startSha, state: 'OPEN' });
    expect(h.store.db.select().from(schema.tasks).all()).toHaveLength(1);
    const [task] = listPassTasks(h.store.db, opened.pass.id);
    if (!task) throw new Error('the pass made no task');
    expect(task).toMatchObject({
      title: 'Knock it out',
      description: 'Do the thing.',
      areas: [WHOLE_PROJECT_PAGE.name],
      passId: opened.pass.id,
    });
    expect(madeByPass(h.store.db, opened.pass.id, task.id)).toBe(true);
    expect(getChat(h.store.db, mine.id)).toMatchObject({
      mode: 'hands_on',
      taskId: task.id,
      passId: opened.pass.id,
      tabPosition: 0,
    });
    expect(
      h.store.db
        .select()
        .from(schema.chatTasks)
        .all()
        .map((r) => [r.chatId, r.taskId]),
    ).toEqual([[mine.id, task.id]]);
    expect(listItems(h.store.db, mine.conversationId).map((i) => i.body)).toEqual([
      { kind: 'handed_to', taskId: task.id, title: 'Knock it out', place: 'here' },
    ]);
    // The one page is claimed whole.
    expect(
      activeClaims(h.store.db, runOf(task)?.id ?? mintId('Workstream')).map((c) => c.name),
    ).toEqual([WHOLE_PROJECT_PAGE.name]);
  });
});

describe('a pass opens in its own copy', () => {
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () => Promise.resolve({ up: true, appUrl: null }),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
      verify: () => Promise.resolve(null),
      copyLog: () => Promise.resolve(''),
      copyNote: () => undefined,
    },
    setup: { abandon: () => Promise.resolve() },
    onboarding: {
      get: () => null,
      start: () => {
        throw new Error('not worked out here');
      },
      retry: () => {
        throw new Error('not worked out here');
      },
      isWorkedOut: () => true,
      passDraft: () => null,
    },
  };
  const taskDeps = (): TakeOutDeps & SignOffDeps => ({
    state: h.state,
    git: h.git,
    inbox: h.inbox,
    jobs: h.jobs,
    logger: silentLogger,
    clock: h.ctx.clock,
    committed: () => undefined,
    describePage: () => Promise.resolve(null),
    stopLane: () => Promise.resolve(),
    wrote: () => Promise.resolve(),
  });
  const copyOf = (id: PassId) => getPass(h.store.db, id).copy;

  /** Everything of Your folder a pass could disturb: HEAD, the index, status and the files themselves. */
  function folderState(): string {
    return [
      h.git$('symbolic-ref', 'HEAD'),
      h.git$('rev-parse', 'HEAD'),
      h.git$('ls-files', '-s'),
      h.git$('status', '--porcelain=v2', '-uall'),
      readFileSync(join(h.repo, 'src/notes.md'), 'utf8'),
      readFileSync(join(h.repo, 'scratch.txt'), 'utf8'),
    ].join('\n--\n');
  }

  it('holds the copy until Try Again restores the saved page after a read failure', async () => {
    harness();
    const people = page('People: UI work', ['people']);
    const base = h.git$('rev-parse', 'HEAD');
    const saved = h.commit('src/people/page.tsx', 'kept work');
    h.state.write((w) => {
      setTaskKeptWork(w, people.id, { keptSha: saved, keptBaseSha: base, claims: [] });
    });
    let unreadable = true;
    const runs = createPassCopyRuns(
      {
        ...h.ctx,
        putBack: ({ repo, taskId }) => {
          if (unreadable) return Promise.reject(new Error('cannot read the saved commit'));
          const kept = getTaskKeptWork(h.store.db, taskId);
          const path = 'src/people/page.tsx';
          mkdirSync(join(repo, 'src/people'), { recursive: true });
          writeFileSync(join(repo, path), h.git$('show', `${kept?.keptSha ?? ''}:${path}`));
          return Promise.resolve({ applied: [path], left: [] });
        },
      },
      copyDeps,
    );
    const { pass } = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Restore', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    await waitFor(() => !runs.active(pass.id));
    const failed = copyOf(pass.id);
    expect(failed.state).toBe(PassCopyState.Failed);
    expect(getTaskKeptWork(h.store.db, people.id)?.keptSha).toBe(saved);
    unreadable = false;
    retryPassCopy(h.ctx, runs, pass.id);
    await waitFor(() => !runs.active(pass.id));
    expect(copyOf(pass.id)).toMatchObject({ state: PassCopyState.Ready, folder: failed.folder });
    expect(readFileSync(join(failed.folder ?? '', 'src/people/page.tsx'), 'utf8')).toBe(
      'kept work',
    );
  });

  it("cuts a copy at origin's base and leaves Your folder, on another branch with edits, as it was", async () => {
    harness();
    h.commit('src/notes.md', 'notes\n');
    const people = page('People: UI work', ['people']);
    // Origin's base moves on after the last fetch; the cut fetches it.
    const tip = h.teammatePush('main', 'src/people/page.tsx', 'people from a teammate\n');
    h.git$('switch', '-q', '-c', 'wip');
    write('src/notes.md', 'edited, not committed\n');
    write('scratch.txt', 'untracked\n');
    const before = folderState();
    const runs = createPassCopyRuns(h.ctx, copyDeps);

    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    await waitFor(() => copyOf(opened.pass.id).state === 'ready');

    const copy = getBatch(h.store.db, opened.batch.id);
    const branch = passBranchName('Polish pages', opened.pass.id);
    expect(copy).toMatchObject({ state: 'OPEN', branch, baseSha: tip });
    expect(copy.worktreePath).toMatch(new RegExp(`^${h.worktreeRoot}/`));
    expect(await h.git.currentBranch(copy.worktreePath ?? '')).toBe(branch);
    expect(await h.git.commitAt(copy.worktreePath ?? '', 'HEAD')).toBe(tip);
    expect(getPass(h.store.db, opened.pass.id)).toMatchObject({
      startSha: tip,
      returnBranch: 'main',
    });
    expect(folderState()).toBe(before);
  });

  it('is finished on its own branch after a restart that stopped the open between its write and its cut', async () => {
    harness();
    const people = page('People: UI work', ['people']);
    // The daemon died after the open's write: no copy run was started, and the cut left a half-made worktree.
    const opened = await openPass(
      h.ctx,
      {
        projectId: h.project.id,
        name: 'Polish pages',
        taskIds: [people.id],
        send: { firstMessage: 'Start with the header' },
      },
      { ...LEASE, copies: { start: () => undefined } },
    );
    const messages = () => listTaskThread(h.store.db, people.id).map((m) => m.body);
    expect(messages()).toEqual(['Start with the header']);
    const path = getBatch(h.store.db, opened.batch.id).worktreePath ?? '';
    const branch = passBranchName('Polish pages', opened.pass.id);
    expect(getBatch(h.store.db, opened.batch.id).state).toBe('CUTTING');
    await h.git.addWorktree({
      repo: h.repo,
      path,
      branch,
      startPoint: 'refs/remotes/origin/main',
      lockReason: worktreeLockReason(opened.batch.id),
    });
    writeFileSync(join(path, 'half-made.txt'), 'the install had begun\n');

    // The next start, in the daemon's order: the pass's own recovery, then the batches'.
    const runs = createPassCopyRuns(h.ctx, copyDeps);
    await resumePassWork(taskDeps(), runs);
    const report = await recover();
    expect(report).toMatchObject({ recut: [], deleted: [] });
    await waitFor(() => copyOf(opened.pass.id).state === 'ready');
    await h.jobs.idle();

    const batch = getBatch(h.store.db, opened.batch.id);
    expect(batch).toMatchObject({ state: 'OPEN', worktreePath: path, branch });
    expect(existsSync(join(path, 'half-made.txt'))).toBe(false);
    expect(await h.git.currentBranch(path)).toBe(branch);
    // Nothing was cut under a batch's own branch, and the worktree is listed once.
    expect((await h.git.localBranches(h.repo, '10db/')).map((b) => b.name)).toEqual([branch]);
    expect(
      h
        .git$('worktree', 'list', '--porcelain')
        .split('\n')
        .filter((l) => l === `worktree ${path}`),
    ).toHaveLength(1);
    expect(messages()).toEqual(['Start with the header']);
  });

  it('ends a pass whose cut failed when it is discarded: abandoned, its copy gone, no folder left', async () => {
    harness();
    // A repository that uses a git filter can't be copied, so the cut fails and its batch stays CUTTING.
    h.commit('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    h.commit('asset.bin', 'x\n');
    h.git$('push', '-q', 'origin', 'main');
    const people = page('People: UI work', ['people']);
    const runs = createPassCopyRuns(h.ctx, copyDeps);
    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    await waitFor(() => copyOf(opened.pass.id).state === 'failed');
    expect(getBatch(h.store.db, opened.batch.id).state).toBe('CUTTING');
    // One card names the step that failed and why.
    const failedCards = () =>
      h.cards().filter((card) => card.title.startsWith("A pass's copy stopped"));
    expect(failedCards()).toHaveLength(1);
    expect(failedCards()[0]?.title).toContain('the Copy step');
    expect(failedCards()[0]?.body).toContain('git filters');

    await startAbandon(
      {
        ...taskDeps(),
        stopCopy: (id) => runs.stop(id),
        retireCopy: (id) => runs.retire(id),
      },
      opened.pass.id,
    );

    expect(getPass(h.store.db, opened.pass.id)).toMatchObject({ state: 'ABANDONED' });
    expect(copyOf(opened.pass.id)).toMatchObject({ state: 'gone', folder: null });
    expect(failedCards()).toHaveLength(0);
    expect(getBatch(h.store.db, opened.batch.id)).toMatchObject({
      state: 'ABANDONED',
      worktreePath: null,
    });
  });

  it("stops at the Setup step when 10db.json's setup action fails, and Try Again runs it again with no setup session", async () => {
    harness();
    h.state.write((w) => patchProject(w, h.project.id, { sandboxLoopback: true }));
    const people = page('People: UI work', ['people']);
    const first = ProjectFileActions.parse({
      app: { name: 'Start', command: 'make app-a' },
      teardown: { name: 'Stop', command: 'make down-a' },
    });
    const replacement = ProjectFileActions.parse({
      app: { name: 'Start', command: 'make app-b' },
      teardown: { name: 'Stop', command: 'make down-b' },
    });
    let draft = first;
    let starts = 0;
    const runs = createPassCopyRuns(h.ctx, {
      ...copyDeps,
      onboarding: { ...copyDeps.onboarding, passDraft: () => draft },
      apps: {
        ...copyDeps.apps,
        ensure: () => {
          starts += 1;
          return Promise.resolve(
            starts === 1
              ? {
                  up: false,
                  stack: false,
                  problem: 'The setup action "Install" in 10db.json failed (exit 1)',
                  tried: [],
                  tail: 'no lockfile',
                  setupAction: true,
                }
              : { up: true, appUrl: null },
          );
        },
      },
    });
    const opened = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    await waitFor(() => copyOf(opened.pass.id).state === 'failed');
    expect(copyOf(opened.pass.id)).toMatchObject({
      failedStep: 'setup_action',
      tail: 'no lockfile',
    });
    const failedCards = () =>
      h.cards().filter((card) => card.title.startsWith("A pass's copy stopped"));
    expect(failedCards()).toHaveLength(1);
    expect(failedCards()[0]?.title).toContain('the Setup action step');
    expect(failedCards()[0]?.body).toContain('no lockfile');

    draft = replacement;
    retryPassCopy(h.ctx, runs, opened.pass.id);
    await waitFor(() => copyOf(opened.pass.id).state === 'ready');

    expect(starts).toBe(2);
    expect(failedCards()).toHaveLength(0);
    expect(readPassApp(h.store.db, opened.pass.id)).toMatchObject({
      state: 'resolved',
      actions: replacement,
      teardowns: [{ command: 'make down-a' }, { command: 'make down-b' }],
    });
  });

  it('pins the proved draft and its teardown across replacement and restart', async () => {
    harness();
    h.state.write((w) => patchProject(w, h.project.id, { sandboxLoopback: true }));
    const people = page('People: UI work', ['people']);
    const file = ProjectFileActions.parse({
      app: { name: 'Start', command: 'make app-a' },
      teardown: { name: 'Stop', command: 'make down-a' },
    });
    const replacement = ProjectFileActions.parse({
      app: { name: 'Start', command: 'make app-b' },
      teardown: { name: 'Stop', command: 'make down-b' },
    });
    let draft: ProjectFileActions | null = file;
    const onboarding = { ...copyDeps.onboarding, passDraft: () => draft };
    const runs = createPassCopyRuns(h.ctx, { ...copyDeps, onboarding });
    const restored = (): (ProjectFileActions | undefined)[] => {
      const given: (ProjectFileActions | undefined)[] = [];
      resumeReadyPasses(h.state.db, {
        pickUp: () => undefined,
        verify: (id) => {
          const project = getProject(h.state.db, h.project.id);
          given.push(passAppProject(h.state.db, id, project).repoFile?.actions);
        },
      });
      return given;
    };
    const { pass } = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    const settled = () => copyOf(pass.id).state === 'ready' && !runs.active(pass.id);
    await waitFor(settled);

    expect(restored()).toEqual([file]);
    expect(passCopyFacts(h.store.db, pass.id).teardownCommand).toBe('make down-a');

    // Replacing the proved draft cannot change what a crashed start resumes or tears down.
    draft = replacement;
    h.state.write((w) => patchPassCopy(w, pass.id, { state: PassCopyState.Starting }));
    runs.start(pass.id);
    await waitFor(settled);
    expect(restored()).toEqual([file]);
    expect(passCopyFacts(h.store.db, pass.id).teardownCommand).toBe('make down-a');

    // Try Again on a damaged legacy pin explicitly resolves today's proved file, retaining the old cleanup.
    const facts = passCopyFacts(h.store.db, pass.id);
    h.state.write((w) => {
      setAppSetting(w, `pass-app:${pass.id}`, {
        version: 1,
        passId: pass.id,
        copyId: facts.copyId,
        startSha: getPass(w.tx, pass.id).startSha,
        folderUrl: null,
        state: 'resolved',
        draft: true,
        actions: {},
        copy: null,
        settings: 'damaged',
        teardowns: [{ sha: getPass(w.tx, pass.id).startSha, command: 'make down-a' }],
      });
    });
    retryPassCopy(h.ctx, runs, pass.id);
    await waitFor(settled);
    expect(readPassApp(h.store.db, pass.id)).toMatchObject({
      state: 'resolved',
      actions: replacement,
      teardowns: [{ command: 'make down-a' }, { command: 'make down-b' }],
    });
  });

  it('records a terminal no-app result when Work It Out finds no app and no folder address', async () => {
    harness();
    const people = page('People: UI work', ['people']);
    let found: OnboardingRunDto | null = null;
    const checked: PassId[] = [];
    const asked: PassId[] = [];
    const runs = createPassCopyRuns(h.ctx, {
      ...copyDeps,
      apps: {
        ...copyDeps.apps,
        verify: (id) => {
          checked.push(id);
          return Promise.resolve(null);
        },
      },
      onboarding: { ...copyDeps.onboarding, get: () => found, isWorkedOut: () => false },
      askAgain: (id) => {
        asked.push(id);
      },
    });
    const { pass } = await openPass(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [people.id] },
      { ...LEASE, copies: runs },
    );
    await waitFor(() => copyOf(pass.id).state === 'ready' && !runs.active(pass.id));
    expect(copyOf(pass.id).wait?.kind).toBe('work_it_out');

    // A restart after the durable wait was chosen but before put-back finished keeps that decision.
    h.state.write((w) =>
      patchPassCopy(w, pass.id, { state: PassCopyState.PuttingBack, wait: null }),
    );
    runs.start(pass.id);
    await waitFor(() => copyOf(pass.id).state === 'ready' && !runs.active(pass.id));
    expect(copyOf(pass.id).wait?.kind).toBe('work_it_out');
    expect(checked).toEqual([]);

    found = OnboardingRunDto.parse({
      projectId: h.project.id,
      state: OnboardingState.NoApp,
      why: OnboardingWhy.Pass,
      attempt: 1,
      background: true,
      repairAllowed: false,
      startedAt: '2026-12-11T00:00:00.000Z',
      endedAt: null,
      baseSha: null,
      sha: null,
      facts: [],
      rows: [],
      draft: {},
      branchChanges: [],
      variant: null,
      proof: null,
      failure: null,
      repair: null,
      commit: null,
      wait: null,
    });
    runs.pickUp(pass.id);
    await waitFor(() => !runs.active(pass.id));

    expect(copyOf(pass.id).wait).toBeNull();
    expect(checked).toEqual([]);
    expect(asked).toEqual([]);
    expect(copyOf(pass.id).verdict).toMatchObject({ failed: null, route: null });
  });
});
