import { EvidenceKind, type TaskId, type WorkstreamId } from '@10db/contracts';
import {
  createTestStore,
  insertEvidence,
  insertTask,
  insertWorkstream,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { TIMEOUT_LINE } from '../delivery';
import { infraPeers } from './gate-infra-peers';

const CRASH = { id: 'database-connection', label: 'the database connection dropped' };
const COMMAND = 'make check';

let close: () => void;
let store: Store;
let clock: ManualClock;
let projectId: ReturnType<typeof seedProject>['id'];
beforeEach(() => {
  clock = new ManualClock(new Date('2026-12-02T10:00:00.000Z'));
  ({ store, close } = createTestStore(() => clock.now()));
  projectId = seedProject(store, { name: 'Ampsio' }).id;
});
afterEach(() => {
  close();
});

function runOf(title: string): { taskId: TaskId; runId: WorkstreamId } {
  const task = store.write((ctx) =>
    insertTask(ctx, projectId, {
      title,
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value;
  const run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
  ).value;
  return { taskId: task.id, runId: run.id };
}

function gate(runId: WorkstreamId, exitCode: number, summary: string): void {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: runId,
      kind: EvidenceKind.Gate,
      command: COMMAND,
      exitCode,
      summary,
      logPath: null,
      commitShas: [],
    }),
  );
}

const peersOf = (own: TaskId, line = CRASH) =>
  infraPeers(store.db, {
    projectId,
    ownTaskIds: [own],
    command: COMMAND,
    line,
    now: clock.now(),
  });

describe('infraPeers', () => {
  it('names the runs whose newest verdict is the crash, and not one that failed for its own reasons since', () => {
    const me = runOf('Me');
    const crashedTwice = runOf('Crashed twice');
    const failedLint = runOf('Failed lint');
    const timedOut = runOf('Timed out');
    gate(crashedTwice.runId, 1, 'psycopg: server conn crashed?');
    gate(crashedTwice.runId, 1, 'psycopg: server conn crashed?');
    // The free rerun failed a real check: the crash is in its history, but its failure is its own.
    gate(failedLint.runId, 1, 'server conn crashed?');
    gate(failedLint.runId, 1, 'eslint: 3 problems');
    gate(timedOut.runId, 124, 'the check ran past its limit');
    gate(me.runId, 1, 'server conn crashed?');

    expect(peersOf(me.taskId)).toEqual({
      seen: [crashedTwice.runId, failedLint.runId],
      latest: [crashedTwice.runId],
    });
    // A timeout is its own line, matched on the command and the exit code.
    expect(peersOf(me.taskId, TIMEOUT_LINE).latest).toEqual([timedOut.runId]);

    // Crashes older than the hour are not remembered.
    clock.advance(61 * 60_000);
    expect(peersOf(me.taskId)).toEqual({ seen: [], latest: [] });
  });
});
