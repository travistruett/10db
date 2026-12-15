import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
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
  applyPendingRestore,
  RestoreRefused,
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

  it('resumes recorded pre-restore moves and preserves an unrecorded split for recovery', () => {
    const moveOrder = ['-journal', '-shm', '-wal', ''] as const;
    const expectOriginal = (path: string) => {
      const db = openDatabase(path);
      try {
        expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
        expect(
          db.$client.prepare('SELECT value FROM kept_rows ORDER BY rowid').pluck().all(),
        ).toEqual(['main', 'wal']);
      } finally {
        db.$client.close();
      }
    };
    for (const interruptedAfter of [0, 1, 2, 3, 'unrecorded'] as const) {
      const dataDir = join(dir.path, `restore-${String(interruptedAfter)}`);
      const backupsDir = join(dataDir, 'backups');
      mkdirSync(backupsDir, { recursive: true });
      const current = join(dataDir, '10db.sqlite');
      const source = openDatabase(current);
      source.$client.exec('CREATE TABLE kept_rows (value TEXT NOT NULL)');
      source.$client.prepare("INSERT INTO kept_rows VALUES ('main')").run();
      source.$client.pragma('wal_checkpoint(TRUNCATE)');
      source.$client.prepare("INSERT INTO kept_rows VALUES ('wal')").run();
      const suffixes = moveOrder.filter((suffix) => existsSync(`${current}${suffix}`));
      for (const suffix of suffixes)
        copyFileSync(`${current}${suffix}`, `${current}${suffix}.copy`);
      source.$client.close();
      for (const suffix of suffixes)
        copyFileSync(`${current}${suffix}.copy`, `${current}${suffix}`);

      const pending = join(dataDir, 'restore.pending.sqlite');
      const replacement = openDatabase(pending);
      replacement.$client.exec('CREATE TABLE restored (value TEXT NOT NULL)');
      replacement.$client.close();

      const keptName = '10db-pre-restore-20261214T010203.sqlite';
      const kept = join(backupsDir, keptName);
      const progress = join(dataDir, 'restore.progress.json');
      const resume = () =>
        applyPendingRestore({ dataDir, backupsDir, now: new Date('2026-12-15T01:02:03.000Z') });
      const unrecorded = interruptedAfter === 'unrecorded';
      if (!unrecorded) writeFileSync(progress, JSON.stringify({ kept: keptName, suffixes }));
      for (const suffix of suffixes.slice(0, unrecorded ? 2 : interruptedAfter)) {
        renameSync(`${current}${suffix}`, `${kept}${suffix}`);
      }
      if (unrecorded) {
        // A start that moved the WAL without recording where it went.
        expect(resume).toThrow(`${keptName}-wal`);
        expect(readFileSync(current)).toEqual(readFileSync(`${current}.copy`));
        expect(readFileSync(`${kept}-wal`)).toEqual(readFileSync(`${current}-wal.copy`));
        expect(existsSync(pending)).toBe(true);
        expect(existsSync(progress)).toBe(false);

        // The log's origin is known here. Read only a working copy and set the loose files aside.
        const working = join(dataDir, 'working.sqlite');
        copyFileSync(current, working);
        copyFileSync(`${kept}-wal`, `${working}-wal`);
        expectOriginal(working);
        const saved = join(dataDir, 'preserved');
        mkdirSync(saved);
        copyFileSync(current, join(saved, '10db.sqlite'));
        for (const name of readdirSync(backupsDir)) {
          renameSync(join(backupsDir, name), join(saved, name));
        }
        expect(resume()).toEqual({
          kept: join(backupsDir, '10db-pre-restore-20261215T010203.sqlite'),
        });
        expect(readFileSync(join(saved, `${keptName}-wal`))).toEqual(
          readFileSync(`${current}-wal.copy`),
        );
        expect(readFileSync(join(saved, '10db.sqlite'))).toEqual(readFileSync(`${current}.copy`));
        const installed = openDatabase(current);
        expect(installed.$client.prepare('SELECT * FROM restored').all()).toEqual([]);
        installed.$client.close();
        expect(existsSync(pending)).toBe(false);
        expect(existsSync(progress)).toBe(false);
        continue;
      }
      if (interruptedAfter === 0) {
        // The last destination conflicts. Even the first move must wait.
        writeFileSync(kept, 'unrelated');
        expect(resume).toThrow(/ambiguous/);
        expect(readFileSync(`${current}-wal`)).toEqual(readFileSync(`${current}-wal.copy`));
        expect(readFileSync(kept, 'utf8')).toBe('unrelated');
        rmSync(kept);
      }
      if (interruptedAfter === 3) {
        renameSync(pending, `${pending}.held`);
        expect(resume).toThrow(/missing/);
        expect(existsSync(progress)).toBe(true);
        renameSync(`${pending}.held`, pending);
      }
      expect(resume()).toEqual({ kept });
      expectOriginal(kept);
      expect(existsSync(progress)).toBe(false);
    }

    const collisionData = join(dir.path, 'restore-collision');
    const collisionBackups = join(collisionData, 'backups');
    mkdirSync(collisionBackups, { recursive: true });
    const collisionCurrent = openDatabase(join(collisionData, '10db.sqlite'));
    collisionCurrent.$client.exec('CREATE TABLE original (value TEXT NOT NULL)');
    collisionCurrent.$client.close();
    const collisionPending = openDatabase(join(collisionData, 'restore.pending.sqlite'));
    collisionPending.$client.exec('CREATE TABLE replacement (value TEXT NOT NULL)');
    collisionPending.$client.close();
    const collision = join(collisionBackups, '10db-pre-restore-20261215T010203.sqlite-wal');
    writeFileSync(collision, 'belongs to another backup');
    expect(
      applyPendingRestore({
        dataDir: collisionData,
        backupsDir: collisionBackups,
        now: new Date('2026-12-15T01:02:03.000Z'),
      }),
    ).toEqual({
      kept: join(collisionBackups, '10db-pre-restore-20261215T010203-2.sqlite'),
    });
    expect(readFileSync(collision, 'utf8')).toBe('belongs to another backup');

    const emptyData = join(dir.path, 'restore-empty');
    const emptyBackups = join(emptyData, 'backups');
    mkdirSync(emptyBackups, { recursive: true });
    writeFileSync(join(emptyData, '10db.sqlite-wal'), 'stale');
    const emptyPending = openDatabase(join(emptyData, 'restore.pending.sqlite'));
    emptyPending.$client.exec('CREATE TABLE replacement (value TEXT NOT NULL)');
    emptyPending.$client.close();
    const restoreEmpty = () =>
      applyPendingRestore({
        dataDir: emptyData,
        backupsDir: emptyBackups,
        now: new Date('2026-12-15T01:02:03.000Z'),
      });
    expect(restoreEmpty()).toEqual({ kept: null });
    expect(existsSync(join(emptyData, '10db.sqlite-wal'))).toBe(false);

    writeFileSync(
      join(emptyData, 'restore.progress.json'),
      JSON.stringify({ kept: null, suffixes: [] }),
    );
    expect(restoreEmpty()).toBeNull();
    expect(existsSync(join(emptyData, 'restore.progress.json'))).toBe(false);
    mkdirSync(join(emptyData, 'restore.progress.json'));
    expect(restoreEmpty).toThrow(RestoreRefused);

    const damagedData = join(dir.path, 'restore-damaged');
    const damagedBackups = join(damagedData, 'backups');
    mkdirSync(damagedBackups, { recursive: true });
    const damagedPending = openDatabase(join(damagedData, 'restore.pending.sqlite'));
    damagedPending.$client.exec('CREATE TABLE replacement (value TEXT NOT NULL)');
    damagedPending.$client.close();
    writeFileSync(join(damagedData, '10db.sqlite'), 'damaged main');
    writeFileSync(join(damagedData, '10db.sqlite-wal'), 'damaged wal');

    const damaged = applyPendingRestore({
      dataDir: damagedData,
      backupsDir: damagedBackups,
      now: new Date('2026-12-15T01:02:03.000Z'),
    });

    expect(damaged).toEqual({
      kept: join(damagedBackups, '10db-pre-restore-20261215T010203.sqlite'),
    });
    expect(readFileSync(damaged?.kept ?? '', 'utf8')).toBe('damaged main');
    expect(readFileSync(`${damaged?.kept ?? ''}-wal`, 'utf8')).toBe('damaged wal');
    const installed = openDatabase(join(damagedData, '10db.sqlite'));
    expect(
      installed.$client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .pluck()
        .all(),
    ).toContain('replacement');
    installed.$client.close();

    const busyData = join(dir.path, 'restore-busy');
    const busyBackups = join(busyData, 'backups');
    mkdirSync(busyBackups, { recursive: true });
    const reader = openDatabase(join(busyData, '10db.sqlite'));
    reader.$client.exec('CREATE TABLE original (value TEXT NOT NULL)');
    reader.$client.prepare("INSERT INTO original VALUES ('main')").run();
    reader.$client.pragma('wal_checkpoint(TRUNCATE)');
    reader.$client.exec('BEGIN');
    reader.$client.prepare('SELECT * FROM original').all();
    const writer = openDatabase(join(busyData, '10db.sqlite'));
    writer.$client.prepare("INSERT INTO original VALUES ('wal')").run();
    writer.$client.close();
    const busyPending = openDatabase(join(busyData, 'restore.pending.sqlite'));
    busyPending.$client.exec('CREATE TABLE replacement (value TEXT NOT NULL)');
    busyPending.$client.close();

    // The reader still owns this WAL. Refusing a restore must not copy over it.
    const wal = join(busyData, '10db.sqlite-wal');
    utimesSync(wal, 1, 1);
    expect(() =>
      applyPendingRestore({
        dataDir: busyData,
        backupsDir: busyBackups,
        now: new Date('2026-12-15T01:02:03.000Z'),
      }),
    ).toThrow(/busy/);
    expect(existsSync(join(busyData, 'restore.pending.sqlite'))).toBe(true);
    expect(existsSync(join(busyData, 'restore.progress.json'))).toBe(false);
    expect(statSync(wal).mtimeMs).toBe(1000);
    reader.$client.exec('ROLLBACK');
    expect(
      reader.$client.prepare('SELECT value FROM original ORDER BY rowid').pluck().all(),
    ).toEqual(['main', 'wal']);
    reader.$client.close();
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
