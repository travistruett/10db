import { readAppPreviewHealth } from '../app-preview-health';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  EventType,
  EvidenceKind,
  mintId,
  PassGateState,
  PassNoticeKind,
  PictureFormat,
  PictureVerdict,
  PicturesNeed,
  WorkstreamStep,
  type PageAnswer,
  type PassId,
  type ScreenKind,
  type ProjectInput,
  type TaskDto,
} from '@10db/contracts';
import { AbandonStep, AppUrl } from '@10db/contracts';
import {
  abandonPassAndBatch,
  getAppSetting,
  getPictureVerdict,
  setAbandonStep,
  getBatch,
  getBatchRow,
  patchProject,
  recordPullRequestStatus,
  patchBatch,
  getPass,
  getPassChecks,
  getPassProgress,
  getPassPullRequest,
  getTask,
  insertEvidence,
  insertSession,
  insertTaskPageReports,
  insertTaskScreen,
  listTaskPageReports,
  replacePictureComposites,
  savePictureVerdict,
  setTaskPageStory,
  insertWorkstream,
  patchWorkstream,
  setTaskExternal,
  setTaskStatus,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { noisePng, pngImage } from '../../test/png';
import { FakeCamera } from '../../test/fake-camera';
import { fakeSlack } from '../../test/fake-slack';
import { createSignInReporter, startPictures, writePicture, type Pictures } from '../pictures';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import type { Git } from '../git';
import { PrState } from '../github';
import { createGateRunner } from '../verify';
import { createSlackClient } from '../slack';
import { ManualClock } from '../clock';
import { pageScreensOf, picturePlan, postedImages } from './pr-pictures';
import { SANDBOXED, waitFor } from '../../test/fixtures';
import { alive, orphanGateGroup } from '../../test/orphan-gate';
import { recoverBatches, type PutBackKeptWork } from './index';
import { createPassChecks } from './pass-checks';
import { createPassPullRequests, type PassPullRequests } from './pass-pr';
import {
  createSlackPicturePost,
  type SlackPicturePost,
  type SlackPicturePostDeps,
} from './slack-picture-post';
import type { PassReviewDeps } from './pass-review';
import { scratchBranchName } from './scratch-gate';
import { setReviewLeft } from './review-left';
import { worktreeLockReason } from './worktree-cut';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';
import { copyFolderOf, openPassInCopy as openPass } from '../../test/open-pass-in-copy';

// Workbench spec §5.5, §8.3, W6, W8: Open Pull Request pushes the pass's branch and opens a draft on
// any delivery; the gate then reads the pushed commit in a scratch worktree, never the folder.

const PAGES: Partial<ProjectInput> = {
  areas: [
    { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
    { name: 'people', globs: ['src/people/**'], role: 'page', route: '/people' },
  ],
};

/** Passes only where the people page is as committed: never in the folder, where it is open. */
const GATE = 'test "$(cat src/people/page.tsx)" = people';

const nothingKept: PutBackKeptWork = () => Promise.resolve({ applied: [], left: [] });

let h: DeliveryHarness;
let prs: PassPullRequests;
let poster: SlackPicturePost | null;
/** A second `createPassPullRequests` over the same deps, as a restarted daemon makes. */
let restarted: () => PassPullRequests;
afterEach(async () => {
  await prs.stop();
  h.close();
});

function setup(
  project: Partial<ProjectInput> = {},
  opts: {
    holdShips?: () => boolean;
    review?: PassReviewDeps;
    wrapGit?: (git: Git) => Git;
    slack?: Pick<SlackPicturePostDeps, 'channelOf' | 'clientFor'> &
      Partial<Pick<SlackPicturePostDeps, 'skipped'>>;
  } = {},
) {
  h = createDeliveryHarness(
    { ...PAGES, gateCommand: GATE, ...project },
    opts.wrapGit ? { wrapGit: opts.wrapGit } : {},
  );
  poster = opts.slack
    ? createSlackPicturePost({
        state: h.ctx.state,
        inbox: h.ctx.inbox,
        logger: silentLogger,
        skipped: () => null,
        ...opts.slack,
      })
    : null;
  const deps = {
    ...h.ctx,
    gate: createGateRunner({ sandbox: null, logger: silentLogger }),
    dataDir: h.dataDir,
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    identifyProcess: (pid: number) => systemProcesses.identify(pid),
    review: opts.review ?? null,
    ...(poster ? { slack: poster } : {}),
    ...(opts.holdShips ? { holdShips: opts.holdShips } : {}),
  };
  prs = createPassPullRequests(deps);
  restarted = () => createPassPullRequests(deps);
  h.commit('src/settings/page.tsx', 'settings\n');
  h.commit('src/people/page.tsx', 'people\n');
  h.git$('push', '-q', 'origin', 'main');
}

/** The folder of the open pass's copy, where its pages are worked and signed off. */
let copy = '';

function write(path: string, content: string): void {
  const file = join(copy, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

async function openedPass(): Promise<{ passId: PassId; settings: TaskDto; people: TaskDto }> {
  const settings = h.addTask('Settings page', { areas: ['settings'] });
  const people = h.addTask('People page', { areas: ['people'] });
  const opened = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Polish pages', taskIds: [settings.id, people.id] },
    { leaseMs: 60_000, putBack: nothingKept },
  );
  copy = copyFolderOf(h.ctx, opened);
  return { passId: opened.pass.id, settings, people };
}

/** Signs a page off as its sign-off will: one commit on the pass's branch, its run done. */
function signOff(task: TaskDto, path: string, content: string): string {
  write(path, content);
  h.gitAt(copy, 'add', path);
  h.gitAt(copy, 'commit', '-q', '-m', `Add ${path}`);
  const sha = h.gitAt(copy, 'rev-parse', 'HEAD');
  const run = getTask(h.store.db, task.id).workstreamId;
  if (run === null) throw new Error('the task has no run');
  h.settle(run, 'DONE');
  return sha;
}

/** A picture of the page's route, its file written as the pictures service writes one. */
function picture(task: TaskDto, kind: ScreenKind, route: string, content: string | Buffer): void {
  const storedPath = join(h.dataDir, `${task.id}-${kind}-${route.replace(/\W/g, '')}.png`);
  writeFileSync(storedPath, content);
  h.state.write((w) =>
    insertTaskScreen(w, {
      taskId: task.id,
      turnId: null,
      kind,
      route,
      viewport: { width: 1440, height: 900 },
      theme: 'default',
      sha256: createHash('sha256').update(content).digest('hex'),
      size: content.length,
      width: 1440,
      height: 900,
      storedPath,
      keptSha: null,
    }),
  );
}

const gateState = (passId: PassId) => getPassChecks(h.store.db, passId).gate.state;
const batchOf = (passId: PassId) => getPass(h.store.db, passId).batchId;

describe('Open Pull Request', () => {
  it('is not offered before a page is signed off, nor with no origin', async () => {
    setup();
    const { passId, settings, people } = await openedPass();

    expect(await prs.preview(passId)).toMatchObject({
      offered: false,
      reason: expect.stringContaining('Commit a page first') as unknown,
      base: 'main',
      existing: null,
      gate: 'scratch',
    });
    await expect(prs.open(passId, { ready: false })).rejects.toMatchObject({
      name: 'ConflictError',
    });

    // A page signed off with no change of its own lands no commit: the reason says so, not that
    // nothing is signed off.
    const run = getTask(h.store.db, people.id).workstreamId;
    if (run === null) throw new Error('the task has no run');
    h.settle(run, 'DONE');
    expect(await prs.preview(passId)).toMatchObject({
      offered: false,
      reason: 'The committed pages changed no file, so there is nothing to put in a pull request',
    });

    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    h.git$('remote', 'remove', 'origin');
    expect(await prs.preview(passId)).toMatchObject({
      offered: false,
      reason: expect.stringContaining('no GitHub remote') as unknown,
    });
    expect(h.gh.calls.filter((c) => c.method === 'prCreate')).toEqual([]);
  });

  it('pushes a committed page to the pull request once there is one, and opens none by itself', async () => {
    setup({ gateCommand: null });
    const { passId, settings, people } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    await prs.pushCommitted(passId);
    await h.jobs.idle();
    expect(h.gh.prCreates()).toEqual([]);
    const branch = getBatch(h.store.db, batchOf(passId)).branch ?? '';
    expect(h.origin$('for-each-ref', `refs/heads/${branch}`)).toBe('');

    await prs.open(passId, { ready: false });
    await h.jobs.idle();
    const tip = signOff(people, 'src/people/page.tsx', 'people, committed\n');
    await prs.pushCommitted(passId);
    await h.jobs.idle();

    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(tip);
    expect(h.gh.prCreates()).toHaveLength(1);
  });

  it("is not offered once the pass's pull request has merged", async () => {
    setup({ gateCommand: null });
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    await prs.open(passId, { ready: false });
    await h.jobs.idle();
    h.state.write((w) =>
      recordPullRequestStatus(w, batchOf(passId), {
        state: 'merged',
        checks: 'none',
        failingChecks: [],
        checkedAt: w.now,
        unknownReason: null,
      }),
    );

    expect(await prs.preview(passId)).toMatchObject({
      offered: false,
      reason: expect.stringContaining('merged') as unknown,
    });
  });

  it('pushes the branch and opens a draft, gates the pushed commit in a scratch worktree, never the open page on disk, writes no running gate after a restart, and pushes to the pull request it already has', async () => {
    setup();
    const { passId, settings, people } = await openedPass();
    const tip = signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    // The people page is still open: its file on disk is not what the branch holds.
    write('src/people/page.tsx', 'half done\n');

    const preview = await prs.preview(passId);
    expect(preview).toMatchObject({ offered: true, reason: null, base: 'main', aheadOfBase: 0 });
    const answer = await prs.open(passId, { ready: false });
    expect(answer).toEqual({ url: null, base: 'main', gate: 'scratch', review: 'none' });
    await h.jobs.idle();

    const branch = getBatch(h.store.db, batchOf(passId)).branch ?? '';
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(tip);
    expect(h.gh.prCreates()).toEqual([
      {
        repo: 'acme/widgets',
        base: 'main',
        head: branch,
        title: 'feat(app): polish pages',
        draft: true,
      },
    ]);
    await vi.waitFor(
      () => {
        expect(gateState(passId)).toBe(PassGateState.Passed);
      },
      { timeout: 20_000 },
    );
    const pr = getPassPullRequest(h.store.db, passId);
    expect(pr).toMatchObject({ draft: true });
    await vi.waitFor(
      () => {
        expect(h.gh.body(pr?.url ?? '')).toContain('Gate passed in a scratch worktree');
      },
      { timeout: 20_000 },
    );
    expect(h.gh.body(pr?.url ?? '')).toContain('- Settings page');
    expect(h.gh.body(pr?.url ?? '')).not.toContain('People page');
    // The scratch worktree and its branch are gone; the copy is as the builder left it.
    expect(h.git$('worktree', 'list')).not.toContain('gate-');
    expect(h.git$('branch', '--list', scratchBranchName(passId))).toBe('');
    expect(h.gitAt(copy, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(branch);
    expect(h.gitAt(copy, 'status', '--porcelain')).toBe('M src/people/page.tsx');

    // The restarted daemon knows nothing of the gate it ran, and starts none: the close marks it ready.
    const url = pr?.url ?? '';
    await restarted().ensurePassPr({ passId, ready: true }, new AbortController().signal);
    expect(h.gh.body(url)).not.toContain('Gate running');
    expect(h.gh.body(url)).toContain('Gate result unknown');

    // A second Open Pull Request pushes to the pull request it has, rewriting its body.
    const next = signOff(people, 'src/people/page.tsx', 'people\n// signed\n');
    expect(await prs.open(passId, { ready: false })).toMatchObject({ url });
    await h.jobs.idle();
    expect(h.origin$('rev-parse', `refs/heads/${branch}`)).toBe(next);
    expect(h.gh.prCreates()).toHaveLength(1);
    expect(h.gh.body(url)).toContain('- People page');
  });

  it('shows the signed-off pages’ before and after, from a pictures branch, with the setting on, and pushes and shows none with it off', async () => {
    // The setting is the project's: one harness each.
    for (const [i, on] of [true, false].entries()) {
      if (i > 0) {
        await prs.stop();
        h.close();
      }
      const label = on ? 'setting on' : 'setting off';
      setup({ prPictures: on });
      const { passId, settings, people } = await openedPass();
      picture(settings, 'before', '/settings', 'settings before');
      picture(settings, 'after', '/settings', 'settings after');
      // People is not signed off, so its picture stays out.
      picture(people, 'before', '/people', 'people before');
      signOff(settings, 'src/settings/page.tsx', 'signed off\n');
      await prs.open(passId, { ready: false });
      await h.jobs.idle();
      const body = h.gh.body(getPassPullRequest(h.store.db, passId)?.url ?? '');
      if (!on) {
        expect.soft(h.origin$('branch', '--list', '10db-pictures/*'), label).toBe('');
        expect.soft(body, label).not.toContain('## Pictures');
        continue;
      }
      const pictures = h.origin$('rev-parse', `refs/heads/10db-pictures/${passId}`);
      expect
        .soft(h.origin$('ls-tree', '--name-only', pictures), label)
        .toBe('1-settings-after.png\n1-settings-before.png');
      expect
        .soft(h.origin$('cat-file', 'blob', `${pictures}:1-settings-after.png`), label)
        .toBe('settings after');
      expect
        .soft(h.origin$('show', '-s', '--format=%ae', pictures), label)
        .toBe('583231+octocat@users.noreply.github.com');
      expect.soft(body, label).toContain('## Pictures');
      expect
        .soft(body, label)
        .toContain(
          `![Before](https://github.com/acme/widgets/blob/${pictures}/1-settings-before.png?raw=true)`,
        );
    }
  });

  it('opens a follow-on pull request when GitHub merged the one it has before the watch read it', async () => {
    setup();
    const { passId, settings, people } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    const signal = new AbortController().signal;
    await prs.pushPassBranch(passId, signal);
    const first = await prs.ensurePassPr({ passId, ready: false }, signal);
    if (first === null) throw new Error('no pull request');
    h.gh.setState(first.url, PrState.Merged);
    signOff(people, 'src/people/page.tsx', 'people\n// signed\n');

    await prs.pushPassBranch(passId, signal);
    const next = await prs.ensurePassPr({ passId, ready: true }, signal);

    expect(next?.url).not.toBe(first.url);
    expect(getPassPullRequest(h.store.db, passId)?.url).toBe(next?.url);
    expect(h.gh.prCreates()).toHaveLength(2);
    // The merged pull request is neither edited nor marked ready: its branch's new commits are in no
    // pull request but the follow-on.
    expect(
      h.gh.calls.filter(
        (c) =>
          (c.method === 'prReady' || c.method === 'prEditBody') &&
          JSON.stringify(c.args).includes(first.url),
      ),
    ).toEqual([]);
  });

  it('opens no follow-on when GitHub merged the pull request as pushed, with nothing signed off since', async () => {
    setup();
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    const signal = new AbortController().signal;
    await prs.pushPassBranch(passId, signal);
    const first = await prs.ensurePassPr({ passId, ready: false }, signal);
    if (first === null) throw new Error('no pull request');
    const branch = getBatch(h.store.db, batchOf(passId)).branch ?? '';
    // GitHub squash-merged it as pushed, before the watch read it.
    const squash = h.origin$('commit-tree', '-p', 'main', '-m', 'squash', `${branch}^{tree}`);
    h.origin$('update-ref', 'refs/heads/main', squash);
    h.gh.setState(first.url, PrState.Merged);

    await prs.pushPassBranch(passId, signal);
    const again = await prs.ensurePassPr({ passId, ready: true }, signal);

    expect(again?.url).toBe(first.url);
    expect(h.gh.prCreates()).toHaveLength(1);
    expect(getPassPullRequest(h.store.db, passId)?.url).toBe(first.url);
  });

  it('marks a failed gate in the header and the body, and the batch stays open', async () => {
    setup({ gateCommand: 'echo broken; exit 3' });
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');

    await prs.open(passId, { ready: false });
    await h.jobs.idle();

    await vi.waitFor(
      () => {
        expect(gateState(passId)).toBe(PassGateState.Failed);
      },
      { timeout: 20_000 },
    );
    const url = getPassPullRequest(h.store.db, passId)?.url ?? '';
    await vi.waitFor(
      () => {
        expect(h.gh.body(url)).toContain('Gate failed in a scratch worktree');
      },
      { timeout: 20_000 },
    );
    expect(getPassProgress(h.store.db, passId).notices).toEqual([
      expect.objectContaining({ id: 'gate', kind: PassNoticeKind.GateFailed, sendable: true }),
    ]);
    expect(getBatch(h.store.db, batchOf(passId)).state).toBe('OPEN');
  });

  it('opens no pull request and starts no gate for a pass abandoned while its branch was pushed, nor any check once it is no longer open', async () => {
    let abandon: () => void = () => undefined;
    setup(
      {},
      {
        wrapGit: (git) => ({
          ...git,
          push: async (repo, branch, net) => {
            const run = await git.push(repo, branch, net);
            abandon();
            return run;
          },
        }),
      },
    );
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    abandon = () => {
      h.state.write((w) => {
        setAbandonStep(w, passId, AbandonStep.Abandoning);
      });
    };

    await prs.open(passId, { ready: false });
    await h.jobs.idle();
    await prs.stopPassChecks(passId);

    expect(h.gh.prCreates()).toEqual([]);
    expect(h.logs.lines().filter((l) => l['msg'] === 'gate started')).toEqual([]);

    // Checks started by hand for the pass, now abandoning, run nothing either.
    const gated: string[] = [];
    const checks = createPassChecks({
      ...h.ctx,
      gate: ({ sha }) => {
        gated.push(sha);
        return Promise.resolve();
      },
      review: null,
      reviewed: () => Promise.resolve(),
    });

    checks.start({ passId, sha: 'a'.repeat(40), gate: true, review: false, baseRef: null });
    await checks.stop(passId);

    expect(gated).toEqual([]);
  });

  it('logs, and leaves nothing unhandled, when what follows a review fails', async () => {
    setup({ gateCommand: null });
    // A pass review needs a review step: Standard runs Build and Review.
    h.state.write((w) => patchProject(w, h.project.id, { defaultRigor: 'standard' }));
    const { passId, settings } = await openedPass();
    const tip = signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const checks = createPassChecks({
        ...h.ctx,
        gate: null,
        review: {
          adapter: { complete: () => Promise.resolve('No findings.') },
          launch: (_account, model) => ({ model, env: {}, expect: { kind: 'any' } as never }),
          scratchRoot: tmpdir(),
        },
        reviewed: () => Promise.reject(new Error('the body file could not be written')),
      });

      checks.start({ passId, sha: tip, gate: false, review: true, baseRef: null });
      await vi.waitFor(
        () => {
          expect(h.logs.lines()).toContainEqual(
            expect.objectContaining({
              msg: 'pass pull request body not updated',
              err: 'the body file could not be written',
            }),
          );
        },
        { timeout: 20_000 },
      );
      await checks.stop(passId);
      // An unhandled rejection is reported on a later turn of the event loop.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
      expect(getPassProgress(h.store.db, passId).reviewedSha).toBe(tip);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('opens a draft on a local project too, its gate not run until the close', async () => {
    setup({ delivery: 'local' });
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');

    expect(await prs.open(passId, { ready: false })).toMatchObject({ gate: 'copy_at_close' });
    await h.jobs.idle();

    const url = getPassPullRequest(h.store.db, passId)?.url ?? '';
    expect(h.gh.prCreates()).toEqual([expect.objectContaining({ draft: true, base: 'main' })]);
    expect(h.gh.body(url)).toContain('Gate not run: pages are still open in the folder');
    expect(getBatchRow(h.store.db, batchOf(passId)).gateExitCode).toBeNull();
  });

  it('starts no gate while an update drains the factory', async () => {
    setup({}, { holdShips: () => true });
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');

    await prs.open(passId, { ready: false });
    await h.jobs.idle();

    await vi.waitFor(
      () => {
        expect(h.logs.lines()).toContainEqual(
          expect.objectContaining({ msg: 'gate finished', aborted: true }),
        );
      },
      { timeout: 20_000 },
    );
    expect(h.gh.prCreates()).toHaveLength(1);
    expect(gateState(passId)).toBe(PassGateState.NotRun);
    await vi.waitFor(
      () => {
        expect(h.git$('worktree', 'list')).not.toContain('gate-');
      },
      { timeout: 20_000 },
    );
    // The body says the gate did not run, not that it is running.
    const url = getPassPullRequest(h.store.db, passId)?.url ?? '';
    await vi.waitFor(
      () => {
        expect(h.gh.body(url)).toContain('Gate not run');
      },
      { timeout: 20_000 },
    );
    expect(h.gh.body(url)).not.toContain('Gate running');
  });

  it('reviews the tip it pushed, not the one asked for', async () => {
    const asked: string[] = [];
    setup(
      { gateCommand: null },
      {
        review: {
          adapter: {
            complete: (ask) => {
              asked.push(ask.prompt);
              return Promise.resolve('No findings.');
            },
          },
          launch: (_account, model) => ({ model, env: {}, expect: { kind: 'any' } as never }),
          scratchRoot: tmpdir(),
        },
      },
    );
    // A pass review needs a review step: Standard runs Build and Review.
    h.state.write((w) => patchProject(w, h.project.id, { defaultRigor: 'standard' }));
    const { passId, settings, people } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    await prs.open(passId, { ready: false });
    await h.jobs.idle();
    await vi.waitFor(
      () => {
        expect(asked).toHaveLength(1);
      },
      { timeout: 20_000 },
    );

    // Asked with the tip already reviewed, a page lands before the push: the push's tip is new.
    expect(await prs.open(passId, { ready: false })).toMatchObject({ review: 'unchanged' });
    const tip = signOff(people, 'src/people/page.tsx', 'people, signed\n');
    await h.jobs.idle();

    await vi.waitFor(
      () => {
        expect(getPassProgress(h.store.db, passId).reviewedSha).toBe(tip);
      },
      { timeout: 20_000 },
    );
    expect(asked).toHaveLength(2);
  });
});

describe('the review before the first pull request', () => {
  it('holds the pull request while the review has findings, and Open PR again opens it anyway', async () => {
    setup(
      { gateCommand: null },
      {
        review: {
          adapter: {
            complete: () => Promise.resolve('1. MINOR src/settings/page.tsx:1 The title is wrong.'),
          },
          launch: (_account, model) => ({ model, env: {}, expect: { kind: 'any' } as never }),
          scratchRoot: tmpdir(),
        },
      },
    );
    // A pass review needs a review step: Standard runs Build and Review.
    h.state.write((w) => patchProject(w, h.project.id, { defaultRigor: 'standard' }));
    const { passId, settings } = await openedPass();
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');

    expect(await prs.open(passId, { ready: true })).toMatchObject({ url: null, review: 'started' });
    await h.jobs.idle();
    expect(h.gh.prCreates()).toEqual([]);
    expect(getPassProgress(h.store.db, passId).notices.map((n) => n.id)).toContain('pr-held');

    // A review cut short has files still to read, which must not hold the answered pull request.
    const from = getPassProgress(h.store.db, passId).reviewedSha ?? '';
    h.state.write((w) => {
      setReviewLeft(w, passId, { from, files: ['src/settings/page.tsx'], partial: [] });
    });
    expect(await prs.open(passId, { ready: true })).toMatchObject({ review: 'started' });
    await h.jobs.idle();
    expect(h.gh.prCreates()).toHaveLength(1);
    expect(getPassProgress(h.store.db, passId).notices.map((n) => n.id)).not.toContain('pr-held');
  });
});

describe('a restart during an Open Pull Request gate', () => {
  // Identifies the process with `ps`, which is setuid: no sandbox can run it.
  it.skipIf(SANDBOXED)(
    "reaps the gate the pass's open or abandoned batch recorded and removes the scratch worktree and branch it left",
    async () => {
      // Each case is its own killed daemon's leftovers: one harness each.
      for (const [i, { name, abandoned }] of [
        { name: 'open', abandoned: false },
        // An Abandon start-up went on with before recovery: the batch is ABANDONED by then.
        { name: 'abandoned', abandoned: true },
      ].entries()) {
        if (i > 0) {
          await prs.stop();
          h.close();
        }
        await reapsTheGate(name, abandoned);
      }
    },
  );
});

describe('Pictures to Slack', () => {
  it('posts a pass’s pictures to its Slack channel once per pull request, joins a public channel, and tries again at the next push after a refusal', async () => {
    const slack = fakeSlack();
    const client = createSlackClient({
      fetch: slack.fetch,
      token: () => Promise.resolve('xoxb-test'),
      clock: new ManualClock(),
      timeoutMs: 5_000,
    });
    // Setting off: the channel is null, so nothing is uploaded.
    let channel: { teamId: string; channelId: string; enabledAt: string | null } | null = null;
    setup({}, { slack: { channelOf: () => channel, clientFor: () => client } });
    const { passId, settings, people } = await openedPass();
    picture(settings, 'before', '/settings', 'settings before');
    picture(settings, 'after', '/settings', 'settings after');
    signOff(settings, 'src/settings/page.tsx', 'signed off\n');
    const signal = new AbortController().signal;
    const push = async () => {
      await prs.pushPassBranch(passId, signal);
      return prs.ensurePassPr({ passId, ready: false }, signal);
    };
    const off = await push();
    await h.jobs.idle();
    expect(slack.uploads).toHaveLength(0);

    // On, with the join refused: nothing is uploaded and one Inbox item says why.
    channel = { teamId: 'T1', channelId: 'C1', enabledAt: '2000-01-01T00:00:00.000Z' };
    slack.joinError = 'method_not_supported_for_channel_type';
    await push();
    await waitFor(() => h.cards().some((c) => c.title.includes('pictures did not reach Slack')));
    expect(slack.uploads).toHaveLength(0);

    // The next push retries, joins, and posts one message with both pictures and the link.
    slack.joinError = null;
    picture(people, 'before', '/people', 'people before');
    picture(people, 'after', '/people', 'people after');
    signOff(people, 'src/people/page.tsx', 'people\n// signed\n');
    await push();
    await waitFor(() => slack.uploads.length > 0 || undefined);
    expect(slack.uploads).toHaveLength(1);
    expect(slack.joins).toEqual(['C1']);
    // Four pictures for three places: the second pair is left out whole and named, never halved.
    expect(slack.uploads[0]).toMatchObject({ channel_id: 'C1', files: 2 });
    expect(slack.uploads[0]?.comment).toContain(
      'Left out, a message carries 3 pictures: the before and after of `/people`',
    );
    expect(slack.uploads[0]?.comment).toContain(`<${off?.url ?? 'missing'}|PR #`);
    expect(slack.uploads[0]?.comment).toContain('Polish pages');
    expect(h.cards().filter((c) => c.title.includes('pictures did not reach Slack'))).toHaveLength(
      0,
    );

    // Marked posted for the pass (the post runs detached, so the mark is what keeps the next push from posting
    // again): another push to the same pull request posts nothing.
    await waitFor(
      () => getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`) ?? undefined,
    );
    expect(getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`)).toEqual({
      [passId]: off?.url,
    });
    await push();
    await h.jobs.idle();
    expect(slack.uploads).toHaveLength(1);
  });

  it('posts a finished task’s pictures to its Slack channel once, never a pass’s task, and tries a refused post again', async () => {
    const slack = fakeSlack();
    const client = createSlackClient({
      fetch: slack.fetch,
      token: () => Promise.resolve('xoxb-test'),
      clock: new ManualClock(),
      timeoutMs: 5_000,
    });
    let channel: { teamId: string; channelId: string; enabledAt: string | null } | null = null;
    setup({ delivery: 'local' }, { slack: { channelOf: () => channel, clientFor: () => client } });
    const post = poster;
    if (post === null) throw new Error('no poster');
    const { people } = await openedPass();
    picture(people, 'after', '/people', 'people after');
    const done = (task: TaskDto) => {
      h.state.write((w) => {
        setTaskStatus(w, task.id, 'done');
      });
    };
    done(people);
    const task = h.addTask('Billing page', {
      areas: ['settings'],
      why: 'Teams pay from one place',
      external: {
        kind: 'linear',
        id: 'AMP-84',
        issueId: 'issue-84',
        url: 'https://linear.app/acme/issue/AMP-84/billing-page',
      },
    });
    picture(task, 'before', '/settings', 'billing before');
    picture(task, 'after', '/settings', 'billing after');
    // A run cancelled before it had a session, then the run that finished the task: a lane run in Your folder,
    // its code review approved and its gate passed, its work landed on main as a commit 10db does not keep.
    const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
    const cancelled = h.state.write((c) => insertWorkstream(c, task.id, { first }));
    h.settle(cancelled.id, 'CANCELLED');
    const finished = h.state.write((c) => {
      const run = insertWorkstream(c, task.id, { first });
      const session = insertSession(c, {
        workstreamId: run.id,
        provider: 'claude',
        model: first.model,
        effort: first.effort,
        mode: 'managed',
        mcpTokenHash: 'h',
        briefed: false,
        briefingBaselinePct: null,
      });
      const at = c.now;
      const verdict = (role: 'plan_review' | 'review', v: 'approve' | 'reject') =>
        WorkstreamStep.parse({
          role,
          personaId: null,
          personaName: role === 'review' ? 'Reviewer' : 'Plan reviewer',
          tools: 'read_only',
          profileId: null,
          model: first.model,
          effort: first.effort,
          need: 50,
          reason: 'test',
          overBudget: false,
          pinned: false,
          status: 'done',
          attempts: 0,
          startedAt: at,
          sessionFloor: 0,
          result: { summary: 'Looks right.', verdict: v, sessionId: session.id, at },
        });
      patchWorkstream(c, run.id, null, {
        branch: 'main',
        laneBranch: `10db/lane-${run.id}`,
        // A plan review's rejection is not the code review's verdict.
        steps: [verdict('plan_review', 'reject'), verdict('review', 'approve')],
      });
      c.emit({
        type: EventType.CommitRecorded,
        entityType: 'workstream',
        entityId: run.id,
        data: { sha: 'a'.repeat(40), paths: ['src/billing.tsx'], alreadyCommitted: false },
      });
      insertEvidence(c, {
        workstreamId: run.id,
        kind: EvidenceKind.Gate,
        command: GATE,
        exitCode: 0,
        summary: 'gate passed',
        logPath: null,
        commitShas: [],
      });
      return run;
    });
    h.settle(finished.id, 'DONE');
    // A refused join turns any wrong post into an Inbox item, so each gate below fails loudly.
    slack.joinError = 'method_not_supported_for_channel_type';
    const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
    const doneTask = (title: string): TaskDto => {
      const t = h.addTask(title, { areas: ['settings'] });
      picture(t, 'after', '/settings', `${title} after`);
      done(t);
      return t;
    };
    const off = doneTask('Off page');
    const unset = doneTask('Unset page');
    const early = doneTask('Early page');
    const lateOn = { teamId: 'T1', channelId: 'C1', enabledAt: '2999-01-01T00:00:00.000Z' };

    // Sharing off, a task that belongs to a pass, sharing with no time it was turned on, and one turned on
    // after the task finished: nothing goes out.
    post.announceTask(off.id);
    channel = { teamId: 'T1', channelId: 'C1', enabledAt: '2000-01-01T00:00:00.000Z' };
    post.announceTask(people.id);
    channel = { teamId: 'T1', channelId: 'C1', enabledAt: null };
    post.announceTask(unset.id);
    channel = lateOn;
    post.announceTask(early.id);

    // On since long ago and refused: one Inbox item says why, and nothing was uploaded.
    channel = { teamId: 'T1', channelId: 'C1', enabledAt: '2000-01-01T00:00:00.000Z' };
    post.announceTask(task.id);
    await waitFor(() => h.cards().some((c) => c.title.includes('pictures did not reach Slack')));
    await settled();
    expect(h.cards().map((c) => c.title)).toEqual(["A task's pictures did not reach Slack"]);
    expect(slack.uploads).toHaveLength(0);

    // The retry posts one message with the before and after, the project and the task, and withdraws the item.
    slack.joinError = null;
    await post.retryTasks();
    expect(slack.uploads).toHaveLength(1);
    expect(slack.uploads[0]).toMatchObject({ channel_id: 'C1', files: 2 });
    expect(slack.uploads[0]?.comment).toBe(
      [
        `*${h.project.name}* · <https://linear.app/acme/issue/AMP-84/billing-page|AMP-84> *Billing page* · landed on \`main\``,
        '_Teams pay from one place_',
        '1 run · review approved · checks passed',
      ].join('\n'),
    );
    expect(h.cards().filter((c) => c.title.includes('pictures did not reach Slack'))).toHaveLength(
      0,
    );
    expect(getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`)).toHaveProperty(
      task.id,
    );

    // Half a pair that cannot be read is sent as neither, and said; a page with no after posts no lone before,
    // and one with no before and no replayed story posts no lone after.
    const broken = h.addTask('Broken page', { areas: ['settings'] });
    picture(broken, 'before', '/settings', 'broken before');
    picture(broken, 'after', '/settings', 'broken after');
    picture(broken, 'after', '/people', 'broken people after');
    picture(broken, 'before', '/billing', 'broken billing before');
    picture(broken, 'before', '/reports', 'broken reports before');
    picture(broken, 'after', '/reports', 'broken reports after');
    rmSync(join(h.dataDir, `${broken.id}-before-settings.png`));
    done(broken);
    post.announceTask(broken.id);
    await waitFor(() => slack.uploads.length === 2);
    expect(slack.uploads[1]).toMatchObject({ files: 2 });
    expect(slack.uploads[1]?.comment).toContain(
      'Left out the before and after of `/settings`: the before could not be read',
    );
    expect(slack.uploads[1]?.comment).toContain(
      'Not pictured, with no before and no verified replay: `/people` (no before was taken)',
    );
  });
});

// Value: protects=a replayed story is posted as its GIF once, and a failed one falls back with its step;
// fails_when=the replay, its keep or the plan drops the GIF or posts it twice; why_new=core: what leaves the
// Mac, through the verdict's wiring; no_claim=Playwright plays it (the live case).
describe('a task whose page looks the same', () => {
  /** Slack, the project's channel, and the pictures service over the fake camera, as the daemon wires them. */
  function slackOver(options?: {
    afterFetch?: (method: string) => Promise<void>;
    enabled?: () => boolean;
    skipped?: () => string | null;
  }) {
    const slack = fakeSlack();
    const client = createSlackClient({
      fetch: async (input, init) => {
        const reply = await slack.fetch(input, init);
        await options?.afterFetch?.(
          new URL(input instanceof Request ? input.url : input).pathname.split('/').pop() ?? '',
        );
        return reply;
      },
      token: () => Promise.resolve('xoxb-test'),
      clock: new ManualClock(),
      timeoutMs: 5_000,
    });
    const channel = { teamId: 'T1', channelId: 'C1', enabledAt: '2000-01-01T00:00:00.000Z' };
    setup(
      { delivery: 'local' },
      {
        slack: {
          channelOf: () => (options?.enabled?.() === false ? null : channel),
          clientFor: () => client,
          skipped: options?.skipped ?? (() => null),
        },
      },
    );
    h.state.write((w) =>
      patchProject(w, h.project.id, { appUrl: AppUrl.parse('http://127.0.0.1:8801') }),
    );
    return slack;
  }

  /** The pictures service over a fake camera: its start-up catch-up judges, composes and replays what is owed. */
  function startPicturesOver(cam: FakeCamera, need: PicturesNeed | null = null): Pictures {
    return startPictures({
      state: h.ctx.state,
      bus: h.bus,
      camera: cam,
      appRuntime: copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here'))),
      daemonPort: Promise.resolve(8800),
      prepareBrowser: () => undefined,
      git: h.git,
      signIn: {
        gate: createGateRunner({ sandbox: null, logger: silentLogger }),
        dataDir: h.dataDir,
        now: () => Date.now(),
        sessionEnv: () => ({}),
        rules: () => [],
        checkouts: () => [],
        answers: () => Promise.resolve(true),
        stacks: {
          containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
          stackOnPort: () => Promise.resolve([]),
        },
        copyName: () => null,
        statusAt: () => Promise.resolve(200),
      },
      signInReporter: createSignInReporter({ state: h.ctx.state }),
      appPreviewHealth: (projectId) => readAppPreviewHealth(h.ctx.state.db, projectId),
      dataDir: h.dataDir,
      clock: new ManualClock(),
      logger: silentLogger,
      devUi: null,
      picturesNeed: () => need,
      onAfterCapture: (taskId) => poster?.announceTask(taskId),
    });
  }

  /**
   * A finished task with a before and an after of each route (a `new` route has no before), a story reported on
   * `storyRoute` if named, what its QA step answered of the screens, and the text each route's after shows.
   */
  function finished(
    title: string,
    routes: Record<string, 'same' | 'changed' | 'new'>,
    storyRoute: string | null,
    pageAnswer?: PageAnswer,
    texts: Readonly<Record<string, string>> = {},
  ) {
    const task = h.addTask(title, { areas: ['settings', 'people'] });
    // The run starts before its pictures: a before older than the task's first run judges nothing.
    const run =
      storyRoute === null && pageAnswer === undefined
        ? null
        : h.state.write((w) => {
            const first = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;
            return insertWorkstream(w, task.id, { first }).id;
          });
    const stored = (kind: ScreenKind, route: string, bytes: Uint8Array): void => {
      const file = writePicture(h.dataDir, bytes);
      h.state.write((w) =>
        insertTaskScreen(w, {
          taskId: task.id,
          turnId: null,
          kind,
          route,
          viewport: { width: 1440, height: 900 },
          theme: 'default',
          sha256: file.sha256,
          size: bytes.length,
          width: 1440,
          height: 900,
          storedPath: file.storedPath,
          keptSha: null,
          settled: true,
          pageTime: '2000-01-01T00:00:00.000Z',
          ariaText: (kind === 'after' ? texts[route] : undefined) ?? null,
        }),
      );
    };
    for (const [route, look] of Object.entries(routes)) {
      if (look !== 'new') stored('before', route, pngImage(64, 64));
      // The same pixels in other bytes, or another picture.
      stored('after', route, look === 'same' ? pngImage(64, 64, 9) : noisePng(64, 64));
    }
    h.state.write((w) => {
      if (run !== null && pageAnswer !== undefined) {
        const step = WorkstreamStep.parse({
          role: 'qa',
          personaId: null,
          personaName: 'QA',
          tools: 'read_only',
          profileId: null,
          model: 'claude-sonnet-5-5',
          effort: 'medium',
          need: 50,
          reason: 'test',
          overBudget: false,
          pinned: false,
          status: 'done',
          attempts: 0,
          startedAt: w.now,
          sessionFloor: 0,
          result: {
            summary: 'Checked.',
            verdict: 'approve',
            sessionId: mintId('Session'),
            at: w.now,
            pageAnswer,
          },
        });
        patchWorkstream(w, run, null, { steps: [step] });
      }
      if (run !== null && storyRoute !== null) {
        insertTaskPageReports(w, {
          taskId: task.id,
          workstreamId: run,
          turnId: null,
          routes: [storyRoute],
        });
        const [report] = listTaskPageReports(w.tx, { taskId: task.id, workstreamId: run });
        if (report === undefined) throw new Error('no report');
        // An editor behind a record, a tab and a button: the story ends on the control that changed.
        setTaskPageStory(w, {
          reportId: report.id,
          steps: [
            { action: 'click', target: { role: 'link', name: 'Ada' }, caption: 'Open Ada' },
            { action: 'click', target: { role: 'tab', name: 'Billing' }, caption: 'Open Billing' },
            { action: 'click', target: { role: 'button', name: 'Edit' }, caption: 'Edit the plan' },
            { action: 'wait_for', target: { label: 'Plan name' }, caption: 'The plan editor' },
          ],
        });
      }
      setTaskStatus(w, task.id, 'done');
    });
    return task;
  }

  it.each(['conversations.list', 'files.getUploadURLExternal', '1-people-change.png'])(
    'stops the Slack upload if sharing was disabled during %s',
    async (pause) => {
      let enabled = true;
      let checked = false;
      const slack = slackOver({
        enabled: () => {
          if (!enabled) checked = true;
          return enabled;
        },
        afterFetch: async (method) => {
          if (method === pause) enabled = false;
          await Promise.resolve();
        },
      });
      const task = finished('Page', { '/people': 'changed' }, null);
      const pictures = startPicturesOver(new FakeCamera(), PicturesNeed.Pictures);
      try {
        await waitFor(() => checked || slack.uploads.length > 0 || undefined);
        expect(enabled).toBe(false);
        expect(slack.uploads).toEqual([]);
        if (pause === 'conversations.list') expect(slack.joins).toEqual([]);
        if (pause !== '1-people-change.png') expect(slack.bytes.size).toBe(0);
        expect(
          getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`) ?? {},
        ).not.toHaveProperty(task.id);
      } finally {
        await pictures.stop();
      }
    },
  );

  it('refreshes the task each time its issue changes during channel lookup', async () => {
    let linked = 81;
    const slack = slackOver({
      afterFetch: async (method) => {
        if (method !== 'conversations.list' || linked === 84) return;
        linked += 1;
        await Promise.resolve();
        h.state.write((w) =>
          setTaskExternal(w, task.id, {
            kind: 'linear',
            id: `EX-${String(linked)}`,
            issueId: `issue-${String(linked)}`,
            url: `https://linear.app/acme/issue/EX-${String(linked)}/billing-page`,
          }),
        );
      },
    });
    const task = finished('Page', { '/people': 'changed' }, null);
    const pictures = startPicturesOver(new FakeCamera(), PicturesNeed.Pictures);
    try {
      await waitFor(() => slack.uploads.length > 0 || undefined);
      expect(slack.uploads).toHaveLength(1);
      expect(slack.uploads[0]?.comment).toContain('EX-84');
    } finally {
      await pictures.stop();
    }
  });

  it('sends the replay that arrived while the earlier skip note was being posted', async () => {
    const delayed = Promise.withResolvers<true>();
    const slack = slackOver({
      skipped: () => 'No page was ready.',
      afterFetch: async (method) => {
        if (method === 'chat.postMessage') await delayed.promise;
      },
    });
    const task = finished('Page', {}, '/people');
    poster?.announceTask(task.id);
    await waitFor(() => slack.posts.length > 0 || undefined);
    const bytes = noisePng(64, 64);
    const file = writePicture(h.dataDir, bytes);
    h.state.write((w) =>
      insertTaskScreen(w, {
        taskId: task.id,
        turnId: null,
        kind: 'after',
        route: '/people',
        viewport: { width: 1440, height: 900 },
        theme: 'default',
        sha256: file.sha256,
        size: bytes.length,
        width: 1440,
        height: 900,
        storedPath: file.storedPath,
        keptSha: null,
        settled: true,
        pageTime: '2000-01-01T00:00:00.000Z',
      }),
    );
    const pictures = startPicturesOver(new FakeCamera(), PicturesNeed.Pictures);
    try {
      await waitFor(() => getPictureVerdict(h.ctx.state.db, task.id) ?? undefined);
      delayed.resolve(true);
      await waitFor(() => slack.uploads.length > 0 || undefined);
      expect(slack.uploads.map((u) => u.names)).toEqual([['1-people-steps.gif']]);
      expect(slack.posts).toHaveLength(1);
    } finally {
      delayed.resolve(true);
      await pictures.stop();
    }
  });

  // The bug that escaped: a changed page reached Slack with no before, its comparison dropped for the GIF.
  it('posts a changed route as its before and after and its steps as a GIF, once', async () => {
    const slack = slackOver();
    const task = finished('Billing page', { '/people': 'changed' }, '/people');
    // Judged as needing no recording: QA's story still plays, since only it reaches the state that changed.
    const pictures = startPicturesOver(new FakeCamera(), PicturesNeed.Pictures);
    await waitFor(() => slack.uploads.length > 0 || undefined);
    await pictures.stop();

    expect(slack.uploads[0]?.names).toEqual(['1-people-change.png', '1-people-steps.gif']);
    expect(slack.bytes.get('1-people-change.png')?.subarray(1, 4).toString()).toBe('PNG');
    const gif = slack.bytes.get('1-people-steps.gif');
    expect(gif?.subarray(0, 6).toString()).toBe('GIF89a');
    // Each frame opens with a graphic control extension: the camera's two frames both arrive.
    expect(gif?.toString('hex').split('21f904')).toHaveLength(3);
    // The mark is written after the upload; a second announcement posts nothing.
    await waitFor(
      () => getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`) ?? undefined,
    );
    poster?.announceTask(task.id);
    await h.jobs.idle();
    expect(slack.uploads).toHaveLength(1);
  });

  // Core: what leaves the Mac. A replay's page was scanned before it was kept, and a still's was not.
  it('posts no still of a page that shows a key, and says so without naming it', async () => {
    const slack = slackOver();
    const key = ['sk', 'live', 'a1'.repeat(12)].join('_');
    finished('Keys', { '/people': 'changed', '/settings': 'changed' }, null, undefined, {
      '/people': `- text: "Key: ${key}"`,
      '/settings': '- link "Reset":\n  - /url: /reset?token=abc',
    });
    const pictures = startPicturesOver(new FakeCamera());
    await waitFor(() => slack.uploads.length > 0 || undefined);
    await pictures.stop();

    expect(slack.uploads[0]?.names).toEqual(['1-settings-change.png']);
    expect(slack.uploads[0]?.comment).toContain(
      'Not pictured, the page shows what looks like a key or password: `/people`',
    );
    expect(JSON.stringify(slack.uploads)).not.toContain(key);
  });

  it('says which story lacked an after when another page was pictured', async () => {
    const slack = slackOver();
    const task = finished('Settings', { '/settings': 'changed' }, '/people');
    const pictures = startPicturesOver(new FakeCamera(), PicturesNeed.Pictures);
    try {
      await waitFor(() => slack.uploads.length > 0 || undefined);
      expect(getPictureVerdict(h.state.db, task.id)?.routes.map((v) => v.route)).toEqual([
        '/settings',
      ]);
      expect(slack.uploads[0]?.names).toEqual(['1-settings-change.png']);
      expect(slack.uploads[0]?.comment).toContain(
        'Steps on `/people` were not shown: the route had no after picture',
      );
    } finally {
      await pictures.stop();
    }
  });

  it('posts the current verified GIF without the unsettled after it belongs to', async () => {
    const slack = slackOver();
    const task = h.addTask('Late editor', { areas: ['people'] });
    const afterBytes = noisePng(64, 64);
    const afterFile = writePicture(h.dataDir, afterBytes);
    const gifBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    const gifFile = writePicture(h.dataDir, gifBytes, PictureFormat.Gif);
    const take = (caption: string): string =>
      h.state.write((w) => {
        const after = insertTaskScreen(w, {
          taskId: task.id,
          turnId: null,
          kind: 'after',
          route: '/people',
          viewport: { width: 1440, height: 900 },
          theme: 'default',
          sha256: afterFile.sha256,
          size: afterBytes.length,
          width: 64,
          height: 64,
          storedPath: afterFile.storedPath,
          keptSha: null,
          settled: false,
          settleReason: 'loading text',
          pageTime: '2000-01-01T00:00:00.000Z',
        });
        if (after === null) throw new Error('the unsettled after was not stored');
        savePictureVerdict(w, {
          taskId: task.id,
          afterId: after.id,
          routes: [
            {
              route: '/people',
              viewport: after.viewport,
              theme: after.theme,
              verdict: PictureVerdict.Unsettled,
              beforeId: null,
              afterId: after.id,
              reason: 'loading text',
              pixels: 0,
              clusters: 0,
              steps: { shown: true, failedStep: null, why: null },
            },
          ],
        });
        replacePictureComposites(w, task.id, [
          {
            afterId: after.id,
            beforeId: null,
            route: '/people',
            viewport: after.viewport,
            theme: after.theme,
            sha256: gifFile.sha256,
            storedPath: gifFile.storedPath,
            format: PictureFormat.Gif,
            size: gifBytes.length,
            width: 1,
            height: 1,
            caption,
            alsoIn: null,
          },
        ]);
        setTaskStatus(w, task.id, 'done');
        return after.id;
      });
    take('The editor opened');

    poster?.announceTask(task.id);
    await waitFor(() => slack.uploads.length > 0 || undefined);

    expect(slack.uploads[0]?.names).toEqual(['1-people-steps.gif']);
    expect(slack.bytes.get('1-people-steps.gif')?.subarray(0, 6).toString()).toBe('GIF89a');
    const page = pageScreensOf(h.state.db, getTask(h.state.db, task.id));
    expect(postedImages(picturePlan([page])).map((image) => image.name)).toEqual([
      '1-people-steps.gif',
    ]);
    expect(
      postedImages(
        picturePlan([
          {
            ...page,
            composites: page.composites.map((c) => ({ ...c, afterId: mintId('TaskScreen') })),
          },
        ]),
      ),
    ).toEqual([]);
    expect(slack.uploads[0]?.comment).not.toContain('the after');
    expect(slack.uploads[0]?.comment).not.toContain('No picture was taken');

    // A page that never settles is taken again and again: a try that shows and says the same is not posted.
    const marked = () =>
      (
        getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`) as Record<string, string>
      )[task.id];
    await waitFor(() => marked() ?? undefined);
    const again = take('The editor opened');
    poster?.announceTask(task.id);
    await waitFor(() => marked() === again || undefined);
    expect(slack.uploads).toHaveLength(1);
  });

  // The bug that escaped: a page that looked the same was posted as the change.
  it('posts a recorded story as its GIF and a changed route as its comparison, and only names a page that looks the same', async () => {
    const slack = slackOver();
    finished(
      'Billing page',
      { '/settings': 'same', '/people': 'changed', '/that': 'same' },
      '/settings',
    );
    const cam = new FakeCamera();
    const pictures = startPicturesOver(cam);
    await waitFor(() => slack.uploads.length > 0 || undefined);
    await pictures.stop();

    // Replayed once, frames kept: its GIF stands for /settings; /people is its comparison.
    expect(cam.stories).toHaveLength(1);
    expect(cam.stories[0]?.frames).toBe(true);
    expect(slack.uploads).toHaveLength(1);
    expect(slack.uploads[0]?.names.sort()).toEqual(['1-people-change.png', '1-settings-steps.gif']);
    const comment = slack.uploads[0]?.comment ?? '';
    // One story can start at the list and end on the detail shown in a separate comparison.
    expect(comment).not.toContain('No story was recorded for `/people`');
    expect(comment).not.toContain('No story was recorded for `/settings`');
    expect(comment).toContain('Looked the same: `/that`');
    expect(comment).not.toContain('No story was recorded for `/that`');
    expect(comment).not.toContain('not pictured');
  });

  it('posts no picture when every page looks the same, and says the change was not pictured', async () => {
    const slack = slackOver();
    const task = finished('Billing page', { '/people': 'same', '/that': 'same' }, null);
    const pictures = startPicturesOver(new FakeCamera());
    // Nothing to compose, so start-up announces nothing: the capture that took the after would have.
    await waitFor(() => getPictureVerdict(h.ctx.state.db, task.id) ?? undefined);
    poster?.announceTask(task.id);
    await waitFor(() => slack.uploads.length + slack.posts.length > 0 || undefined);
    await pictures.stop();

    expect(slack.uploads).toHaveLength(0);
    const text = slack.posts[0]?.text ?? '';
    expect(text).toContain('Looked the same: `/people`, `/that`');
    expect(text).toContain('The change was not pictured');
    expect(text).not.toContain('No story was recorded');
  });

  // The bug that escaped: a file move posted "No story was recorded for /accounts" and a generic table.
  it('posts no picture QA says is unchanged, no lone after without a replay, and says a waived replay', async () => {
    const slack = slackOver();
    // Announced after its verdict is made: a task with nothing to compose is not announced at start-up.
    const announced = async (task: TaskDto) => {
      const pictures = startPicturesOver(new FakeCamera());
      await waitFor(() => getPictureVerdict(h.ctx.state.db, task.id) ?? undefined);
      poster?.announceTask(task.id);
      await waitFor(
        () =>
          (
            getAppSetting(h.state.db, `slack-pictures-posted.${h.project.id}`) as
              | Record<string, unknown>
              | undefined
          )?.[task.id] ?? undefined,
      );
      await pictures.stop();
    };

    await announced(finished('Moved files', { '/people': 'changed' }, null, 'unchanged'));
    expect(slack.uploads).toHaveLength(0);
    const unchanged = slack.posts.at(-1)?.text ?? '';
    expect(unchanged).toContain(
      "QA says nothing changed on screen at `/people`, so no picture is posted; 10db's comparison differs on `/people`",
    );
    expect(unchanged).not.toContain('No story was recorded');

    await announced(finished('New page', { '/people': 'new' }, null));
    expect(slack.uploads).toHaveLength(0);
    const lone = slack.posts.at(-1)?.text ?? '';
    expect(lone).toContain('Not pictured, with no before and no verified replay: `/people`');
    expect(lone).not.toContain('No story was recorded');
    expect(lone).not.toContain('After only');

    // A late report can still show the change once its missing story is supplied.
    await announced(finished('New page with a story', { '/people': 'new' }, '/people'));
    expect(slack.uploads.map((u) => u.names)).toEqual([['1-people-steps.gif']]);
    expect(slack.uploads[0]?.comment).toContain('Replay: `/people` (no before was taken)');

    await announced(finished('Drag to reorder', { '/people': 'changed' }, null, 'waived'));
    expect(slack.uploads.at(-1)?.names).toEqual(['1-people-change.png']);
    const waived = slack.uploads.at(-1)?.comment ?? '';
    expect(waived).toContain(
      'QA waived the replay on `/people`; the QA step summary in 10db says why',
    );
    expect(waived).not.toContain('No story was recorded');
  });

  it('posts the page as it looked, and the step that failed, when its story did not play whole', async () => {
    const slack = slackOver();
    finished('Billing page', { '/people': 'changed' }, '/people');
    const cam = new FakeCamera();
    cam.story = (input) => ({
      ok: false,
      steps: [
        { step: 1, ok: true, landed: input.route, why: null },
        { step: 2, ok: false, landed: null, why: 'NoMatch' },
      ],
      frames: [],
      why: 'NoMatch',
      elsewhere: false,
      cameraFailed: false,
    });
    const pictures = startPicturesOver(cam);
    await waitFor(() => slack.uploads.length > 0 || undefined);
    await pictures.stop();

    expect(slack.uploads[0]?.names).toEqual(['1-people-change.png']);
    expect(slack.uploads[0]?.comment).toContain(
      "Steps on `/people`: step 2 failed: no element matched the step's target",
    );
  });

  // Recovery: a replay that threw once left the verdict unkept and nothing posted until a restart.
  it('keeps the verdict and posts the page as it looked when the replay itself throws', async () => {
    const slack = slackOver();
    finished('Billing page', { '/people': 'changed' }, '/people');
    const cam = new FakeCamera();
    cam.story = () => {
      throw new Error('the browser went away');
    };
    const pictures = startPicturesOver(cam);
    await waitFor(() => slack.uploads.length > 0 || undefined);
    await pictures.stop();

    expect(slack.uploads[0]?.names).toEqual(['1-people-change.png']);
    expect(slack.uploads[0]?.comment).toContain(
      'Steps on `/people` were not shown: the browser is not available',
    );
  });
});

/** A daemon killed mid-gate on the pass's batch, `abandoned` or not, and start-up's recovery after it. */
async function reapsTheGate(name: string, abandoned: boolean): Promise<void> {
  setup();
  const { passId, settings } = await openedPass();
  const tip = signOff(settings, 'src/settings/page.tsx', 'signed off\n');
  const batchId = batchOf(passId);
  // What a daemon killed mid-gate leaves: the worktree on its branch, and the gate's group.
  const branch = scratchBranchName(passId);
  await h.git.addWorktree({
    repo: h.repo,
    path: worktreePathFor(madeWorktreeRoot(h.worktreeRoot), h.project, branch),
    branch,
    startPoint: tip,
    lockReason: worktreeLockReason(batchId),
  });
  const gate = await orphanGateGroup();
  try {
    h.state.write((w) =>
      patchBatch(w, batchId, { gatePid: gate.pid, gatePidStart: gate.startedAt }),
    );
    if (abandoned)
      h.state.write((w) => {
        setAbandonStep(w, passId, AbandonStep.Abandoning);
        abandonPassAndBatch(w, passId);
      });

    await recoverBatches({
      folderHold: h.ctx.folderHold,
      jobs: h.jobs,
      state: h.state,
      git: h.git,
      inbox: h.inbox,
      processes: systemProcesses,
      shipper: h.shipper,
      starter: h.starter,
      logger: silentLogger,
      worktrees: { ctx: h.ctx, root: h.worktreeRoot },
    });

    await gate.exited;
    await waitFor(() => !alive(gate.grandchildPid));
    expect.soft(getBatchRow(h.store.db, batchId), name).toMatchObject({
      state: abandoned ? 'ABANDONED' : 'OPEN',
      gatePid: null,
      gatePidStart: null,
    });
    expect.soft(h.git$('worktree', 'list'), name).not.toContain('gate-');
    expect.soft(h.git$('branch', '--list', branch), name).toBe('');
    expect
      .soft(
        h.cards().filter((c) => c.title.includes('branch')),
        name,
      )
      .toEqual([]);
  } finally {
    if (alive(gate.grandchildPid)) process.kill(gate.grandchildPid, 'SIGKILL');
    gate.cleanup();
  }
}
