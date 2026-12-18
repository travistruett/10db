import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DaemonEvent,
  isTerminal,
  ProjectDto,
  TaskDto,
  WorkstreamDto,
  WorkstreamState,
  WorkstreamSummaryDto,
} from '@10db/contracts';
import { createStore, DB_MIGRATIONS_DIR, migrateDatabase, openDatabase } from '@10db/db';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readRuntimeInfo } from '../src/daemon';
import { createEventBus, createStateStore } from '../src/events';
import type { FakeScriptBook } from '../src/sessions';
import { apiClient } from './api-client';
import {
  createTempRepo,
  isolatedGitEnv,
  SANDBOXED,
  tempDir,
  waitForAsync,
  type TempDir,
} from './fixtures';
import { alive } from './orphan-gate';
import { seedProfiles } from './seed-profiles';

const DAEMON_DIR = resolve(import.meta.dirname, '..');
const BOOK: FakeScriptBook = {
  Xray: [
    [
      {
        do: 'tool',
        toolName: 'Write',
        input: { file_path: 'src/x/one.txt', content: 'one\n' },
      },
      {
        do: 'mcp',
        tool: 'commit',
        args: { opId: 'op-x-00001', paths: ['src/x/one.txt'], message: 'Add one' },
      },
      { do: 'activity', summary: 'about to hang' },
      { do: 'hang' },
    ],
    [
      {
        do: 'tool',
        toolName: 'Write',
        input: { file_path: 'src/x/two.txt', content: 'two\n' },
      },
      // A retry of the first operation with a path that now has changes: a retry that were not
      // idempotent would create a second commit carrying the first op's trailer.
      {
        do: 'mcp',
        tool: 'commit',
        args: { opId: 'op-x-00001', paths: ['src/x/two.txt'], message: 'Add one' },
      },
      {
        do: 'mcp',
        tool: 'commit',
        args: { opId: 'op-x-00002', paths: ['src/x/two.txt'], message: 'Add two' },
      },
      { do: 'turn_complete' },
    ],
  ],
  Yankee: [
    [
      {
        do: 'tool',
        toolName: 'Write',
        input: { file_path: 'src/y/one.txt', content: 'one\n' },
      },
      {
        do: 'mcp',
        tool: 'commit',
        args: { opId: 'op-y-00001', paths: ['src/y/one.txt'], message: 'Add one' },
      },
      { do: 'turn_complete' },
    ],
  ],
};

let repo: TempDir;
let data: TempDir;
let temporary: TempDir;
let worktrees: TempDir;
let child: ChildProcess | null = null;

function launchDaemon(): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: DAEMON_DIR,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: process.env['HOME'] ?? '',
      // SIGKILL leaves mailboxes and any temporary Git index for the test to remove.
      TMPDIR: temporary.path,
      // The child's git must not read the contributor's own config (hooks, signing, templates).
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      TENDB_DATA_DIR: data.path,
      // Never the builder's ~/.10db/worktrees.
      TENDB_WORKTREE_ROOT: worktrees.path,
      // Never the builder's own principles, whose card would sit in this Inbox.
      TENDB_AGENT_OS_FOLDER: join(data.path, 'agent-os'),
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
    },
    stdio: 'ignore',
  });
}

/**
 * How long a wait for the daemon to get somewhere may go on. This is a guard against a hang, not a
 * performance budget: a loaded machine can take minutes to boot a daemon, so a wait ends early only when
 * the daemon it waits on has died, which no load causes.
 */
const HANG_GUARD_MS = 300_000;

/** Waits until `check` returns a value, or fails at once if `daemon` exits before it does. */
async function waitForProgress<T>(
  daemon: ChildProcess,
  check: () => Promise<T | undefined | false>,
): Promise<T> {
  return waitForAsync(async () => {
    const value = await check();
    if (value === undefined || value === false) {
      if (daemon.exitCode !== null || daemon.signalCode !== null) {
        throw new Error(
          `the daemon exited (${String(daemon.exitCode ?? daemon.signalCode)}) before the wait finished`,
        );
      }
    }
    return value;
  }, HANG_GUARD_MS);
}

