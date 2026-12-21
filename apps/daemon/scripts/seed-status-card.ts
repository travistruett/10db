import { ProjectId, WorkstreamFailure, WorkstreamState } from '@10db/contracts';
import { createStore, getProject, insertTask, openDatabase, transitionWorkstream } from '@10db/db';
import { z } from 'zod';
import { BY_ANSWER, failedTitle, flagCard, flagFailedRun } from '../src/inbox';
import { stallCard } from '../src/stalls/card';
import { StallAction, StallKind } from '../src/stalls/rules';
import { insertPlannedWorkstream, planForStart } from '../src/team';

/**
 * Seeds the Stuck card of a queued run's stall, as the stall sweep raises it, for the Inbox's end-to-end
 * check: a status, which the builder's Open never lists and Activity does. The row is written straight into
 * the database file of a daemon that is idle. It closes by an answer, not by `stall_cleared`: the daemon's
 * own stall sweep finds no stall for the seeded key and would close it before the check reads it.
 * With `failedTask`, it also fails a run of a new task in no batch whose session stopped with an error, through
 * the failed card's own writer: a failure with no answer, which is a status too.
 * Usage: seed-status-card.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  title: z.string().min(1),
  failedTask: z.string().min(1).optional(),
});

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-status-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const card = stallCard(
    {
      key: `stuck:run:e2e-${seed.title}`,
      kind: StallKind.Queued,
      projectId: seed.projectId,
      workstreamId: null,
      batchId: null,
      title: seed.title,
      reason: 'It is waiting for a lane and none has opened.',
      since: new Date(Date.now() - 5 * 60_000).toISOString(),
      fingerprint: seed.title,
      actions: [StallAction.KeepWaiting],
      dependencyRunId: null,
      waitingRunIds: [],
    },
    false,
  );
  flagCard(ctx, { ...card, closesWhen: BY_ANSWER });
});
if (seed.failedTask !== undefined) {
  const title = seed.failedTask;
  store.write((ctx) => {
    const area = getProject(ctx.tx, seed.projectId).areas[0]?.name ?? 'repo';
    const task = insertTask(ctx, seed.projectId, {
      title,
      why: 'The e2e fails it with a session error.',
      acceptanceCriteria: ['It fails.'],
      areas: [area],
    });
    const run = insertPlannedWorkstream(ctx, task.id, planForStart(ctx.tx, task.id), null);
    for (const to of [WorkstreamState.Starting, WorkstreamState.Running, WorkstreamState.Failed])
      transitionWorkstream(ctx, run.id, { to, fence: null, reason: 'the e2e moved it' });
    flagFailedRun(ctx, run, {
      title: failedTitle({ kind: WorkstreamFailure.SessionFailed, timedOutOnly: false, ask: null }),
      body: 'The session stopped with an error: claude exited with code 1.',
    });
  });
}
