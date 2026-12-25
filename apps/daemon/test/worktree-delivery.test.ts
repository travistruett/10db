import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  ANSWERER_HEADER,
  Answerer,
  BatchDto,
  BatchStartResult,
  DaemonEvent,
  EventType,
  InboxItemDto,
  ProjectDto,
  PersonDto,
  TaskDto,
  WorkstreamDto,
  WorkstreamSummaryDto,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { parseWorktreeList } from '../src/git';
import { FakeAdapter, type FakeScriptBook } from '../src/sessions';
import { apiClient } from './api-client';
import { FakeGh } from './fake-gh';
import {
  createTempClone,
  createTempRepoWithOrigin,
  githubOrigin,
  isolatedGitEnv,
  NETWORK_ENV,
  tempDir,
  waitForAsync,
} from './fixtures';
import { saveSlackWorkspace, setProjectSlack } from '../src/stakeholders';
import { startDaemonWithProfiles } from './daemon-with-profiles';

const TITLES = ['Alpha', 'Beta', 'Gamma'] as const;
const fileOf = (title: string) => `src/ui/${title.toLowerCase()}.txt`;

/**
 * Each lane writes and commits its own file in the `ui` area, then asks a question routed to a
 * stakeholder and waits for the answer while it still holds its claim, so the test sees all three
 * lanes running at once.
 */
function lane(title: string): FakeScriptBook[string][number] {
  const path = fileOf(title);
  const op = title.toLowerCase().padEnd(8, '0');
  return [
    { do: 'tool', toolName: 'Write', input: { file_path: path, content: `${path}\n` } },
    {
      do: 'mcp',
      tool: 'commit',
      args: { opId: `op-${op}-c`, paths: [path], message: `Add ${path}` },
    },
    {
      do: 'mcp',
      tool: 'ask_human',
      args: {
        opId: `op-${op}-q`,
        category: 'design',
        topic: 'Shipping',
        question: `Ship ${title} as it is?`,
        options: [
          { label: 'Yes', description: '' },
          { label: 'No', description: '' },
        ],
        assume: 'Yes',
        undo: 'Revert the commit',
      },
    },
    // The question never stops the lane; the test holds each lane here until all three have asked.
    { do: 'await_signal', name: 'answered' },
    { do: 'turn_complete' },
  ];
}
// A lane asks, goes ahead on its assumption, and ends its step once the test lets it.
const BOOK: FakeScriptBook = Object.fromEntries(TITLES.map((t) => [t, [lane(t)]]));

let data: { path: string; cleanup(): void };
let worktrees: { path: string; cleanup(): void };
let remote: ReturnType<typeof createTempRepoWithOrigin>;
let network: ReturnType<typeof githubOrigin>;
let gh: FakeGh;
let daemon: RunningDaemon | null = null;
beforeEach(() => {
  data = tempDir('worktree-daemon');
  worktrees = tempDir('worktrees');
  remote = createTempRepoWithOrigin();
  network = githubOrigin(remote.repo.path, remote.origin.path);
  gh = new FakeGh();
});
afterEach(async () => {
  await daemon?.stop();
  daemon = null;
  remote.cleanup();
  network.cleanup();
  worktrees.cleanup();
  data.cleanup();
});

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv() })
    .toString()
    .trim();

