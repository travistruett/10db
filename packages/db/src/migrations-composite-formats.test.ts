import { mintId, PictureFormat, ProjectId, ScreenKind, ScreenTheme, TaskId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { migrateDatabase } from './index';
import { migrationDatabase, migrationsBefore } from './migrations-test-support';
import { taskScreens } from './schema';
import { listPictureComposites, replacePictureComposites } from './store/picture-verdicts';
import { createStore } from './store/store';

const MIGRATION = '0184_small_master_mold';

const database = migrationDatabase('composite formats');

describe('a route keeps its comparison and its GIF', () => {
  it('keeps the composites already stored, and takes one of each format for an after', () => {
    migrateDatabase(database.db, migrationsBefore(database.dir, MIGRATION));
    const store = createStore(database.db);
    // The project, the task and its picture are written to their tables: the repository reads and writes every column
    // one has now, and this database has fewer.
    const project = { id: ProjectId.parse('prj_01890000-0000-7000-8000-000000000001') };
    const task = { id: TaskId.parse('tsk_01890000-0000-7000-8000-000000000001') };
    const at = new Date().toISOString();
    database.db.$client
      .prepare(
        `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
         VALUES ('acc_x', 'subscription', 'main', 'me', '{}', 2, ?, ?)`,
      )
      .run(at, at);
    database.db.$client
      .prepare(
        `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, account_id,
           handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
         VALUES (?, 'p', '/tmp/p', 'true', '[]', '[]', 2, 'acc_x', 40, 50, 10, ?, ?)`,
      )
      .run(project.id, at, at);
    database.db.$client
      .prepare(
        `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status,
           board_order, workspace_mode, created_at, updated_at)
         VALUES (?, ?, 'People', '', '["kept"]', '["ui"]', 'open', 1, 'shared', ?, ?)`,
      )
      .run(task.id, project.id, at, at);
    const viewport = { width: 1440, height: 900 };
    const after = { id: mintId('TaskScreen') };
    database.db
      .insert(taskScreens)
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

    migrateDatabase(database.db);
    expect(listPictureComposites(database.db, task.id).map((c) => c.sha256)).toEqual(['gif']);

    store.write((ctx) =>
      replacePictureComposites(ctx, task.id, [row(PictureFormat.Png), row(PictureFormat.Gif)]),
    );
    expect(
      listPictureComposites(database.db, task.id)
        .map((c) => c.format)
        .sort(),
    ).toEqual(['gif', 'png']);
  });
});
