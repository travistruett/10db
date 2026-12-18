import { ExternalKind } from '@10db/contracts';
import {
  cancelTask,
  createTestStore,
  followUpSourceTask,
  insertAcceptanceFollowUp,
  insertTask,
  insertWatchpointFollowUp,
  listTasks,
  type Store,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { linearLinkOf, tasksWithoutLinearLink } from './task-link';

// A follow-up filed for a Linear-linked task reports to that task's issue, whichever way it was filed.

let close: () => void = () => undefined;
afterEach(() => {
  close();
});

const issue = {
  kind: ExternalKind.Linear,
  id: 'AMP-71',
  issueId: 'lin_71',
  url: 'https://linear.app/a/issue/AMP-71',
};

function linkedTask() {
  const test = createTestStore();
  close = test.close;
  const store: Store = test.store;
  const { project } = seedWorkstream(store);
  const parent = store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Parent',
      acceptanceCriteria: ['done'],
      areas: ['api'],
      external: issue,
    }),
  ).value;
  return { store, project, parent };
}

describe('linearLinkOf', () => {
  it('gives an acceptance or Look follow-up its parent task and issue, and a follow-up of that one too', () => {
    const { store, parent } = linkedTask();
    const accepted = store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, parent.id, { criteria: ['it works'], note: 'not yet' }),
    ).value;
    const revisit = store.write((ctx) =>
      insertWatchpointFollowUp(ctx, parent.id, { watchpoints: ['a.ts'], note: 'look again' }),
    ).value;
    for (const filed of [accepted, revisit]) {
      const found = linearLinkOf(store.db, filed.id);
      expect(found?.link.id).toBe('AMP-71');
      expect(found?.followUpOf?.id).toBe(parent.id);
      expect(found?.chain).toEqual([parent.id]);
    }
    const second = store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, accepted.id, { criteria: ['still'], note: 'again' }),
    ).value;
    expect(linearLinkOf(store.db, second.id)?.chain).toEqual([accepted.id, parent.id]);
    expect(linearLinkOf(store.db, second.id)?.followUpOf?.id).toBe(parent.id);
  });

  it('names the original task once, with the round, in a follow-up of a follow-up', () => {
    const { store, parent } = linkedTask();
    const followUp = (sourceId: typeof parent.id) =>
      store.write((ctx) =>
        insertAcceptanceFollowUp(ctx, sourceId, { criteria: ['it works'], note: 'not yet' }),
      ).value;
    const first = followUp(parent.id);
    const second = followUp(first.id);
    const third = followUp(second.id);
    expect(first.title).toBe('Meet the acceptance criteria of Parent');
    expect(second.title).toBe('Meet the acceptance criteria of Parent (round 2)');
    expect(third.title).toBe('Meet the acceptance criteria of Parent (round 3)');
    expect(followUpSourceTask(store.db, third.id)).toBe(second.id);
    expect(third.description).toContain(`"${second.title}" (${second.id})`);
    expect(third.description).toContain(`"Parent" (${parent.id})`);
  });

  it('gives a follow-up of a task with no issue no link', () => {
    const test = createTestStore();
    close = test.close;
    const { project } = seedWorkstream(test.store);
    const parent = test.store.write((ctx) =>
      insertTask(ctx, project.id, { title: 'Plain', acceptanceCriteria: ['done'], areas: ['api'] }),
    ).value;
    const filed = test.store.write((ctx) =>
      insertAcceptanceFollowUp(ctx, parent.id, { criteria: ['it works'], note: 'not yet' }),
    ).value;
    expect(linearLinkOf(test.store.db, filed.id)).toBeNull();
  });

  it('answers a whole project list as it answers each of its tasks', () => {
    const { store, project, parent } = linkedTask();
    const plain = (title: string) =>
      store.write((ctx) =>
        insertTask(ctx, project.id, { title, acceptanceCriteria: ['done'], areas: ['api'] }),
      ).value;
    const followUp = (sourceId: typeof parent.id) =>
      store.write((ctx) =>
        insertAcceptanceFollowUp(ctx, sourceId, { criteria: ['it works'], note: 'not yet' }),
      ).value;
    // A chain to the issue, a chain with no issue, and one whose source was cancelled.
    followUp(followUp(parent.id).id);
    followUp(plain('Plain').id);
    const gone = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Gone',
        acceptanceCriteria: ['done'],
        areas: ['api'],
        external: { ...issue, id: 'AMP-72', issueId: 'lin_72' },
      }),
    ).value;
    followUp(gone.id);
    store.write((ctx) => cancelTask(ctx, gone.id));

    const tasks = listTasks(store.db, project.id);
    const one = tasks.filter((t) => linearLinkOf(store.db, t.id) === null).map((t) => t.id);
    expect(one.length).toBeGreaterThan(2);
    expect(one.length).toBeLessThan(tasks.length);
    expect([...tasksWithoutLinearLink(store.db, project.id, tasks)].sort()).toEqual(one.sort());
  });
});
