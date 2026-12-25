import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Answerer, InvalidError, TaskLinkKind, type TaskId } from '@10db/contracts';
import { createTestStore, insertTask, listTaskLinks, seedProject } from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { addTaskLink, linksForSession } from './links';

let close: () => void;
let state: StateStore;
let temp: TempDir;
let home: string;
let dataDir: string;
let taskId: TaskId;
beforeEach(() => {
  const created = createTestStore();
  close = created.close;
  temp = tempDir('links-home');
  // The home as the file system spells it, so a link's written and real paths agree.
  home = join(realpathSync(temp.path), 'home');
  dataDir = join(home, 'Library', 'Application Support', '10db');
  mkdirSync(dataDir, { recursive: true });
  state = createStateStore(created.store, createEventBus());
  const project = seedProject(created.store);
  taskId = created.store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Link',
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value.id;
});
afterEach(() => {
  close();
  temp.cleanup();
});

const link = (path: string) =>
  addTaskLink({ state, home, dataDir }, taskId, path, Answerer.Builder);
const forSession = () => linksForSession({ home, dataDir }, state.db, taskId);

it('opens a linked file in place while it is there, and names it gone once it is not', () => {
  mkdirSync(join(home, 'specs'));
  const spec = join(home, 'specs', 'build.md');
  writeFileSync(spec, '# Build spec\n');

  expect(link('~/specs/build.md')).toMatchObject({ path: spec, kind: TaskLinkKind.File });
  expect(forSession()).toEqual({
    links: [{ path: spec, kind: TaskLinkKind.File }],
    rules: [{ toolName: 'Read', pattern: spec }],
  });

  rmSync(spec);

  expect(forSession()).toEqual({ links: [{ path: spec, kind: TaskLinkKind.Gone }], rules: [] });
});

it('refuses a link no session could or may read, saying why, and keeps no row', () => {
  for (const folder of ['Downloads', '.claude', 'work']) mkdirSync(join(home, folder));
  writeFileSync(join(home, 'Downloads', 'spec.pdf'), 'x');
  writeFileSync(join(home, '.claude', 'settings.json'), '{}');

  expect(() => link(join(home, 'Downloads', 'spec.pdf'))).toThrow(
    /macOS keeps Downloads from 10db/,
  );
  expect(() => link(join(home, '.claude', 'settings.json'))).toThrow(InvalidError);
  expect(() => link(join(home, 'Library'))).toThrow(/never lets a session read/);
  expect(() => link(home)).toThrow(/not the home folder itself/);
  expect(() => link('/etc/hosts')).toThrow(/inside your home folder/);
  expect(() => link(join(home, 'work', 'missing.md'))).toThrow(/nothing is there/);
  expect(listTaskLinks(state.db, taskId)).toEqual([]);
});