async function start(gateCommand = 'true', maxLanes = 3) {
  const adapter = new FakeAdapter(BOOK);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter,
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    gh,
    networkEnv: () => ({ ...NETWORK_ENV, GIT_CONFIG_GLOBAL: network.global }),
    worktreeRoot: worktrees.path,
  });
  const running = daemon;
  const api = apiClient(running.url, running.token);
  const project = await api.post('/projects', ProjectDto, {
    name: 'shop',
    repoPath: remote.repo.path,
    gateCommand,
    defaultRigor: 'light',
    maxLanes,
    areas: [{ name: 'ui', globs: ['src/ui/**'] }],
    delivery: 'pull_request',
    prTitlePrefix: 'feat(app)',
    workspaceMode: 'worktree',
  });
  // A question reaches a person only through a workspace the project is bound to.
  running.state.write((ctx) => {
    saveSlackWorkspace(ctx, { teamId: 'T1', teamName: 'Acme' });
    setProjectSlack(ctx, project.id, 'T1');
  });
  // A question routed to a person raises a card the lane never waits on.
  const person = await api.post('/people', PersonDto, {
    handle: 'ana',
    name: 'Ana',
    slack: [{ teamId: 'T1', userId: 'U1', sendMode: 'review', dailyLimit: 10 }],
  });
  await api.put(`/projects/${project.id}/routing-rules`, z.unknown(), {
    rules: [{ category: 'design', area: null, personId: person.id }],
  });
  const tasks: TaskDto[] = [];
  for (const title of TITLES)
    tasks.push(
      await api.post(`/projects/${project.id}/tasks`, TaskDto, {
        title,
        acceptanceCriteria: ['it exists'],
        areas: ['ui'],
      }),
    );
  /** The raw answer, for a status the typed client would throw on. */
  const request = (method: string, path: string, body: unknown) =>
    fetch(`${running.url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${running.token}`,
        [ANSWERER_HEADER]: Answerer.Builder,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  /** Waits for one open question from each named lane and answers them all. */
  const answerQuestions = async (titles: readonly string[]) => {
    const asked = await waitForAsync(async () => {
      const open = (await api.get('/inbox?state=OPEN', z.array(InboxItemDto))).filter(
        (i) => i.kind === 'question',
      );
      return open.length === titles.length ? open : undefined;
    }, 30_000);
    // The whole question opens each card's body; its title is only a short form of it.
    expect(asked.map((i) => i.body.split('\n')[0]).sort()).toEqual(
      titles.map((t) => `Ship ${t} as it is?`),
    );
    for (const item of asked)
      await api.post(`/inbox/${item.id}/answer`, z.unknown(), { choice: 'Yes' });
    adapter.signal('answered');
  };
  return { api, project, tasks, request, answerQuestions, adapter };
}

