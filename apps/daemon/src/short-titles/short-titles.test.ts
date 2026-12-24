import type { ProjectId, TaskId } from '@10db/contracts';
import { createTestStore, getTask, insertTask, patchTask, seedProject, type Store } from '@10db/db';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { systemClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { readShortTitles } from './question';
import { createShortTitleService } from './short-title-service';

let store: Store;
let close: () => void;

beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

it.each([
  [
    'prose around the array',
    'Here:\n[{"n":1,"name":"Preview links"}]\nDone',
    [[0, 'Preview links']],
  ],
  ['quotes and a full stop', '[{"n":1,"name":"“Preview links”."}]', [[0, 'Preview links']]],
  ['a name over the limit', `[{"n":1,"name":"${'x'.repeat(41)}"}]`, []],
  ['a line that was not asked', '[{"n":3,"name":"Preview links"}]', []],
  ['no JSON', 'I can’t do that', []],
])('reads %s', (_, reply, names) => {
  expect([...readShortTitles(reply, 2)]).toEqual(names);
});

const LONG = 'Review links in the daemon, with secrets stored as hashes, feeding the door';
const OTHER = 'Every eval runs through one command that takes its models from the environment';

function add(projectId: ProjectId, title: string): TaskId {
  return store.write((ctx) =>
    insertTask(ctx, projectId, {
      title,
      description: '',
      acceptanceCriteria: ['it works'],
      areas: ['ui'],
    }),
  ).value.id;
}

it('names the long titles once, never two alike, and forgets the name when the title changes', async () => {
  const project = seedProject(store);
  const first = add(project.id, LONG);
  const second = add(project.id, OTHER);
  add(project.id, 'Fix the login page');
  const asked: string[] = [];
  const bus = createEventBus();
  const service = createShortTitleService({
    state: createStateStore(store, bus),
    bus,
    clock: systemClock,
    log: silentLogger,
    ask: (_, question) => {
      asked.push(question);
      return Promise.resolve('[{"n":1,"name":"Review links"},{"n":2,"name":"review links"}]');
    },
  });
  service.start();
  await vi.waitFor(
    () => {
      expect([first, second].map((id) => getTask(store.db, id).shortTitle)).toContain(
        'Review links',
      );
    },
    { timeout: 5_000 },
  );
  service.stop();

  expect(asked).toHaveLength(1);
  expect(asked[0]).not.toContain('Fix the login page');
  const names = [first, second].map((id) => getTask(store.db, id).shortTitle);
  expect(names.filter((name) => name !== undefined)).toEqual(['Review links']);
  const named = names[0] === undefined ? second : first;
  store.write((ctx) => patchTask(ctx, named, { title: `${LONG} and nothing else` }));
  expect(getTask(store.db, named).shortTitle).toBeUndefined();
});
