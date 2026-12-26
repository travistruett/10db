import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AbandonStep,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  COPY_ID_VARIABLE,
  PassCopyState,
  TaskStatus,
  ToolCallKind,
  ToolCallStatus,
} from '@10db/contracts';
import {
  abandonPassAndBatch,
  findOpenPass,
  getPass,
  getTask,
  insertConversation,
  insertItem,
  insertTask,
  insertWorkstream,
  passCopyFacts,
  patchPassCopy,
  schema,
  setAbandonStep,
  setTaskStatus,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import { createPassCopyRuns, openPass, type PassCopyDeps } from '../delivery';
import { silentLogger } from '../log';
import { restoreCopyToStart, seededByTheCut } from './copy-restore';
import { createCopySetupDrop } from './drop-copy-setup';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** Everything of Your folder a restore of the pass's copy could disturb. */
function folderState(): string {
  return [
    h.git$('symbolic-ref', 'HEAD'),
    h.git$('rev-parse', 'HEAD'),
    h.git$('ls-files', '-s'),
    h.git$('status', '--porcelain=v2', '-uall', '--ignored'),
    readFileSync(join(h.repo, 'README.md'), 'utf8'),
  ].join('\n--\n');
}

it("puts the pass's copy back to its start, keeps its seeded packages and leaves Your folder alone", async () => {
  h = createDeliveryHarness({
    areas: [
      { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
      { name: 'src', globs: ['src/**'], role: 'shared' },
    ],
  });
  // The copy is cut at origin's base, so the files it holds come from a push.
  h.teammatePush('main', '.gitignore', 'dist/\nnode_modules/\n');
  h.teammatePush('main', 'src/notes.md', 'notes\n');
  h.teammatePush('main', 'package-lock.json', '{}\n');
  const task = h.addTask('Settings: work', { areas: ['settings'] });
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () => Promise.resolve({ up: true, appUrl: null }),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
      verify: () => Promise.resolve(null),
      copyLog: () => Promise.resolve(''),
      copyNote: () => undefined,
    },
    setup: { abandon: () => Promise.resolve() },
    onboarding: {
      get: () => null,
      start: () => {
        throw new Error('not worked out here');
      },
      isWorkedOut: () => true,
      passDraft: () => null,
    },
  };
  const opened = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Notes pass', taskIds: [task.id] },
    {
      leaseMs: 60_000,
      putBack: () => Promise.resolve({ applied: [], left: [] }),
      copies: createPassCopyRuns(h.ctx, copyDeps),
    },
  );
  await waitFor(() => getPass(h.store.db, opened.pass.id).copy.state === 'ready');
  const pass = getPass(h.store.db, opened.pass.id);
  const copy = pass.copy.folder ?? '';
  const mark = (path: string, text: string): void => {
    mkdirSync(join(copy, path, '..'), { recursive: true });
    writeFileSync(join(copy, path), text);
  };
  const inCopy = (...args: string[]): string => h.git$('-C', copy, ...args);
  // What the cut made: a seeded package. It is read before the session works, as the setup does.
  mark('node_modules/pkg/index.js', 'seeded\n');
  // Worked out from Your folder and the start commit, never from the copy the session writes in.
  const seeded = await seededByTheCut(h.git, {
    main: h.repo,
    startSha: pass.startSha,
    seedNames: ['node_modules'],
  });
  // What a setup session leaves: a tracked edit, new files (one ignored), a node_modules of its own, and a
  // commit on another branch it switched the copy to.
  mark('src/notes.md', 'edited by the session\n');
  mark('compose.override.yml', 'services: {}\n');
  mark('dist/out.js', 'built\n');
  mark('sub/node_modules/evil.js', 'planted\n');
  const branch = inCopy('symbolic-ref', '--short', 'HEAD');
  inCopy('switch', '-q', '-c', 'session-work');
  mark('session-work.txt', 'on another branch\n');
  inCopy('add', 'session-work.txt');
  inCopy('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'work');
  const otherTip = inCopy('rev-parse', 'session-work');
  const before = folderState();

  await restoreCopyToStart(h.git, { copy, branch, start: pass.startSha, seeded });

  expect(readFileSync(join(copy, 'src/notes.md'), 'utf8')).toBe('notes\n');
  expect(existsSync(join(copy, 'compose.override.yml'))).toBe(false);
  expect(existsSync(join(copy, 'dist/out.js'))).toBe(false);
  expect(existsSync(join(copy, 'sub/node_modules/evil.js'))).toBe(false);
  expect(existsSync(join(copy, 'node_modules/pkg/index.js'))).toBe(true);
  expect(await h.git.changedPaths(copy)).toEqual([]);
  // The copy is on the pass's branch at its start again, and the branch the session made was not moved.
  expect(inCopy('symbolic-ref', '--short', 'HEAD')).toBe(branch);
  expect(inCopy('rev-parse', 'HEAD')).toBe(pass.startSha);
  expect(inCopy('rev-parse', 'session-work')).toBe(otherTip);
  expect(folderState()).toBe(before);

  // A session that made the pass's branch a symbolic ref to another branch gets nothing moved.
  inCopy('symbolic-ref', `refs/heads/${branch}`, 'refs/heads/session-work');
  await expect(
    restoreCopyToStart(h.git, { copy, branch, start: pass.startSha, seeded }),
  ).rejects.toThrow('symbolic ref');
  expect(inCopy('rev-parse', 'session-work')).toBe(otherTip);
});

