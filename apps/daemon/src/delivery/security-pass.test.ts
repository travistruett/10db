import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AccountKind,
  BatchState,
  projectHarness,
  RiskKindKey,
  signInHarnessOf,
  StepRole,
  TaskKindSource,
  WorkspaceMode,
  WorkstreamFailure,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type TaskDto,
} from '@10db/contracts';
import {
  getAccountRow,
  getBatch,
  getLocalCopy,
  getProject,
  getTask,
  listWorkstreams,
  patchProject,
  patchTask,
  patchWorkstream,
  seedAccount,
} from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { NOTICE_KEY } from './notices';
import { REVIEW_DIFF_BYTES, type ReviewDeps } from './review-question';

// Core: what 10db lets out of the Mac. A batch that calls for a security review is asked about once, whole,
// before its branch is pushed or landed, and nothing leaves while the question has no answer.

type Ask = Parameters<ReviewDeps['adapter']['complete']>[0];

const GUIDANCE = '.claude/claude-security-guidance.md';

const FINDINGS = JSON.stringify({
  findings: [
    {
      class: 'shell-injection',
      location: 'src/api/alpha.txt:1',
      text: 'runs input',
      blocking: true,
    },
    {
      class: 'shell-injection',
      location: 'src/ui/beta.txt:1',
      text: 'runs a name',
      blocking: true,
    },
    { class: 'verbose-log', location: null, text: 'logs too much', blocking: false },
  ],
});

let h: DeliveryHarness;

function called(task: TaskDto): TaskDto {
  h.state.write((w) =>
    patchTask(w, task.id, {
      kinds: [{ key: RiskKindKey.Security, source: TaskKindSource.Builder }],
    }),
  );
  return task;
}

const runs = (batchId: BatchId) => listWorkstreams(h.store.db, { batchId });

/** Settles every unfinished run as DONE, which ships the batch. */
async function finish(batchId: BatchId): Promise<BatchDto> {
  for (const ws of runs(batchId))
    if (ws.state !== WorkstreamState.Done) h.settle(ws.id, WorkstreamState.Done);
  await h.jobs.idle();
  return getBatch(h.store.db, batchId);
}

/** A batch of a security task and an ordinary one, each with its commit, in a project whose base has guidance. */
async function openBatch(): Promise<BatchDto> {
  h.teammatePush('main', GUIDANCE, 'Never build a shell command from input.\n');
  const alpha = called(h.addTask('Alpha', { areas: ['api'] }));
  const beta = h.addTask('Beta', { areas: ['ui'] });
  const started = h.only(
    h.starter.startBatch(h.project.id, { title: 'Greetings', taskIds: [alpha.id, beta.id] }),
  );
  await h.jobs.idle();
  h.commit('src/api/alpha.txt', 'alpha change\n');
  h.commit('src/ui/beta.txt', 'beta change\n');
  return getBatch(h.store.db, started.id);
}

const pushed = (batch: BatchDto): string => h.origin$('branch', '--list', batch.branch ?? '');

