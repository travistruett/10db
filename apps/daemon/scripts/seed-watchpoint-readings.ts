import {
  EvidenceKind,
  TaskId,
  WatchpointChange,
  WatchpointFileStatus,
  WatchpointLoudness,
  WorkstreamState,
  type WatchpointDetail,
} from '@10db/contracts';
import {
  createStore,
  insertEvidence,
  insertWorkstream,
  openDatabase,
  transitionWorkstream,
} from '@10db/db';
import { z } from 'zod';

/**
 * Seeds a finished run with a Migrations watchpoint reading for each task named, as a run's reading leaves it: one
 * hit on one file, classed `risky` or `additive`. The rows are written straight into the database file of a daemon
 * that is idle, for the end-to-end check of the Inbox's Updates. Usage: seed-watchpoint-readings.ts <database> <json>
 */
const Seed = z.object({
  readings: z.array(
    z.object({
      taskId: TaskId,
      change: z.enum(WatchpointChange),
      path: z.string().min(1),
    }),
  ),
});

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-watchpoint-readings.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));

store.write((ctx) => {
  for (const reading of seed.readings) {
    const workstream = insertWorkstream(ctx, reading.taskId, {
      first: { model: 'seeded-model', effort: 'medium' },
    });
    for (const to of [
      WorkstreamState.Starting,
      WorkstreamState.Running,
      WorkstreamState.Verifying,
      WorkstreamState.Done,
    ])
      transitionWorkstream(ctx, workstream.id, { to, fence: null, reason: 'seeded' });
    const detail: WatchpointDetail = {
      hits: [
        {
          watchpoint: {
            key: 'migrations',
            label: 'Migrations',
            why: 'A revert cannot undo a migration that ran.',
            guidance: 'Check that the migration can run on existing data.',
            loudness: WatchpointLoudness.Show,
          },
          files: [
            {
              path: reading.path,
              status: WatchpointFileStatus.Added,
              added: 1,
              removed: 0,
              patch: `diff --git a/${reading.path} b/${reading.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${reading.path}\n@@ -0,0 +1 @@\n+select 1;\n`,
              clipped: false,
            },
          ],
          change: reading.change,
        },
      ],
      head: '1'.repeat(40),
      skipped: null,
    };
    insertEvidence(ctx, {
      workstreamId: workstream.id,
      kind: EvidenceKind.Watchpoint,
      command: null,
      exitCode: null,
      summary: '1 file under 1 watchpoint.',
      logPath: null,
      commitShas: [],
      detail,
    });
  }
});
