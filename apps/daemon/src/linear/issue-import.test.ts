import { ConflictError, LinearSkipReason, type ProjectDto } from '@10db/contracts';
import {
  createTestStore,
  deleteBoardColumn,
  getTask,
  getTaskByExternal,
  insertWorkstream,
  listBoardColumns,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { proposeCandidates } from '../team';
import { createLinearIssueImport, type LinearIssueImport } from './issue-import';
import { LinearKeyUnusableError } from './read-service';

const KEY = 'lin_api_made_up_key';

interface FakeIssue {
  readonly id: string;
  readonly key: string;
  readonly body: string | null;
  readonly type?: string;
  readonly blockedBy?: readonly string[];
  readonly archived?: boolean;
}

const DONE_WHEN = '**Done when** — the made-up page loads.';

function node(issue: FakeIssue): Record<string, unknown> {
  const page = { hasNextPage: false, endCursor: null };
  return {
    id: issue.id,
    identifier: issue.key,
    title: `Made-up ${issue.key}`,
    description: issue.body,
    url: `https://linear.app/sample/issue/${issue.key}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    archivedAt: issue.archived === true ? '2026-01-02T00:00:00.000Z' : null,
    state: { name: 'Todo', type: issue.type ?? 'unstarted' },
    assignee: null,
    project: null,
    projectMilestone: null,
    parent: null,
    labels: { nodes: [], pageInfo: page },
    children: { nodes: [], pageInfo: page },
    inverseRelations: {
      nodes: (issue.blockedBy ?? []).map((blocker) => ({
        type: 'blocks',
        issue: { identifier: blocker, state: { type: 'started' } },
      })),
      pageInfo: page,
    },
  };
}

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
  readonly query: string;
}

function fakeLinear(issues: readonly FakeIssue[]): { send: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const send: typeof fetch = (input, init) => {
    const body = z
      .object({ query: z.string(), variables: z.record(z.string(), z.unknown()).optional() })
      .parse(JSON.parse(typeof init?.body === 'string' ? init.body : '{}'));
    seen.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      authorization: new Headers(init?.headers).get('Authorization'),
      query: body.query,
    });
    const ids = z.array(z.string()).parse(body.variables?.['ids'] ?? []);
    const nodes = issues.filter((issue) => ids.includes(issue.id)).map(node);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
        }),
        { status: 200 },
      ),
    );
  };
  return { send, seen };
}

function missing(): never {
  throw new Error('the task was not made');
}

let store: Store;
let closeStore: () => void;
let state: StateStore;
let project: ProjectDto;

beforeEach(() => {
  ({ store, close: closeStore } = createTestStore());
  state = createStateStore(store, createEventBus());
  project = seedProject(store, { name: 'import' });
});

afterEach(() => {
  closeStore();
});

function importer(send: typeof fetch, keys?: { useKey: () => Promise<never> }): LinearIssueImport {
  return createLinearIssueImport({
    state,
    keys: {
      keyed: () => true,
      useKey: keys?.useKey ?? (() => Promise.resolve({ apiKey: KEY, current: () => true })),
    },
    send,
    areasFor: () => Promise.resolve(['api']),
  });
}

const base: readonly FakeIssue[] = [
  { id: 'u-1', key: 'SMP-1', body: DONE_WHEN },
  { id: 'u-2', key: 'SMP-2', body: DONE_WHEN, blockedBy: ['SMP-1'] },
  { id: 'u-3', key: 'SMP-3', body: 'No criteria here.' },
  { id: 'u-4', key: 'SMP-4', body: DONE_WHEN, type: 'completed' },
  { id: 'u-5', key: 'SMP-5', body: DONE_WHEN, archived: true },
  // Two issues that block each other.
  { id: 'u-6', key: 'SMP-6', body: DONE_WHEN, blockedBy: ['SMP-7'] },
  { id: 'u-7', key: 'SMP-7', body: DONE_WHEN, blockedBy: ['SMP-6'] },
  { id: 'u-8', key: 'SMP-8', body: DONE_WHEN },
];

describe('importing Linear issues as tasks', () => {
  it('writes linked, ordered, parked tasks, skips with a reason, and never writes to Linear', async () => {
    const linear = fakeLinear(base);
    const result = await importer(linear.send).importIssues(project.id, {
      park: true,
      issues: [
        ...base.filter(({ id }) => id !== 'u-8').map(({ id }) => ({ id })),
        { id: 'u-gone' },
      ],
    });

    expect(result.parkedIn).toBe('Icebox');
    expect(result.created.map(({ key }) => key).sort()).toEqual([
      'SMP-1',
      'SMP-2',
      'SMP-6',
      'SMP-7',
    ]);
    const reasons = Object.fromEntries(result.skipped.map((s) => [s.id, s.reason]));
    expect(reasons).toEqual({
      'u-3': LinearSkipReason.NoCriteria,
      'u-4': LinearSkipReason.Closed,
      'u-5': LinearSkipReason.Gone,
      'u-gone': LinearSkipReason.Gone,
    });
    // One blocker edge of the two-issue cycle is left out and named; the other stands.
    expect(result.leftOutEdges).toHaveLength(1);

    const second = result.created.find(({ key }) => key === 'SMP-2');
    const first = result.created.find(({ key }) => key === 'SMP-1');
    expect(second && getTask(state.db, second.taskId).dependsOn).toEqual([first?.taskId]);
    const one = getTask(state.db, first?.taskId ?? missing());
    expect(one).toMatchObject({
      external: { id: 'SMP-1', issueId: 'u-1' },
      acceptanceCriteria: ['the made-up page loads.'],
      areas: ['api'],
    });
    expect(one.boardColumnId).not.toBeNull();

    // Parked tasks are not Auto-start candidates; the same tasks on the board are.
    expect(proposeCandidates(state.db, project.id, 0).candidates).toEqual([]);
    const onBoard = await importer(linear.send).importIssues(project.id, {
      park: false,
      issues: [{ id: 'u-8' }, { id: 'u-1' }],
    });
    expect(onBoard.skipped.map((s) => s.reason)).toEqual([LinearSkipReason.AlreadyTask]);
    expect(proposeCandidates(state.db, project.id, 0).candidates.map((c) => c.task.id)).toEqual(
      onBoard.created.map((c) => c.taskId),
    );
    // Only Linear's own host, only the key, only reads.
    for (const call of linear.seen) {
      expect(call.url).toBe('https://api.linear.app/graphql');
      expect(call.authorization).toBe(KEY);
      expect(call.query).not.toMatch(/mutation/iu);
    }
  });

  it('puts the builder criteria on an issue that names none, and an issue is one task when two imports race', async () => {
    const { send } = fakeLinear(base);
    const run = importer(send);
    const requests = [
      run.importIssues(project.id, {
        park: false,
        issues: [{ id: 'u-1' }, { id: 'u-3', criteria: ['Works on the made-up page'] }],
      }),
      run.importIssues(project.id, {
        park: false,
        issues: [{ id: 'u-1' }, { id: 'u-3', criteria: ['Works on the made-up page'] }],
      }),
    ];
    const results = await Promise.all(requests);
    expect(results.flatMap((r) => r.created)).toHaveLength(2);
    expect(results.flatMap((r) => r.skipped).map((s) => s.reason)).toEqual([
      LinearSkipReason.AlreadyTask,
      LinearSkipReason.AlreadyTask,
    ]);
    const three = getTaskByExternal(state.db, project.id, {
      kind: 'linear',
      id: 'SMP-3',
    });
    expect(three?.acceptanceCriteria).toEqual(['Works on the made-up page']);
  });

  it('imports nothing and never reaches Linear when the key is refused', async () => {
    const linear = fakeLinear(base);
    const run = importer(linear.send, {
      useKey: () => Promise.reject(new LinearKeyUnusableError('was refused by Linear')),
    });
    await expect(
      run.importIssues(project.id, { park: false, issues: [{ id: 'u-1' }] }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(linear.seen).toEqual([]);
    expect(getTaskByExternal(state.db, project.id, { kind: 'linear', id: 'SMP-1' })).toBeNull();
  });

  it('undoes what never started, in one write, and names what stayed', async () => {
    const run = importer(fakeLinear(base).send);
    // The first is on the board, so it can start; the second waits on it, found as an open task here.
    const one = await run.importIssues(project.id, { park: false, issues: [{ id: 'u-1' }] });
    const two = await run.importIssues(project.id, { park: true, issues: [{ id: 'u-2' }] });
    const first = one.created[0]?.taskId;
    const second = two.created[0]?.taskId;
    expect(second && getTask(state.db, second).dependsOn).toEqual([first]);
    store.write((ctx) =>
      insertWorkstream(ctx, first ?? missing(), { first: { model: 'sonnet', effort: 'low' } }),
    );
    const undone = run.undo(project.id, [first ?? missing(), second ?? missing()]);
    // The started task stays, and the one waiting on it is removable: nothing waits on that.
    expect(undone.removed).toEqual([second]);
    expect(undone.kept).toEqual([{ taskId: first, reason: 'started' }]);
    expect(getTask(state.db, second ?? missing()).status).toBe('cancelled');
  });

  it('skips an issue that cannot become a task with its own reason, and imports the rest', async () => {
    const issues: readonly FakeIssue[] = [
      { id: 'u-1', key: 'SMP-1', body: DONE_WHEN },
      // A readable id past the link's limit: nothing about this issue can be stored.
      { id: 'u-long', key: `SMP-${'9'.repeat(70)}`, body: DONE_WHEN },
      // A control character in the why is cleaned away, not refused.
      { id: 'u-ctl', key: 'SMP-9', body: `**Why:** Made\u0008 up.\n\n${DONE_WHEN}` },
    ];
    const result = await importer(fakeLinear(issues).send).importIssues(project.id, {
      park: true,
      issues: issues.map(({ id }) => ({ id })),
    });
    expect(result.created.map(({ key }) => key).sort()).toEqual(['SMP-1', 'SMP-9']);
    expect(result.skipped).toEqual([
      {
        id: 'u-long',
        key: `SMP-${'9'.repeat(70)}`,
        reason: LinearSkipReason.Unusable,
        taskId: null,
      },
    ]);
    expect(getTaskByExternal(state.db, project.id, { kind: 'linear', id: 'SMP-9' })?.why).toBe(
      'Made up.',
    );
  });

  it('finds an issue that moved to another team by its own id, not only its key', async () => {
    const run = importer(fakeLinear([{ id: 'u-1', key: 'NEW-1', body: DONE_WHEN }]).send);
    const first = await importer(fakeLinear(base).send).importIssues(project.id, {
      park: true,
      issues: [{ id: 'u-1' }],
    });
    const again = await run.importIssues(project.id, { park: true, issues: [{ id: 'u-1' }] });
    expect(again.created).toEqual([]);
    expect(again.skipped).toEqual([
      {
        id: 'u-1',
        key: 'NEW-1',
        reason: LinearSkipReason.AlreadyTask,
        taskId: first.created[0]?.taskId,
      },
    ]);
  });

  it('makes an Icebox for a project that has no column, so a parked import is always held', async () => {
    store.write((ctx) => {
      for (const column of listBoardColumns(ctx.tx, project.id))
        deleteBoardColumn(ctx, column.id, { moveTasksTo: 'planned' });
    });
    expect(listBoardColumns(state.db, project.id)).toEqual([]);
    const result = await importer(fakeLinear(base).send).importIssues(project.id, {
      park: true,
      issues: [{ id: 'u-1' }],
    });
    expect(result.parkedIn).toBe('Icebox');
    expect(listBoardColumns(state.db, project.id).map((c) => c.name)).toEqual(['Icebox']);
    expect(getTask(state.db, result.created[0]?.taskId ?? missing()).boardColumnId).not.toBeNull();
  });
});
