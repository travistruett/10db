import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  BuilderOwns,
  mintId,
  type BatchDto,
  type BatchId,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getBatch,
  getWorkstreamRow,
  insertToolOp,
  listWorkstreams,
  patchProject,
  patchWorkstream,
  schema,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { decidedByBuilder } from '../inbox';
import { opened, pathOf } from '../../test/delivery-worlds';
import { isolatedGitEnv } from '../../test/fixtures';
import { openPassInCopy } from '../../test/open-pass-in-copy';
import type { DeliveryContext } from './context';
import {
  createBaseUpdates,
  diffOfRanges,
  ensureWorktreeWhole,
  runCommits,
  workstreamChanges,
} from './index';
import { baseConflictKey, baseKeptKey } from './cards';
import { raise } from './context';
import { INSTALL_SUMMARY } from './worktree-dependencies';

// Each case builds a real repository, a worktree and a teammate's push: 3 to 12 s on an idle
// machine, five times that when the gate runs every test file at once. The project's 30 s limit
// left 'raises a card when regenerating changed nothing' timing out under that load, so this file
// gets a limit with room, not one per case.
vi.setConfig({ testTimeout: 120_000 });

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const signal = new AbortController().signal;

const noticesKeyed = (batchId: BatchId, key: string) =>
  getBatch(h.store.db, batchId).notices.filter((n) => n.key === key);

/** The one `base-regenerate` notice on the batch: what 10db says when it can't regenerate files. */
const regenerateNotice = (batchId: BatchId) => h.only(noticesKeyed(batchId, 'base-regenerate'));

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
    .toString()
    .trim();
}

