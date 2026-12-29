import { TaskStatus } from '@10db/contracts';
import { getTask, setTaskStatus } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { createTempRepo } from '../../test/fixtures';
import { createMarkDone } from './mark-done';
import { mergedPullsOf } from './merged-pulls';
import { sweepMergedWork } from './sweep';

const PR = 'https://github.com/acme/widgets/pull/1934';

function sweepOf(h: DeliveryHarness): () => Promise<void> {
  const markDone = createMarkDone({
    state: h.state,
    inbox: h.inbox,
    cancelRun: () => Promise.reject(new Error('no run is going')),
    checkBatch: () => undefined,
  });
  return () => sweepMergedWork({ ctx: h.ctx, markDone }, new AbortController().signal);
}

describe('the sweep of merged pull requests', () => {
  it('marks done the open tasks a merged body declares, once, and no other', async () => {
    const h = createDeliveryHarness();
    const declared = h.addTask('Short task list');
    const mentioned = h.addTask('Follow-up');
    const merged = new Date(Date.parse(declared.createdAt) + 60_000).toISOString();
    h.gh.mergedPulls.push({
      url: PR,
      title: 'fix: shorten the list',
      body: `Follow-up to ${mentioned.id}.\n\n10db task: ${declared.id}`,
      mergedAt: merged,
    });
    const sweep = sweepOf(h);

    await sweep();

    expect(getTask(h.store.db, declared.id)).toMatchObject({
      status: TaskStatus.Done,
      doneByPr: PR,
    });
    expect(getTask(h.store.db, mentioned.id).status).toBe(TaskStatus.Open);
    expect(h.notices().map((notice) => notice.taskId)).toEqual([declared.id]);

    // A task opened again stays open: the same pull request does not finish it twice.
    h.state.write((ctx) => {
      setTaskStatus(ctx, declared.id, TaskStatus.Open);
    });
    await sweep();
    expect(getTask(h.store.db, declared.id).status).toBe(TaskStatus.Open);
  });

  // Asking git for the push URL of a checkout with no origin is refused, which raises a trust card.
  it('reads nothing, and raises no refusal, for a project with no origin', async () => {
    const h = createDeliveryHarness();
    const repo = createTempRepo();

    const project = { repoPath: repo.path, baseBranch: 'main' };
    await expect(mergedPullsOf(h.ctx, project, new AbortController().signal)).resolves.toEqual([]);
    expect(h.gitRefusals).toEqual([]);
    repo.cleanup();
  });

  it('leaves a task filed after the pull request merged', async () => {
    const h = createDeliveryHarness();
    const task = h.addTask('Filed later');
    h.gh.mergedPulls.push({
      url: PR,
      title: 'fix: an older change',
      body: `10db task: ${task.id}`,
      mergedAt: new Date(Date.parse(task.createdAt) - 60_000).toISOString(),
    });

    await sweepOf(h)();

    expect(getTask(h.store.db, task.id).status).toBe(TaskStatus.Open);
  });
});
