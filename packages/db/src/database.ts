import { resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { z } from 'zod';
import { holdsPrePlaybookRouting, playbookMoveRan } from './pre-playbook-routing';
import { countQueries } from './query-count';
import * as schema from './schema';

export type TendbDatabase = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Migrations shipped with this package; a bundled daemon passes its own copy instead. */
export const DB_MIGRATIONS_DIR = resolve(import.meta.dirname, '../drizzle');

/**
 * Opens (creating if needed) the database file with the pragmas every connection needs.
 * `nativeBinding` points at `better_sqlite3.node` when the daemon runs from a bundle with no node_modules.
 */
export function openDatabase(
  path: string,
  opts: { readonly nativeBinding?: string } = {},
): TendbDatabase {
  const client = new Database(
    path,
    opts.nativeBinding ? { nativeBinding: opts.nativeBinding } : {},
  );
  client.pragma('journal_mode = WAL');
  client.pragma('foreign_keys = ON');
  client.pragma('busy_timeout = 5000');
  client.pragma('synchronous = NORMAL');
  countQueries(client);
  return drizzle({ client, schema });
}

/** The database's applied migrations disagree with the ones this build ships; it is not opened. */
export class SchemaMismatchError extends Error {
  override readonly name: string = 'SchemaMismatchError';
  readonly path: string;

  constructor(path: string, message: string) {
    super(message);
    this.path = path;
  }
}

/**
 * The database holds a migration this build does not ship: another build made it. It is the only copy of the
 * builder's projects and tasks, so the message never sends them to delete it.
 */
export class StaleSchemaBaselineError extends SchemaMismatchError {
  override readonly name = 'StaleSchemaBaselineError';

  constructor(path: string) {
    super(
      path,
      `${path} was made by a different build of 10db, which this one can't read. Nothing was changed. Keep the file: it holds your projects and tasks. Open the build of 10db you last used.`,
    );
  }
}

/** A newer 10db has migrated the database further than this build knows how to. */
export class NewerSchemaError extends SchemaMismatchError {
  override readonly name = 'NewerSchemaError';

  constructor(path: string) {
    super(
      path,
      `${path} was migrated by a newer version of 10db. Run that version or a later one; this build leaves the database untouched.`,
    );
  }
}

/**
 * The database still holds routing settings from before the playbook and no 10db build moved them
 * there; the migration that drops them would lose them.
 */
export class PlaybookMoveMissingError extends SchemaMismatchError {
  override readonly name = 'PlaybookMoveMissingError';

  constructor(path: string) {
    super(
      path,
      `${path} holds model settings that a 10db release made before the playbook and has not moved them to it. Open a 10db build from #608 (f31017b6) through 81715524 once, so it moves the model settings to the playbook, then this one. Nothing was changed.`,
    );
  }
}

/**
 * The database already holds rows that name a row that does not exist, so a migration could carry them
 * where nothing reads them, or drop them; it is left as it was until they are removed.
 */
export class DanglingRowsError extends SchemaMismatchError {
  override readonly name = 'DanglingRowsError';
  readonly tables: Readonly<Record<string, number>>;

  constructor(path: string, tables: Readonly<Record<string, number>>) {
    const named = Object.entries(tables)
      .map(([table, rows]) => `${table} (${String(rows)})`)
      .join(', ');
    super(
      path,
      `${path} holds rows that name a row that no longer exists: ${named}. 10db left the database as it was and will not upgrade it until those rows are removed.`,
    );
    this.tables = tables;
  }
}

const ForeignKeyViolation = z.looseObject({ table: z.string() });

/** The tables holding a row that names a missing row, with how many each holds. */
function danglingRows(db: TendbDatabase): Record<string, number> {
  const tables = new Map<string, number>();
  // Read from SQLite's own check: parsed, as at every boundary.
  for (const row of z.array(ForeignKeyViolation).parse(db.$client.pragma('foreign_key_check')))
    tables.set(row.table, (tables.get(row.table) ?? 0) + 1);
  return Object.fromEntries(tables);
}

/** A migration left rows that reference a row that does not exist; the schema change is unsafe. */
export class MigrationIntegrityError extends Error {
  override readonly name = 'MigrationIntegrityError';
  readonly violations: number;

  constructor(path: string, violations: number) {
    super(`${path} has ${String(violations)} dangling foreign key reference(s) after migrating.`);
    this.violations = violations;
  }
}

const AppliedMigration = z.object({ hash: z.string() });

// Drizzle declares `id SERIAL`, which SQLite leaves NULL, so insertion order is the rowid.
function appliedHashes(db: TendbDatabase): string[] {
  const table = db.$client
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get();
  if (table === undefined) return [];
  return db.$client
    .prepare('SELECT hash FROM __drizzle_migrations ORDER BY rowid')
    .all()
    .map((row) => AppliedMigration.parse(row).hash);
}

/**
 * Applies pending migrations, all in one transaction: either every one lands or none. Refuses a
 * database whose applied migrations are not a prefix of the ones this build ships.
 */
export function migrateDatabase(
  db: TendbDatabase,
  migrationsDir: string = DB_MIGRATIONS_DIR,
): void {
  const baseline = readMigrationFiles({ migrationsFolder: migrationsDir }).map((m) => m.hash);
  const applied = appliedHashes(db);
  const shared = Math.min(applied.length, baseline.length);
  if (applied.slice(0, shared).some((hash, i) => hash !== baseline[i])) {
    throw new StaleSchemaBaselineError(db.$client.name);
  }
  if (applied.length > baseline.length) throw new NewerSchemaError(db.$client.name);
  // The routing tables the playbook replaced are dropped by a migration, so settings still in them must have moved first.
  if (holdsPrePlaybookRouting(db) && !playbookMoveRan(db))
    throw new PlaybookMoveMissingError(db.$client.name);
  // A migration copies rows by the references they hold and may drop the table they came from, so a
  // row that already names a missing one stops the upgrade before anything changes.
  if (applied.length < baseline.length) {
    const dangling = danglingRows(db);
    if (Object.keys(dangling).length > 0) throw new DanglingRowsError(db.$client.name, dangling);
  }
  // SQLite rebuilds a table to drop a NOT NULL, and a rebuilt table that others reference can only be
  // dropped with foreign keys off. The pragma is a no-op inside the migration's transaction, so it is
  // switched off around it and restored after.
  const enforced = db.$client.pragma('foreign_keys', { simple: true }) === 1;
  db.$client.pragma('foreign_keys = OFF');
  try {
    migrate(db, { migrationsFolder: migrationsDir });
    // With enforcement off a migration can leave a dangling reference unnoticed, so check them all.
    const violations = db.$client.pragma('foreign_key_check');
    if (Array.isArray(violations) && violations.length > 0) {
      throw new MigrationIntegrityError(db.$client.name, violations.length);
    }
  } finally {
    if (enforced) db.$client.pragma('foreign_keys = ON');
  }
}
