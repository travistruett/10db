import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase, openDatabase, type TendbDatabase } from './index';
import { migrationsBefore } from './migrations-test-support';

const AT = '2026-12-08T12:00:00.000Z';
const MIGRATION = '0176_keep_self_update_on';

let dir: string;
let db: TendbDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), '10db self update stays on '));
  db = openDatabase(join(dir, '10db.sqlite'));
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

const choice = (): unknown =>
  db.$client
    .prepare(`SELECT value FROM app_settings WHERE key = 'self_update.enabled'`)
    .pluck()
    .get();

describe('automatic install is off by default', () => {
  const usedBefore = (): void => {
    migrateDatabase(db, migrationsBefore(dir, MIGRATION));
    db.$client
      .prepare(
        `INSERT INTO events (type, entity_type, entity_id, data, at)
         VALUES ('project.changed', 'project', 'prj_a', '{}', ?)`,
      )
      .run(AT);
  };

  it('leaves a fresh install with no choice, so it takes the default', () => {
    migrateDatabase(db);
    expect(choice()).toBeUndefined();
  });

  it('keeps it on for an install that was in use and never touched the switch', () => {
    usedBefore();
    migrateDatabase(db);
    expect(choice()).toBe('true');
  });

  it('keeps the switch off where the builder turned it off', () => {
    usedBefore();
    db.$client
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('self_update.enabled', 'false', ?)`,
      )
      .run(AT);
    migrateDatabase(db);
    expect(choice()).toBe('false');
  });
});
