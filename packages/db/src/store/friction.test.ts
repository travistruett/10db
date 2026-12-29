import { FrictionKind, FrictionVerdict } from '@10db/contracts';
import { expect, test } from 'vitest';
import { pendingFriction, recordFriction, setFrictionVerdict } from './friction';
import { createTestStore, seedProject } from './test-support';

test('a repeat counts up on one entry, and reopens only what was settled and has come back', () => {
  const { store, close } = createTestStore();
  try {
    const project = seedProject(store);
    const note = (text: string) =>
      store.write((ctx) =>
        recordFriction(ctx, { projectId: project.id, kind: FrictionKind.Note, text }),
      ).value;

    const first = note('The gate took ten minutes to start.');
    expect(note('the gate took ten minutes to  start')).toBe(first);
    expect(pendingFriction(store.db, project.id, 10)).toMatchObject([{ id: first, count: 2 }]);

    const settle = (verdict: FrictionVerdict) => {
      store.write((ctx) => {
        setFrictionVerdict(ctx, [first], verdict);
      });
    };
    settle(FrictionVerdict.Proposed);
    note('The gate took ten minutes to start.');
    expect(pendingFriction(store.db, project.id, 10)).toEqual([]);

    settle(FrictionVerdict.Fixed);
    note('The gate took ten minutes to start.');
    expect(pendingFriction(store.db, project.id, 10)).toMatchObject([{ id: first, count: 4 }]);
  } finally {
    close();
  }
});
