import { ProjectId, SkipKind, SkipSource, WorkstreamState } from '@10db/contracts';
import {
  createStore,
  getProject,
  getWorkstreamRow,
  insertTask,
  openDatabase,
  patchWorkstream,
  recordSkip,
  transitionWorkstream,
} from '@10db/db';
import { z } from 'zod';
import { raiseHeldCard } from '../src/runner';
import { insertPlannedWorkstream, planForStart } from '../src/team';

/**
 * Seeds a run that ended holding only its branch, as a lane that reported itself blocked leaves it: a task
 * with its planned run HELD on `held`, one skipped call, and the "A task stopped and is waiting on you" card
 * `raiseHeldCard` raises. The rows are written straight into the database file of a daemon that is idle,
 * for the Inbox's end-to-end check, with an optional task queued behind it. Usage: seed-held-run.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  title: z.string().min(1),
  /** A task that depends on the held one, queued behind it. */
  dependentTitle: z.string().min(1).optional(),
});

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-held-run.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const task = insertTask(ctx, seed.projectId, {
    title: seed.title,
    why: 'Seeded for the held run check.',
    acceptanceCriteria: [`${seed.title} works as described`],
    areas: [getProject(ctx.tx, seed.projectId).areas[0]?.name ?? 'repo'],
  });
  const run = insertPlannedWorkstream(ctx, task.id, planForStart(ctx.tx, task.id), null);
  recordSkip(ctx, {
    workstreamId: run.id,
    sessionId: null,
    toolName: 'Bash',
    toolUseId: 'tu-held-seed',
    callKey: 'held-seed',
    summary: 'curl -s https://example.com',
    kind: SkipKind.DefaultModeCard,
    limit: null,
    reason: 'it sends data out',
    source: SkipSource.Broker,
  });
  const card = raiseHeldCard(ctx, getWorkstreamRow(ctx.tx, run.id), 'The step needs the network.');
  transitionWorkstream(ctx, run.id, {
    to: WorkstreamState.Held,
    fence: null,
    patch: {
      nextAction: { kind: 'held', cause: 'blocked', inboxId: card.id, providerSessionId: null },
    },
    reason: 'the step reported it was blocked',
  });
  patchWorkstream(ctx, run.id, null, {});
  if (seed.dependentTitle !== undefined) {
    const dependent = insertTask(ctx, seed.projectId, {
      title: seed.dependentTitle,
      why: 'Seeded to wait on the held run.',
      acceptanceCriteria: [`${seed.dependentTitle} works as described`],
      areas: [getProject(ctx.tx, seed.projectId).areas[0]?.name ?? 'repo'],
      dependsOn: [task.id],
    });
    insertPlannedWorkstream(ctx, dependent.id, planForStart(ctx.tx, dependent.id), null);
  }
});