/** Writes and commits a file on the batch branch where its work is, as the commit tool does. */
async function commitOnBatch(
  batch: BatchDto,
  path: string,
  content = `${path}\n`,
  /** Tells a second commit of the same path from the first, which a retried operation would repeat. */
  again = '',
) {
  const checkout = batch.worktreePath ?? h.repo;
  const file = join(checkout, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  const { sha } = await h.git.commit({
    repo: checkout,
    paths: [path],
    message: `Add ${path}`,
    opId: `op-${path.replaceAll('/', '-')}${again}`,
    branch: batch.branch ?? '',
  });
  return sha;
}

/** A lockfile and seeded packages on main, so a cut installs and records what it installed. */
function withLockfile(): void {
  h.commit('.gitignore', 'node_modules/\n');
  h.commit('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  h.git$('push', '-q', 'origin', 'main');
  mkdirSync(join(h.repo, 'node_modules', 'pkg'), { recursive: true });
}

const logged = (msg: string) => h.logs.lines().filter((line) => line['msg'] === msg);

/** What the gate would see of a checkout: its branch, HEAD and changes. */
function state(checkout: string) {
  return {
    branch: gitIn(checkout, 'branch', '--show-current'),
    head: gitIn(checkout, 'rev-parse', 'HEAD'),
    status: gitIn(checkout, 'status', '--porcelain', '--untracked-files=all'),
  };
}

describe('bringing a worktree batch up to date with its base before a gate', () => {
  it("changes nothing when origin has nothing newer, does nothing once shutdown has aborted it, then merges the base as origin has it now into the batch's branch, and moves the batch's base and its task's starting point", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch, ws } = await opened(h, { sessionStarted: true });
    const own = await commitOnBatch(batch, 'src/api/alpha.txt');
    const path = pathOf(batch);
    const before = state(path);
    expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).toEqual({
      kind: 'up_to_date',
      note: null,
    });
    expect(state(path)).toEqual(before);
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(batch.baseSha);

    const teammate = h.teammatePush('main', 'src/ui/teammate.txt');
    // Shutdown has aborted it: nothing is merged.
    const stop = new AbortController();
    stop.abort();
    expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, stop.signal)).toEqual({
      kind: 'aborted',
    });
    expect(state(path)).toEqual(before);

    const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    const head = gitIn(path, 'rev-parse', 'HEAD');
    expect(update).toEqual({ kind: 'merged', base: teammate, head, note: null });
    expect(gitIn(path, 'log', '-1', '--format=%P %s')).toBe(
      `${own} ${teammate} Merge origin/main into ${batch.branch ?? ''}`,
    );
    expect(readFileSync(join(path, 'src/ui/teammate.txt'), 'utf8')).toBe('src/ui/teammate.txt\n');
    expect(state(path).status).toBe('');
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(teammate);
    expect(getWorkstreamRow(h.store.db, ws.id).baseHead).toBe(teammate);
    expect(logged('base merged into the batch branch')).toHaveLength(1);
    expect(h.cards()).toEqual([]);

    // What the merge brought in is not the run's: its changes, from the task's first base, are its own file.
    const row = getWorkstreamRow(h.store.db, ws.id);
    const first = batch.baseSha ?? '';
    expect(first).not.toBe('');
    const { ranges } = await runCommits({ db: h.store.db, git: h.git }, row, path, first, head);
    const changes = await diffOfRanges(h.git, path, ranges, 1_000_000);
    expect(changes.files.map((f) => f.path)).toEqual(['src/api/alpha.txt']);
  });

  it("merges the local base a local-delivery pass's copy was cut from, not origin's", async () => {
    h = createDeliveryHarness(
      {
        delivery: 'local',
        areas: [{ name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' }],
      },
      { trigger: false },
    );
    const task = h.addTask('Settings: UI work', { areas: ['settings'] });
    const { batch: opening } = await openPassInCopy(
      h.ctx,
      { projectId: h.project.id, name: 'Polish pages', taskIds: [task.id] },
      { leaseMs: 60_000, putBack: () => Promise.resolve({ applied: [], left: [] }) },
    );
    const batch = getBatch(h.store.db, opening.id);
    const own = await commitOnBatch(batch, 'src/settings/alpha.txt');
    const local = h.commit('src/ui/mine.txt');
    h.teammatePush('main', 'src/ui/teammate.txt');

    const updates = createBaseUpdates(h.ctx);
    const update = await updates.beforeGate(batch.id, signal);

    const path = pathOf(batch);
    expect(update).toMatchObject({ kind: 'merged', base: local });
    expect(gitIn(path, 'log', '-1', '--format=%P %s')).toBe(
      `${own} ${local} Merge main into ${batch.branch ?? ''}`,
    );
    expect(existsSync(join(path, 'src/ui/teammate.txt'))).toBe(false);
    expect(await updates.holdsBase(batch.id, signal)).toBe(true);
  });

  it('runs no install at a gate when the copy was cloned from a template and its lockfile is unchanged', async () => {
    h = createDeliveryHarness(
      { workspaceMode: 'worktree' },
      { trigger: false, pnpmVersion: '10.0.0' },
    );
    h.commit('.gitignore', 'node_modules/\n');
    h.commit(
      'pnpm-lock.yaml',
      'importers:\n  .:\n    dependencies:\n      left-pad:\n        specifier: 1.3.0\n        version: 1.3.0\n',
    );
    h.git$('push', '-q', 'origin', 'main');
    mkdirSync(join(h.repo, 'node_modules'), { recursive: true });
    h.pnpm.makes({ 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
    // The first copy makes the template; the second is cloned from it.
    await opened(h, { sessionStarted: true });
    const { batch } = await opened(h, { title: 'Beta', sessionStarted: true });
    expect(h.pnpm.calls()).toHaveLength(1);
    h.teammatePush('main', 'src/ui/teammate.txt');
    expect((await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).kind).toBe('merged');
    expect(h.pnpm.calls()).toHaveLength(1);
  });

  it("runs the install again when the base changed the lockfile, and names the host the sandbox blocked that install from, in the gate's note and on a card", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    h.commit('.gitignore', 'node_modules/\n');
    h.commit('pnpm-lock.yaml', 'lockfileVersion: 9\n');
    h.git$('push', '-q', 'origin', 'main');
    mkdirSync(join(h.repo, 'node_modules', 'pkg'), { recursive: true });
    const { batch } = await opened(h, { sessionStarted: true });
    const path = realpathSync(pathOf(batch));
    expect(h.pnpm.calls()).toHaveLength(1);
    await commitOnBatch(batch, 'src/api/alpha.txt');
    h.teammatePush('main', 'src/ui/teammate.txt');
    await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    // A merge that leaves the lockfile alone needs no install.
    expect(h.pnpm.calls()).toHaveLength(1);
    h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\n');
    const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    expect(update.kind).toBe('merged');
    expect(h.pnpm.calls()).toHaveLength(2);
    expect(h.pnpm.calls()[1]).toMatch(new RegExp(`^${path} \\| install --frozen-lockfile`));
    expect(h.cards()).toEqual([]);

    // The base changes the lockfile again, and the sandbox blocks the install after the merge.
    h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\nsettings: {}\n');
    h.pnpm.blockedFrom('registry.npmjs.org');
    const blocked = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    expect(blocked).toMatchObject({ kind: 'merged' });
    expect(blocked.kind === 'merged' && blocked.note).toMatch(
      /^The install this branch's lockfile needs failed \(exit 1; log: .+\.log\), so its packages may not match it\. The sandbox blocked it from reaching registry\.npmjs\.org\.$/,
    );
    const host = h.only(h.cards());
    expect(host.title).toBe('Let tasks reach registry.npmjs.org?');
    expect(JSON.stringify(host.detail?.['brief'])).toContain(`Ran install (${INSTALL_SUMMARY})`);
    expect(host.targets).toEqual([]);
  });

  it("says in the gate's note when the install after the merge failed, installs again at the next gate, and not once one passed", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    withLockfile();
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'src/api/alpha.txt');
    h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\n');
    h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
    const updates = createBaseUpdates(h.ctx);
    const update = await updates.beforeGate(batch.id, signal);
    expect(update).toMatchObject({ kind: 'merged' });
    expect(update.kind === 'merged' && update.note).toMatch(
      /^The install this branch's lockfile needs failed \(exit 1; log: .+\.log\), so its packages may not match it\.$/,
    );
    expect(h.pnpm.calls()).toHaveLength(2);
    h.pnpm.succeed();
    expect(await updates.beforeGate(batch.id, signal)).toEqual({ kind: 'up_to_date', note: null });
    expect(h.pnpm.calls()).toHaveLength(3);
    await updates.beforeGate(batch.id, signal);
    expect(h.pnpm.calls()).toHaveLength(3);
  });

  describe('a copy whose node_modules lost packages', () => {
    const NEEDS_LEFT_PAD = [
      'importers:',
      '  .:',
      '    dependencies:',
      '      left-pad:',
      '        specifier: 1.3.0',
      '        version: 1.3.0',
      '',
    ].join('\n');

    /** A cut whose lockfile names left-pad, installed and recorded; then the packages are pruned. */
    async function pruned(): Promise<{ batch: BatchDto; path: string }> {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      h.commit('.gitignore', 'node_modules/\n');
      h.commit('pnpm-lock.yaml', NEEDS_LEFT_PAD);
      h.git$('push', '-q', 'origin', 'main');
      mkdirSync(join(h.repo, 'node_modules'), { recursive: true });
      // The cut's install makes the copy's node_modules; Your folder's is not cloned.
      h.pnpm.makesOnCall(1, { 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(batch, 'src/api/alpha.txt');
      const path = pathOf(batch);
      expect(h.pnpm.calls()).toHaveLength(1);
      // What the 2026-11-03 run left: node_modules is there, what the lockfile names is not.
      rmSync(join(path, 'node_modules', 'left-pad'), { recursive: true });
      mkdirSync(join(path, 'node_modules', '.pnpm', 'leftover'), { recursive: true });
      return { batch, path };
    }

    it('starts the install over before the gate, though the lockfile did not change, and the gate runs; then reinstalls the copy once its node_modules is gone altogether', async () => {
      const { batch, path } = await pruned();
      h.pnpm.makes({ 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).toEqual({
        kind: 'up_to_date',
        note: null,
      });
      expect(h.pnpm.calls()).toHaveLength(2);
      expect(existsSync(join(path, 'node_modules', '.pnpm', 'leftover'))).toBe(false);
      expect(existsSync(join(path, 'node_modules', 'left-pad'))).toBe(true);

      // An install was recorded; then node_modules goes altogether.
      rmSync(join(path, 'node_modules'), { recursive: true });
      expect((await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).kind).toBe('up_to_date');
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(existsSync(join(path, 'node_modules', 'left-pad'))).toBe(true);
    });

    it('starts over once more by itself when the install leaves the copy broken, and the gate runs with a notice that says so', async () => {
      const { batch, path } = await pruned();
      h.pnpm.makes({ 'node_modules/.pnpm/leftover2/x.js': '1\n' });
      // Call 1 was the cut's, 2 the install before the gate (it brings nothing back), 3 the repair.
      h.pnpm.makesOnCall(3, { 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).toEqual({
        kind: 'up_to_date',
        note: null,
      });
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(existsSync(join(path, 'node_modules', 'left-pad'))).toBe(true);
      expect(existsSync(join(path, 'node_modules', '.pnpm', 'leftover2'))).toBe(true);
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice).toMatchObject({ key: 'install-repaired', tone: 'info' });
      expect(notice.line).toMatch(/install in this copy was repaired at /i);
      expect(notice.line).toContain(h.ctx.clock.now().toISOString().slice(0, 16).replace('T', ' '));
    });

    it('says the install is broken, and runs no gate, when two installs in a row do not bring the packages back, with no head when no merge was made and the head its merge wrote when one was', async () => {
      const { batch, path } = await pruned();
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(update.kind).toBe('install_broken');
      expect(update.kind === 'install_broken' && update.note).toMatch(
        /install in this copy is broken: 1 of 1 dependencies.*\(\.: left-pad\).*no fix attempt was counted/s,
      );
      expect(update).not.toHaveProperty('head');

      // A merge before a broken install: the answer names the head the merge wrote, and what the merge
      // left unregenerated is nothing.
      h.teammatePush('main', 'src/ui/teammate.txt');
      const merged = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      expect(merged.kind).toBe('install_broken');
      const head = gitIn(path, 'rev-parse', 'HEAD');
      expect(gitIn(path, 'log', '-1', '--format=%s')).toBe(
        `Merge origin/main into ${batch.branch ?? ''}`,
      );
      expect(merged).toMatchObject({ kind: 'install_broken', head });
      expect(merged).not.toHaveProperty('unregenerated');

      // The next gate tries again: nothing recorded this install as good.
      h.pnpm.makes({ 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      expect((await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).kind).toBe('up_to_date');
    });

    it('answers a pull request with what the branch holds when no merge was made, whatever the install', async () => {
      const { batch } = await pruned();
      expect(
        await createBaseUpdates(h.ctx).beforeGate(batch.id, signal, { forPullRequest: true }),
      ).toEqual({ kind: 'up_to_date', note: null });
    });

    it('runs a failing install twice at most in one gate, refresh having started over already, and says the install is broken, with no notice, when both fail and leave no node_modules', async () => {
      const { batch, path } = await pruned();
      h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      // Call 1 was the cut's; refresh's own install and its start over are the only two after it.
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(existsSync(join(path, 'node_modules'))).toBe(false);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(update.kind).toBe('install_broken');
      expect(update.kind === 'install_broken' && update.note).toMatch(
        /install in this copy is broken: 1 of 1 dependencies.*\(\.: left-pad\).*install this branch's lockfile needs failed \(exit 1/s,
      );
    });

    it('runs an install twice at most in one gate when the first exits zero and the start over fails', async () => {
      const { batch } = await pruned();
      const refresh = h.ctx.dependencies.refresh.bind(h.ctx.dependencies);
      vi.spyOn(h.ctx.dependencies, 'refresh').mockImplementation((input) => {
        if (input.startOver === true) h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
        return refresh(input);
      });
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      // Call 1 was the cut's; the install that exited zero and the start over are the two after it.
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(update.kind).toBe('install_broken');
      expect(update.kind === 'install_broken' && update.note).toMatch(/needs failed \(exit 1/);
    });

    it('raises the card without starting over when the first install timed out or was refused a host, runs no third install when refresh’s own start over exits zero and the copy is still broken, and says no install ran, and why, when there is no trustworthy pnpm', async () => {
      const { batch } = await pruned();
      // Each gate leaves the copy broken and records no install, so the next one meets it as the first did.
      const gate = () => createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      const refresh = h.ctx.dependencies.refresh.bind(h.ctx.dependencies);
      const spy = vi.spyOn(h.ctx.dependencies, 'refresh');

      // The first install timed out.
      spy.mockImplementationOnce(async (input) => {
        await refresh(input);
        return {
          kind: 'failed',
          exitCode: 124,
          timedOut: true,
          installs: 1,
          startedOver: false,
          tail: 'timed out',
          logPath: '/log',
          blockedHosts: [],
        };
      });
      const timedOut = await gate();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(timedOut.kind).toBe('install_broken');
      expect(timedOut.kind === 'install_broken' && timedOut.note).toMatch(/timed out/);
      expect(timedOut.kind === 'install_broken' && timedOut.note).not.toMatch(/installed again/);

      // refresh's install failed and left the copy broken, and its start over exited zero: two
      // installs, reported as `installed`, with the copy still broken (a pruned one stays so).
      spy.mockImplementationOnce(async (input) => {
        await refresh(input);
        return {
          kind: 'installed',
          logPath: '/log',
          durationMs: 1,
          installs: 2,
          startedOver: true,
          // What the failed first install left unresolved, as the real retry reports it.
          leftBroken: 'left-pad is not installed',
        };
      });
      const leftBroken = await gate();
      // The gate does not remove node_modules and install a third time: refresh's start over was that.
      expect(spy).toHaveBeenCalledTimes(2);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(leftBroken.kind).toBe('install_broken');
      expect(leftBroken.kind === 'install_broken' ? leftBroken.note : '').toMatch(
        /removed node_modules and installed again by itself, and neither install/,
      );

      // No trustworthy pnpm.
      const tail =
        "No trustworthy pnpm was found on the login shell's PATH: it must be a program outside the project's checkouts, not a script and not a version manager's shim.";
      spy.mockResolvedValueOnce({
        kind: 'failed',
        exitCode: 127,
        timedOut: false,
        installs: 0,
        startedOver: false,
        tail,
        logPath: '/log',
        blockedHosts: [],
      });
      const noPnpm = await gate();
      expect(spy).toHaveBeenCalledTimes(3);
      expect(noPnpm.kind).toBe('install_broken');
      const note = noPnpm.kind === 'install_broken' ? noPnpm.note : '';
      expect(note).toMatch(/no install ran/i);
      expect(note).toContain('No trustworthy pnpm was found');
      expect(note).not.toMatch(/removed node_modules|installed again|did not bring them back/);
      // The card words its Retry advice by this: a Retry meets the same refusal.
      expect(noPnpm).toMatchObject({ kind: 'install_broken', noPnpm: true });

      // The first install was refused a host: the install before the gate is not repeated.
      h.pnpm.blockedFrom('registry.npmjs.org');
      const installs = h.pnpm.calls().length;
      const refused = await gate();
      expect(h.pnpm.calls().length - installs).toBe(1);
      expect(refused.kind).toBe('install_broken');
      expect(refused.kind === 'install_broken' && refused.note).not.toMatch(/installed again/);
    });

    it('says the install is broken, with no notice, when the second pass throws before it installs', async () => {
      const { batch } = await pruned();
      const read = h.git.blobAt.bind(h.git);
      let reads = 0;
      vi.spyOn(h.git, 'blobAt').mockImplementation(async (repo, rev, file) => {
        if (rev === 'HEAD' && file === 'pnpm-lock.yaml') {
          reads += 1;
          // The first pass reads it before its install and to record it; the third read is the second pass's.
          if (reads === 3) throw new Error('git is gone');
        }
        return read(repo, rev, file);
      });
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      expect(reads).toBe(3);
      expect(h.pnpm.calls()).toHaveLength(2);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(update.kind).toBe('install_broken');
      expect(update.kind === 'install_broken' && update.note).toMatch(/git is gone/);
    });

    it('lets the gate run with the failure in its note when refresh’s own start over exits non-zero but every package resolves', async () => {
      const { batch } = await pruned();
      h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
      // Call 2 is the first install and call 3 refresh's own start over; the gate adds no fourth.
      h.pnpm.makesOnCall(3, { 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(update.kind).toBe('up_to_date');
      expect(update.kind === 'up_to_date' && update.note).toMatch(/needs failed \(exit 1/);
      // The copy was broken after the failed install and whole after refresh's start over: that is a repair.
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice).toMatchObject({ key: 'install-repaired', tone: 'info' });
      expect(notice.body).toContain('left-pad');
    });

    /** A Retry's repair ahead: the copy is gone, and what it is seeded with from main lacks left-pad. */
    async function toRepair(): Promise<BatchDto> {
      const { batch, path } = await pruned();
      rmSync(path, { recursive: true, force: true });
      rmSync(join(h.repo, 'node_modules', 'left-pad'), { recursive: true, force: true });
      mkdirSync(join(h.repo, 'node_modules', 'other'), { recursive: true });
      return batch;
    }

    it('leaves no notice when Retry’s repair drops the copy because the start over exited non-zero, though every package resolved, and leaves the notice when refresh’s own start over repairs the install in the next Retry’s repair', async () => {
      const batch = await toRepair();
      h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
      h.pnpm.makesOnCall(3, { 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      expect(await ensureWorktreeWhole(h.ctx, batch, signal)).toBe('refused');
      expect(h.pnpm.calls()).toHaveLength(3);
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);

      // The copy is gone again; this time only the repair's first install fails.
      h.pnpm.succeed();
      h.pnpm.failsOnCall(4, 'ERR_PNPM_FETCH_403');
      h.pnpm.makesOnCall(5, { 'node_modules/left-pad/index.js': 'module.exports = 1;\n' });
      expect(await ensureWorktreeWhole(h.ctx, batch, signal)).toBe('replaced');
      expect(h.pnpm.calls()).toHaveLength(5);
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice).toMatchObject({ key: 'install-repaired', tone: 'info' });
      expect(notice.body).toContain('left-pad');
    });

    it('leaves a project whose gate never needed node_modules alone', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      h.commit('pnpm-lock.yaml', NEEDS_LEFT_PAD);
      h.git$('push', '-q', 'origin', 'main');
      const { batch } = await opened(h, { sessionStarted: true });
      expect(h.pnpm.calls()).toHaveLength(0);
      expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).toEqual({
        kind: 'up_to_date',
        note: null,
      });
      expect(h.pnpm.calls()).toHaveLength(0);
    });
  });

  // Value: protects=a copy made again for Retry holding what .worktreeinclude names; fails_when=the
  // repair seeds by its own path and leaves those files out; why_new=core worktree repair, an escaped
  // bug; no_claim=the shared-lane check or a package below the root, which the same call makes.
  it('brings the .worktreeinclude files into a worktree made again for Retry', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    h.commit('.gitignore', '.env\n');
    h.commit('.worktreeinclude', '.env\n');
    h.git$('push', '-q', 'origin', 'main');
    writeFileSync(join(h.repo, '.env'), 'A=1\n');
    const { batch } = await opened(h, { sessionStarted: true });
    rmSync(pathOf(batch), { recursive: true, force: true });
    expect(await ensureWorktreeWhole(h.ctx, batch, signal)).toBe('replaced');
    expect(existsSync(join(pathOf(batch), '.env'))).toBe(true);
  });

  it('installs at the next gate of a worktree made again for Retry', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    withLockfile();
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'src/api/alpha.txt');
    expect(h.pnpm.calls()).toHaveLength(1);
    // The repair's install fails, so the worktree it made holds the checkout's older packages.
    rmSync(pathOf(batch), { recursive: true, force: true });
    h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
    expect(await ensureWorktreeWhole(h.ctx, batch, signal)).toBe('refused');
    h.pnpm.succeed();
    expect(await ensureWorktreeWhole(h.ctx, batch, signal)).toBe('replaced');
    expect(h.pnpm.calls()).toHaveLength(3);
    await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    // The repair's own install passed and recorded its lockfile: no install at the gate.
    expect(h.pnpm.calls()).toHaveLength(3);
  });

  it('moves the start of a task that began after an earlier merge onto the newly merged base, so its changes are only its own', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    // Two linked tasks share one batch and its worktree.
    const alpha = h.addTask('Alpha');
    const beta = h.addTask('Beta', { areas: ['ui'], dependsOn: [alpha.id] });
    const started = h.only(
      h.starter.startBatch(h.project.id, { title: 'Pair', taskIds: [alpha.id, beta.id] }),
    );
    await h.jobs.idle();
    const batch = getBatch(h.store.db, started.id);
    const member = (taskId: string) =>
      h.only(listWorkstreams(h.store.db, { batchId: batch.id }).filter((w) => w.taskId === taskId));
    const path = pathOf(batch);
    const startAt = (id: WorkstreamDto['id'], sha: string) => {
      h.state.write((c) => {
        patchWorkstream(c, id, null, { baseHead: sha });
      });
    };
    startAt(member(alpha.id).id, batch.baseSha ?? '');
    await commitOnBatch(batch, 'src/api/alpha.txt');
    h.teammatePush('main', 'src/ui/first.txt');
    const updates = createBaseUpdates(h.ctx);
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('merged');
    // Beta starts on that merge, then commits its own file; main moves on again.
    startAt(member(beta.id).id, gitIn(path, 'rev-parse', 'HEAD'));
    const betaCommit = await commitOnBatch(batch, 'src/ui/beta.txt');
    // As the commit tool records it: in a worktree two tasks share, only a task's recorded commits are its own.
    h.state.write((c) => {
      insertToolOp(c, {
        workstreamId: member(beta.id).id,
        sessionId: mintId('Session'),
        opId: 'op-beta-commit',
        tool: 'commit',
        result: { sha: betaCommit, alreadyCommitted: false },
      });
    });
    h.teammatePush('main', 'src/ui/second.txt');
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('merged');
    const changes = await workstreamChanges({ db: h.store.db, git: h.git }, member(beta.id).id);
    expect(changes.files.map((f) => f.path)).toEqual(['src/ui/beta.txt']);
    const kept = gitIn(
      path,
      'rev-parse',
      `refs/10db/${basename(h.worktreeRoot)}/starts/${member(beta.id).id}`,
    );
    expect(getWorkstreamRow(h.store.db, member(beta.id).id).baseHead).toBe(kept);
  });

  it("never moves the batch's base back when the base branch was forced to an older commit", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    h.teammatePush('main', 'src/ui/first.txt');
    const { batch, ws } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'src/api/alpha.txt');
    h.origin$('update-ref', 'refs/heads/main', h.origin$('rev-parse', 'main~1'));
    expect((await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).kind).toBe('up_to_date');
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(batch.baseSha);
    expect(getWorkstreamRow(h.store.db, ws.id).baseHead).toBe(batch.baseSha);
  });

  describe('never throws: what goes wrong is a note', () => {
    it('when the install throws', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      // A lockfile with no packages to seed, so the cut installs nothing and the gate must.
      h.commit('pnpm-lock.yaml', 'lockfileVersion: 9\n');
      h.git$('push', '-q', 'origin', 'main');
      const { batch } = await opened(h, { sessionStarted: true });
      const ctx = {
        ...h.ctx,
        dependencies: { refresh: () => Promise.reject(new Error('the install blew up')) },
      };
      const update = await createBaseUpdates(ctx).beforeGate(batch.id, signal);
      expect(update.kind).toBe('up_to_date');
      expect(update.kind === 'up_to_date' && update.note).toMatch(
        /^10db couldn't run the install this branch's lockfile needs \(the install blew up\)/,
      );
    });

    it('when the conflict notice cannot be written', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(batch, 'README.md', '# ours\n');
      h.teammatePush('main', 'README.md', '# theirs\n');
      const closed = Object.create(h.ctx.state, {
        write: {
          value: () => {
            throw new Error('the database is closed');
          },
        },
      }) as typeof h.ctx.state;
      const update = await createBaseUpdates({ ...h.ctx, state: closed }).beforeGate(
        batch.id,
        signal,
      );
      expect(update.kind).toBe('not_merged');
      expect(update.kind === 'not_merged' && update.note).toMatch(/^origin\/main conflicts/);
    });
  });

  it('gates the branch as it is, and says why, on a conflict with the base, an uncommitted change where the base changed a file, or a fetch that fails', async () => {
    const rows = [
      {
        name: 'a conflict with the base',
        setup: async (batch: BatchDto) => {
          await commitOnBatch(batch, 'README.md', '# ours\n');
          h.teammatePush('main', 'README.md', '# theirs\n');
        },
        note: /^origin\/main conflicts with this branch in README\.md, so this gate ran without its newer commits/,
      },
      {
        name: 'an uncommitted change where the base changed a file',
        setup: async (batch: BatchDto) => {
          await commitOnBatch(batch, 'src/api/alpha.txt');
          h.teammatePush('main', 'README.md', '# theirs\n');
          writeFileSync(join(pathOf(batch), 'README.md'), '# a lane is still writing\n');
        },
        note: /^Uncommitted changes in README\.md are in the way of origin\/main's newer commits, so this gate ran without them/,
      },
      {
        name: 'a fetch that fails',
        setup: async (batch: BatchDto) => {
          await commitOnBatch(batch, 'src/api/alpha.txt');
          renameSync(h.origin, `${h.origin}-unreachable`);
        },
        note: /^10db couldn't fetch main from origin \(.+\), so this gate ran on the branch without any newer commits on main/,
      },
    ];
    // Each row changes its repository, so each gets its own; the last is closed by afterEach.
    for (const [i, { name, setup, note }] of rows.entries()) {
      if (i > 0) h.close();
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const { batch } = await opened(h, { sessionStarted: true });
      await setup(batch);
      const before = state(pathOf(batch));
      try {
        const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
        expect.soft(update.kind, name).toBe('not_merged');
        expect.soft(update.kind === 'not_merged' && update.note, name).toMatch(note);
      } finally {
        if (existsSync(`${h.origin}-unreachable`)) renameSync(`${h.origin}-unreachable`, h.origin);
      }
      expect.soft(state(pathOf(batch)), name).toEqual(before);
      expect.soft(getBatch(h.store.db, batch.id).baseSha, name).toBe(batch.baseSha);
      expect.soft(logged('base not merged before the gate'), name).toHaveLength(1);
    }
  });

  it('shows a conflict on the batch and raises no card, however many gates meet it', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'README.md', '# ours\n');
    h.teammatePush('main', 'README.md', '# theirs\n');
    const updates = createBaseUpdates(h.ctx);
    await updates.beforeGate(batch.id, signal);
    const first = getBatch(h.store.db, batch.id);
    await updates.beforeGate(batch.id, signal);
    await updates.beforeGate(batch.id, signal);
    expect(h.cards()).toEqual([]);
    const after = getBatch(h.store.db, batch.id);
    const notice = h.only(after.notices);
    expect(notice).toMatchObject({
      key: 'base-conflict',
      tone: 'warning',
      line: 'Conflicts with main: README.md',
    });
    expect(notice.body).toContain('- README.md: both sides changed the same lines');
    expect(notice.body).toContain(
      `git -C '${pathOf(batch)}' -c core.hooksPath=/dev/null merge 'origin/main'`,
    );
    expect(notice.body).toContain('Update branch');
    // The same finding again writes nothing, so no client is told a second time.
    expect(after.updatedAt).toBe(first.updatedAt);
  });

  describe('settling conflicts with the base itself', () => {
    const DB = 'packages/db/drizzle';
    const MINE = 'alter table a add b;\n';

    /**
     * Main's history before the batch: a file both sides will add a line to, and a migration
     * directory. With `generator`, the package that makes the directory is there, as in 10db's own
     * repository; without it the directory is just files.
     */
    function seedMain(generator: boolean): void {
      if (generator)
        h.commit(
          'packages/db/package.json',
          `${JSON.stringify({ name: '@10db/db', scripts: { generate: 'drizzle-kit generate' } })}\n`,
        );
      h.commit('src/index.ts', "import a from './a';\nexport {};\n");
      h.commit(`${DB}/meta/_journal.json`, '["0000"]\n');
      h.commit(`${DB}/0000_init.sql`, 'create table a;\n');
      h.git$('push', '-q', 'origin', 'main');
    }

    /** Both sides added a line to `src/index.ts` and a migration to the migration directory. */
    async function bothSidesChanged({ generator = true } = {}): Promise<BatchDto> {
      seedMain(generator);
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(
        batch,
        'src/index.ts',
        "import a from './a';\nimport b from './b';\nexport {};\n",
      );
      await commitOnBatch(batch, `${DB}/meta/_journal.json`, '["0000","0001_mine"]\n');
      await commitOnBatch(batch, `${DB}/0001_mine.sql`, MINE);
      h.teammatePush(
        'main',
        'src/index.ts',
        "import a from './a';\nimport c from './c';\nexport {};\n",
      );
      h.teammatePush('main', `${DB}/meta/_journal.json`, '["0000","0001_theirs"]\n');
      h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
      return batch;
    }

    /** A generator that writes what the merged sources generate, as the real one would. */
    const generating = (
      files: Record<string, string>,
      run: { ran: number } = { ran: 0 },
    ): DeliveryContext['generators'] => ({
      regenerate: ({ path }) => {
        run.ran += 1;
        for (const [rel, text] of Object.entries(files)) {
          mkdirSync(dirname(join(path, rel)), { recursive: true });
          writeFileSync(join(path, rel), text);
        }
        return Promise.resolve({ kind: 'done', logPath: join(path, 'generate.log') });
      },
    });

    it('keeps both sides when each only added lines, raises no card, and says what it resolved', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      h.commit('src/index.ts', "import a from './a';\nexport {};\n");
      h.git$('push', '-q', 'origin', 'main');
      const { batch, ws } = await opened(h, { sessionStarted: true });
      const own = await commitOnBatch(
        batch,
        'src/index.ts',
        "import a from './a';\nimport b from './b';\nexport {};\n",
      );
      const teammate = h.teammatePush(
        'main',
        'src/index.ts',
        "import a from './a';\nimport c from './c';\nexport {};\n",
      );
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      const path = pathOf(batch);
      expect(update).toEqual({
        kind: 'merged',
        base: teammate,
        head: gitIn(path, 'rev-parse', 'HEAD'),
        note: "10db merged origin/main into this branch and settled its conflicts with it: src/index.ts (kept both sides' added lines). The merge commit lists them.",
      });
      expect(readFileSync(join(path, 'src/index.ts'), 'utf8')).toBe(
        "import a from './a';\nimport b from './b';\nimport c from './c';\nexport {};\n",
      );
      expect(gitIn(path, 'log', '-1', '--format=%P')).toBe(`${own} ${teammate}`);
      expect(state(path).status).toBe('');
      expect(getBatch(h.store.db, batch.id).baseSha).toBe(teammate);
      expect(getWorkstreamRow(h.store.db, ws.id).baseHead).toBe(teammate);
      expect(h.cards()).toEqual([]);
      expect(logged('base conflicts settled')).toHaveLength(1);
    });

    it('clears the conflict notice of an earlier gate once the base merges', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      h.commit('src/index.ts', 'a\nz\n');
      h.git$('push', '-q', 'origin', 'main');
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(batch, 'src/index.ts', 'a\nb\nz\n');
      await commitOnBatch(batch, 'README.md', '# ours\n');
      h.teammatePush('main', 'src/index.ts', 'a\nc\nz\n');
      h.teammatePush('main', 'README.md', '# theirs\n');
      const updates = createBaseUpdates(h.ctx);
      expect((await updates.beforeGate(batch.id, signal)).kind).toBe('not_merged');
      expect(h.cards()).toEqual([]);
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice.line).toBe('Conflicts with main: README.md');
      expect(notice.body).toContain('- README.md: both sides changed the same lines');
      expect(notice.body).not.toContain('src/index.ts');
      // The builder resolves README.md by hand, as the notice says.
      gitIn(
        pathOf(batch),
        '-c',
        'core.hooksPath=/dev/null',
        'merge',
        '-q',
        '-X',
        'ours',
        'origin/main',
      );
      expect((await updates.beforeGate(batch.id, signal)).kind).toBe('up_to_date');
      expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      expect(h.cards()).toEqual([]);
    });

    it('shows one notice with the renumber steps when an ordinary file also conflicts beside a migration collision', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const journal = (...tags: string[]): string =>
        `${JSON.stringify({ version: '7', dialect: 'sqlite', entries: tags.map((tag, idx) => ({ idx, version: '6', when: idx, tag, breakpoints: true })) }, null, 2)}\n`;
      h.commit(
        'packages/db/package.json',
        `${JSON.stringify({ name: '@10db/db', scripts: { generate: 'drizzle-kit generate' } })}\n`,
      );
      h.commit(`${DB}/meta/_journal.json`, journal('0000_init'));
      h.commit('README.md', '# base\n');
      h.git$('push', '-q', 'origin', 'main');
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(batch, 'README.md', '# ours\n');
      await commitOnBatch(batch, `${DB}/0001_mine.sql`, MINE);
      await commitOnBatch(batch, `${DB}/meta/_journal.json`, journal('0000_init', '0001_mine'));
      h.teammatePush('main', 'README.md', '# theirs\n');
      h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
      h.teammatePush('main', `${DB}/meta/_journal.json`, journal('0000_init', '0001_theirs'));
      const path = pathOf(batch);
      const before = state(path);
      const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
      expect(update.kind).toBe('not_merged');
      expect(state(path)).toEqual(before);
      expect(h.cards()).toEqual([]);
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice.line).toBe('Must regenerate migration 0001_mine on top of main');
      expect(notice.body).toContain('- README.md: both sides changed the same lines');
      expect(notice.body).toContain(
        "Migration 0001_mine takes number 0001, which main's 0001_theirs already has.",
      );
      expect(notice.body).toContain('drizzle-kit generate');
    });

    it('regenerates generated files from their sources and commits them after the merge', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const run = { ran: 0 };
      const regenerated = {
        [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_mine"]\n',
        [`${DB}/0002_mine.sql`]: MINE,
      };
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: generating(regenerated, run),
      }).beforeGate(batch.id, signal);
      const path = pathOf(batch);
      expect(run.ran).toBe(1);
      expect(update.kind).toBe('merged');
      expect(update.kind === 'merged' && update.head).toBe(gitIn(path, 'rev-parse', 'HEAD'));
      expect(update.kind === 'merged' && update.note).toBe(
        `10db merged origin/main into this branch and settled its conflicts with it: ${DB}/ (regenerated from its sources), src/index.ts (kept both sides' added lines). The merge commit lists them.`,
      );
      expect(gitIn(path, 'log', '-1', '--format=%s')).toBe(
        `Regenerate ${DB}/ after merging origin/main`,
      );
      expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD^')).toBe(
        `Merge origin/main into ${batch.branch ?? ''}`,
      );
      expect(readFileSync(join(path, DB, 'meta/_journal.json'), 'utf8')).toBe(
        regenerated[`${DB}/meta/_journal.json`],
      );
      expect(existsSync(join(path, DB, '0001_mine.sql'))).toBe(false);
      expect(readFileSync(join(path, DB, '0001_theirs.sql'), 'utf8')).toBe(
        'alter table a add c;\n',
      );
      expect(state(path).status).toBe('');
      expect(h.cards()).toEqual([]);
    });

    it('commits every declared file its command rewrote, not only the one that conflicted', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const schema = 'api/schema.json';
      const client = 'web/client.ts';
      h.commit(schema, '["a"]\n');
      h.commit(client, 'a\n');
      h.git$('push', '-q', 'origin', 'main');
      h.state.write((ctx) =>
        patchProject(ctx, h.project.id, {
          generatedPaths: [schema, client],
          regenerateCommand: 'make api-client',
        }),
      );
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(batch, schema, '["a","mine"]\n');
      h.teammatePush('main', schema, '["a","theirs"]\n');
      const generators = generating({
        [schema]: '["a","mine","theirs"]\n',
        [client]: 'a mine theirs\n',
      });
      await createBaseUpdates({ ...h.ctx, generators }).beforeGate(batch.id, signal);
      const path = pathOf(batch);
      expect(gitIn(path, 'show', `HEAD:${client}`)).toBe('a mine theirs');
      expect(state(path).status).toBe('');
    });

    describe('when the builder commits in the worktree while it runs', () => {
      const regenerated = {
        [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_mine"]\n',
        [`${DB}/0002_mine.sql`]: MINE,
      };

      /** The branch's commits from its tip down, by subject. */
      const subjects = (path: string, n: number): string[] =>
        gitIn(path, 'log', `-${String(n)}`, '--format=%s').split('\n');

      it("answers with its merge, not the builder's commit made during the install, and commits nothing on top of it", async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const batch = await bothSidesChanged();
        const path = pathOf(batch);
        const run = { ran: 0 };
        // The install reads the lockfile at HEAD after the merge: the builder commits in that window.
        const read = h.git.blobAt.bind(h.git);
        let committed = false;
        vi.spyOn(h.git, 'blobAt').mockImplementation(async (repo, rev, file) => {
          if (!committed && rev === 'HEAD' && file === 'pnpm-lock.yaml') {
            committed = true;
            await commitOnBatch(batch, 'src/builder.ts');
          }
          return read(repo, rev, file);
        });
        const update = await createBaseUpdates({
          ...h.ctx,
          generators: generating(regenerated, run),
        }).beforeGate(batch.id, signal);
        expect(committed).toBe(true);
        expect(update.kind).toBe('uncarried');
        expect(update.kind === 'uncarried' && update.head).toBe(gitIn(path, 'rev-parse', 'HEAD^'));
        expect(subjects(path, 2)).toEqual([
          'Add src/builder.ts',
          `Merge origin/main into ${batch.branch ?? ''}`,
        ]);
        expect(run.ran).toBe(0);
        expect(state(path).status).toBe('');
        const card = regenerateNotice(batch.id);
        expect(card.line).toBe(`"Alpha": 10db couldn't regenerate files after merging main`);
        expect(card.body).toContain('a commit 10db did not make');
      });

      it("answers with its merge, not the builder's commit made while the generators ran, and commits nothing on top of it", async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const batch = await bothSidesChanged();
        const path = pathOf(batch);
        const generator = generating(regenerated);
        const update = await createBaseUpdates({
          ...h.ctx,
          generators: {
            regenerate: async (input) => {
              await commitOnBatch(batch, 'src/builder.ts');
              return generator.regenerate(input);
            },
          },
        }).beforeGate(batch.id, signal);
        expect(update.kind).toBe('uncarried');
        expect(update.kind === 'uncarried' && update.head).toBe(gitIn(path, 'rev-parse', 'HEAD^'));
        expect(subjects(path, 2)).toEqual([
          'Add src/builder.ts',
          `Merge origin/main into ${batch.branch ?? ''}`,
        ]);
        // What the run wrote is removed: the builder regenerates on top of their own commit.
        expect(state(path).status).toBe('');
        const card = regenerateNotice(batch.id);
        expect(card.body).toContain('a commit 10db did not make');
      });
    });

    it('raises one card, naming the directory and why, when the generator fails; the merge stands and what the run wrote is removed', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const path = pathOf(batch);
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: {
          regenerate: () => {
            // A run that gets halfway: a journal rewritten, a migration begun, then an error.
            writeFileSync(join(path, DB, 'meta/_journal.json'), '["0000","0001_theirs","00');
            writeFileSync(join(path, DB, '0002_half.sql'), 'alter table');
            return Promise.resolve({
              kind: 'failed',
              exitCode: 1,
              timedOut: false,
              tail: 'drizzle-kit: schema.ts has a syntax error\n',
              logPath: '/logs/generate.log',
            });
          },
        },
      }).beforeGate(batch.id, signal);
      expect(update.kind).toBe('uncarried');
      expect(update.kind === 'uncarried' && update.note).toContain(`${DB}/`);
      const card = regenerateNotice(batch.id);
      expect(card.line).toBe(`"Alpha": 10db couldn't regenerate files after merging main`);
      expect(card.body).toContain(`- ${DB}/`);
      expect(card.body).toContain('exit 1');
      expect(card.body).toContain('/logs/generate.log');
      expect(card.body).toContain('10db removed what the failed run wrote there');
      expect(card).toMatchObject({ key: 'base-regenerate', tone: 'warning' });
      expect(h.cards()).toEqual([]);
      // The directory is as the merge left it, main's version, so the next merge isn't in its way.
      expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD')).toBe(
        `Merge origin/main into ${batch.branch ?? ''}`,
      );
      expect(state(path).status).toBe('');
      expect(readFileSync(join(path, DB, 'meta/_journal.json'), 'utf8')).toBe(
        '["0000","0001_theirs"]\n',
      );
    });

    describe('after a failed regeneration that lost no migration', () => {
      const failing: DeliveryContext['generators'] = {
        regenerate: () =>
          Promise.resolve({
            kind: 'failed',
            exitCode: 1,
            timedOut: false,
            tail: 'boom\n',
            logPath: '/logs/generate.log',
          }),
      };

      /** Only the journal differs, so the failed run loses no migration of the branch's. */
      async function failedOnce(): Promise<BatchDto> {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        seedMain(true);
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, `${DB}/meta/_journal.json`, '["0000","0001_mine"]\n');
        h.teammatePush('main', `${DB}/meta/_journal.json`, '["0000","0001_theirs"]\n');
        h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
        await createBaseUpdates({ ...h.ctx, generators: failing }).beforeGate(batch.id, signal);
        expect(regenerateNotice(batch.id).key).toBe('base-regenerate');
        return batch;
      }

      it('drops the regenerate notice once a later regeneration succeeds', async () => {
        const batch = await failedOnce();
        await commitOnBatch(
          batch,
          `${DB}/meta/_journal.json`,
          '["0000","0001_theirs","0002_mine"]\n',
          '-again',
        );
        h.teammatePush('main', `${DB}/meta/_journal.json`, '["0000","0001_theirs","0002_more"]\n');
        h.teammatePush('main', `${DB}/0002_more.sql`, 'alter table a add d;\n');
        const update = await createBaseUpdates({
          ...h.ctx,
          generators: generating({
            [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_more","0003_mine"]\n',
            [`${DB}/0003_mine.sql`]: MINE,
          }),
        }).beforeGate(batch.id, signal);
        expect(update.kind).toBe('merged');
        expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
      });
    });

    it('says on the card when it stopped after the merge and before regenerating, and removes what the run wrote', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const path = pathOf(batch);
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: {
          regenerate: () => {
            writeFileSync(join(path, DB, '0002_half.sql'), 'alter table');
            return Promise.resolve({ kind: 'aborted' });
          },
        },
      }).beforeGate(batch.id, signal);
      expect(update).toEqual({ kind: 'aborted' });
      // The next gate finds the branch up to date and regenerates nothing: the card is all that says so.
      expect(regenerateNotice(batch.id).body).toContain('10db stopped before it regenerated them');
      expect(state(path).status).toBe('');
    });

    it('raises no card for a catch-up stopped after its merge, and names the head its merge wrote', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const path = pathOf(batch);
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: {
          regenerate: () => {
            writeFileSync(join(path, DB, '0002_half.sql'), 'alter table');
            return Promise.resolve({ kind: 'aborted' });
          },
        },
      }).beforeGate(batch.id, signal, { forPullRequest: true });
      // The catch-up's worktree goes and its merge is put back: a card would name both.
      expect(h.cards()).toEqual([]);
      expect(update).toEqual({ kind: 'aborted', head: gitIn(path, 'rev-parse', 'HEAD') });
      expect(state(path).status).toBe('');
    });

    describe('when it is stopped during the install, after the merge', () => {
      /** The install reads the lockfile at HEAD after the merge: the stop comes in that window. */
      function stopsInInstall(): AbortSignal {
        const stop = new AbortController();
        const read = h.git.blobAt.bind(h.git);
        vi.spyOn(h.git, 'blobAt').mockImplementation((repo, rev, file) => {
          if (rev === 'HEAD' && file === 'pnpm-lock.yaml') stop.abort();
          return read(repo, rev, file);
        });
        return stop.signal;
      }

      it('raises no card for a catch-up with a directory to regenerate, and names its merge', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const batch = await bothSidesChanged();
        const path = pathOf(batch);
        const run = { ran: 0 };
        const update = await createBaseUpdates({
          ...h.ctx,
          generators: generating({}, run),
        }).beforeGate(batch.id, stopsInInstall(), { forPullRequest: true });
        expect(run.ran).toBe(0);
        expect(h.cards()).toEqual([]);
        expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD')).toBe(
          `Merge origin/main into ${batch.branch ?? ''}`,
        );
        expect(update).toEqual({ kind: 'aborted', head: gitIn(path, 'rev-parse', 'HEAD') });
      });

      it('names the merge of a catch-up with nothing to regenerate', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, 'src/mine.ts');
        h.teammatePush('main', 'src/theirs.ts', 'theirs\n');
        const path = pathOf(batch);
        const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, stopsInInstall(), {
          forPullRequest: true,
        });
        expect(h.cards()).toEqual([]);
        expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD')).toBe(
          `Merge origin/main into ${batch.branch ?? ''}`,
        );
        expect(update).toEqual({ kind: 'aborted', head: gitIn(path, 'rev-parse', 'HEAD') });
      });

      it('still says so on the card, and answers no head, for a batch that is not catching up', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const batch = await bothSidesChanged();
        const update = await createBaseUpdates({
          ...h.ctx,
          generators: generating({}),
        }).beforeGate(batch.id, stopsInInstall());
        expect(update).toEqual({ kind: 'aborted' });
        expect(regenerateNotice(batch.id).body).toContain(
          '10db stopped before it regenerated them',
        );
      });
    });

    it("names the generators' commit, not the merge, for a catch-up stopped while they ran", async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const path = pathOf(batch);
      const stop = new AbortController();
      const generator = generating({
        [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_mine"]\n',
        [`${DB}/0002_mine.sql`]: MINE,
      });
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: {
          regenerate: (input) => {
            stop.abort();
            return generator.regenerate(input);
          },
        },
      }).beforeGate(batch.id, stop.signal, { forPullRequest: true });
      expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD^')).toBe(
        `Merge origin/main into ${batch.branch ?? ''}`,
      );
      expect(update).toEqual({ kind: 'aborted', head: gitIn(path, 'rev-parse', 'HEAD') });
      expect(h.cards()).toEqual([]);
    });

    it('leaves a conflict in a migration directory to the builder when the project has no package that generates it', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged({ generator: false });
      const run = { ran: 0 };
      const before = state(pathOf(batch));
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: generating({}, run),
      }).beforeGate(batch.id, signal);
      expect(update.kind).toBe('not_merged');
      expect(run.ran).toBe(0);
      expect(state(pathOf(batch))).toEqual(before);
      expect(h.cards()).toEqual([]);
      const notice = h.only(getBatch(h.store.db, batch.id).notices);
      expect(notice.line).toBe(`Conflicts with main: ${DB}/meta/_journal.json`);
      expect(notice.body).toContain(
        `- ${DB}/meta/_journal.json: drizzle numbers its migrations in order, so its journal isn't merged by line`,
      );
    });

    it('raises a card when regenerating changed nothing in a directory the branch had changed', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: generating({}),
      }).beforeGate(batch.id, signal);
      expect(update.kind).toBe('uncarried');
      // The gate's note does not say the directory was regenerated, for it was not.
      expect(update.kind === 'uncarried' && update.note).not.toContain(
        'regenerated from its sources',
      );
      expect(update.kind === 'uncarried' && update.note).toContain(
        `${DB}/ (taken from origin/main`,
      );
      const card = regenerateNotice(batch.id);
      expect(card.line).toBe(`"Alpha": 10db couldn't regenerate files after merging main`);
      expect(card.body).toContain(
        `regenerating changed nothing in ${DB}/, so the batch's own changes there are gone from it`,
      );
    });

    it('installs the lockfile the merge brought before it runs the generators', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      withLockfile();
      const batch = await bothSidesChanged();
      h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\n');
      const cut = h.pnpm.calls().length;
      let installsBefore: number | null = null;
      const generator = generating({
        [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_mine"]\n',
        [`${DB}/0002_mine.sql`]: MINE,
      });
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: {
          regenerate: (input) => {
            installsBefore = h.pnpm.calls().length - cut;
            return generator.regenerate(input);
          },
        },
      }).beforeGate(batch.id, signal);
      expect(installsBefore).toBe(1);
      expect(update.kind).toBe('merged');
      expect(h.cards()).toEqual([]);
    });

    it("runs no generator when the merged lockfile's install failed, and says so on the card", async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      withLockfile();
      const batch = await bothSidesChanged();
      h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\n');
      h.pnpm.failWith(1, 'ERR_PNPM_FETCH_403');
      const run = { ran: 0 };
      const update = await createBaseUpdates({
        ...h.ctx,
        generators: generating({}, run),
      }).beforeGate(batch.id, signal);
      expect(run.ran).toBe(0);
      expect(update.kind).toBe('uncarried');
      expect(regenerateNotice(batch.id).body).toContain(
        "the install the merged lockfile needs failed, so 10db didn't run the generators",
      );
    });

    it("holds the migrations hazard back on a conflict in a generated directory, running no generator while the task's session works; then at the gate runs no generator while the worktree has uncommitted changes, and commits none of them", async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      const path = pathOf(batch);
      // A source the generator reads, edited and not committed.
      mkdirSync(join(path, 'packages/db/src'), { recursive: true });
      writeFileSync(join(path, 'packages/db/src/schema.ts'), 'export const b = 1;\n');
      const before = state(path);
      const run = { ran: 0 };
      const updates = createBaseUpdates({
        ...h.ctx,
        generators: generating({ [`${DB}/0002_mine.sql`]: MINE }, run),
      });
      const held = await updates.beforeGate(batch.id, signal, {
        forMigrations: { task: 'Alpha' },
      });
      expect(run.ran).toBe(0);
      expect(held).toMatchObject({
        kind: 'not_merged',
        held: { reason: 'conflict', paths: [`${DB}/meta/_journal.json`] },
      });
      expect(state(path)).toEqual(before);
      expect(h.cards()).toEqual([]);
      expect(h.only(getBatch(h.store.db, batch.id).notices).body).toContain(
        `- ${DB}/meta/_journal.json: it is generated, and 10db regenerates it only at the batch's gate, not while a task's session works in the worktree`,
      );

      const update = await updates.beforeGate(batch.id, signal);
      expect(run.ran).toBe(0);
      expect(update.kind).toBe('uncarried');
      expect(gitIn(path, 'show', '-s', '--format=%s', 'HEAD')).toBe(
        `Merge origin/main into ${batch.branch ?? ''}`,
      );
      expect(state(path).status).toBe('?? packages/db/src/schema.ts');
      const card = regenerateNotice(batch.id);
      expect(card.body).toContain(
        'the worktree has uncommitted changes the generators would read (packages/db/src/schema.ts)',
      );
    });

    it("raises a card when the branch's own migration was not made again by the generator", async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      const batch = await bothSidesChanged();
      await createBaseUpdates({
        ...h.ctx,
        generators: generating({
          [`${DB}/meta/_journal.json`]: '["0000","0001_theirs"]\n',
          [`${DB}/0002_other.sql`]: 'something else entirely;\n',
        }),
      }).beforeGate(batch.id, signal);
      const card = regenerateNotice(batch.id);
      expect(card.body).toContain(`${DB}/0001_mine.sql`);
      expect(card.body).toContain('regenerating did not make it again');
    });

    it('hides the regenerate notice once a gate finds the journal holds the branch’s migration', async () => {
      h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
      // Journals drizzle can read, so the gate can tell which migrations the branch's journal holds.
      const journalOf = (...tags: string[]): string =>
        `${JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: tags.map((tag, idx) => ({
            idx,
            version: '6',
            when: idx,
            tag,
            breakpoints: true,
          })),
        })}\n`;
      seedMain(true);
      h.commit(`${DB}/meta/_journal.json`, journalOf('0000_init'));
      h.git$('push', '-q', 'origin', 'main');
      const { batch } = await opened(h, { sessionStarted: true });
      await commitOnBatch(
        batch,
        'src/index.ts',
        "import a from './a';\nimport b from './b';\nexport {};\n",
      );
      await commitOnBatch(batch, `${DB}/meta/_journal.json`, journalOf('0000_init', '0001_mine'));
      await commitOnBatch(batch, `${DB}/0001_mine.sql`, MINE);
      h.teammatePush(
        'main',
        'src/index.ts',
        "import a from './a';\nimport c from './c';\nexport {};\n",
      );
      h.teammatePush('main', `${DB}/meta/_journal.json`, journalOf('0000_init', '0001_theirs'));
      h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
      const updates = createBaseUpdates({
        ...h.ctx,
        generators: generating({
          [`${DB}/meta/_journal.json`]: journalOf('0000_init', '0001_theirs'),
          [`${DB}/0002_other.sql`]: 'something else entirely;\n',
        }),
      });
      expect((await updates.beforeGate(batch.id, signal)).kind).toBe('uncarried');
      regenerateNotice(batch.id);
      expect(noticesKeyed(batch.id, 'migrations-uncarried')).toHaveLength(1);
      // The builder regenerates the migration on top of the base's and commits it.
      await commitOnBatch(batch, `${DB}/0002_mine.sql`, MINE);
      await commitOnBatch(
        batch,
        `${DB}/meta/_journal.json`,
        journalOf('0000_init', '0001_theirs', '0002_mine'),
        '-again',
      );

      await updates.beforeGate(batch.id, signal);

      expect(noticesKeyed(batch.id, 'base-regenerate')).toEqual([]);
      expect(noticesKeyed(batch.id, 'migrations-uncarried')).toEqual([]);
      expect(h.cards()).toEqual([]);
    });

    describe('leaving conflict markers for a lane session to resolve', () => {
      const inSession = { inSession: true } as const;

      /** Both sides changed the one line of README.md; the batch has its own commit first. */
      async function overlapping() {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        const { batch, ws } = await opened(h, { sessionStarted: true });
        const own = await commitOnBatch(batch, 'README.md', '# ours\n');
        const teammate = h.teammatePush('main', 'README.md', '# theirs\n');
        return { batch, ws, own, teammate, path: pathOf(batch) };
      }

      it('merges the base with its markers in the files, committed with the base as second parent, and runs no gate on the branch; then runs the gate on the merged branch once the session has committed the resolution, and clears the notice', async () => {
        const { batch, ws, own, teammate, path } = await overlapping();
        const updates = createBaseUpdates(h.ctx);
        const update = await updates.beforeGate(batch.id, signal, inSession);
        // The markers are this gate's own merge's, which no session has seen.
        expect(update).toMatchObject({ kind: 'conflicted', paths: ['README.md'], fresh: true });
        expect(gitIn(path, 'log', '-1', '--format=%P')).toBe(`${own} ${teammate}`);
        expect(readFileSync(join(path, 'README.md'), 'utf8')).toContain('<<<<<<< ');
        expect(state(path).status).toBe('');
        expect(getBatch(h.store.db, batch.id).baseSha).toBe(teammate);
        expect(getWorkstreamRow(h.store.db, ws.id).baseHead).toBe(teammate);
        expect(h.cards()).toEqual([]);
        expect(h.only(getBatch(h.store.db, batch.id).notices)).toMatchObject({
          key: 'base-conflict',
          tone: 'info',
          line: 'Resolving conflicts with main: README.md',
        });

        // The session commits the resolution.
        await commitOnBatch(batch, 'README.md', '# ours and theirs\n', '-resolved');
        const resolved = await updates.beforeGate(batch.id, signal, inSession);
        expect(resolved).toMatchObject({
          kind: 'merged',
          base: teammate,
          head: gitIn(path, 'rev-parse', 'HEAD'),
        });
        expect(resolved.kind === 'merged' && resolved.note).toMatch(
          /a session resolved .*README\.md/,
        );
        expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
        expect(h.cards()).toEqual([]);
        expect(await h.git.keptRefs(path, 'refs/10db/')).toEqual([]);
        // The branch holds the base now, and the next gate has nothing to bring in.
        expect((await updates.beforeGate(batch.id, signal, inSession)).kind).toBe('up_to_date');
      });

      it('keeps asking for the resolution, without merging again, for the gates that find the markers still there', async () => {
        const { batch, path } = await overlapping();
        const updates = createBaseUpdates(h.ctx);
        await updates.beforeGate(batch.id, signal, inSession);
        const head = gitIn(path, 'rev-parse', 'HEAD');
        h.teammatePush('main', 'src/more.txt');
        const again = await updates.beforeGate(batch.id, signal, inSession);
        expect(again).toMatchObject({ kind: 'conflicted', paths: ['README.md'] });
        // Found, not made by this gate: a session was already sent these.
        expect(again).not.toHaveProperty('fresh');
        // A caller that does not ask for a session finds them too and does not merge.
        expect(await updates.beforeGate(batch.id, signal)).toMatchObject({
          kind: 'conflicted',
          paths: ['README.md'],
        });
        expect(gitIn(path, 'rev-parse', 'HEAD')).toBe(head);
        expect(h.cards()).toEqual([]);
      });

      it('brings a newer base into the branch of a run that waited on a prerequisite, over an earlier merge whose markers are still there or already resolved', async () => {
        const { batch, path } = await overlapping();
        const updates = createBaseUpdates(h.ctx);
        const waited = { afterPrerequisite: true, inSession: true } as const;
        await updates.beforeGate(batch.id, signal, inSession);

        // The markers still stand when the prerequisite lands: the session that resolves them starts
        // with its work.
        const first = h.teammatePush('main', 'src/first.txt');
        const unresolved = await updates.atLaunch(batch.id, signal, waited);
        expect(unresolved).toMatchObject({ kind: 'conflicted', base: first, paths: ['README.md'] });
        expect(gitIn(path, 'log', '-1', '--format=%P')).toContain(first);
        expect(readFileSync(join(path, 'src/first.txt'), 'utf8')).toBe('src/first.txt\n');
        expect(readFileSync(join(path, 'README.md'), 'utf8')).toContain('<<<<<<< ');

        // The session resolves them and waits again; the next prerequisite lands.
        await commitOnBatch(batch, 'README.md', '# ours and theirs\n', '-resolved');
        const second = h.teammatePush('main', 'src/second.txt');
        const update = await updates.atLaunch(batch.id, signal, waited);
        expect(update).toMatchObject({
          kind: 'merged',
          base: second,
          head: gitIn(path, 'rev-parse', 'HEAD'),
        });
        expect(readFileSync(join(path, 'src/second.txt'), 'utf8')).toBe('src/second.txt\n');
        expect(getBatch(h.store.db, batch.id).baseSha).toBe(second);
        expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
        expect(await h.git.keptRefs(path, 'refs/10db/')).toEqual([]);
        expect(h.cards()).toEqual([]);
      });

      it('still shows a conflict a session cannot see in markers, as in a lockfile, to the builder as a notice and merges nothing; a gate without a session leaves it to the builder too, with the one notice that says so', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        h.commit('pnpm-lock.yaml', 'a\nz\n');
        h.git$('push', '-q', 'origin', 'main');
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, 'pnpm-lock.yaml', 'a\nb\nz\n');
        h.teammatePush('main', 'pnpm-lock.yaml', 'a\nc\nz\n');
        const before = state(pathOf(batch));
        const asked = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal, inSession);
        expect(asked).toMatchObject({
          kind: 'not_merged',
          held: {
            unmarkable: [
              {
                path: 'pnpm-lock.yaml',
                reason: "pnpm's lockfile is made by pnpm, not merged by line",
              },
            ],
          },
        });
        expect(state(pathOf(batch))).toEqual(before);
        expect(h.only(getBatch(h.store.db, batch.id).notices).line).toBe(
          'Conflicts with main: pnpm-lock.yaml',
        );

        const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
        expect(update.kind).toBe('not_merged');
        expect(state(pathOf(batch))).toEqual(before);
        expect(h.cards()).toEqual([]);
        expect(h.only(getBatch(h.store.db, batch.id).notices).body).toContain(
          "- pnpm-lock.yaml: pnpm's lockfile is made by pnpm, not merged by line",
        );
      });

      it('regenerates the generated files only once the session has resolved the sources they come from', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        seedMain(true);
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, 'src/index.ts', "import a from './mine';\nexport {};\n");
        await commitOnBatch(batch, `${DB}/meta/_journal.json`, '["0000","0001_mine"]\n');
        await commitOnBatch(batch, `${DB}/0001_mine.sql`, MINE);
        h.teammatePush('main', 'src/index.ts', "import a from './theirs';\nexport {};\n");
        h.teammatePush('main', `${DB}/meta/_journal.json`, '["0000","0001_theirs"]\n');
        h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
        const run = { ran: 0 };
        const regenerated = {
          [`${DB}/meta/_journal.json`]: '["0000","0001_theirs","0002_mine"]\n',
          [`${DB}/0002_mine.sql`]: MINE,
        };
        const updates = createBaseUpdates({ ...h.ctx, generators: generating(regenerated, run) });
        const first = await updates.beforeGate(batch.id, signal, inSession);
        expect(first).toMatchObject({ kind: 'conflicted', paths: ['src/index.ts'] });
        // The generators would read the markers.
        expect(run.ran).toBe(0);
        await commitOnBatch(
          batch,
          'src/index.ts',
          "import a from './theirs';\nexport {};\n",
          '-resolved',
        );
        const update = await updates.beforeGate(batch.id, signal, inSession);
        const path = pathOf(batch);
        expect(run.ran).toBe(1);
        expect(update).toMatchObject({ kind: 'merged', head: gitIn(path, 'rev-parse', 'HEAD') });
        expect(gitIn(path, 'log', '-1', '--format=%s')).toBe(
          `Regenerate ${DB}/ after merging origin/main`,
        );
        expect(readFileSync(join(path, DB, 'meta/_journal.json'), 'utf8')).toBe(
          regenerated[`${DB}/meta/_journal.json`],
        );
        expect(existsSync(join(path, DB, '0001_mine.sql'))).toBe(false);
        expect(h.cards()).toEqual([]);
      });

      it("runs the project's regenerate command for the paths it declared only once the session has resolved the sources, and commits only what changed in them", async () => {
        h = createDeliveryHarness(
          {
            workspaceMode: 'worktree',
            generatedPaths: ['api/schema.json', 'src/gen/'],
            regenerateCommand: 'make generate',
          },
          { trigger: false },
        );
        h.commit('api/schema.json', '{"v":0}\n');
        h.commit('src/gen/a.ts', 'export const a = 0;\n');
        h.commit('src/index.ts', "import a from './a';\nexport {};\n");
        h.git$('push', '-q', 'origin', 'main');
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, 'api/schema.json', '{"v":"mine"}\n');
        await commitOnBatch(batch, 'src/index.ts', "import a from './mine';\nexport {};\n");
        h.teammatePush('main', 'api/schema.json', '{"v":"theirs"}\n');
        h.teammatePush('main', 'src/index.ts', "import a from './theirs';\nexport {};\n");
        const seen: (readonly string[])[] = [];
        const generators: DeliveryContext['generators'] = {
          regenerate: ({ path, dirs }) => {
            seen.push(dirs);
            writeFileSync(join(path, 'api/schema.json'), '{"v":"merged"}\n');
            // Written outside the declared paths: left for the builder, never committed.
            writeFileSync(join(path, 'scratch.txt'), 'scratch\n');
            return Promise.resolve({ kind: 'done', logPath: join(path, 'generate.log') });
          },
        };
        const updates = createBaseUpdates({ ...h.ctx, generators });
        const path = pathOf(batch);

        const first = await updates.beforeGate(batch.id, signal, inSession);
        // The base's schema is taken whole; only the source is left for the session.
        expect(first).toMatchObject({ kind: 'conflicted', paths: ['src/index.ts'] });
        expect(readFileSync(join(path, 'api/schema.json'), 'utf8')).toBe('{"v":"theirs"}\n');
        expect(seen).toEqual([]);

        await commitOnBatch(
          batch,
          'src/index.ts',
          "import a from './theirs';\nexport {};\n",
          '-resolved',
        );
        const update = await updates.beforeGate(batch.id, signal, inSession);
        expect(update).toMatchObject({ kind: 'merged', head: gitIn(path, 'rev-parse', 'HEAD') });
        expect(seen).toEqual([['api/schema.json']]);
        expect(gitIn(path, 'log', '-1', '--format=%s')).toBe(
          'Regenerate api/schema.json after merging origin/main',
        );
        expect(gitIn(path, 'show', '--name-only', '--format=', 'HEAD')).toBe('api/schema.json');
        expect(readFileSync(join(path, 'api/schema.json'), 'utf8')).toBe('{"v":"merged"}\n');
        expect(state(path).status).toBe('?? scratch.txt');
        expect(h.cards()).toEqual([]);
        expect(noticesKeyed(batch.id, 'base-regenerate')).toEqual([]);
      });

      it('raises one card naming the generated directories when the merge note cannot be kept, since nothing else would regenerate them', async () => {
        h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
        seedMain(true);
        const { batch } = await opened(h, { sessionStarted: true });
        await commitOnBatch(batch, 'src/index.ts', "import a from './mine';\nexport {};\n");
        await commitOnBatch(batch, `${DB}/meta/_journal.json`, '["0000","0001_mine"]\n');
        await commitOnBatch(batch, `${DB}/0001_mine.sql`, MINE);
        h.teammatePush('main', 'src/index.ts', "import a from './theirs';\nexport {};\n");
        h.teammatePush('main', `${DB}/meta/_journal.json`, '["0000","0001_theirs"]\n');
        h.teammatePush('main', `${DB}/0001_theirs.sql`, 'alter table a add c;\n');
        const git = {
          ...h.git,
          keepNote: () => Promise.reject(new Error('update-ref failed')),
        } as typeof h.git;
        const update = await createBaseUpdates({ ...h.ctx, git }).beforeGate(
          batch.id,
          signal,
          inSession,
        );
        expect(update).toMatchObject({ kind: 'conflicted', paths: ['src/index.ts'] });
        expect(update.kind === 'conflicted' && update.note).toContain('update-ref failed');
        const card = regenerateNotice(batch.id);
        expect(card.line).toContain("couldn't regenerate");
        expect(card.body).toContain(`${DB}/`);
        expect(card.body).toContain('update-ref failed');
        // The branch's own migration is gone from the directory the merge took from the base.
        expect(card.body).toContain(`${DB}/0001_mine.sql`);
      });
    });
  });

  it("shows files git doesn't track in the way on the batch, tells the fix session to leave them, and clears it once the base merges", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    h.commit('.gitignore', 'build/\n');
    h.git$('push', '-q', 'origin', 'main');
    const { batch } = await opened(h, { sessionStarted: true });
    const path = pathOf(batch);
    await commitOnBatch(batch, 'src/api/alpha.txt');
    // The worktree holds an ignored build directory; main starts tracking a file of that name.
    mkdirSync(join(path, 'build'));
    writeFileSync(join(path, 'build', 'out.js'), 'built\n');
    h.teammatePush('main', 'build', 'a file now\n');
    const updates = createBaseUpdates(h.ctx);
    const blocked = await updates.beforeGate(batch.id, signal);
    expect(blocked).toEqual({
      kind: 'not_merged',
      note: "10db didn't merge origin/main because files in the worktree that git doesn't track are in the way (build/). Don't remove or move them: they may be the builder's, and the batch's tasks show them. This gate ran without origin/main's newer commits.",
    });
    expect(h.cards()).toEqual([]);
    const notice = h.only(getBatch(h.store.db, batch.id).notices);
    expect(notice).toMatchObject({
      key: 'base-kept',
      tone: 'warning',
      line: "Can't take main: files git doesn't track are in the way (build/)",
    });
    expect(notice.body).toContain('- build/');
    expect(notice.body).toContain(path);
    // A second gate meets the same files: still one notice, no card.
    await updates.beforeGate(batch.id, signal);
    expect(getBatch(h.store.db, batch.id).notices).toEqual([notice]);
    expect(h.cards()).toEqual([]);
    // The builder moves the directory away; the next gate merges and the notice goes.
    rmSync(join(path, 'build'), { recursive: true });
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('merged');
    expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
  });

  it("runs one gate of a batch at a time, and the gates of other batches beside it, and stops a gate waiting for its batch's turn as soon as its signal aborts, keeping the turn order", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const updates = createBaseUpdates(h.ctx);
    const [one, other] = [mintId('Batch'), mintId('Batch')];
    const order: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = updates.gate(one, signal, async () => {
      order.push('first starts');
      await held;
      order.push('first ends');
    });
    const second = updates.gate(one, signal, () => {
      order.push('second starts');
      return Promise.resolve();
    });
    await updates.gate(other, signal, () => {
      order.push('other batch starts');
      return Promise.resolve();
    });
    expect(order).toEqual(['first starts', 'other batch starts']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first starts', 'other batch starts', 'first ends', 'second starts']);
    // A gate that fails frees the batch for the next.
    await expect(
      updates.gate(one, signal, () => Promise.reject(new Error('gate broke'))),
    ).rejects.toThrow('gate broke');
    expect(await updates.gate(one, signal, () => Promise.resolve('next'))).toBe('next');

    // A gate waiting for its batch's turn stops as soon as its signal aborts, and the turn order holds.
    const another = mintId('Batch');
    const turns: string[] = [];
    let releaseRunning: () => void = () => undefined;
    const heldRunning = new Promise<void>((resolve) => {
      releaseRunning = resolve;
    });
    const running = updates.gate(another, signal, async () => {
      await heldRunning;
      turns.push('running ends');
    });
    const stop = new AbortController();
    const waiting = updates.gate(another, stop.signal, () => {
      turns.push('cancelled one started');
      return Promise.resolve();
    });
    const later = updates.gate(another, signal, () => {
      turns.push('later starts');
      return Promise.resolve();
    });
    stop.abort();
    // Answered while the gate ahead still runs.
    expect(await waiting).toBeNull();
    expect(turns).toEqual([]);
    releaseRunning();
    await Promise.all([running, later]);
    expect(turns).toEqual(['running ends', 'later starts']);
    // Already aborted: nothing runs.
    expect(await updates.gate(another, stop.signal, () => Promise.resolve('ran'))).toBeNull();
  });

  it('says the branch was merged but its base not moved when recording the base fails, and still installs', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    withLockfile();
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'src/api/alpha.txt');
    h.teammatePush('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\npackages: {}\n');
    const git = { ...h.git, isAncestor: () => Promise.reject(new Error('history unreadable')) };
    const update = await createBaseUpdates({ ...h.ctx, git }).beforeGate(batch.id, signal);
    expect(update.kind).toBe('merged');
    expect(update.kind === 'merged' && update.note).toMatch(
      /^10db merged origin\/main into this branch but couldn't move the batch's base to it \(history unreadable\)/,
    );
    expect(h.pnpm.calls()).toHaveLength(2);
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(batch.baseSha);
  });

  it('closes the conflict card an earlier build raised when a gate shows the conflict as a notice, clears the notice once the branch holds the base, and closes the cards an earlier build raised then', async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    raise(h.inbox, h.project.id, {
      tier: 'ask',
      urgency: 'high',
      closesWhen: { by: 'answer' },
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      title: `Batch "${batch.title}" conflicts with main`,
      body: 'x',
      foldKey: baseConflictKey(batch.id),
    });
    await commitOnBatch(batch, 'README.md', '# ours\n');
    h.teammatePush('main', 'README.md', '# theirs\n');
    const updates = createBaseUpdates(h.ctx);
    await updates.beforeGate(batch.id, signal);
    expect(getBatch(h.store.db, batch.id).notices).toHaveLength(1);
    expect(h.cards()).toEqual([]);
    // The builder merges by hand in the worktree, keeping the batch's side of the conflict.
    gitIn(
      pathOf(batch),
      '-c',
      'core.hooksPath=/dev/null',
      'merge',
      '-q',
      '-X',
      'ours',
      '-m',
      'Merge main',
      'origin/main',
    );
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('up_to_date');
    expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
    expect(h.cards()).toEqual([]);

    // The conflict and in-the-way cards an earlier build raised close once a gate finds the branch
    // holds the base.
    for (const foldKey of [baseConflictKey(batch.id), baseKeptKey(batch.id)])
      raise(h.inbox, h.project.id, {
        tier: 'ask',
        urgency: 'high',
        closesWhen: { by: 'answer' },
        decision: decidedByBuilder(BuilderOwns.OutOfMoves),
        title: `Batch "${batch.title}" conflicts with main`,
        body: 'x',
        foldKey,
      });
    expect(h.cards()).toHaveLength(2);
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('up_to_date');
    expect(h.cards()).toEqual([]);
  });
});