describe('worktree mode through the daemon', () => {
  it('runs three tasks at once in three worktrees, ships three PRs and leaves the main checkout as it was', async () => {
    const { api, project, tasks, answerQuestions } = await start();
    const main = remote.repo.path;
    // The builder works on a branch of their own, with an edit not yet committed.
    git(main, 'switch', '-q', '-c', 'mine');
    writeFileSync(join(main, 'README.md'), '# fixture, edited by hand\n');
    const snapshot = () => ({
      head: git(main, 'rev-parse', 'HEAD'),
      branch: git(main, 'symbolic-ref', 'HEAD'),
      index: git(main, 'ls-files', '-s'),
      status: git(main, 'status', '--porcelain'),
      readme: readFileSync(join(main, 'README.md')),
    });
    const before = snapshot();

    // One start each: tasks started together would share a copy.
    const started: BatchDto[] = [];
    for (const task of tasks)
      started.push(
        ...(await api.post(`/projects/${project.id}/batches`, BatchStartResult, {
          title: task.title,
          taskIds: [task.id],
        })),
      );
    expect(started.map((b) => b.state)).toEqual(['CUTTING', 'CUTTING', 'CUTTING']);
    expect(started.map((b) => b.title).sort()).toEqual([...TITLES]);

    await answerQuestions(TITLES);
    const shipped = await waitForAsync(async () => {
      const batches = await api.get(`/projects/${project.id}/batches`, z.array(BatchDto));
      // A shipped batch's worktree is removed after SHIPPED; its path clears once it is gone.
      return batches.length === 3 &&
        batches.every((b) => b.state === 'SHIPPED' && b.worktreePath === null)
        ? batches
        : undefined;
    }, 60_000);

    // The three lanes held `ui` at the same time: every claim was taken before any was released.
    const events = await api.get('/events?after=0&limit=1000', z.array(DaemonEvent));
    const firstRelease = events.findIndex((e) => e.type === EventType.ClaimReleased);
    expect(firstRelease).toBeGreaterThan(-1);
    expect(
      events
        .slice(0, firstRelease)
        .filter((e) => e.type === EventType.ClaimAcquired && e.data['name'] === 'ui'),
    ).toHaveLength(3);

    // Three pull requests, one per task, each from its own branch.
    const creates = gh.prCreates();
    expect(creates.map((c) => c.title).sort()).toEqual([
      'feat(app): alpha',
      'feat(app): beta',
      'feat(app): gamma',
    ]);
    expect(new Set(creates.map((c) => c.head)).size).toBe(3);
    expect(creates.map((c) => c.head).sort()).toEqual(shipped.map((b) => b.branch).sort());

    // Each branch on origin holds its own task's file and not the others'.
    const onOrigin = git(
      remote.origin.path,
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads/10db/',
    )
      .split('\n')
      .filter(Boolean);
    expect(onOrigin).toHaveLength(3);
    for (const batch of shipped) {
      const files = git(remote.origin.path, 'ls-tree', '-r', '--name-only', batch.branch ?? '')
        .split('\n')
        .filter((f) => f.startsWith('src/'));
      expect(files).toEqual([fileOf(batch.title)]);
    }

    // No worktree is left: git lists only the main checkout, and the root holds only the project's
    // empty directory beside the marker that keeps Spotlight out.
    const listed = parseWorktreeList(git(main, 'worktree', 'list', '--porcelain', '-z') + '\0');
    expect(listed.map((e) => e.path)).toEqual([realpathSync(main)]);
    const levels = readdirSync(worktrees.path);
    expect(levels).toHaveLength(1);
    const level = join(worktrees.path, levels[0] ?? '');
    const entries = readdirSync(level);
    expect(entries).toContain('.metadata_never_index');
    const projectDirs = entries.filter((e) => e !== '.metadata_never_index');
    expect(projectDirs).toHaveLength(1);
    expect(readdirSync(join(level, projectDirs[0] ?? ''))).toEqual([]);

    // The main checkout is exactly as the builder left it.
    expect(snapshot()).toEqual(before);
    expect(before.branch).toBe('refs/heads/mine');
  }, 90_000);

  it("gates a task's work merged with main as origin has it now, not as it was cut, and ships the merge", async () => {
    // The gate passes only where a teammate's newer commit on main is in the worktree.
    const { api, project, tasks, adapter } = await start('test -f src/teammate.txt');
    const alpha = tasks[0];
    if (!alpha) throw new Error('no task');
    const [started] = await api.post(`/projects/${project.id}/batches`, BatchStartResult, {
      title: 'Alpha',
      taskIds: [alpha.id],
    });
    if (!started) throw new Error('no batch');

    // While the lane is held after its question, the teammate's change lands on main.
    const [question] = await waitForAsync(async () => {
      const open = (await api.get('/inbox?state=OPEN', z.array(InboxItemDto))).filter(
        (i) => i.kind === 'question',
      );
      return open.length === 1 ? open : undefined;
    }, 30_000);
    const teammate = createTempClone(remote.origin.path);
    let landed: string;
    try {
      mkdirSync(join(teammate.path, 'src'), { recursive: true });
      writeFileSync(join(teammate.path, 'src', 'teammate.txt'), 'later on main\n');
      git(teammate.path, 'add', 'src/teammate.txt');
      git(teammate.path, 'commit', '-q', '-m', 'Add the teammate file');
      git(teammate.path, 'push', '-q', 'origin', 'main');
      landed = git(teammate.path, 'rev-parse', 'HEAD');
    } finally {
      teammate.cleanup();
    }
    await api.post(`/inbox/${question?.id ?? ''}/answer`, z.unknown(), { choice: 'Yes' });
    adapter.signal('answered');

    const settled = await waitForAsync(async () => {
      const batch = (await api.get(`/projects/${project.id}/batches`, z.array(BatchDto))).find(
        (b) => b.id === started.id,
      );
      return batch?.state === 'SHIPPED' || batch?.state === 'FAILED' ? batch : undefined;
    }, 60_000);
    expect(settled.state).toBe('SHIPPED');
    expect(settled.baseSha).toBe(landed);

    // The pushed branch is the lane's commit merged with main: the commit the gate passed on.
    const tip = git(remote.origin.path, 'rev-parse', `refs/heads/${settled.branch ?? ''}`);
    const [ownCommit, second] = git(remote.origin.path, 'log', '-1', '--format=%P', tip).split(' ');
    expect(second).toBe(landed);
    expect(git(remote.origin.path, 'log', '-1', '--format=%s', ownCommit ?? '')).toBe(
      `Add ${fileOf('Alpha')}`,
    );
    expect(
      git(remote.origin.path, 'ls-tree', '-r', '--name-only', tip)
        .split('\n')
        .filter((f) => f.startsWith('src/')),
    ).toEqual([fileOf('Alpha'), 'src/teammate.txt'].sort());
  }, 90_000);
});

