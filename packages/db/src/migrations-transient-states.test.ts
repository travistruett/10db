import { expect, it } from 'vitest';
import { migrateDatabase } from './index';
import { migrationDatabase, migrationsBefore } from './migrations-test-support';

const AT = '2026-12-05T12:00:00.000Z';
const MIGRATION = '0164_demonic_shotgun';

const database = migrationDatabase('transient states');

// Value: protects=a run the released version left HANDING_OFF is read after the upgrade, as a running run
// handing off; fails_when=the move leaves the row in a state the contract no longer parses;
// why_new=migrations; no_claim=rows in other states, which the move does not touch.
it('reads a run stored as HANDING_OFF as RUNNING and handing off, and leaves the others', () => {
  migrateDatabase(database.db, migrationsBefore(database.dir, MIGRATION));
  database.db.$client
    .prepare(
      `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
       VALUES ('acc_x', 'anthropic_api_key', 'gw', 'me', '{}', 2, ?, ?)`,
    )
    .run(AT, AT);
  database.db.$client
    .prepare(
      `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
         handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
       VALUES ('prj_a', 'a', '/tmp/a', 'true', '[]', '[]', 2, 'claude', 'acc_x', 40, 50, 10, ?, ?)`,
    )
    .run(AT, AT);
  database.db.$client
    .prepare(
      `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status,
         board_order, workspace_mode, created_at, updated_at)
       VALUES ('tsk_a', 'prj_a', 't', '', '[]', '[]', 'ready', 1, 'shared', ?, ?)`,
    )
    .run(AT, AT);
  for (const [id, state] of [
    ['wks_handing', 'HANDING_OFF'],
    ['wks_running', 'RUNNING'],
    ['wks_queued', 'QUEUED'],
  ] as const)
    database.db.$client
      .prepare(
        `INSERT INTO workstreams (id, task_id, project_id, state, next_action, attempt, recovery_attempts,
           model, effort, fence, created_at, updated_at)
         VALUES (?, 'tsk_a', 'prj_a', ?, '{"kind":"start"}', 0, 0, 'claude-sonnet-5-5', 'medium', 0, ?, ?)`,
      )
      .run(id, state, AT, AT);

  migrateDatabase(database.db);

  expect(
    database.db.$client.prepare('SELECT id, state, handing_off FROM workstreams ORDER BY id').all(),
  ).toEqual([
    { id: 'wks_handing', state: 'RUNNING', handing_off: 1 },
    { id: 'wks_queued', state: 'QUEUED', handing_off: 0 },
    { id: 'wks_running', state: 'RUNNING', handing_off: 0 },
  ]);
});