it("cuts an abandoned setup's teardown when its run is stopped, and leaves the copy to be restored", async () => {
  h = createDeliveryHarness({
    areas: [
      { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
      { name: 'src', globs: ['src/**'], role: 'shared' },
    ],
  });
  // A teardown that ends only when it is killed.
  let teardowns = 0;
  const cancelled: { readonly lane: string; readonly pinned: string | null }[] = [];
  const setup = createCopySetupDrop({
    state: h.state,
    git: h.git,
    runner: {
      cancel: (lane) => {
        const passId = findOpenPass(h.store.db, h.project.id)?.id;
        cancelled.push({
          lane,
          pinned: passId === undefined ? null : passCopyFacts(h.store.db, passId).teardownCommand,
        });
        return Promise.resolve();
      },
    },
    teardown: {
      run: ({ signal }) => {
        teardowns += 1;
        return new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('killed'));
          });
        });
      },
    },
    logger: silentLogger,
  });
  const runs = createPassCopyRuns(h.ctx, {
    apps: {
      ensure: () => Promise.resolve({ up: true, appUrl: null }),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
      verify: () => Promise.resolve(null),
      copyLog: () => Promise.resolve(''),
      copyNote: () => undefined,
    },
    setup,
    onboarding: {
      get: () => null,
      start: () => {
        throw new Error('not worked out here');
      },
      isWorkedOut: () => false,
      passDraft: () => null,
    },
  });
  const task = h.addTask('Settings: work', { areas: ['settings'] });
  const { pass } = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Notes pass', taskIds: [task.id] },
    { leaseMs: 60_000, putBack: () => Promise.resolve({ applied: [], left: [] }), copies: runs },
  );
  await waitFor(() => getPass(h.store.db, pass.id).copy.state === 'ready' && !runs.active(pass.id));
  // What a restart finds: a copy mid-setup, whose session ran a teardown of its own.
  const teardownCommand = `docker compose -p "$${COPY_ID_VARIABLE}" down`;
  const setupTask = h.state.write((w) => {
    const made = insertTask(w, h.project.id, {
      title: 'Set up the copy',
      acceptanceCriteria: ['x'],
      areas: ['src'],
    });
    w.tx
      .update(schema.tasks)
      .set({ copySetupPassId: pass.id })
      .where(eq(schema.tasks.id, made.id))
      .run();
    const conversation = insertConversation(w, {
      projectId: h.project.id,
      owner: { kind: ConversationOwnerKind.Task, id: made.id },
      profile: ConversationProfile.Explore,
      state: ConversationState.IdleCold,
    });
    insertItem(w, conversation.id, {
      author: ConversationItemAuthor.Agent,
      kind: ConversationItemKind.ToolCall,
      body: {
        id: 'call-1',
        harnessTool: 'Bash',
        status: ToolCallStatus.Done,
        title: teardownCommand,
        startedAt: w.now,
        durationMs: 1,
        parentId: null,
        refusal: null,
        deniedBy: null,
        limit: null,
        soft: null,
        failure: null,
        kind: ToolCallKind.Command,
        command: teardownCommand,
        cwd: null,
        outputTail: '',
        outputBytes: 0,
        exitCode: 0,
      },
    });
    const lane = insertWorkstream(w, made.id, {
      batchId: pass.batchId,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    patchPassCopy(w, pass.id, { state: PassCopyState.SettingUp });
    return { id: made.id, lane: lane.id };
  });
  const written = join(getPass(h.store.db, pass.id).copy.folder ?? '', 'compose.override.yml');
  writeFileSync(written, 'services: {}\n');

  runs.start(pass.id);
  // Ended before anything is awaited, so the lane a restart queued again is never launched, and pinned
  // before that, so a crash in between still leaves the teardown to run.
  expect(cancelled).toEqual([{ lane: setupTask.lane, pinned: teardownCommand }]);
  await waitFor(() => teardowns === 1);
  let stopped = false;
  const stopping = runs.stop(pass.id).then(() => {
    stopped = true;
  });
  await waitFor(() => stopped);
  await stopping;

  expect(passCopyFacts(h.store.db, pass.id).teardownCommand).toBe(teardownCommand);
  expect(getTask(h.store.db, setupTask.id).status).toBe(TaskStatus.Cancelled);
  expect(getPass(h.store.db, pass.id).copy.state).toBe('setting_up');

  // The next restart puts the copy back and hands the app to Work It Out.
  runs.start(pass.id);
  await waitFor(() => getPass(h.store.db, pass.id).copy.state === 'ready' && !runs.active(pass.id));
  expect(existsSync(written)).toBe(false);
  expect(getPass(h.store.db, pass.id).copy.wait?.kind).toBe('work_it_out');
  expect(teardowns).toBe(1);

  // A Discard recorded before the restart never runs the copy: its retire ends the session.
  h.state.write((w) => {
    setTaskStatus(w, setupTask.id, TaskStatus.Open);
    patchPassCopy(w, pass.id, { state: PassCopyState.SettingUp });
    setAbandonStep(w, pass.id, AbandonStep.Abandoning);
    abandonPassAndBatch(w, pass.id);
  });
  await runs.retire(pass.id);
  expect(cancelled.map((c) => c.lane)).toEqual([setupTask.lane, setupTask.lane]);
  expect(getTask(h.store.db, setupTask.id).status).toBe(TaskStatus.Cancelled);
});
