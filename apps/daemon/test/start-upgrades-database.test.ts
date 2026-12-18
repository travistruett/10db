import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InboxItemId, ProjectId, TaskId } from '@10db/contracts';
import {
  DB_MIGRATIONS_DIR,
  SchemaMismatchError,
  getInboxItem,
  getProject,
  getTask,
  migrateDatabase,
  openDatabase,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { hasPendingMigrations } from '../src/backups';
import { startDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

const AT = '2026-12-01T12:00:00.000Z';
const PROJECT = 'prj_01a1e181-e4db-71a5-ad9c-77842fe271ad';
const TASK = 'tsk_01a1e181-e4db-71a5-ad9c-77842fe271ae';
const CARD = 'inb_01a1e181-e4db-71a5-ad9c-77842fe271af';
// 21 migrations before the head at the time of writing: far enough back that the upgrade crosses table
// rebuilds and data moves, not just one added column.
const OLDER = '0165_move_transient_states';

const Journal = z.looseObject({ entries: z.array(z.looseObject({ tag: z.string() })) });
const Count = z.object({ n: z.number() });

/** The shipped migrations before `tag`, as a folder of their own: the schema an older build left behind. */
function migrationsBefore(into: string, tag: string): string {
  const folder = join(into, 'older-migrations');
  cpSync(DB_MIGRATIONS_DIR, folder, { recursive: true });
  const journalPath = join(folder, 'meta/_journal.json');
  const journal = Journal.parse(JSON.parse(readFileSync(journalPath, 'utf8')));
  const cut = journal.entries.findIndex((e) => e.tag === tag);
  if (cut < 0) throw new Error(`no migration tagged ${tag}`);
  const keep = new Set(journal.entries.slice(0, cut).map((e) => e.tag));
  journal.entries = journal.entries.filter((e) => keep.has(e.tag));
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  for (const file of readdirSync(folder)) {
    if (file.endsWith('.sql') && !keep.has(file.slice(0, -'.sql'.length)))
      rmSync(join(folder, file));
  }
  return folder;
}

let data: TempDir;
let repo: TempDir;
let worktrees: TempDir;
let older: string;

beforeEach(() => {
  data = tempDir('upgrade database');
  repo = createTempRepo();
  worktrees = tempDir('upgrade database worktrees');
  older = migrationsBefore(data.path, OLDER);
});

afterEach(() => {
  data.cleanup();
  repo.cleanup();
  worktrees.cleanup();
});

/** Writes the database file an older build left: migrated to `OLDER`, with a project, a task and a card. */
function seedOlderDatabase(): void {
  const db = openDatabase(join(data.path, '10db.sqlite'));
  migrateDatabase(db, older);
  const run = (sql: string, ...args: string[]): void => {
    db.$client.prepare(sql).run(...args);
  };
  run(
    `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
     VALUES ('acc_old', 'anthropic_api_key', 'main', 'me', '{}', 2, ?, ?)`,
    AT,
    AT,
  );
  run(
    `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
       handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
     VALUES (?, 'Kept project', ?, 'true', '[]', '[]', 2, 'claude', 'acc_old', 40, 50, 10, ?, ?)`,
    PROJECT,
    repo.path,
    AT,
    AT,
  );
  run(
    `INSERT INTO tasks (id, project_id, title, description, acceptance_criteria, areas, status, board_order,
       workspace_mode, created_at, updated_at)
     VALUES (?, ?, 'Kept task', '', '[]', '[]', 'ready', 1, 'shared', ?, ?)`,
    TASK,
    PROJECT,
    AT,
    AT,
  );
  run(
    `INSERT INTO inbox_items (id, project_id, kind, state, title, body, options, category, urgency, assignee,
       assignees, rule_assignees, routed_by, route_suggestion, targets, created_at, updated_at)
     VALUES (?, ?, 'question', 'open', 'Kept card', 'b', '[]', 'product', 'normal', 'me', '["me"]',
       '[]', 'builder', NULL, '[]', ?, ?)`,
    CARD,
    PROJECT,
    AT,
    AT,
  );
  db.$client.close();
}

function start(migrationsDir?: string) {
  return startDaemon({
    sandbox: null,
    dataDir: data.path,
    worktreeRoot: worktrees.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    ...(migrationsDir ? { migrationsDir } : {}),
  });
}

// The upgrade every release runs on a builder's real data: the daemon is the only thing that backs up
// before migrating and then migrates, and only a database with rows shows that nothing is lost on the way.
describe('a daemon started on a database an older build left', () => {
  it('backs it up, migrates it to the shipped schema and keeps its rows', async () => {
    seedOlderDatabase();
    const daemon = await start();
    try {
      const backups = join(data.path, 'backups');
      const copies = readdirSync(backups).filter(
        (name) => name.startsWith('10db-pre-migrate-') && name.endsWith('.sqlite'),
      );
      expect(copies).toHaveLength(1);
      // The copy is the database as it was, before the migrations ran.
      const copy = openDatabase(join(backups, copies[0] ?? ''));
      try {
        expect(
          Count.parse(copy.$client.prepare('SELECT count(*) AS n FROM projects').get()).n,
        ).toBe(1);
        expect(hasPendingMigrations(copy, DB_MIGRATIONS_DIR)).toBe(true);
      } finally {
        copy.$client.close();
      }

      expect(hasPendingMigrations(daemon.state.db, DB_MIGRATIONS_DIR)).toBe(false);
      expect(getProject(daemon.state.db, ProjectId.parse(PROJECT)).name).toBe('Kept project');
      expect(getTask(daemon.state.db, TaskId.parse(TASK)).title).toBe('Kept task');
      expect(getInboxItem(daemon.state.db, InboxItemId.parse(CARD)).title).toBe('Kept card');
    } finally {
      await daemon.stop();
    }
  }, 60_000);

  it('refuses a database newer than the migrations it was given and leaves the file as it was', async () => {
    seedOlderDatabase();
    const head = openDatabase(join(data.path, '10db.sqlite'));
    migrateDatabase(head);
    const before = Count.parse(
      head.$client.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get(),
    ).n;
    head.$client.close();

    await expect(start(older)).rejects.toBeInstanceOf(SchemaMismatchError);

    const after = openDatabase(join(data.path, '10db.sqlite'));
    try {
      expect(
        Count.parse(after.$client.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get())
          .n,
      ).toBe(before);
      expect(getProject(after, ProjectId.parse(PROJECT)).name).toBe('Kept project');
      expect(getTask(after, TaskId.parse(TASK)).title).toBe('Kept task');
      expect(getInboxItem(after, InboxItemId.parse(CARD)).title).toBe('Kept card');
    } finally {
      after.$client.close();
    }
    // Nothing was pending, so nothing was copied before the refusal.
    expect(existsSync(join(data.path, 'backups'))).toBe(false);
  }, 60_000);
});
