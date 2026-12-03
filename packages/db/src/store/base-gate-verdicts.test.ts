import {
  BaseVerdict,
  EvidenceKind,
  VerdictSource,
  type EvidenceId,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  baseGateVerdictsAt,
  listBaseGateVerdicts,
  recordBaseGateVerdict,
} from './base-gate-verdicts';
import { insertEvidence } from './evidence';
import type { Store } from './store';
import { insertTask } from './tasks';
import { createTestStore, seedProject } from './test-support';
import { insertWorkstream } from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const GATE = 'make gate';
const DAY = 86_400_000;
const EPOCH = Date.UTC(2026, 0, 1);

/** A project and a gate evidence row, the record every verdict points at. */
function seed(): { projectId: ProjectId; evidenceId: EvidenceId } {
  const project = seedProject(store);
  const evidenceId = store.write((ctx) => {
    const task = insertTask(ctx, project.id, {
      title: 't',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    });
    const run = insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    return insertEvidence(ctx, {
      workstreamId: run.id,
      kind: EvidenceKind.Gate,
      command: GATE,
      exitCode: 1,
      summary: 'red',
      logPath: null,
      commitShas: [],
    }).id;
  }).value;
  return { projectId: project.id, evidenceId };
}

describe('recordBaseGateVerdict', () => {
  it('keeps the newest 200 by commit date, whatever order they were written in', () => {
    const { projectId, evidenceId } = seed();
    const record = (day: number, verdict: BaseVerdict = BaseVerdict.Red) =>
      store.write((ctx) =>
        recordBaseGateVerdict(ctx, {
          projectId,
          gateCommand: GATE,
          commit: `c${String(day).padStart(4, '0')}`,
          committedAt: new Date(EPOCH + day * DAY).toISOString(),
          verdict,
          keys: verdict === BaseVerdict.Red ? ['step:test'] : [],
          source: VerdictSource.Gate,
          evidenceId,
        }),
      ).value;

    // A green at a newer commit is written first; reds at older commits, written after it, never push it out.
    record(1000, BaseVerdict.Green);
    for (let day = 1; day <= 199; day += 1) record(day);
    // The oldest commit date is written last: created_at ordering would keep it and drop day 1 instead.
    record(0);

    const kept = listBaseGateVerdicts(store.db, projectId, GATE);
    expect(kept).toHaveLength(200);
    expect(kept[0]).toMatchObject({ commitSha: 'c1000', verdict: BaseVerdict.Green, keys: [] });
    expect(kept.map((v) => v.commitSha)).not.toContain('c0000');
    expect(kept.at(-1)?.commitSha).toBe('c0001');
  });

  it('reads back the rows at one commit and a key that holds a NUL', () => {
    const { projectId, evidenceId } = seed();
    const key = `test:src/a.test.ts\0suite > case`;
    const record = (verdict: BaseVerdict, keys: string[], source: VerdictSource) =>
      store.write((ctx) =>
        recordBaseGateVerdict(ctx, {
          projectId,
          gateCommand: GATE,
          commit: 'abc',
          committedAt: new Date(EPOCH).toISOString(),
          verdict,
          keys,
          source,
          evidenceId,
        }),
      ).value;
    record(BaseVerdict.Red, [key], VerdictSource.TwoRuns);
    record(BaseVerdict.Green, [], VerdictSource.Gate);

    const at = baseGateVerdictsAt(store.db, projectId, GATE, 'abc');
    expect(at.map((v) => v.verdict).sort()).toEqual([BaseVerdict.Green, BaseVerdict.Red]);
    expect(at.find((v) => v.verdict === BaseVerdict.Red)?.keys).toEqual([key]);
    expect(baseGateVerdictsAt(store.db, projectId, GATE, 'other')).toEqual([]);
    expect(listBaseGateVerdicts(store.db, projectId, 'another command')).toEqual([]);
  });
});
