import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AGENT_SKILL_TOKEN_FILE, ANSWERER_HEADER, Answerer } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRuntimeInfo } from '../src/runtime-files';
import { tempDir, waitForAsync, type TempDir } from './fixtures';

const DAEMON_DIR = resolve(import.meta.dirname, '..');

let data: TempDir;
let worktrees: TempDir;
let child: ChildProcess | null = null;
// The child's stderr so far: the daemon's exit handlers say why they exited there, and a failed
// assertion prints it.
let childStderr = '';

beforeEach(() => {
  data = tempDir('parent-death');
  worktrees = tempDir('parent-death-worktrees');
  writeFileSync(join(data.path, 'book.json'), '{}');
  childStderr = '';
});
afterEach(() => {
  child?.kill('SIGKILL');
  child = null;
  data.cleanup();
  worktrees.cleanup();
});

function launch(extraEnv: Record<string, string>): ChildProcess {
  const launched = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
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
      // Never the builder's ~/.10db/worktrees.
      TENDB_WORKTREE_ROOT: worktrees.path,
      TENDB_PORT: '0',
      TENDB_LOG_LEVEL: 'warn',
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
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  launched.stderr.setEncoding('utf8');
  launched.stderr.on('data', (chunk: string) => {
    childStderr += chunk;
  });
  return launched;
}

async function listening(): Promise<void> {
  await waitForAsync(
    () => Promise.resolve(existsSync(join(data.path, 'daemon.json')) || undefined),
    20_000,
  );
}

describe('parent death through stdin', () => {
  it('shuts down cleanly when stdin closes and TENDB_PARENT_STDIN is 1', async () => {
    child = launch({ TENDB_PARENT_STDIN: '1' });
    // 'close', not 'exit': it comes after the stderr pipe has drained, so the message below is whole.
    const exited = new Promise<number | null>((resolveExit) => child?.once('close', resolveExit));
    await listening();
    child.stdin?.end();
    const code = await exited;
    expect(code, `the daemon exited with ${String(code)}; its stderr:\n${childStderr}`).toBe(0);
    expect(existsSync(join(data.path, 'daemon.json'))).toBe(false);
  });

  it('ignores a closed stdin without the variable', async () => {
    child = launch({});
    let exitCode: number | null | undefined;
    child.once('exit', (code) => {
      exitCode = code;
    });
    await listening();
    child.stdin?.end();
    // Give an unwanted shutdown time to show; the check below is on a settled state, not a sleep.
    await waitForAsync(async () => {
      await new Promise((r) => setImmediate(r));
      return existsSync(join(data.path, 'ui-token')) ? true : undefined;
    });
    expect(exitCode).toBeUndefined();
    expect(existsSync(join(data.path, 'daemon.json'))).toBe(true);
  });
});

describe('the window token handed over on stdin', () => {
  const exitOf = (of: ChildProcess) =>
    new Promise<number | null>((resolveExit) => of.once('close', resolveExit));

  it('makes its holder the builder, while no file holds it and ui-token is only an agent', async () => {
    const handed = randomBytes(32).toString('hex');
    child = launch({ TENDB_PARENT_STDIN: '1', TENDB_WINDOW_TOKEN_STDIN: '1' });
    child.stdin?.write(`${handed}\n`);
    await listening();
    const { port } = readRuntimeInfo(data.path);
    // A setting only the builder may change, asked for as the window asks.
    const change = async (token: string) => {
      const res = await fetch(`http://127.0.0.1:${String(port)}/settings/lane-permissions`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          [ANSWERER_HEADER]: Answerer.Builder,
        },
        body: JSON.stringify({ autoMode: false }),
      });
      return res.status;
    };
    const inFile = (name: string) => readFileSync(join(data.path, name), 'utf8');
    expect(await change(handed)).toBe(200);
    expect(await change(inFile('ui-token'))).toBe(403);
    expect(inFile('ui-token')).toBe(inFile(AGENT_SKILL_TOKEN_FILE));
    // Its stdin still says when the app is gone, and once it has stopped its files stand still.
    const exited = exitOf(child);
    child.stdin?.end();
    expect(await exited, childStderr).toBe(0);
    const holding = readdirSync(data.path, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => readFileSync(file).includes(handed));
    expect(holding).toEqual([]);
  });

  it('exits 1, naming no value, when stdin ends before the line does', async () => {
    child = launch({ TENDB_WINDOW_TOKEN_STDIN: '1' });
    const exited = exitOf(child);
    child.stdin?.end('part-of-a-token');
    expect(await exited, childStderr).toBe(1);
    expect(childStderr).toContain('window token');
    expect(childStderr).not.toContain('part-of-a-token');
  });
});
