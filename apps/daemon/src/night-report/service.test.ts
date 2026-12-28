import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BatchState,
  EvidenceKind,
  OWNED_MEASURE_NOTE,
  WorkstreamState as S,
} from '@10db/contracts';
import {
  createTestStore,
  insertBatch,
  insertEvidence,
  insertTask,
  insertWorkstream,
  seedProject,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createNightReportService } from './service';

describe('night report service', () => {
  it('writes the missed night, not the night still running, when it catches up before 08:00', async () => {
    const { store, close } = createTestStore();
    onTestFinished(close);
    const dir = mkdtempSync(join(tmpdir(), 'night-report-'));
    onTestFinished(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const service = createNightReportService({
      db: store.db,
      clock: new ManualClock(new Date(2026, 11, 7, 3, 0)),
      log: silentLogger,
      dir,
      machineLaneCap: () => 2,
    });
    await service.catchUp();
    await service.catchUp();
    expect(readdirSync(dir)).toEqual(['2026-12-05T1900_2026-12-06T0800.md']);
  });

  it('does not count as verified a landing whose stored acceptance row says its target was not met', async () => {
    const { store, close } = createTestStore();
    onTestFinished(close);
    const project = seedProject(store);
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Speed up the gate',
        acceptanceCriteria: ['the gate finishes in under 1 minute'],
        areas: ['api'],
      }),
    ).value;
    const { batch, run } = store.write((ctx) => {
      const batch = insertBatch(ctx, { projectId: project.id, title: 'x', baseBranch: 'main' }).id;
      transitionBatch(ctx, batch, { to: BatchState.Open });
      const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
      return { batch, run: insertWorkstream(ctx, task.id, { batchId: batch, first }).id };
    }).value;
    store.write((ctx) => {
      for (const to of [S.Starting, S.Running, S.Verifying, S.Done])
        transitionWorkstream(ctx, run, { to, fence: null });
      transitionBatch(ctx, batch, { to: BatchState.Shipping });
      transitionBatch(ctx, batch, { to: BatchState.Shipped, patch: { gateExitCode: 0 } });
      for (const [atLanding, verdict, note] of [
        [false, 'unread', OWNED_MEASURE_NOTE],
        [true, 'not_met', 'the full check took 2m, limit 1m'],
      ] as const)
        insertEvidence(ctx, {
          workstreamId: run,
          kind: EvidenceKind.Acceptance,
          command: null,
          exitCode: null,
          summary: 'Acceptance',
          logPath: null,
          commitShas: [],
          detail: {
            criteria: [{ criterion: 'the gate finishes in under 1 minute', verdict, note }],
            unasked: null,
            sentBack: false,
            reviewFollows: true,
            atLanding,
          },
        });
    });
    const clock = new ManualClock(new Date(Date.now() + 1000));
    const service = createNightReportService({
      db: store.db,
      clock,
      log: silentLogger,
      dir: tmpdir(),
      machineLaneCap: () => 2,
    });
    const report = await service.report({
      since: new Date(Date.now() - 3_600_000).toISOString(),
      until: clock.now().toISOString(),
    });
    expect(report.projects[0]).toMatchObject({ verifiedLandings: 0, targetNotMetLandings: 1 });
  });
});