describe('holding a queued task in worktree mode', () => {
  it('keeps its worktree while held, and removing it deletes the worktree and its branch', async () => {
    // One lane: Alpha runs and Beta waits for it, queued in a worktree of its own.
    const { api, project, tasks, request, answerQuestions } = await start('true', 1);
    const main = remote.repo.path;
    for (const task of tasks.slice(0, 2))
      await api.post(`/projects/${project.id}/batches`, BatchStartResult, {
        title: task.title,
        taskIds: [task.id],
      });
    const queued = await waitForAsync(async () => {
      const batches = await api.get(`/projects/${project.id}/batches`, z.array(BatchDto));
      const runs = await api.get('/workstreams', z.array(WorkstreamSummaryDto));
      const waiting = runs.filter((w) => w.state === 'QUEUED');
      return batches.length === 2 &&
        batches.every((b) => b.state === 'OPEN') &&
        waiting.length === 1
        ? waiting[0]
        : undefined;
    }, 30_000);
    const batchOf = async () =>
      (await api.get(`/projects/${project.id}/batches`, z.array(BatchDto))).find(
        (b) => b.id === queued.batchId,
      );
    const cut = await batchOf();
    const path = cut?.worktreePath ?? '';
    const branch = cut?.branch ?? '';
    expect(existsSync(path)).toBe(true);
    expect(git(main, 'branch', '--list', branch)).not.toBe('');

    // Hold: it leaves the queue, and its batch, worktree and branch stay.
    const held = await api.post(`/tasks/${queued.taskId}/hold`, WorkstreamDto);
    expect(held).toMatchObject({ id: queued.id, state: 'HELD' });
    expect((await batchOf())?.state).toBe('OPEN');
    expect(existsSync(path)).toBe(true);

    // Start again: the same run is queued, in the same batch.
    const again = await request('POST', `/tasks/${queued.taskId}/start`, {});
    expect(again.status).toBe(201);
    expect(WorkstreamDto.parse(await again.json())).toMatchObject({
      id: queued.id,
      state: 'QUEUED',
      batchId: queued.batchId,
    });
    await api.post(`/tasks/${queued.taskId}/hold`, WorkstreamDto);

    // Remove: the batch closes, and its worktree and branch go.
    const removed = await request('POST', `/tasks/${queued.taskId}/remove`, {});
    expect(removed.status).toBe(200);
    const closed = await waitForAsync(async () => {
      const batch = await batchOf();
      return batch?.state === 'CLOSED' && batch.worktreePath === null ? batch : undefined;
    }, 30_000);
    expect(closed.state).toBe('CLOSED');
    expect(existsSync(path)).toBe(false);
    expect(git(main, 'branch', '--list', branch)).toBe('');
    expect(
      parseWorktreeList(git(main, 'worktree', 'list', '--porcelain', '-z') + '\0').map(
        (e) => e.path,
      ),
    ).not.toContain(path);

    // The other task is unaffected and ships.
    const other = tasks.slice(0, 2).find((t) => t.id !== queued.taskId);
    await answerQuestions([other?.title ?? '']);
    await waitForAsync(async () => {
      const batches = await api.get(`/projects/${project.id}/batches`, z.array(BatchDto));
      return batches.some((b) => b.state === 'SHIPPED') ? true : undefined;
    }, 60_000);
  }, 120_000);
});

describe('worktree mode settings through a real store', () => {
  it('PATCH holds a copy default only while a local project can make copies', async () => {
    const { project, request } = await start();
    const named = await request('PATCH', `/projects/${project.id}`, {
      delivery: 'local',
      workspaceMode: 'worktree',
    });
    expect(named.status).toBe(400);
    expect(await named.text()).toContain('gate command');
    // Leaving pull requests returns a copy default to the folder in the same write.
    const left = await request('PATCH', `/projects/${project.id}`, { delivery: 'local' });
    expect(left.status).toBe(200);
    expect(ProjectDto.parse(await left.json())).toMatchObject({ workspaceMode: 'shared' });
    const copies = await request('PATCH', `/projects/${project.id}`, {
      localCopies: true,
      workspaceMode: 'worktree',
    });
    expect(copies.status).toBe(200);
    expect(ProjectDto.parse(await copies.json())).toMatchObject({
      workspaceMode: 'worktree',
      copyTeardownCommand: null,
    });
    const gateless = await request('PATCH', `/projects/${project.id}`, { gateCommand: null });
    expect(gateless.status).toBe(200);
    expect(ProjectDto.parse(await gateless.json())).toMatchObject({ workspaceMode: 'shared' });
  });

  it('PATCH changes the default mode while a batch is unfinished', async () => {
    const { api, project, tasks, request, answerQuestions } = await start();
    const [alpha] = tasks;
    if (!alpha) throw new Error('no Alpha task');
    await api.post(`/projects/${project.id}/batches`, BatchStartResult, {
      title: 'Alpha',
      taskIds: [alpha.id],
    });
    // The lane waits on its question, so its batch is OPEN for as long as the test needs.
    await waitForAsync(async () =>
      (await api.get('/inbox?state=OPEN', z.array(InboxItemDto))).some((i) => i.kind === 'question')
        ? true
        : undefined,
    );
    const res = await request('PATCH', `/projects/${project.id}`, { workspaceMode: 'shared' });
    // The project's mode is only the default for new tasks, so work in flight doesn't block it.
    expect(res.status).toBe(200);
    expect(ProjectDto.parse(await res.json())).toMatchObject({ workspaceMode: 'shared' });
    await answerQuestions(['Alpha']);
  });
});
