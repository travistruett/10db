import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mintId, PictureFormat, ScreenKind, ScreenTheme, TaskId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase, openDatabase, type TendbDatabase } from './index';
import { migrationsBefore } from './migrations-test-support';
import { taskScreens } from './schema';
import { listPictureComposites, replacePictureComposites } from './store/picture-verdicts';
import { createStore } from './store/store';
import { seedProject } from './store/test-support';

const MIGRATION = '0184_small_master_mold';

let dir: string;
let db: TendbDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), '10db composite formats '));
  db = openDatabase(join(dir, '10db.sqlite'));
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a route keeps its comparison and its GIF', () => {
  it('keeps the composites already stored, and takes one of each format for an after', () => {
    migrateDatabase(db, migrationsBefore(dir, MIGRATION));
    const store = createStore(db);
    const project = seedProject(store);
    // The task and its picture are written to their tables: the repository reads and writes every column a task
    // has now, and this database has fewer.
    const task = { id: TaskId.parse('tsk_01890000-0000-7000-8000-000000000001') };
    const at = new Date().toISOString();
    db.$client
      .prepare(
        `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status,
           board_order, workspace_mode, created_at, updated_at)
         VALUES (?, ?, 'People', '', '["kept"]', '["ui"]', 'open', 1, 'shared', ?, ?)`,
      )
      .run(task.id, project.id, at, at);
    const viewport = { width: 1440, height: 900 };
    const after = { id: mintId('TaskScreen') };
    db.insert(taskScreens)
      .values({
        id: after.id,
        taskId: task.id,
        kind: ScreenKind.After,
        route: '/people',
        viewport,
        theme: ScreenTheme.Default,
        sha256: 'after',
        size: 1,
        width: 1440,
        height: 900,
        storedPath: 'screens/after',
        createdAt: at,
      })
      .run();
    const row = (format: PictureFormat) => ({
      afterId: after.id,
      beforeId: null,
      route: '/people',
      viewport,
      theme: ScreenTheme.Default,
      sha256: format,
      storedPath: `screens/${format}`,
      format,
      size: 1,
      width: 1,
      height: 1,
      caption: null,
      alsoIn: null,
    });
    store.write((ctx) => replacePictureComposites(ctx, task.id, [row(PictureFormat.Gif)]));

    migrateDatabase(db);
    expect(listPictureComposites(db, task.id).map((c) => c.sha256)).toEqual(['gif']);

    store.write((ctx) =>
      replacePictureComposites(ctx, task.id, [row(PictureFormat.Png), row(PictureFormat.Gif)]),
    );
    expect(
      listPictureComposites(db, task.id)
        .map((c) => c.format)
        .sort(),
    ).toEqual(['gif', 'png']);
  });
});
