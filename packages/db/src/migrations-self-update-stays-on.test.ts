import { describe, expect, it } from 'vitest';
import { migrateDatabase } from './index';
import { migrationDatabase, migrationsBefore } from './migrations-test-support';

const AT = '2026-12-08T12:00:00.000Z';
const MIGRATION = '0176_keep_self_update_on';

const database = migrationDatabase('self update stays on');

const choice = (): unknown =>
  database.db.$client
    .prepare(`SELECT value FROM app_settings WHERE key = 'self_update.enabled'`)
    .pluck()
    .get();

describe('automatic install is off by default', () => {
  const usedBefore = (): void => {
    migrateDatabase(database.db, migrationsBefore(database.dir, MIGRATION));
    database.db.$client
      .prepare(
        `INSERT INTO events (type, entity_type, entity_id, data, at)
         VALUES ('project.changed', 'project', 'prj_a', '{}', ?)`,
      )
      .run(AT);
  };

  it('leaves a fresh install with no choice, so it takes the default', () => {
    migrateDatabase(database.db);
    expect(choice()).toBeUndefined();
  });

  it('keeps it on for an install that was in use and never touched the switch', () => {
    usedBefore();
    migrateDatabase(database.db);
    expect(choice()).toBe('true');
  });

  it('keeps the switch off where the builder turned it off', () => {
    usedBefore();
    database.db.$client
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('self_update.enabled', 'false', ?)`,
      )
      .run(AT);
    migrateDatabase(database.db);
    expect(choice()).toBe('false');
  });
});
