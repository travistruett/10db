import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { migrateDatabase, openDatabase, type TendbDatabase } from './index';
import { migrationsBefore } from './migrations-test-support';

const AT = '2026-12-06T12:00:00.000Z';
const MIGRATION = '0169_ci_fix_kind';

let dir: string;
let db: TendbDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), '10db ci fix kind '));
  db = openDatabase(join(dir, '10db.sqlite'));
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

it('holds a root and head to one fix of each kind, and holds a fix stored without a kind to none', () => {
  migrateDatabase(db, migrationsBefore(dir, MIGRATION));
  db.$client
    .prepare(
      `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
       VALUES ('acc_x', 'anthropic_api_key', 'gw', 'me', '{}', 2, ?, ?)`,
    )
    .run(AT, AT);
  db.$client
    .prepare(
      `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
         handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
       VALUES ('prj_a', 'a', '/tmp/a', 'true', '[]', '[]', 2, 'claude', 'acc_x', 40, 50, 10, ?, ?)`,
    )
    .run(AT, AT);
  db.$client
    .prepare(
      `INSERT INTO batches (id, project_id, title, state, base_branch, created_at, updated_at)
       VALUES ('bat_root', 'prj_a', 't', 'SHIPPED', 'main', ?, ?)`,
    )
    .run(AT, AT);
  const fix = (id: string): void => {
    db.$client
      .prepare(
        `INSERT INTO batches (id, project_id, title, state, base_branch, ci_fix_of, ci_fix_head,
           created_at, updated_at)
         VALUES (?, 'prj_a', 't', 'CLOSED', 'main', 'bat_root', 'abc', ?, ?)`,
      )
      .run(id, AT, AT);
  };
  fix('bat_stored');

  migrateDatabase(db);

  const fixOfKind = db.$client.transaction((id: string, kind: string) => {
    fix(id);
    db.$client.prepare('UPDATE batches SET ci_fix_kind = ? WHERE id = ?').run(kind, id);
  });
  // The stored fix may have been either kind, so one of each still goes in beside it.
  fixOfKind('bat_ci', 'ci');
  fixOfKind('bat_resolve', 'resolve');
  expect(() => {
    fixOfKind('bat_second_ci', 'ci');
  }).toThrow(/UNIQUE/);
  expect(() => {
    fixOfKind('bat_second_resolve', 'resolve');
  }).toThrow(/UNIQUE/);
});
