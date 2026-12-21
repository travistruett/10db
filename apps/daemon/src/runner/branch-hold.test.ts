import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InboxKind } from '@10db/contracts';
import {
  acquireClaims,
  FOLDER_CLAIM,
  getTask,
  insertAssumption,
  activeClaims,
  approvedCallKeys,
  getWorkstream,
  getWorkstreamRow,
  insertBatch,
  insertInboxItem,
  listInbox,
  patchWorkstream,
  setWorkstreamNotice,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { isolatedGitEnv, tempDir, waitFor } from '../../test/fixtures';
import { createDeliveryJobs, heldLeftOutNotices } from '../delivery';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { recoverOnStartup, systemProcesses } from '../recovery';
import type { FakeScriptBook } from '../sessions';
import { raiseBuilderCheck } from './builder-check';
import { yieldClaimsWhileWaiting, yieldFolderWhileWaiting } from './claim-yield';

type FakeStep = FakeScriptBook[string][number][number];

let engine: TestEngine;
let worktrees: { path: string; cleanup(): void };
afterEach(async () => {
  await engine.close();
  worktrees.cleanup();
});

const curl: FakeStep = {
  do: 'tool',
  toolName: 'Bash',
  input: { command: 'curl -s https://example.com' },
};
const blocked: FakeStep = { do: 'mcp', tool: 'report_blocked', args: { reason: 'It needs it.' } };
const turn: FakeStep = { do: 'turn_complete' };

const firstCommit: FakeStep[] = [
  {
    do: 'tool',
    toolName: 'Write',
    input: { file_path: 'src/api/a.txt', content: 'a' },
  },
  {
    do: 'mcp',
    tool: 'commit',
    args: { opId: 'op-held-0001', paths: ['src/api/a.txt'], message: 'work' },
  },
];

/** A lane in a worktree project that commits one file, has a call skipped and reports blocked. */
async function blockedLane(extra: readonly FakeStep[], commits = true) {
  engine = await createTestEngine(
    {
      Alpha: [[...(commits ? firstCommit : []), ...extra, curl, blocked, turn]],
    },
    { workspaceMode: 'worktree', delivery: 'pull_request', prTitlePrefix: 'feat(app)' },
  );
  worktrees = tempDir('branch-hold-worktree');
  const path = join(worktrees.path, 'wt');
  execFileSync('git', ['-C', engine.repoPath, 'worktree', 'add', '-q', '-b', 'batch/one', path], {
    env: isolatedGitEnv(),
    stdio: 'pipe',
  });
  const batch = engine.state.write((ctx) => {
    const inserted = insertBatch(ctx, {
      projectId: engine.project.id,
      title: 'One task',
      baseBranch: 'main',
      worktreePath: realpathSync(path),
    });
    return transitionBatch(ctx, inserted.id, {
      to: 'OPEN',
      patch: { branch: 'batch/one', baseSha: 'x' },
    });
  });
  const { task, workstream } = engine.addTask('Alpha', ['api'], [], undefined, batch.id);
  engine.launch(workstream.id);
  await engine.runner.idle();
  const tip = () =>
    execFileSync('git', ['-C', path, 'rev-parse', 'HEAD'], {
      env: isolatedGitEnv(),
      encoding: 'utf8',
    }).trim();
  return { id: workstream.id, taskId: task.id, tip };
}

const heldCards = () =>
  listInbox(engine.store.db, { states: ['OPEN'] }).filter(
    (i) => i.kind === InboxKind.Flag && i.title.startsWith('A task stopped and is waiting on you'),
  );

const recover = () =>
  recoverOnStartup({
    state: engine.state,
    inbox: engine.inbox,
    git: createGit(),
    processes: systemProcesses,
    jobs: createDeliveryJobs(silentLogger),
    clock: engine.clock,
    maxRecoveryAttempts: 3,
    logger: silentLogger,
  });

// Value: protects=a run that reports itself blocked ends HELD on one card with its branch intact, frees
// its claims only when nothing uncommitted sits under them, and a restart keeps it so and charges it no
// attempt; fails_when=the run fails as before (its work taken out, rescues counted), a held run hands
// uncommitted files to another run, or a restart re-queues or fails it; why_new=core: claims and
// recovery; replaces a FAILED that rescues counted; no_claim=a lane-branch run's park (scheduler tests).
describe('a run that reports itself blocked', () => {
  it('ends HELD on its branch and frees its claims once its tree is clean', async () => {
    const { id, taskId, tip } = await blockedLane([], false);
    const before = tip();
    expect(getWorkstream(engine.store.db, id)).toMatchObject({
      state: 'HELD',
      currentSessionId: null,
      failureKind: null,
      recoveryAttempts: 0,
      nextAction: { kind: 'held', cause: 'blocked' },
    });
    expect(getWorkstreamRow(engine.store.db, id).leaseOwner).toBeNull();
    expect(heldCards()).toHaveLength(1);
    expect(heldCards()[0]?.body).toContain('curl -s https://example.com');
    await waitFor(() => activeClaims(engine.store.db, id).length === 0);

    await recover();
    expect(getWorkstreamRow(engine.store.db, id)).toMatchObject({
      state: 'HELD',
      recoveryAttempts: 0,
    });
    expect(heldCards()).toHaveLength(1);
    expect(tip()).toBe(before);

    // Run These Now approves the skipped call and queues the run again to go on.
    engine.state.write((ctx) => engine.runner.releaseHeld(ctx, id, { kind: 'approved' }))();
    expect(getWorkstreamRow(engine.store.db, id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'resume' },
    });
    expect(approvedCallKeys(engine.store.db, taskId)).toHaveLength(1);
  });

  it('keeps its claims while it has commits on its batch branch, even with a clean tree', async () => {
    const { id } = await blockedLane([]);
    const row = getWorkstreamRow(engine.store.db, id);
    if (row.nextAction.kind !== 'held') throw new Error('not held');
    const deps = { state: engine.state, git: createGit() };
    expect(await yieldClaimsWhileWaiting(deps, id, row.nextAction.inboxId)).toBe(false);
    expect(activeClaims(engine.store.db, id).length).toBeGreaterThan(0);
  });

  // Value: protects=a held run its batch left out (commits reverted) lets go of its claims once its tree
  // is clean; fails_when=the reverted commits still pin its claims for good; why_new=core: claims;
  // no_claim=a left-out run with an edit under its claims, which the test above keeps.
  it('lets go of its claims once its batch left it out and its tree is clean', async () => {
    const { id } = await blockedLane([]);
    const row = getWorkstreamRow(engine.store.db, id);
    if (row.nextAction.kind !== 'held') throw new Error('not held');
    const deps = { state: engine.state, git: createGit() };
    expect(await yieldClaimsWhileWaiting(deps, id, row.nextAction.inboxId)).toBe(false);
    engine.state.write((ctx) => {
      setWorkstreamNotice(ctx, id, heldLeftOutNotices.nothingToRevert());
    });
    expect(await yieldClaimsWhileWaiting(deps, id, row.nextAction.inboxId)).toBe(true);
    expect(activeClaims(engine.store.db, id)).toHaveLength(0);
  });

  it('keeps its claims while a file is left uncommitted under them, through a restart', async () => {
    const { id, tip } = await blockedLane([
      { do: 'tool', toolName: 'Write', input: { file_path: 'src/api/left.txt', content: 'x' } },
    ]);
    const before = tip();
    const row = getWorkstreamRow(engine.store.db, id);
    expect(row.state).toBe('HELD');
    const held = row.nextAction;
    if (held.kind !== 'held') throw new Error('not held');
    const deps = { state: engine.state, git: createGit() };
    expect(await yieldClaimsWhileWaiting(deps, id, held.inboxId)).toBe(false);
    expect(activeClaims(engine.store.db, id).length).toBeGreaterThan(0);

    await recover();
    expect(getWorkstreamRow(engine.store.db, id)).toMatchObject({
      state: 'HELD',
      recoveryAttempts: 0,
    });
    expect(activeClaims(engine.store.db, id).length).toBeGreaterThan(0);
    expect(heldCards()).toHaveLength(1);
    expect(tip()).toBe(before);
  });
});

