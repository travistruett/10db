import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AppTargetKind,
  CopyStep,
  HoldFor,
  VerifyThrough,
  WorkstreamState,
  type CopyId,
} from '@10db/contracts';
import {
  getBatch,
  getLocalCopy,
  listWorkstreams,
  patchLocalCopy,
  patchTask,
  setAppSetting,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { tempDir } from '../../test/fixtures';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

let h: DeliveryHarness;
let torn: string;
beforeEach(() => {
  torn = join(tempDir('torn').path, 'copy');
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      appStartCommand: 'echo http://127.0.0.1:9999',
      copiesRunApp: true,
      devLoginCommand: null,
      copyTeardownCommand: `printf %s "$TENDB_COPY_ID" > '${torn}'`,
      defaultRigor: 'standard',
    },
    { trigger: false },
  );
});
afterEach(() => {
  h.close();
});

const worktrees = (): string[] =>
  [...h.git$('worktree', 'list', '--porcelain').matchAll(/^worktree (.+)$/gm)].map(
    (m) => m[1] ?? '',
  );

describe('the app runtime over real worktrees', () => {
  it('cuts a task with no standing copy at its branch tip, waits out a hold before it quiesces, and sweeps a left test copy', async () => {
    const runtime = copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')));

    // A task whose copy has been retired, but whose branch stands.
    const task = h.addTask('Alpha');
    h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (!run) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Done);
    const copy = getLocalCopy(h.store.db, batch.id);
    if (copy === null) throw new Error('no local copy');
    h.store.write((w) => {
      patchLocalCopy(w, batch.id, { step: CopyStep.Retired });
    });
    const { branch, worktreePath } = getBatch(h.store.db, batch.id);
    if (branch === null || worktreePath === null) throw new Error('no branch');
    // The branch is ahead of the folder's own HEAD, so a copy cut anywhere else shows.
    h.gitAt(worktreePath, 'commit', '--allow-empty', '-m', 'the task work');
    const tip = h.git$('rev-parse', branch).trim();
    const target = { kind: AppTargetKind.Task, taskId: task.id } as const;
    const options = { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null } as const;

    // It runs in a copy of its own, cut at the branch's tip.
    const held = await runtime.hold(target, options, new AbortController().signal);
    if (!held.ok) throw new Error(held.problem);
    const { lease } = held;
    expect(lease.copy.copyId).not.toBe(copy.copyId);
    expect(h.gitAt(lease.copy.folder, 'rev-parse', 'HEAD').trim()).toBe(tip);
    expect(worktrees()).toContain(lease.copy.folder);

    // Quiescing it waits for the hold, then refuses new ones until it is resumed.
    const quiesced = runtime.quiesce(lease.copy.copyId);
    let done = false;
    void quiesced.then(() => {
      done = true;
    });
    // Lets every continuation that is ready run, so a quiesce that did not wait would be done by now.
    await new Promise((resolve) => setImmediate(resolve));
    expect(done).toBe(false);
    lease.release();
    await quiesced;
    const refused = await runtime.hold(target, options, new AbortController().signal);
    expect(refused.ok).toBe(false);
    runtime.resume(lease.copy.copyId);
    const again = await runtime.hold(target, options, new AbortController().signal);
    expect(again.ok).toBe(true);
    if (again.ok) again.lease.release();
    await runtime.retire(target);
    expect(worktrees()).not.toContain(lease.copy.folder);

    // A test copy an older daemon left, under its project's own journal key, is torn down and removed.
    const leftId = 'abcdef012345' as CopyId;
    const leftBranch = '10db/try-012345';
    const leftPath = worktreePathFor(madeWorktreeRoot(h.worktreeRoot), h.project, leftBranch);
    h.git$(
      'worktree',
      'add',
      '--lock',
      '--reason',
      `10db try_${leftId}`,
      '-b',
      leftBranch,
      leftPath,
      'HEAD',
    );
    h.store.write((w) => {
      setAppSetting(w, `try-copy:${h.project.id}`, {
        copyId: leftId,
        copyName: 'left-copy',
        branch: leftBranch,
        path: leftPath,
        teardownCommand: `printf %s "$TENDB_COPY_ID" > '${torn}'`,
        port: 9100,
      });
    });

    await runtime.sweep();

    expect(readFileSync(torn, 'utf8')).toBe(leftId);
    expect(existsSync(leftPath)).toBe(false);
    expect(h.git$('branch', '--list', leftBranch)).toBe('');
  });
});
