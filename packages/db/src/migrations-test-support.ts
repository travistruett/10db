import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { z } from 'zod';
import { DB_MIGRATIONS_DIR, openDatabase, type TendbDatabase } from './index';

const Journal = z.looseObject({ entries: z.array(z.looseObject({ tag: z.string() })) });

/**
 * The migrations that came before the one named by `tag`: a copy of the shipped folder inside `dir`
 * with its journal cut short. A migration test migrates a database through this folder, seeds it, and
 * then migrates it forward with the shipped one.
 */
export function migrationsBefore(dir: string, tag: string): string {
  const before = join(dir, 'before');
  cpSync(DB_MIGRATIONS_DIR, before, { recursive: true });
  const journalPath = join(before, 'meta/_journal.json');
  // A journal this function just copied from the shipped migrations; the shape is known.
  const journal = Journal.parse(JSON.parse(readFileSync(journalPath, 'utf8')));
  const cut = journal.entries.findIndex((e) => e.tag === tag);
  if (cut < 0) throw new Error(`no migration tagged ${tag}`);
  const keep = new Set(journal.entries.slice(0, cut).map((e) => e.tag));
  journal.entries = journal.entries.filter((e) => keep.has(e.tag));
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  for (const file of readdirSync(before)) {
    if (file.endsWith('.sql') && !keep.has(file.slice(0, -'.sql'.length)))
      rmSync(join(before, file));
  }
  return before;
}

/** A database file in a temp directory for each test, and what a migration test seeds and reads it with. */
export function migrationDatabase(name: string) {
  let dir: string;
  let db: TendbDatabase;
  beforeEach(() => {
    // A space in the path mirrors ~/Library/Application Support/10db.
    dir = mkdtempSync(join(tmpdir(), `10db ${name} `));
    db = openDatabase(join(dir, '10db.sqlite'));
  });
  afterEach(() => {
    db.$client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get dir() {
      return dir;
    },
    get db() {
      return db;
    },
    sql: (text: string, ...values: unknown[]) => db.$client.prepare(text).run(...values),
    /** The rows a query answers, read through the schema that says what the test expects of them. */
    rows: <S extends z.ZodType>(schema: S, text: string, ...values: unknown[]): z.infer<S>[] =>
      z.array(schema).parse(db.$client.prepare(text).all(...values)),
  };
}

/** The one account a database from an older build holds, in raw SQL: the schema of today no longer fits it. */
export function seedOldAccount(db: TendbDatabase, at: string): void {
  db.$client
    .prepare(
      `INSERT INTO accounts (id, kind, label, payer, settings, lane_cap, created_at, updated_at)
       VALUES ('acc_x', 'subscription', 'main', 'me', '{}', 2, ?, ?)`,
    )
    .run(at, at);
}

/** Project `prj_a` on account `acc_x`, for a database older than migration 0169 (`projects.provider`). */
export function seedOldProject(db: TendbDatabase, at: string, gateCommand: string): void {
  db.$client
    .prepare(
      `INSERT INTO projects (id, name, repo_path, gate_command, areas, hazards, max_lanes, provider, account_id,
         handoff_pct, nudge_pct, human_wait_minutes, created_at, updated_at)
       VALUES ('prj_a', 'a', '/tmp/a', ?, '[]', '[]', 2, 'claude', 'acc_x', 40, 50, 10, ?, ?)`,
    )
    .run(gateCommand, at, at);
}