describe("bringing a queued batch's copy up to its base when a lane launches", () => {
  it("starts a lane on a copy with no work of its own at the base as it is now, merges the base into a copy that holds the task's own commits and keeps them, and changes nothing when origin has nothing newer", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch, ws } = await opened(h, { sessionStarted: true });
    // The task was started at the old main; main moves while its lane waits in the queue.
    const teammate = h.teammatePush('main', 'src/ui/teammate.txt');
    const path = pathOf(batch);
    expect(gitIn(path, 'rev-parse', 'HEAD')).toBe(batch.baseSha);
    const update = await createBaseUpdates(h.ctx).atLaunch(batch.id, signal);
    expect(update).toMatchObject({ kind: 'merged', base: teammate });
    expect(gitIn(path, 'rev-parse', 'HEAD')).toBe(teammate);
    expect(readFileSync(join(path, 'src/ui/teammate.txt'), 'utf8')).toBe('src/ui/teammate.txt\n');
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(teammate);
    expect(getWorkstreamRow(h.store.db, ws.id).baseHead).toBe(teammate);
    expect(h.cards()).toEqual([]);

    // A copy that holds the task's own commits takes the base by a merge that keeps them.
    const own = await commitOnBatch(batch, 'src/api/alpha.txt');
    const later = h.teammatePush('main', 'src/ui/later.txt');
    expect(await createBaseUpdates(h.ctx).atLaunch(batch.id, signal)).toMatchObject({
      kind: 'merged',
      base: later,
    });
    expect(gitIn(path, 'log', '-1', '--format=%P')).toBe(`${own} ${later}`);

    // With nothing newer on origin, nothing changes.
    const before = state(path);
    expect(await createBaseUpdates(h.ctx).atLaunch(batch.id, signal)).toEqual({
      kind: 'up_to_date',
      note: null,
    });
    expect(state(path)).toEqual(before);
  });

  it("starts the lane on the copy as it is when the fetch fails, with a notice on the batch that the next fetch clears, and without the base when a sibling's uncommitted changes are in the way, with a notice naming the paths that the next merge clears", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    const path = pathOf(batch);
    const fresh = state(path);
    renameSync(h.origin, `${h.origin}-unreachable`);
    try {
      const unfetched = await createBaseUpdates(h.ctx).atLaunch(batch.id, signal);
      expect(unfetched.kind).toBe('not_merged');
    } finally {
      renameSync(`${h.origin}-unreachable`, h.origin);
    }
    expect(state(path)).toEqual(fresh);
    expect(h.only(getBatch(h.store.db, batch.id).notices)).toMatchObject({
      key: 'base-fetch',
      tone: 'warning',
      line: "Couldn't fetch main: this task started on the copy as it is",
    });
    expect(h.cards()).toEqual([]);
    await createBaseUpdates(h.ctx).atLaunch(batch.id, signal);
    expect(getBatch(h.store.db, batch.id).notices).toEqual([]);

    // A sibling's uncommitted changes in the way: the lane starts without the base, with a notice
    // naming the paths that the next merge clears.
    h.teammatePush('main', 'README.md', '# theirs\n');
    const original = readFileSync(join(path, 'README.md'), 'utf8');
    // Another task of the batch is mid-session, with an edit in a file the base changes.
    writeFileSync(join(path, 'README.md'), '# a sibling is still writing\n');
    const before = state(path);
    const update = await createBaseUpdates(h.ctx).atLaunch(batch.id, signal);
    expect(update.kind).toBe('not_merged');
    expect(state(path)).toEqual(before);
    const notice = h.only(getBatch(h.store.db, batch.id).notices);
    expect(notice).toMatchObject({
      key: 'base-uncommitted',
      tone: 'warning',
      line: 'Uncommitted changes in README.md: this task started without main’s newer commits',
    });
    expect(notice.body).toContain('README.md');
    expect(notice.body).toContain('without the newer commits');
    expect(h.cards()).toEqual([]);
    // The sibling commits; the next launch takes the base and the notice goes.
    writeFileSync(join(path, 'README.md'), original);
    await createBaseUpdates(h.ctx).atLaunch(batch.id, signal);
    expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
  });

  it("leaves a fix batch's branch, which is the pull request's, as it is", async () => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    // The harness holds this one batch, so the update needs no filter.
    h.store.db.update(schema.batches).set({ ciFixOf: batch.id, ciFixHead: batch.baseSha }).run();
    h.teammatePush('main', 'src/ui/teammate.txt');
    const before = state(pathOf(batch));
    expect((await createBaseUpdates(h.ctx).atLaunch(batch.id, signal)).kind).toBe('up_to_date');
    expect(state(pathOf(batch))).toEqual(before);
  });
});