describe("a batch's security pass", () => {
  it.each([AccountKind.ClaudeSubscription, AccountKind.CodexSignin])(
    'asks once about the whole batch on a %s account, files one fix by class, and ships the fix without asking again',
    async (kind) => {
      const asks: Ask[] = [];
      h = createDeliveryHarness(
        {},
        {
          review: (ask) => {
            asks.push(ask);
            return Promise.resolve(FINDINGS);
          },
        },
      );
      if (kind === AccountKind.CodexSignin) {
        const account = seedAccount(h.store, { kind, label: 'ChatGPT plan' });
        h.state.write((w) => patchProject(w, h.project.id, { accountId: account.id }));
      }
      const batch = await openBatch();
      const first = runs(batch.id);

      const ended = await finish(batch.id);
      expect(h.cards()).toEqual([]);
      expect(ended).toMatchObject({ state: BatchState.Open, failure: null });

      const ask = h.only(asks);
      expect(ask.prompt).toContain('+alpha change');
      expect(ask.prompt).toContain('+beta change');
      expect(ask.prompt).toContain('Never build a shell command from input.');
      const project = getProject(h.store.db, h.project.id);
      expect(ask.account).toMatchObject({
        accountId: project.accountId,
        kind,
        harness: projectHarness(project, getAccountRow(h.store.db, project.accountId)),
      });
      expect(signInHarnessOf(kind)).toBe(ask.account.harness);
      const review = first
        .find((ws) => ws.taskTitle === 'Alpha')
        ?.steps.find((step) => step.role === StepRole.Review);
      expect(review).toMatchObject({ model: ask.model, effort: ask.effort });

      expect(pushed(batch)).toBe('');
      const fix = h.only(runs(batch.id).filter((ws) => !first.some((run) => run.id === ws.id)));
      const task = getTask(h.store.db, fix.taskId);
      expect(task.acceptanceCriteria).toHaveLength(1);
      expect(task.acceptanceCriteria[0]).toContain('shell-injection');
      expect(task.description).toContain('src/api/alpha.txt:1');
      expect(task.description).toContain('src/ui/beta.txt:1');
      expect(task.description).not.toContain('logs too much');

      h.commit('src/api/alpha.txt', 'alpha fixed\n');
      expect((await finish(batch.id)).state).toBe(BatchState.Shipped);
      expect(asks).toHaveLength(1);
      expect(pushed(batch)).not.toBe('');
    },
  );

  it('pushes nothing when the model gives no readable answer twice, asks again on Retry, and reads a commit made while it was asked', async () => {
    const answers = ['Looks fine to me.', '{}'];
    const asks: Ask[] = [];
    h = createDeliveryHarness(
      {},
      {
        review: (ask) => {
          asks.push(ask);
          if (asks.length === 3) h.commit('src/api/late.txt', 'late change\n');
          return Promise.resolve(answers[asks.length - 1] ?? '{"findings":[]}');
        },
      },
    );
    const batch = await openBatch();

    expect((await finish(batch.id)).state).toBe(BatchState.Failed);
    expect(asks).toHaveLength(2);
    expect(pushed(batch)).toBe('');
    expect(h.only(h.cards()).body).toContain('security review');

    h.shipper.ship(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe(BatchState.Shipped);
    expect(asks).toHaveLength(4);
    expect(asks[2]?.prompt).not.toContain('+late change');
    expect(asks[3]?.prompt).toContain('+late change');
  });

  it('reads a change longer than one question in more of them, and names the file it could not read whole', async () => {
    const asks: Ask[] = [];
    h = createDeliveryHarness(
      {},
      {
        review: (ask) => {
          asks.push(ask);
          return Promise.resolve('{"findings":[]}');
        },
      },
    );
    const batch = await openBatch();
    const lines = (bytes: number): string => 'filler\n'.repeat(Math.ceil(bytes / 7));
    h.commit('src/api/long.txt', `long starts\n${lines(REVIEW_DIFF_BYTES / 2)}long ends\n`);
    h.commit('src/ui/longer.txt', `longer starts\n${lines(REVIEW_DIFF_BYTES)}longer ends\n`);

    expect((await finish(batch.id)).state).toBe(BatchState.Shipped);
    expect(asks).toHaveLength(2);
    expect(asks[0]?.prompt).toContain('+long ends');
    expect(asks[1]?.prompt).toContain('+longer starts');
    expect(asks[1]?.prompt).not.toContain('+alpha change');
    const notice = getBatch(h.store.db, batch.id).notices.find(
      (n) => n.key === NOTICE_KEY.securityUnread,
    );
    expect(notice?.body).toContain('src/ui/longer.txt');
    expect(notice?.body).not.toContain('src/api/long.txt');
  });

  it('will not ship on its own without the fix it asked for: a fix left out fails the batch, and Retry asks again', async () => {
    let asked = 0;
    h = createDeliveryHarness(
      {},
      {
        review: () => {
          asked += 1;
          return Promise.resolve(asked === 1 ? FINDINGS : '{"findings":[]}');
        },
      },
    );
    const batch = await openBatch();
    const first = runs(batch.id);
    await finish(batch.id);
    const fix = h.only(runs(batch.id).filter((ws) => !first.some((run) => run.id === ws.id)));

    h.settle(fix.id, WorkstreamState.Failed);
    h.state.write((w) => {
      patchWorkstream(w, fix.id, null, { failureKind: WorkstreamFailure.RejectedAtLimit });
    });
    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe(BatchState.Failed);
    expect(pushed(batch)).toBe('');

    h.shipper.ship(batch.id);
    await h.jobs.idle();
    expect(getBatch(h.store.db, batch.id).state).toBe(BatchState.Shipped);
    expect(asked).toBe(2);
  });

  it('holds a separate copy from landing in Your folder until its blockers are fixed', async () => {
    const asks: Ask[] = [];
    h = createDeliveryHarness(
      {
        delivery: 'local',
        localCopies: true,
        copyTeardownCommand: 'true',
        defaultRigor: 'standard',
      },
      {
        trigger: false,
        review: (ask) => {
          asks.push(ask);
          return Promise.resolve(FINDINGS);
        },
      },
    );
    const task = called(
      h.addTask('Alpha', { areas: ['api'], workspaceMode: WorkspaceMode.Worktree }),
    );
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const copy = getBatch(h.store.db, batch.id).worktreePath;
    if (copy === null) throw new Error('no copy');
    mkdirSync(join(copy, 'src/api'), { recursive: true });
    writeFileSync(join(copy, 'src/api/alpha.txt'), 'alpha change\n');
    h.gitAt(copy, 'add', 'src/api/alpha.txt');
    h.gitAt(copy, 'commit', '-q', '-m', 'Add alpha');
    const main = h.git$('rev-parse', 'HEAD');
    h.settle(h.only(runs(batch.id)).id, WorkstreamState.Done);

    h.shipper.checkBatch(batch.id);
    await h.jobs.idle();

    expect(h.only(asks).prompt).toContain('+alpha change');
    expect(getBatch(h.store.db, batch.id)).toMatchObject({ state: 'OPEN', failure: null });
    expect(runs(batch.id)).toHaveLength(2);
    expect(getLocalCopy(h.store.db, batch.id)).toMatchObject({ step: 'open' });
    expect(h.git$('rev-parse', 'HEAD')).toBe(main);
  });
});