/**
 * Looks up workstream `id` and fails at once, with its state in the message, if it has ended in a state
 * other than DONE (FAILED, CANCELLED): it can make no more progress, so a wait on it would only run out
 * HANG_GUARD_MS. Like the daemon-exit check this is a fact about the run, not a time limit, so load cannot
 * trip it.
 */
async function currentWorkstream(api: ReturnType<typeof apiClient>, id: string) {
  const list = await api.get('/workstreams?active=false', z.array(WorkstreamSummaryDto));
  const mine = list.find((w) => w.id === id);
  if (mine && isTerminal(mine.state) && mine.state !== WorkstreamState.Done) {
    throw new Error(`the workstream ended ${mine.state} before the wait finished`);
  }
  return mine;
}

/** Connects to the daemon with `pid`; a daemon.json left by an earlier, killed daemon is skipped. */
async function connect(daemon: ChildProcess) {
  return waitForProgress(daemon, async () => {
    try {
      const info = readRuntimeInfo(data.path);
      if (info.pid !== daemon.pid) return undefined;
      const url = `http://127.0.0.1:${String(info.port)}`;
      const ok = await fetch(`${url}/health`).then((r) => r.ok);
      if (!ok) return undefined;
      return apiClient(url, readFileSync(join(data.path, 'ui-token'), 'utf8'));
    } catch {
      return undefined;
    }
  });
}

beforeAll(() => {
  repo = createTempRepo();
  data = tempDir('crash');
  temporary = tempDir('crash-temp');
  worktrees = tempDir('crash-worktrees');
  // The child fetches no catalogue, and a task has no model to run on without profiles: they are in its
  // database before it starts.
  const seeding = openDatabase(join(data.path, '10db.sqlite'));
  migrateDatabase(seeding, DB_MIGRATIONS_DIR);
  seedProfiles(createStateStore(createStore(seeding), createEventBus()));
  seeding.$client.close();
  writeFileSync(join(data.path, 'book.json'), JSON.stringify(BOOK));
});
afterAll(async () => {
  if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  repo.cleanup();
  data.cleanup();
  temporary.cleanup();
  worktrees.cleanup();
});