describe('a migration numbered the same as one the base added since the batch was cut', () => {
  // A migration directory 10db doesn't regenerate itself, so the conflict stays the builder's. One in
  // a generated directory is settled by regenerating it (the settled-conflicts tests above).
  const DRIZZLE = 'apps/api/drizzle';
  const JOURNAL = `${DRIZZLE}/meta/_journal.json`;

  /** A drizzle journal holding `tags`, numbered in order as drizzle-kit writes it. */
  function journal(...tags: string[]): string {
    const entries = tags.map((tag, idx) => ({
      idx,
      version: '6',
      when: idx,
      tag,
      breakpoints: true,
    }));
    return `${JSON.stringify({ version: '7', dialect: 'sqlite', entries }, null, 2)}\n`;
  }

  /** The batch generated 0001 on its old base; main gained its own 0001 meanwhile. */
  async function collided(): Promise<BatchDto> {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    h.commit(JOURNAL, journal('0000_init'));
    h.git$('push', '-q', 'origin', 'main');
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, `${DRIZZLE}/0001_branch_change.sql`, 'ALTER TABLE a ADD b text;\n');
    await commitOnBatch(batch, JOURNAL, journal('0000_init', '0001_branch_change'));
    h.teammatePush('main', `${DRIZZLE}/0001_track_prs.sql`, 'ALTER TABLE c ADD d text;\n');
    h.teammatePush('main', JOURNAL, journal('0000_init', '0001_track_prs'));
    return batch;
  }

  it("shows on the batch, before the gate, that the branch's migration must be regenerated on top of the base, and clears the notice once the branch holds the base with its migration numbered after it", async () => {
    const batch = await collided();
    const path = pathOf(batch);
    const updates = createBaseUpdates(h.ctx);
    const update = await updates.beforeGate(batch.id, signal);
    expect(update.kind).toBe('not_merged');
    expect(update.kind === 'not_merged' && update.note).toMatch(
      /^origin\/main conflicts with this branch in apps\/api\/drizzle\/meta\/_journal\.json/,
    );
    await updates.beforeGate(batch.id, signal);
    expect(h.cards()).toEqual([]);
    const notice = h.only(getBatch(h.store.db, batch.id).notices);
    expect(notice.line).toBe('Must regenerate migration 0001_branch_change on top of main');
    expect(notice.body).toContain(
      "Migration 0001_branch_change takes number 0001, which main's 0001_track_prs already has.",
    );
    expect(notice.body).toContain(
      `git -C '${path}' -c core.hooksPath=/dev/null merge 'origin/main'`,
    );
    expect(notice.body).toContain(
      `git -C '${path}' restore --source='origin/main' --staged --worktree -- '${DRIZZLE}'`,
    );
    expect(notice.body).toContain('drizzle-kit generate');
    expect(notice.body).toContain(`- ${JOURNAL}`);

    // The builder follows the card: merge, take main's migrations whole, regenerate, commit.
    expect(() =>
      gitIn(path, '-c', 'core.hooksPath=/dev/null', 'merge', '-q', 'origin/main'),
    ).toThrow();
    gitIn(path, 'restore', '--source=origin/main', '--staged', '--worktree', '--', DRIZZLE);
    expect(existsSync(join(path, DRIZZLE, '0001_branch_change.sql'))).toBe(false);
    // What drizzle-kit generate writes on top of main's migrations.
    writeFileSync(join(path, DRIZZLE, '0002_branch_change.sql'), 'ALTER TABLE a ADD b text;\n');
    writeFileSync(
      join(path, JOURNAL),
      journal('0000_init', '0001_track_prs', '0002_branch_change'),
    );
    gitIn(path, 'add', DRIZZLE);
    gitIn(path, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--no-edit');
    expect((await updates.beforeGate(batch.id, signal)).kind).toBe('up_to_date');
    expect(getBatch(h.store.db, batch.id).notices).toEqual([]);
  });
});

