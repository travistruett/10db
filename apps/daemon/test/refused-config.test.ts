import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from './fixtures';

const DAEMON_DIR = resolve(import.meta.dirname, '..');

/** The exit code the desktop shell's supervisor stops on instead of restarting into the refusal. */
const EXIT_REFUSED_CONFIG = 4;

let data: TempDir;
let elsewhere: TempDir;
beforeEach(() => {
  data = tempDir('refused-config');
  elsewhere = tempDir('refused-config-elsewhere');
  writeFileSync(join(data.path, 'book.json'), '{}');
});
afterEach(() => {
  data.cleanup();
  elsewhere.cleanup();
});

/** Runs the daemon from source with `extraEnv` until it exits; resolves with its code and stderr. */
function run(extraEnv: Record<string, string>): Promise<{ code: number | null; stderr: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: DAEMON_DIR,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: process.env['HOME'] ?? '',
      // The test's own temp dir: a sandboxed run can write no other.
      TMPDIR: tmpdir(),
      // The child's git must not read the contributor's own config, which a sandbox can't read.
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      TENDB_DATA_DIR: data.path,
      // Beside the data dir, never the builder's ~/.10db/worktrees; the cases below override it.
      TENDB_WORKTREE_ROOT: join(elsewhere.path, 'worktrees'),
      TENDB_PORT: '0',
      TENDB_LOG_LEVEL: 'warn',
      TENDB_MONITORS: 'off',
      TENDB_JUDGE: 'off',
      TENDB_BENCHMARKS: 'off',
      // A throwaway daemon never fetches models.dev.
      TENDB_CATALOGUE: 'off',
      // It never messages a real person.
      TENDB_SLACK: 'off',
      TENDB_TAILSCALE: 'off',
      // It still builds its model profiles, from the fixture catalogue.
      TENDB_CATALOGUE_SNAPSHOT: resolve(import.meta.dirname, 'fixtures/catalogue.json'),
      TENDB_FAKE_SCRIPTS: join(data.path, 'book.json'),
      ...extraEnv,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  return new Promise((resolveRun, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolveRun({ code, stderr });
    });
  });
}

it('stops the supervisor on a split restore and leaves the data folder available for retry', async () => {
  const backup = '10db-pre-restore-20261214T010203-2.sqlite-wal';
  mkdirSync(join(data.path, 'backups'));
  writeFileSync(join(data.path, 'backups', backup), Buffer.alloc(4096));
  writeFileSync(join(data.path, '10db.sqlite'), 'original');
  writeFileSync(join(data.path, 'restore.pending.sqlite'), 'pending');

  const { code, stderr } = await run({});
  expect(code).toBe(EXIT_REFUSED_CONFIG);
  expect(stderr.trim().split('\n')).toHaveLength(1);
  expect(stderr).toContain(backup);
  expect(stderr).toContain(resolve(DAEMON_DIR, '../../docs/restoring-10db-from-a-backup.md'));
  expect(existsSync(join(data.path, 'daemon.lock'))).toBe(false);
  expect(existsSync(join(data.path, 'restore.pending.sqlite'))).toBe(true);
});

describe('a worktree root the daemon refuses', () => {
  it.each<{ name: string; root: () => string }>([
    { name: 'a relative path', root: () => 'worktrees' },
    { name: 'a place under the data directory', root: () => join(data.path, 'worktrees') },
    {
      name: 'a place under a file',
      root: () => {
        const file = join(elsewhere.path, 'a-file');
        mkdirSync(elsewhere.path, { recursive: true });
        writeFileSync(file, '');
        return join(file, 'worktrees');
      },
    },
    {
      name: 'a link to itself',
      root: () => {
        mkdirSync(elsewhere.path, { recursive: true });
        symlinkSync(join(elsewhere.path, 'loop'), join(elsewhere.path, 'loop'));
        return join(elsewhere.path, 'loop', 'worktrees');
      },
    },
  ])('stops startup with one line naming TENDB_WORKTREE_ROOT for $name', async ({ root }) => {
    const { code, stderr } = await run({ TENDB_WORKTREE_ROOT: root() });
    expect(code).toBe(EXIT_REFUSED_CONFIG);
    const lines = stderr.split('\n').filter((line) => line.trim() !== '');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('TENDB_WORKTREE_ROOT');
  });
});
