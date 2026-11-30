import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ConversationItemAuthor,
  ConversationItemKind,
  ToolCallKind,
  ToolCallStatus,
  type PassId,
  type ProjectInput,
  type TaskId,
  type ToolCallView,
} from '@10db/contracts';
import {
  getPass,
  ensureTaskConversation,
  getProject,
  insertItem,
  openCopySetupTasks,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import {
  createPassCopyRuns,
  openPass,
  type CopyTeardown,
  type PassCopyDeps,
  type PutBackKeptWork,
} from '../delivery';
import { silentLogger } from '../log';
import type { GateRunner } from '../verify';
import { createCopySetup } from './copy-setup';
import { cannotSetUpCopyTool, saveCopySetupTool } from './tools';

// The setup session hands commands over; only ones its own recorded Bash calls ran (and the lane's judge
// let run, exiting 0) are saved, and only once 10db has started the app itself in a restored copy.

const PAGES: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'src', globs: ['src/**'], role: 'shared' },
  ],
};
const APP = 'make up PORT=$PORT';
const DOWN = 'make down NAME=$TENDB_COPY_ID';
const nothingKept: PutBackKeptWork = () => Promise.resolve({ applied: [], left: [] });
const ADDRESS = 'http://127.0.0.1:43210';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The recorded call of a Bash command, as each provider's adapter records it. */
function bash(harnessTool: string, command: string, exitCode: number, n: number): ToolCallView {
  return {
    id: `call-${String(n)}`,
    harnessTool,
    status: exitCode === 0 ? ToolCallStatus.Done : ToolCallStatus.Failed,
    title: command.slice(0, 100),
    startedAt: new Date(Date.UTC(2026, 10, 30, 12, 0, n)).toISOString(),
    durationMs: 10,
    parentId: null,
    refusal: null,
    deniedBy: null,
    limit: null,
    soft: null,
    kind: ToolCallKind.Command,
    command,
    cwd: null,
    outputTail: '',
    outputBytes: 0,
    exitCode,
  };
}

interface World {
  readonly passId: PassId;
  readonly taskId: TaskId;
  readonly setup: ReturnType<typeof createCopySetup>;
  readonly teardowns: string[];
  /** True when the app command's run found the session's scratch file already gone from the copy. */
  readonly appRunSawReset: () => boolean | null;
  readonly folder: string;
  record(calls: readonly ToolCallView[]): void;
}

/** Opens a pass whose app needs a setup, and waits until the session's task stands. */
async function startSetup(project: Partial<ProjectInput>, status: number): Promise<World> {
  h = createDeliveryHarness({ ...PAGES, ...project });
  const task = h.addTask('Settings: UI work', { areas: ['settings'] });
  const teardowns: string[] = [];
  let sawReset: boolean | null = null;
  let folderOf = '';
  const teardown: CopyTeardown = {
    run: (input) => {
      teardowns.push(input.command);
      return Promise.resolve({
        exitCode: 0,
        durationMs: 1,
        tail: '',
        logPath: '',
        timedOut: false,
        aborted: false,
        blockedHosts: [],
      });
    },
  };
  // The child-process boundary: the copy app command's run prints the address it serves at.
  const gate: GateRunner = {
    run: (request) => {
      sawReset = !existsSync(join(folderOf, 'session-scratch.txt'));
      writeFileSync(request.logPath, `${ADDRESS}\n`);
      return Promise.resolve({
        exitCode: 0,
        durationMs: 1,
        tail: '',
        logPath: request.logPath,
        timedOut: false,
        aborted: false,
        blockedHosts: [],
      });
    },
  };
  const setup = createCopySetup({
    state: h.state,
    git: h.git,
    // The session's lane runs outside this test; stopping it has nothing to stop.
    runner: { cancel: () => Promise.resolve() },
    teardown,
    signIn: {
      gate,
      camera: { signIn: () => Promise.reject(new Error('no browser here')) },
      dataDir: h.dataDir,
      now: () => Date.now(),
      sessionEnv: () => ({}),
      rules: () => [],
      checkouts: () => [],
    },
    daemonPort: () => 1,
    checkDevLogin: () => Promise.reject(new Error('no dev login here')),
    onWorkQueued: () => undefined,
    clock: h.ctx.clock,
    logger: silentLogger,
    statusAt: () => Promise.resolve(status),
    freePort: () => Promise.resolve(43210),
    timing: { watchEveryMs: 20, healthWithinMs: 0, probeEveryMs: 1 },
  });
  let starts = 0;
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () =>
        Promise.resolve(
          starts++ === 0
            ? { up: false, stack: true, problem: 'its pages need a stack', tried: [], tail: '' }
            : { up: true, appUrl: null },
        ),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
    },
    setup,
  };
  const opened = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Polish pages', taskIds: [task.id] },
    { leaseMs: 60_000, putBack: nothingKept, copies: createPassCopyRuns(h.ctx, copyDeps) },
  );
  const passId = opened.pass.id;
  await waitFor(() => openCopySetupTasks(h.store.db, passId).length === 1);
  const taskId = openCopySetupTasks(h.store.db, passId)[0];
  if (taskId === undefined) throw new Error('no setup task');
  folderOf = getPass(h.store.db, passId).copy.folder ?? '';
  // What the session wrote in the copy, which must not outlive it.
  writeFileSync(join(folderOf, 'session-scratch.txt'), 'made by the session\n');
  return {
    passId,
    taskId,
    setup,
    teardowns,
    appRunSawReset: () => sawReset,
    folder: folderOf,
    record(calls) {
      h.state.write((w) => {
        const conversation = ensureTaskConversation(w, taskId);
        for (const call of calls)
          insertItem(w, conversation.id, {
            author: ConversationItemAuthor.Agent,
            kind: ConversationItemKind.ToolCall,
            body: call,
          });
      });
    },
  };
}