describe('kill -9 mid-step', () => {
  it(
    'recovers, resumes, and finishes without duplicating the commit',
    async () => {
      child = launchDaemon();
      const first = child;
      let api = await connect(first);
      const project = await api.post('/projects', ProjectDto, {
        name: 'crash',
        repoPath: repo.path,
        gateCommand: 'test -f src/x/two.txt',
        workspaceMode: 'shared',
        defaultRigor: 'light',
        areas: [{ name: 'x', globs: ['src/x/**'] }],
      });
      const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
        title: 'Xray',
        acceptanceCriteria: ['two files'],
        areas: ['x'],
      });
      const ws = await api.post(`/tasks/${task.id}/start`, WorkstreamDto);
      await waitForProgress(first, async () => {
        const hung = (await api.get('/events?after=0&limit=1000', z.array(DaemonEvent))).find(
          (e) => e.type === 'session.activity' && e.data['summary'] === 'about to hang',
        );
        if (!hung) await currentWorkstream(api, ws.id);
        return hung;
      });

      const killed = new Promise((r) => first.once('exit', r));
      first.kill('SIGKILL');
      await killed;

      const second = launchDaemon();
      child = second;
      api = await connect(second);
      const done = await waitForProgress(second, async () => {
        const mine = await currentWorkstream(api, ws.id);
        return mine?.state === WorkstreamState.Done ? mine : undefined;
      });
      // The kill counted as a failed attempt, then the step_done that followed reset the count.
      expect(done.recoveryAttempts).toBe(0);

      const events = await api.get('/events?after=0&limit=5000', z.array(DaemonEvent));
      expect(
        events.some(
          (e) =>
            e.type === 'workstream.changed' &&
            e.data['to'] === 'QUEUED' &&
            e.data['reason'] === 'daemon restarted',
        ),
      ).toBe(true);
      expect(events.some((e) => e.type === 'recovery.step')).toBe(true);

      const opsOn = (ref: string) =>
        execFileSync(
          'git',
          ['-C', repo.path, 'log', ref, '--format=%(trailers:key=10db-Op,valueonly)'],
          { env: isolatedGitEnv() },
        )
          .toString()
          .split('\n')
          .filter(Boolean);
      // The run commits on its lane branch; the base gets its work as one landing commit.
      const trailers = opsOn('--all');
      expect(trailers.filter((t) => t === 'op-x-00001')).toHaveLength(1);
      expect(trailers.filter((t) => t === 'op-x-00002')).toHaveLength(1);
      expect(opsOn('HEAD').filter((t) => t === `land-${ws.id}`)).toHaveLength(1);
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', repo.path, ...args], {
          env: isolatedGitEnv(),
          encoding: 'utf8',
        });
      expect(git('status', '--porcelain')).toBe('');
      expect(git('ls-tree', '-r', '--name-only', 'HEAD', '--', 'src').trim().split('\n')).toEqual([
        'src/x/one.txt',
        'src/x/two.txt',
      ]);
      expect(events.filter((e) => e.type === 'commit.recorded')).toHaveLength(2);
      const db = new Database(join(data.path, '10db.sqlite'), { readonly: true });
      const ops = z
        .object({ n: z.number() })
        .parse(db.prepare("SELECT count(*) AS n FROM tool_ops WHERE op_id = 'op-x-00001'").get());
      const sessions = z
        .array(z.object({ exit_reason: z.string() }))
        .parse(
          db
            .prepare('SELECT exit_reason FROM sessions WHERE workstream_id = ? ORDER BY sequence')
            .all(ws.id),
        );
      db.close();
      expect(ops.n).toBe(1);
      expect(sessions.map((s) => s.exit_reason)).toEqual(['daemon_restart', 'step_done']);
      // Three waits, each ended by progress or by the daemon dying; this limit only has to exceed the
      // longest they may take (HANG_GUARD_MS each), so it is never what a loaded machine hits first.
    },
    3 * HANG_GUARD_MS + 60_000,
  );

  // The daemon records and ends the gate group by its start time from `ps`, which is setuid: no sandbox can
  // run it.
  it.skipIf(SANDBOXED)(
    'ends the gate group, re-queues the run to verify again and leaves no gate evidence',
    async () => {
      const gateRepo = createTempRepo();
      const gateDir = tempDir('crash-gate');
      const fifo = join(gateDir.path, 'never-written');
      const started = join(gateDir.path, 'started');
      const script = join(gateDir.path, 'gate.sh');
      // A reader of a FIFO nobody writes blocks without polling, so the gate stays running until it is
      // killed. The pids it records are the shell's and its reader's.
      writeFileSync(
        script,
        [
          'cat < "$1" > /dev/null &',
          'echo "$$ $!" > "$2.tmp"',
          'mv "$2.tmp" "$2"',
          'wait',
          '',
        ].join('\n'),
      );
      execFileSync('mkfifo', [fifo]);
      const pidsOf = (): number[] | undefined => {
        try {
          const pids = readFileSync(started, 'utf8').trim().split(' ').map(Number);
          return pids.length === 2 && pids.every((n) => Number.isInteger(n) && n > 0)
            ? pids
            : undefined;
        } catch {
          return undefined;
        }
      };
      const gatePidOf = (workstreamId: string) => {
        const db = new Database(join(data.path, '10db.sqlite'), { readonly: true });
        try {
          const row = z
            .object({ gate_pid: z.number().nullable() })
            .parse(db.prepare('SELECT gate_pid FROM workstreams WHERE id = ?').get(workstreamId));
          return row.gate_pid ?? undefined;
        } finally {
          db.close();
        }
      };
      let running: ChildProcess | null = null;
      let leftOver: number[] = [];
      try {
        // The daemon the first case left running serves this one too; a case run alone starts its own.
        if (child === null || child.exitCode !== null || child.signalCode !== null) {
          child = launchDaemon();
        }
        const first = child;
        running = first;
        let api = await connect(first);
        const project = await api.post('/projects', ProjectDto, {
          name: 'crash-gate',
          repoPath: gateRepo.path,
          gateCommand: `sh '${script}' '${fifo}' '${started}'`,
          workspaceMode: 'shared',
          defaultRigor: 'light',
          areas: [{ name: 'y', globs: ['src/y/**'] }],
        });
        const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
          title: 'Yankee',
          acceptanceCriteria: ['one file'],
          areas: ['y'],
        });
        const ws = await api.post(`/tasks/${task.id}/start`, WorkstreamDto);
        // The gate is running once it has written its pids and the run has recorded its process group.
        const firstPids = await waitForProgress(first, async () => {
          const pids = pidsOf();
          if (pids === undefined || gatePidOf(ws.id) === undefined) {
            await currentWorkstream(api, ws.id);
            return undefined;
          }
          return pids;
        });
        leftOver = firstPids;
        expect(firstPids.every(alive)).toBe(true);

        const killed = new Promise((r) => first.once('exit', r));
        first.kill('SIGKILL');
        await killed;
        // Killing the daemon leaves its gate behind: only recovery can end it.
        expect(firstPids.every(alive)).toBe(true);
        rmSync(started);

        const second = launchDaemon();
        child = second;
        running = second;
        api = await connect(second);
        // The gate starts again once recovery has re-queued the run to verify.
        const secondPids = await waitForProgress(second, async () => {
          const pids = pidsOf();
          if (pids === undefined) await currentWorkstream(api, ws.id);
          return pids;
        });
        leftOver = [...firstPids, ...secondPids];
        expect(secondPids).not.toEqual(firstPids);
        expect(firstPids.some(alive)).toBe(false);

        const mine = await currentWorkstream(api, ws.id);
        expect(mine?.state).toBe(WorkstreamState.Verifying);
        // The kill cost one recovery attempt; the run was not failed with a card.
        expect(mine?.recoveryAttempts).toBe(1);
        const events = await api.get('/events?after=0&limit=5000', z.array(DaemonEvent));
        expect(
          events.some(
            (e) =>
              e.type === 'workstream.changed' &&
              e.entityId === ws.id &&
              e.data['to'] === 'QUEUED' &&
              e.data['reason'] === 'daemon restarted',
          ),
        ).toBe(true);
        expect(events.some((e) => e.type === 'recovery.step' && e.entityId === ws.id)).toBe(true);
        // The killed gate never finished, so it left no evidence.
        const db = new Database(join(data.path, '10db.sqlite'), { readonly: true });
        try {
          const gates = z
            .object({ n: z.number() })
            .parse(
              db
                .prepare(
                  "SELECT count(*) AS n FROM evidence WHERE workstream_id = ? AND kind = 'gate'",
                )
                .get(ws.id),
            );
          expect(gates.n).toBe(0);
        } finally {
          db.close();
        }
      } finally {
        // The second gate blocks for good, so it is ended after the daemon that would record its result.
        if (running !== null && running.exitCode === null && running.signalCode === null) {
          const exited = once(running, 'exit');
          running.kill('SIGKILL');
          await exited;
        }
        for (const pid of leftOver) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {
            // Already gone.
          }
        }
        gateRepo.cleanup();
        gateDir.cleanup();
      }
    },
    4 * HANG_GUARD_MS + 60_000,
  );
});
