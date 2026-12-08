import { COPY_ID_VARIABLE, foldCommands } from '@10db/contracts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { migrateDatabase, openDatabase, type TendbDatabase } from './index';
import { migrationsBefore } from './migrations-test-support';

const AT = '2026-12-07T12:00:00.000Z';
const MIGRATION = '0172_copies_run_app';

let dir: string;
let db: TendbDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), '10db one command '));
  db = openDatabase(join(dir, '10db.sqlite'));
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Row {
  readonly app_start_command: string | null;
  readonly dev_login_command: string | null;
  readonly copies_run_app: number;
}

/** What `/bin/sh` prints for a stored command, in a copy (`copyId`) or in the builder's folder (''). */
const run = (command: string, copyId: string): string =>
  execFileSync('/bin/sh', ['-c', command], {
    env: { PATH: '/usr/bin:/bin', [COPY_ID_VARIABLE]: copyId },
    encoding: 'utf8',
  });

// A quote that closes the fold's own, then a command the folder branch must never run.
const HOSTILE = `echo "copy's"; echo '; fi; echo escaped; if true; then :'`;
const HOSTILE_OUTPUT = "copy's\n; fi; echo escaped; if true; then :\n";

it('folds each pair of folder and copy commands into one that still does both', () => {
  migrateDatabase(db, migrationsBefore(dir, MIGRATION));
  db.$client
    .prepare(
      `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
       VALUES ('acc_x', 'anthropic_api_key', 'gw', 'me', '{}', 2, ?, ?)`,
    )
    .run(AT, AT);
  const insert = (
    id: string,
    start: string | null,
    copyApp: string | null,
    login: string | null,
    copyLogin: string | null,
  ): void => {
    db.$client
      .prepare(
        `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, account_id,
           handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at,
           app_start_command, copy_app_command, dev_login_command, copy_dev_login_command)
         VALUES (?, ?, ?, 'true', '[]', '[]', 2, 'acc_x', 40, 50, 10, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, id, `/tmp/${id}`, AT, AT, start, copyApp, login, copyLogin);
  };
  insert('prj_both', 'echo folder', HOSTILE, 'echo folder-login', 'echo copy-login');
  insert('prj_start', 'echo folder', null, 'echo folder-login', null);
  insert('prj_copy', null, 'echo copy', null, null);
  insert('prj_same', 'echo one', 'echo one', null, null);
  insert('prj_none', null, null, null, null);

  migrateDatabase(db);

  const row = (id: string): Row =>
    // The columns selected are the row's shape.
    db.$client
      .prepare(
        'SELECT app_start_command, dev_login_command, copies_run_app FROM projects WHERE id = ?',
      )
      .get(id) as Row;

  const both = row('prj_both');
  expect(both.copies_run_app).toBe(1);
  expect(run(both.app_start_command ?? '', 'abc123abc123')).toBe(HOSTILE_OUTPUT);
  expect(run(both.app_start_command ?? '', '')).toBe('folder\n');
  expect(run(both.dev_login_command ?? '', 'abc123abc123')).toBe('copy-login\n');
  expect(run(both.dev_login_command ?? '', '')).toBe('folder-login\n');
  // A setup session folds in the daemon what the migration folded in SQL.
  expect(both.app_start_command).toBe(foldCommands('echo folder', HOSTILE));

  expect(row('prj_start')).toEqual({
    app_start_command: 'echo folder',
    dev_login_command: 'echo folder-login',
    copies_run_app: 0,
  });

  const copyOnly = row('prj_copy');
  expect(copyOnly.copies_run_app).toBe(1);
  expect(copyOnly.app_start_command).toBe(foldCommands(null, 'echo copy'));
  expect(run(copyOnly.app_start_command ?? '', 'abc123abc123')).toBe('copy\n');
  expect(run(copyOnly.app_start_command ?? '', '')).toBe('');

  expect(row('prj_same')).toEqual({
    app_start_command: 'echo one',
    dev_login_command: null,
    copies_run_app: 1,
  });
  expect(row('prj_none')).toEqual({
    app_start_command: null,
    dev_login_command: null,
    copies_run_app: 0,
  });
});
