import {
  JudgeDecision,
  JudgeOutcome,
  ProgramKey,
  ProjectId,
  SkipKind,
  SkipSource,
  WorkstreamState,
} from '@10db/contracts';
import {
  createStore,
  getProject,
  insertJudgeCall,
  insertTask,
  insertWorkstream,
  openDatabase,
  recordSkip,
  transitionWorkstream,
} from '@10db/db';
import { z } from 'zod';
import { systemClock } from '../src/clock';
import { createEventBus, createStateStore } from '../src/events';
import { createPrecedentService } from '../src/inbox';
import { silentLogger } from '../src/log';

/**
 * Seeds what two ended runs leave when 10db's judge keeps doubting a command, then raises the project's proposal
 * card the way the daemon does, for the Inbox's end-to-end check. A kind's calls alternate between the runs; a
 * skipped kind records a skip for each, and one not skipped records an unsure limits reading, which let the call
 * run. The rows are written straight into the database file of a daemon that is idle.
 * Usage: seed-precedent-card.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  kinds: z
    .array(
      z.object({
        programKey: ProgramKey,
        calls: z.array(z.string().min(1)).min(3),
        skipped: z.boolean(),
      }),
    )
    .min(1),
});

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-precedent-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const area = getProject(ctx.tx, seed.projectId).areas[0]?.name ?? 'repo';
  const runs = ['Seeded run with a doubted call', 'Second seeded run with a doubted call'].map(
    (title) => {
      const task = insertTask(ctx, seed.projectId, {
        title,
        why: 'Seeded for the standing approvals card check.',
        acceptanceCriteria: [`${title} is listed`],
        areas: [area],
      });
      const run = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      transitionWorkstream(ctx, run.id, {
        to: WorkstreamState.Cancelled,
        fence: null,
        reason: 'seeded as an ended run',
      });
      return { workstreamId: run.id, taskId: task.id };
    },
  );
  for (const kind of seed.kinds)
    kind.calls.forEach((command, index) => {
      const run = runs[index % runs.length];
      if (run === undefined) return;
      if (!kind.skipped) {
        insertJudgeCall(ctx, {
          ...run,
          decision: JudgeDecision.CrossesLimit,
          model: 'seeded',
          state: JSON.stringify({ call: { input: { command } } }),
          question: 'Seeded question',
          answer: 'unsure',
          confidence: null,
          outcome: JudgeOutcome.BelowFloor,
          latencyMs: null,
          costUsd: null,
          programKey: kind.programKey,
        });
        return;
      }
      recordSkip(ctx, {
        workstreamId: run.workstreamId,
        sessionId: null,
        toolName: 'Bash',
        toolUseId: `tu-${kind.programKey}-${String(index)}`,
        callKey: `seeded-${kind.programKey}-${String(index)}`,
        summary: command,
        kind: SkipKind.Classifier,
        limit: null,
        reason: 'the judge was not sure',
        source: SkipSource.TendbJudge,
        programKey: kind.programKey,
      });
    });
});

await createPrecedentService({
  state: createStateStore(store, createEventBus()),
  clock: systemClock,
  log: silentLogger,
  readerFor: () => null,
}).refresh(seed.projectId);
