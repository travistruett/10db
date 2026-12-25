import {
  BatchState,
  TaskId,
  WorkstreamState,
  ProjectId,
  type WorkstreamState as WorkstreamStateValue,
} from '@10db/contracts';
import {
  insertBatch,
  insertWorkstream,
  patchBatch,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { z } from 'zod';
import { openSeed } from './open-seed';

/**
 * Seeds batches with no worktree of their own for the Inbox's end-to-end checks: one open batch per
 * task, each with its workstream in the state the list names. Starting real batches needs a GitHub
 * origin and a signed-in gh, which a disposable test repository has neither of, so the rows are
 * written straight into the database file of a daemon that is idle on them.
 * Usage: seed-worktree-batches.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  open: z.array(
    z.object({
      taskId: TaskId,
      title: z.string().min(1),
      state: z.enum([WorkstreamState.Held, WorkstreamState.Done]),
      /** A real branch and the commit it was cut from. */
      branch: z.string().min(1),
      baseSha: z.string().length(40),
      /** The GitHub `owner/name` a cut records; a ship reads it before its gate. */
      repo: z.string().min(1).optional(),
    }),
  ),
});

/** The states a workstream passes through on its way from QUEUED. */
const PATH: Readonly<Record<'HELD' | 'DONE', readonly WorkstreamStateValue[]>> = {
  HELD: [WorkstreamState.Held],
  DONE: [
    WorkstreamState.Starting,
    WorkstreamState.Running,
    WorkstreamState.Verifying,
    WorkstreamState.Done,
  ],
};

const { seed, store } = openSeed('seed-worktree-batches.ts', Seed);

for (const entry of seed.open) {
  const batch = store.write((ctx) => {
    const inserted = insertBatch(ctx, {
      projectId: seed.projectId,
      title: entry.title,
      baseBranch: 'main',
    });
    patchBatch(ctx, inserted.id, {
      branch: entry.branch,
      baseSha: entry.baseSha,
      ...(entry.repo === undefined ? {} : { repo: entry.repo }),
    });
    return transitionBatch(ctx, inserted.id, { to: BatchState.Open, reason: 'seeded' });
  }).value;
  store.write((ctx) => {
    const workstream = insertWorkstream(ctx, entry.taskId, {
      first: { model: 'seeded-model', effort: 'medium' },
      batchId: batch.id,
    });
    for (const to of PATH[entry.state]) {
      transitionWorkstream(ctx, workstream.id, { to, fence: null, reason: 'seeded' });
    }
  });
}
