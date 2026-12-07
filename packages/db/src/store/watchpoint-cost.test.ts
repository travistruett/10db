import { InboxKind } from '@10db/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { insertInboxItem } from './inbox';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';
import { watchpointCost } from './watchpoint-cost';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

it('counts the Look cards of the named project only, and every project when none is named', () => {
  const a = seedProject(store, { name: 'a' });
  const b = seedProject(store, { name: 'b' });
  const raise = (projectId: typeof a.id, key: string) =>
    store.write((ctx) => {
      insertInboxItem(ctx, {
        projectId,
        kind: InboxKind.Watchpoint,
        title: 'Look',
        body: '',
        options: [],
        recommendation: null,
        category: 'design',
        urgency: 'normal',
        detail: { watchpoints: [{ key, label: key }] },
        foldKey: null,
        targets: [],
      });
    });
  raise(a.id, 'migrations');
  raise(a.id, 'migrations');
  raise(b.id, 'migrations');
  raise(b.id, 'secrets');

  const now = new Date();
  const counts = (projectId?: typeof a.id) =>
    Object.fromEntries(watchpointCost(store.db, now, projectId).map((c) => [c.key, c.cards]));
  expect(counts(a.id)).toEqual({ migrations: 2 });
  expect(counts(b.id)).toEqual({ migrations: 1, secrets: 1 });
  expect(counts()).toEqual({ migrations: 3, secrets: 1 });
});