// Value: protects=a run parked on a question before the upgrade becomes HELD on that card at the next start,
// keeping its claims over an uncommitted file, and its answer still re-queues it; fails_when=recovery queues
// it for a session with nothing to do, lets go of claims over uncommitted work, or loses its answer;
// why_new=core: recovery of runs parked before the upgrade; no_claim=check and plan cards (recovery tests).
describe('a run left in WAITING_HUMAN by an earlier daemon', () => {
  it('becomes held on its question card with its claims kept, and its answer re-queues it', async () => {
    engine = await createTestEngine({ Alpha: [[turn]] });
    worktrees = tempDir('branch-hold-unused');
    const { workstream } = engine.addTask('Alpha');
    const id = workstream.id;
    const card = engine.state.write((ctx) => {
      const acquired = acquireClaims(ctx, {
        projectId: engine.project.id,
        workstreamId: id,
        requests: [{ kind: 'area', name: 'api' }],
        leaseExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
      if (!acquired.ok) throw new Error('claim conflict');
      const item = insertInboxItem(ctx, {
        projectId: engine.project.id,
        kind: 'question',
        title: 'Which name?',
        body: '',
        options: [{ label: 'A', description: '' }],
        recommendation: null,
        category: 'product',
        urgency: 'normal',
        detail: null,
        foldKey: null,
        targets: [{ workstreamId: id, sessionId: null }],
      });
      for (const to of ['STARTING', 'RUNNING', 'WAITING_HUMAN'] as const)
        transitionWorkstream(ctx, id, { to, fence: null });
      patchWorkstream(ctx, id, null, {
        nextAction: { kind: 'answer', inboxId: item.id, providerSessionId: 'prov-1' },
      });
      return item;
    });
    mkdirSync(join(engine.repoPath, 'src/api'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/api/left.txt'), 'uncommitted\n');

    await recover();
    expect(getWorkstreamRow(engine.store.db, id)).toMatchObject({
      state: 'HELD',
      currentSessionId: null,
      nextAction: {
        kind: 'held',
        cause: 'one_way_door',
        inboxId: card.id,
        providerSessionId: 'prov-1',
      },
    });
    expect(activeClaims(engine.store.db, id).length).toBeGreaterThan(0);

    engine.inbox.answer(card.id, { choice: 'A' });
    expect(getWorkstreamRow(engine.store.db, id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'answer', inboxId: card.id, providerSessionId: 'prov-1' },
    });

    // A finished run waiting on its check keeps that card though an older assumed question is still open.
    const beside = engine.addTask('Alpha').workstream.id;
    const { check, assumed } = engine.state.write((ctx) => {
      const task = getTask(ctx.tx, getWorkstreamRow(ctx.tx, beside).taskId);
      const question = insertInboxItem(ctx, {
        projectId: engine.project.id,
        kind: 'question',
        title: 'Which colour?',
        body: '',
        options: [{ label: 'Blue', description: '' }],
        recommendation: null,
        category: 'product',
        urgency: 'normal',
        detail: null,
        foldKey: null,
        targets: [{ workstreamId: beside, sessionId: null }],
      });
      insertAssumption(ctx, {
        projectId: engine.project.id,
        taskId: task.id,
        workstreamId: beside,
        category: 'product',
        topic: null,
        question: 'Which colour?',
        options: ['Blue'],
        assumed: 'Blue',
        undo: null,
        inboxId: question.id,
      });
      const checkCard = raiseBuilderCheck(ctx, {
        workstreamId: beside,
        projectId: engine.project.id,
        taskTitle: task.title,
        baseHead: 'a'.repeat(40),
        head: 'b'.repeat(40),
        commits: [],
        evalLines: [],
      });
      for (const to of ['STARTING', 'RUNNING', 'VERIFYING', 'WAITING_HUMAN'] as const)
        transitionWorkstream(ctx, beside, { to, fence: null });
      patchWorkstream(ctx, beside, null, {
        nextAction: { kind: 'builder_review', inboxId: checkCard.id },
      });
      return { check: checkCard, assumed: question };
    });
    await recover();
    expect(getWorkstreamRow(engine.store.db, beside)).toMatchObject({
      state: 'HELD',
      nextAction: { kind: 'builder_review', inboxId: check.id },
    });
    expect(assumed.id).not.toBe(check.id);
  });
});

describe('a run waiting on the builder in Your folder', () => {
  it('lets the folder go once nothing is left uncommitted under its claims, keeping its area', async () => {
    engine = await createTestEngine({ Alpha: [[turn]] });
    worktrees = tempDir('branch-hold-folder');
    const { workstream } = engine.addTask('Alpha', ['api']);
    const id = workstream.id;
    engine.state.write((ctx) => {
      const held = acquireClaims(ctx, {
        projectId: engine.project.id,
        workstreamId: id,
        requests: [FOLDER_CLAIM, { kind: 'area', name: 'api' }],
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      if (!held.ok) throw new Error('the claims were refused');
      for (const to of ['STARTING', 'RUNNING', 'VERIFYING', 'WAITING_HUMAN'] as const)
        transitionWorkstream(ctx, id, { to, fence: null });
    });
    const deps = { state: engine.state, git: createGit() };
    const claims = () =>
      activeClaims(engine.store.db, id)
        .map((c) => c.name)
        .toSorted();
    const edit = join(engine.repoPath, 'src/api/left.txt');
    mkdirSync(join(engine.repoPath, 'src/api'), { recursive: true });
    writeFileSync(edit, 'half done\n');

    expect(await yieldFolderWhileWaiting(deps, id)).toBe(false);
    expect(claims()).toEqual(['api', 'folder']);

    rmSync(edit);
    expect(await yieldFolderWhileWaiting(deps, id)).toBe(true);
    expect(claims()).toEqual(['api']);
    expect(await yieldFolderWhileWaiting(deps, id)).toBe(false);
  });
});
