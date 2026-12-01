import { JudgeDecision, JudgeOutcome } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enableIncrementalVacuum, freePageCount, reclaimFreePages } from './free-space';
import { clearJudgeCallInputsBefore, insertJudgeCall } from './judge-calls';
import { checkKnowledgeIndex } from './knowledge-search';
import type { Store } from './store';
import { createTestStore } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => {
  ({ store, close } = createTestStore(() => new Date('2026-11-01T00:00:00.000Z')));
});
afterEach(() => {
  close();
});

const pageCount = (): number => Number(store.db.$client.pragma('page_count', { simple: true }));

describe('free space', () => {
  it('turns on incremental vacuum once, and the pages a prune frees are given back in batches', () => {
    // The schema's own pages are not the rows': what a prune frees is judged against what the rows added.
    const empty = pageCount();
    store.write((ctx) => {
      for (let i = 0; i < 40; i += 1)
        insertJudgeCall(ctx, {
          decision: JudgeDecision.CrossesLimit,
          model: 'm',
          state: 'x'.repeat(40_000),
          question: 'q',
          answer: 'allow',
          confidence: null,
          outcome: JudgeOutcome.Shadow,
          latencyMs: null,
          costUsd: null,
          workstreamId: null,
          taskId: null,
        });
    });
    const full = pageCount();

    expect(enableIncrementalVacuum(store.db)).toBe(true);
    expect(enableIncrementalVacuum(store.db)).toBe(false);
    expect(checkKnowledgeIndex(store.db)).toEqual([]);

    store.write((ctx) => clearJudgeCallInputsBefore(ctx, '2026-12-01T00:00:00.000Z', 100));
    const freed = freePageCount(store.db);
    expect(freed).toBeGreaterThan((full - empty) / 2);

    let batches = 0;
    while (reclaimFreePages(store.db, 50) > 0) batches += 1;
    expect(batches).toBeGreaterThan(1);
    expect(freePageCount(store.db)).toBe(0);
    expect(pageCount()).toBeLessThan(full - freed + 10);
  });
});
