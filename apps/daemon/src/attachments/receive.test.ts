import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { InvalidError, type TaskId } from '@10db/contracts';
import { createTestStore, insertTask, listTaskAttachments, seedProject } from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { taskFilesDir } from '../conversation';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { addTaskAttachment } from './receive';

let close: () => void;
let state: StateStore;
let data: TempDir;
let taskId: TaskId;
beforeEach(() => {
  const created = createTestStore();
  close = created.close;
  data = tempDir('attachments-data');
  state = createStateStore(created.store, createEventBus());
  const project = seedProject(created.store);
  taskId = created.store.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Attach',
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value.id;
});
afterEach(() => {
  close();
  data.cleanup();
});

const body = (text: string) => new Blob([text]).stream();
const add = (name: string, text: string) =>
  addTaskAttachment({ state, dataDir: data.path }, taskId, name, body(text));
const filesLeft = () => {
  const dir = taskFilesDir(data.path, taskId);
  return existsSync(dir) ? readdirSync(dir) : [];
};

it('refuses a file holding a key, naming the pattern and line, and keeps nothing', async () => {
  // Built here, so no scanner reads a key in this file.
  const key = ['AKIA', 'Q'.repeat(16)].join('');

  const added = add('creds.txt', `first line\naws ${key}\n`);

  await expect(added).rejects.toThrow(InvalidError);
  await expect(added).rejects.toThrow(/aws_access_key on line 2/);
  expect(listTaskAttachments(state.db, taskId)).toEqual([]);
  expect(filesLeft()).toEqual([]);
});

it('keeps a file added twice once, under one row', async () => {
  const first = await add('spec.md', '# The spec\n\nBody.\n');
  const second = await add('spec.md', '# The spec\n\nBody.\n');

  expect(second.id).toBe(first.id);
  expect(first).toMatchObject({ name: 'spec.md', size: 18, description: 'The spec' });
  const rows = listTaskAttachments(state.db, taskId);
  expect(rows).toHaveLength(1);
  const kept = `${rows[0]?.sha256 ?? ''}.md`;
  expect(filesLeft()).toEqual([kept]);
  expect(existsSync(join(taskFilesDir(data.path, taskId), kept))).toBe(true);
});