describe("a batch in the builder's own checkout (shared mode)", () => {
  it('says nothing when the branch holds the base, never merges into the checkout, and says how far behind the base the branch is', async () => {
    h = createDeliveryHarness({}, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    await commitOnBatch(batch, 'src/api/alpha.txt');
    expect(await createBaseUpdates(h.ctx).beforeGate(batch.id, signal)).toEqual({
      kind: 'up_to_date',
      note: null,
    });
    h.teammatePush('main', 'src/ui/one.txt');
    h.teammatePush('main', 'src/ui/two.txt');
    const before = state(h.repo);
    const update = await createBaseUpdates(h.ctx).beforeGate(batch.id, signal);
    expect(update).toEqual({
      kind: 'not_merged',
      note: `origin/main has 2 commits this branch doesn't. A gate doesn't merge into the builder's own checkout, so this one ran without them: a failure they fix shows here until origin/main is merged into ${batch.branch ?? ''}.`,
    });
    expect(state(h.repo)).toEqual(before);
    expect(existsSync(join(h.repo, 'src/ui/one.txt'))).toBe(false);
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(batch.baseSha);
  });

  it("brings the base into the branch of a run that waited on a prerequisite, keeping uncommitted edits it doesn't touch, and leaves everything as it was when an edit is in the way", async () => {
    h = createDeliveryHarness({}, { trigger: false });
    const { batch } = await opened(h, { sessionStarted: true });
    const prerequisite = h.teammatePush('main', 'src/ui/prerequisite.txt');
    writeFileSync(join(h.repo, 'README.md'), '# half written\n');
    const updates = createBaseUpdates(h.ctx);
    expect(await updates.holdsBase(batch.id, signal)).toBe(false);
    expect(await updates.atLaunch(batch.id, signal, { afterPrerequisite: true })).toMatchObject({
      kind: 'merged',
      base: prerequisite,
    });
    expect(await updates.holdsBase(batch.id, signal)).toBe(true);
    expect(gitIn(h.repo, 'rev-parse', 'HEAD')).toBe(prerequisite);
    expect(existsSync(join(h.repo, 'src/ui/prerequisite.txt'))).toBe(true);
    expect(readFileSync(join(h.repo, 'README.md'), 'utf8')).toBe('# half written\n');
    expect(getBatch(h.store.db, batch.id).baseSha).toBe(prerequisite);

    h.teammatePush('main', 'README.md', '# theirs\n');
    const before = state(h.repo);
    expect(await updates.atLaunch(batch.id, signal, { afterPrerequisite: true })).toMatchObject({
      kind: 'not_merged',
      held: { reason: 'uncommitted', paths: ['README.md'] },
    });
    expect(state(h.repo)).toEqual(before);
    expect(readFileSync(join(h.repo, 'README.md'), 'utf8')).toBe('# half written\n');
    // The folder is handed back: nothing else is held out of it.
    expect(h.ctx.folderHold.reserveGit(batch.projectId, 'a test').reserved).toBe(true);
  });
});
