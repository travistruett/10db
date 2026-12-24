import {
  AcceptanceVerdict,
  CriterionPhase,
  CriterionVerifier,
  EvidenceKind,
  TaskId,
} from '@10db/contracts';
import {
  createStore,
  criterionMarksFingerprint,
  getTask,
  insertEvidence,
  latestWorkstreamOf,
  openDatabase,
  setCriterionMarks,
} from '@10db/db';
import { z } from 'zod';

/**
 * Leaves a finished task with its last acceptance read saying each of its criteria is not met, as a project with a
 * decisions judge stores it, for the end-to-end check that the task's drawer says so and the Inbox does not. The rows
 * are written straight into the database file of a daemon that is idle. Usage: seed-open-check.ts <database> <json>
 */
const Seed = z.object({ taskId: TaskId, note: z.string().min(1) });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-open-check.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const { acceptanceCriteria } = getTask(ctx.tx, seed.taskId);
  const run = latestWorkstreamOf(ctx.tx, seed.taskId);
  if (run === undefined) throw new Error('the task has no run');
  setCriterionMarks(
    ctx,
    seed.taskId,
    acceptanceCriteria.map((criterion) => ({
      criterion,
      verifier: CriterionVerifier.Judge,
      phase: CriterionPhase.Run,
      why: 'The change shows it.',
      by: 'judge',
    })),
    criterionMarksFingerprint(ctx.tx, seed.taskId) ?? 'e2e',
  );
  insertEvidence(ctx, {
    workstreamId: run.id,
    kind: EvidenceKind.Acceptance,
    command: null,
    exitCode: null,
    summary: 'Acceptance',
    logPath: null,
    commitShas: ['c0ffee0123456789'],
    detail: {
      criteria: acceptanceCriteria.map((criterion) => ({
        criterion,
        verdict: AcceptanceVerdict.NotMet,
        note: seed.note,
      })),
      unasked: null,
      sentBack: false,
      reviewFollows: false,
      tryIt: false,
    },
  });
});
