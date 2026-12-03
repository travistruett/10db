import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { InboxState } from '@10db/contracts';
import {
  createTestStore,
  DB_MIGRATIONS_DIR,
  listInbox,
  migrateDatabase,
  openDatabase,
  seedProject,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { createInboxService, createOffsiteBackupCard } from '../inbox';
import { silentLogger } from '../log';
import {
  backupBeforeMigrating,
  backupDatabase,
  createOffsiteBackup,
  hasPendingMigrations,
} from './index';

let dir: { path: string; cleanup(): void };
beforeEach(() => {
  dir = tempDir('backups');
});
afterEach(() => {
  dir.cleanup();
});

describe('backups', () => {
  it('detects pending migrations before and not after migrating', () => {
    const db = openDatabase(join(dir.path, 'db.sqlite'));
    expect(hasPendingMigrations(db, DB_MIGRATIONS_DIR)).toBe(true);
    migrateDatabase(db);
    expect(hasPendingMigrations(db, DB_MIGRATIONS_DIR)).toBe(false);
    db.$client.close();
  });

  it('keeps the 5 newest pre-migrate copies and every nightly one, and a leftover partial blocks nothing', async () => {
    const backups = join(dir.path, 'backups');
    mkdirSync(backups);
    for (let day = 1; day <= 6; day++) {
      writeFileSync(join(backups, `10db-pre-migrate-2026010${String(day)}T000000.sqlite`), 'x');
    }
    for (const day of [1, 2]) {
      writeFileSync(join(backups, `10db-nightly-2026010${String(day)}T000000.sqlite`), 'x');
    }
    writeFileSync(join(backups, '10db-pre-migrate.partial'), 'not a database');
    const db = openDatabase(join(dir.path, 'db.sqlite'));

    const { file } = await backupBeforeMigrating(db, backups, new Date('2026-02-01T00:00:00Z'), 5);
    db.$client.close();

    const names = readdirSync(backups).sort();
    expect(names.filter((n) => n.startsWith('10db-pre-migrate-'))).toEqual([
      '10db-pre-migrate-20260103T000000.sqlite',
      '10db-pre-migrate-20260104T000000.sqlite',
      '10db-pre-migrate-20260105T000000.sqlite',
      '10db-pre-migrate-20260106T000000.sqlite',
      '10db-pre-migrate-20260201T000000.sqlite',
    ]);
    expect(names.filter((n) => n.startsWith('10db-nightly-'))).toHaveLength(2);
    expect(existsSync(join(backups, '10db-pre-migrate.partial'))).toBe(false);
    const copy = openDatabase(file);
    expect(copy.$client.pragma('integrity_check', { simple: true })).toBe('ok');
    copy.$client.close();
  });
});

describe('the off-Mac copy', () => {
  function world() {
    const { store, close } = createTestStore();
    const clock = new ManualClock(new Date('2026-11-01T03:00:00.000Z'));
    const home = join(dir.path, 'home');
    const drive = join(home, 'Library', 'CloudStorage', 'GoogleDrive-sam@example.com', 'My Drive');
    mkdirSync(drive, { recursive: true });
    const notes = join(home, 'Agents', 'notes');
    mkdirSync(join(notes, 'topics'), { recursive: true });
    writeFileSync(join(notes, 'topics', 'backups.md'), 'keep three');
    const outside = join(dir.path, 'outside.txt');
    writeFileSync(outside, 'not a note');
    symlinkSync(outside, join(notes, 'linked.txt'));
    const dataDir = join(dir.path, 'data');
    const backupsDir = join(dataDir, 'backups');
    mkdirSync(backupsDir, { recursive: true });
    seedProject(store);
    const state = createStateStore(store, createEventBus());
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    const offsite = createOffsiteBackup({
      state,
      builderHome: home,
      dataDir,
      backupsDir,
      clock,
      logger: silentLogger,
      keep: 3,
      alert: createOffsiteBackupCard({ state, inbox }),
    });
    return { store, close, clock, drive, notes, backupsDir, offsite };
  }

  it('copies the nightly backup to the chosen Drive folder, keeps 3, and copies notes but no symlink', async () => {
    const { store, close, clock, drive, backupsDir, offsite } = world();
    expect(offsite.status().found).toEqual([{ path: drive, label: 'sam@example.com' }]);
    offsite.setFolder(drive);
    for (let night = 0; night < 4; night++) {
      clock.advance(24 * 60 * 60 * 1000);
      const local = await backupDatabase(store.db, backupsDir, 'nightly', clock.now());
      await offsite.run(local);
    }

    const target = join(drive, '10db Backup');
    const copies = readdirSync(join(target, 'database')).sort();
    expect(copies).toEqual([
      '10db-offsite-20261103T030000.sqlite',
      '10db-offsite-20261104T030000.sqlite',
      '10db-offsite-20261105T030000.sqlite',
    ]);
    expect(readFileSync(join(target, 'notes', 'topics', 'backups.md'), 'utf8')).toBe('keep three');
    expect(existsSync(join(target, 'notes', 'linked.txt'))).toBe(false);
    const last = offsite.status().last;
    expect(last).toMatchObject({ ok: true, at: '2026-11-05T03:00:00.000Z' });
    expect(last?.database).toBe(join(target, 'database', '10db-offsite-20261105T030000.sqlite'));
    expect(readdirSync(backupsDir).filter((f) => f.includes('offsite'))).toEqual([]);
    close();
  });

  it('records a failed copy when the folder is gone, and the local nightly copy stays', async () => {
    const { store, close, clock, drive, backupsDir, offsite } = world();
    offsite.setFolder(drive);
    rmSync(join(drive, '..'), { recursive: true, force: true });
    clock.advance(24 * 60 * 60 * 1000);
    const local = await backupDatabase(store.db, backupsDir, 'nightly', clock.now());
    await offsite.run(local);

    expect(offsite.status().last).toMatchObject({ ok: false, database: null });
    expect(offsite.status().last?.message).toContain(drive);
    expect(existsSync(local)).toBe(true);
    expect(existsSync(drive)).toBe(false);
    close();
  });

  it('raises one Inbox card after two failed copies in a row and resolves it on the next success', async () => {
    const { store, close, clock, drive, backupsDir, offsite } = world();
    offsite.setFolder(drive);
    const cards = () =>
      listInbox(store.db, { states: [InboxState.Open, InboxState.Resolved] }).filter((c) =>
        c.title.includes('backup copy to Google Drive'),
      );
    const night = async (): Promise<void> => {
      clock.advance(24 * 60 * 60 * 1000);
      await offsite.run(await backupDatabase(store.db, backupsDir, 'nightly', clock.now()));
    };

    rmSync(join(drive, '..'), { recursive: true, force: true });
    await night();
    expect(cards()).toEqual([]);
    await night();
    await night();
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ state: InboxState.Open });
    expect(cards()[0]?.detail).toMatchObject({
      opens: { to: 'settings', section: 'backups' },
    });

    mkdirSync(drive, { recursive: true });
    await night();
    expect(offsite.status().last).toMatchObject({ ok: true });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ state: InboxState.Resolved });
    close();
  });
});
