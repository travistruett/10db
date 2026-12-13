import { JudgeDecision, JudgeOutcome, type JudgeCallId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../schema';
import {
  clearJudgeCallInputsBefore,
  commandOfState,
  insertJudgeCall,
  JUDGE_INPUT_CLEARED,
  listUnclearLimitCalls,
  pageJudgeCalls,
} from './judge-calls';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';
import { insertTask } from './tasks';
import { insertWorkstream } from './workstreams';

let store: Store;
let close: () => void;
let now = new Date('2026-11-01T00:00:00.000Z');
beforeEach(() => {
  now = new Date('2026-11-01T00:00:00.000Z');
  ({ store, close } = createTestStore(() => now));
});
afterEach(() => {
  close();
});

const CUTOFF = '2026-11-10T00:00:00.000Z';

const STATE = JSON.stringify({ call: { tool: 'Bash', input: { command: 'rm -rf build' } } });

function logCall(at: string, answer = 'block'): JudgeCallId {
  now = new Date(at);
  return store.write((ctx) =>
    insertJudgeCall(ctx, {
      decision: JudgeDecision.CrossesLimit,
      model: 'm',
      state: STATE,
      question: 'is it a limit?',
      answer,
      confidence: 0.8,
      probabilities: { precedent_applies: 0.9 },
      outcome: JudgeOutcome.Acted,
      latencyMs: 120,
      costUsd: 0.002,
      workstreamId: null,
      taskId: null,
      programKey: 'rm',
      asked: { question: 'is it a limit?', options: ['block', 'allow'] },
    }),
  ).value;
}

function rowOf(id: JudgeCallId) {
  return store.db.select().from(schema.judgeCalls).where(eq(schema.judgeCalls.id, id)).get();
}

describe('clearJudgeCallInputsBefore', () => {
  it('clears only the stored input of a call before the cutoff and keeps the rest of its row', () => {
    const old = logCall('2026-11-02T00:00:00.000Z');
    const young = logCall('2026-11-20T00:00:00.000Z');
    const before = rowOf(old);

    const { cleared } = store.write((ctx) => clearJudgeCallInputsBefore(ctx, CUTOFF, 100)).value;

    expect(cleared).toBe(1);
    expect(rowOf(old)).toEqual({ ...before, state: JUDGE_INPUT_CLEARED, asked: null });
    expect(rowOf(young)?.state).toBe(STATE);
  });

  it('clears at most the batch, counts a cleared call once, and walks on from where the run got to', () => {
    logCall('2026-11-02T00:00:00.000Z');
    logCall('2026-11-03T00:00:00.000Z');
    logCall('2026-11-04T00:00:00.000Z');

    let after: string | null = null;
    const run = () => {
      const progress = store.write((ctx) =>
        clearJudgeCallInputsBefore(ctx, CUTOFF, 2, after),
      ).value;
      after = progress.after;
      return progress.cleared;
    };

    expect(run()).toBe(2);
    expect(after).toBe('2026-11-03T00:00:00.000Z');
    // An older uncleared call that appears mid-run is behind the walk: a batch that revisited the rows
    // already passed would clear it, and would pay for every cleared row on the way.
    const behind = logCall('2026-11-01T00:00:00.000Z');
    expect([run(), run()]).toEqual([1, 0]);
    expect(rowOf(behind)?.state).toBe(STATE);
    expect(after).toBe('2026-11-04T00:00:00.000Z');
  });

  it('leaves every reader of the stored input with a call it skips, not one it fails on', () => {
    const project = seedProject(store);
    now = new Date('2026-11-02T00:00:00.000Z');
    const ws = store.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title: 'T',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      });
      return insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
    }).value;
    const id = store.write((ctx) =>
      insertJudgeCall(ctx, {
        decision: JudgeDecision.CrossesLimit,
        model: 'm',
        state: STATE,
        question: 'q',
        answer: 'unsure',
        confidence: null,
        probabilities: { precedent_applies: 0.5 },
        outcome: JudgeOutcome.Shadow,
        latencyMs: 1,
        costUsd: null,
        workstreamId: ws.id,
        taskId: null,
        programKey: 'rm',
      }),
    ).value;
    const since = '2026-10-01T00:00:00.000Z';
    expect(listUnclearLimitCalls(store.db, project.id, since)[0]?.command).toBe('rm -rf build');

    store.write((ctx) => clearJudgeCallInputsBefore(ctx, CUTOFF, 100));

    expect(listUnclearLimitCalls(store.db, project.id, since)).toMatchObject([
      { id, command: null, programKey: 'rm' },
    ]);
    expect(commandOfState(JUDGE_INPUT_CLEARED)).toBeNull();
    expect(pageJudgeCalls(store.db, { limit: 5, offset: 0 }).calls).toMatchObject([
      { id, answer: 'unsure', outcome: JudgeOutcome.Shadow, costUsd: null },
    ]);
  });
});