const HANDED = { appCommand: APP, teardownCommand: DOWN };

describe.each([
  ['Claude', 'Bash'],
  ['Codex', 'commandExecution'],
])("a %s session's hand-over", (_provider, tool) => {
  it('is saved only for commands it ran, and only after the copy is reset and 10db started the app', async () => {
    const world = await startSetup({ copyTeardownCommand: 'make mine' }, 200);
    const save = saveCopySetupTool(world.setup, world.taskId);

    // Nothing ran yet: refused, nothing saved, the session goes on.
    expect(save.run(HANDED)).toContain('Not saved');
    expect(getProject(h.store.db, h.project.id).copyAppCommand).toBeNull();

    // A dev login naming a real person's address is refused as `save_dev_login` refuses it.
    expect(save.run({ ...HANDED, devLoginCommand: 'dev-login --email boss@gmail.com' })).toContain(
      'not on a domain reserved',
    );

    // The app command ran, but the teardown never did.
    world.record([bash(tool, APP, 0, 1)]);
    expect(save.run(HANDED)).toContain('teardownCommand');

    world.record([bash(tool, DOWN, 0, 2), bash(tool, APP, 0, 3)]);
    expect(save.run(HANDED)).toContain('10db has your commands');
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'ready');

    const project = getProject(h.store.db, h.project.id);
    expect(project.copyAppCommand).toBe(APP);
    // The builder's own teardown stays; the session's is only the pass's.
    expect(project.copyTeardownCommand).toBe('make mine');
    expect(world.appRunSawReset()).toBe(true);
    expect(world.teardowns).toContain(DOWN);
  });

  it('saves nothing when 10db finds the app does not answer in the fresh copy', async () => {
    const world = await startSetup({}, 503);
    world.record([bash(tool, DOWN, 0, 1), bash(tool, APP, 0, 2)]);

    expect(saveCopySetupTool(world.setup, world.taskId).run(HANDED)).toContain('10db has');
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'failed');

    expect(getPass(h.store.db, world.passId).copy).toMatchObject({ failedStep: 'setup' });
    const project = getProject(h.store.db, h.project.id);
    expect(project.copyAppCommand).toBeNull();
    expect(project.copyTeardownCommand).toBeNull();
    expect(existsSync(join(world.folder, 'session-scratch.txt'))).toBe(false);
  });
});

describe('a session that cannot', () => {
  it('leaves the builder plain words, with any line that reads as a command replaced', async () => {
    const world = await startSetup({}, 200);
    world.record([bash('Bash', 'docker compose up -d', 1, 1)]);

    const cannot = cannotSetUpCopyTool(world.setup, world.taskId);
    cannot.run({
      tried: [
        'Started the stack with `docker compose up`',
        'docker compose up stopped on a port',
        'Read the Makefile',
      ],
      why: 'The database needs a fixed port',
    });
    await waitFor(() => getPass(h.store.db, world.passId).copy.state === 'failed');

    expect(getPass(h.store.db, world.passId).copy).toMatchObject({
      failedStep: 'setup',
      problem: 'The database needs a fixed port',
      tried: [
        '10db tried a command of its own',
        '10db tried a command of its own',
        'Read the Makefile',
      ],
    });
  });
});
