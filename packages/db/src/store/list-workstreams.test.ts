import {
  EvidenceKind,
  LEFT_OUT_NOTICE_KEY,
  REVERT_COMMIT_LINE,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertEvidence } from './evidence';
import { insertSession } from './sessions';
import type { Store } from './store';
import { insertTask } from './tasks';
import { createTestStore, seedProject } from './test-support';
import {
  getWorkstream,
  insertWorkstream,
  listWorkstreams,
  setWorkstreamNotice,
} from './workstreams';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
const REVERT = 'a'.repeat(40);

describe('listWorkstreams', () => {
  it('reads every run as getWorkstream does, revert flag included, in a number of queries that does not grow with the runs', () => {
    const project = seedProject(store);
    let hashes = 0;
    const run = (title: string): WorkstreamId =>
      store.write((ctx) => {
        const task = insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['x'],
          areas: ['api'],
        });
        const id = insertWorkstream(ctx, task.id, { first }).id;
        insertSession(ctx, {
          workstreamId: id,
          provider: 'claude',
          model: 'sonnet',
          effort: 'medium',
          mode: 'managed',
          mcpTokenHash: `hash-${String((hashes += 1))}`,
        });
        return id;
      }).value;
    const record = (
      workstreamId: WorkstreamId,
      kind: typeof EvidenceKind.Builder | typeof EvidenceKind.NoRevert,
      summary: string,
    ) =>
      store.write((ctx) =>
        insertEvidence(ctx, {
          workstreamId,
          kind,
          command: null,
          exitCode: null,
          summary,
          logPath: null,
          commitShas: [],
        }),
      );
    const told = `Retry.\n${REVERT_COMMIT_LINE}${REVERT}`;

    const reverted = run('reverted');
    record(reverted, EvidenceKind.Builder, 'Answered: keep going.');
    record(reverted, EvidenceKind.Builder, told);
    const withdrawn = run('withdrawn');
    record(withdrawn, EvidenceKind.Builder, told);
    record(withdrawn, EvidenceKind.NoRevert, 'no revert');
    const leftOut = run('left out');
    record(leftOut, EvidenceKind.Builder, told);
    store.write((ctx) =>
      setWorkstreamNotice(ctx, leftOut, {
        key: LEFT_OUT_NOTICE_KEY,
        tone: 'info',
        line: 'Left out',
        body: 'It had no commits, so 10db reverted nothing.',
      }),
    );
    const plain = run('plain');
    const ids = [reverted, withdrawn, leftOut, plain];

    const listed = listWorkstreams(store.db);
    const byId = new Map(listed.map((w) => [w.id, w]));
    expect(listed.map((w) => w.id).sort()).toEqual(ids.slice().sort());
    expect(ids.map((id) => byId.get(id))).toEqual(ids.map((id) => getWorkstream(store.db, id)));
    expect(ids.map((id) => byId.get(id)?.revertTold)).toEqual([true, false, false, false]);
    expect(byId.get(plain)).toMatchObject({ sessionCount: 1, taskTitle: 'plain' });

    const queries = (): number => {
      const prepare = vi.spyOn(store.db.$client, 'prepare');
      listWorkstreams(store.db);
      const count = prepare.mock.calls.length;
      prepare.mockRestore();
      return count;
    };
    const few = queries();
    expect(few).toBeGreaterThan(0);
    for (let n = 0; n < 10; n++) record(run(`More ${String(n)}`), EvidenceKind.Builder, told);
    expect(queries()).toBe(few);
  });
});
