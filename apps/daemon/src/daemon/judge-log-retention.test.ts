import { JudgeDecision, JudgeOutcome } from '@10db/contracts';
import { createTestStore, freePageCount, insertJudgeCall, schema } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { createJudgeLogRetention } from './judge-log-retention';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-28T12:00:00.000Z');
const STATE_BYTES = 100_000;

let now = NOW;
let store: ReturnType<typeof createTestStore>['store'];
let close: () => void;
beforeEach(() => {
  now = NOW;
  ({ store, close } = createTestStore(() => now));
});
afterEach(() => {
  close();
});

function logCallAgo(days: number): void {
  now = new Date(NOW.getTime() - days * DAY);
  store.write((ctx) =>
    insertJudgeCall(ctx, {
      decision: JudgeDecision.CrossesLimit,
      model: 'm',
      state: 'x'.repeat(STATE_BYTES),
      question: 'q',
      answer: 'allow',
      confidence: 0.9,
      outcome: JudgeOutcome.Acted,
      latencyMs: 1,
      costUsd: 0.001,
      workstreamId: null,
      taskId: null,
    }),
  );
  now = NOW;
}

function retention() {
  return createJudgeLogRetention({
    db: store.db,
    write: (fn) => store.write(fn).value,
    now: () => now,
    logger: silentLogger,
  });
}

function rows(): { ageDays: number; stateBytes: number }[] {
  return store.db
    .select()
    .from(schema.judgeCalls)
    .all()
    .map((row) => ({
      ageDays: Math.round((NOW.getTime() - Date.parse(row.createdAt)) / DAY),
      stateBytes: row.state.length,
    }))
    .sort((a, b) => a.ageDays - b.ageDays);
}

describe('judge log retention', () => {
  it('clears a call older than 7 days, deletes one older than 30, and gives the space back', async () => {
    for (const days of [1, 6, 8, 20, 31, 40]) logCallAgo(days);
    const fullFile = Number(store.db.$client.pragma('page_count', { simple: true }));

    await retention().run();

    expect(rows()).toEqual([
      { ageDays: 1, stateBytes: STATE_BYTES },
      { ageDays: 6, stateBytes: STATE_BYTES },
      { ageDays: 8, stateBytes: 0 },
      { ageDays: 20, stateBytes: 0 },
    ]);
    expect(freePageCount(store.db)).toBe(0);
    // Four calls' inputs were cleared or deleted with the rows: about 25 pages each.
    expect(Number(store.db.$client.pragma('page_count', { simple: true }))).toBeLessThan(
      fullFile - 80,
    );
  });

  it('does nothing once stopped', async () => {
    logCallAgo(8);
    const pruning = retention();
    pruning.stop();

    await pruning.run();

    expect(rows()).toEqual([{ ageDays: 8, stateBytes: STATE_BYTES }]);
  });
});
