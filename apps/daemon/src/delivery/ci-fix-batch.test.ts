import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  EvidenceKind,
  FixBatchKind,
  mintId,
  WatchpointLoudness,
  type BatchDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getBatch,
  getWorkstreamRow,
  insertBatch,
  insertEvidence,
  listBatches,
  listWorkstreams,
  patchBatch,
  patchWorkstream,
  transitionBatch,
  type DbReader,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import {
  branchOf,
  commitIn,
  committed,
  onOrigin,
  pathOf,
  shipped,
} from '../../test/delivery-worlds';
import { createTempClone, isolatedGitEnv } from '../../test/fixtures';
import { GhError, PrState } from '../github';
import { createInboxService, type InboxService } from '../inbox';
import { CI_LOGS_IN_COPY, stageCiLogs, stagedCiLogsDir } from './ci-fix-logs';
import { createGuardrailHoldAnswers, guardrailHoldCardKey } from './guardrail-hold-card';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import { insertPlannedWorkstream, planForStart } from '../team';
import { createBaseUpdates, diffOfRanges, runCommits } from './index';
import { recoverBatches } from './recover';
import { worktreePathFor } from './worktree-path';
import { cutWorktree } from './worktree-cut';

let h: DeliveryHarness;
beforeEach(() => {
  // The tests settle work and move batches by hand, then ask the shipper themselves.
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
    .toString()
    .trim();
}

/** The SHA of local branch `branch`, or null when there is none. */
function local(branch: string): string | null {
  try {
    return h.git$('rev-parse', '--verify', '-q', `refs/heads/${branch}`);
  } catch {
    return null;
  }
}

/** Another clone commits `path` to the existing `branch` on origin, as a hand push would. */
function handPush(branch: string, path: string): string {
  const other = createTempClone(h.origin);
  try {
    gitIn(other.path, 'switch', '-q', branch);
    writeFileSync(join(other.path, path), `${path}\n`);
    gitIn(other.path, 'add', path);
    gitIn(other.path, 'commit', '-q', '-m', `Add ${path}`);
    gitIn(other.path, 'push', '-q', 'origin', branch);
    return gitIn(other.path, 'rev-parse', 'HEAD');
  } finally {
    other.cleanup();
  }
}

/** What T7 makes when CI fails on `head`: a fix batch on the root's branch, CUTTING, its task queued. */
function fixBatchOf(
  root: BatchDto,
  head: string,
): { fix: BatchDto; plans: Parameters<typeof cutWorktree>[2] } {
  const task = h.addTask('Fix CI');
  const plans = new Map([[task.id, planForStart(h.store.db, task.id)]]);
  mkdirSync(h.worktreeRoot, { recursive: true, mode: 0o700 });
  const id = mintId('Batch');
  const fix = h.state.write((w) => {
    const inserted = insertBatch(w, {
      id,
      projectId: h.project.id,
      title: 'Fix CI',
      baseBranch: root.baseBranch,
      autoMerge: root.autoMerge,
      worktreePath: worktreePathFor(realpathSync(h.worktreeRoot), h.project, `fix-${id}`),
      ciFix: { of: root.id, head, kind: FixBatchKind.Ci },
    });
    patchBatch(w, id, { branch: branchOf(root) });
    for (const [taskId, plan] of plans) insertPlannedWorkstream(w, taskId, plan, id);
    return inserted;
  });
  return { fix, plans };
}

/** Startup batch recovery as the daemon runs it. */
const recover = () =>
  recoverBatches({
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

/** Cuts a fix batch on the root's branch and returns it as it is after the cut. */
async function cutFix(root: BatchDto, head: string): Promise<{ fix: BatchDto; ws: WorkstreamDto }> {
  const { fix, plans } = fixBatchOf(root, head);
  await cutWorktree(h.ctx, fix.id, plans, new AbortController().signal);
  return afterCut(h.store.db, fix.id);
}

function afterCut(db: DbReader, id: BatchDto['id']): { fix: BatchDto; ws: WorkstreamDto } {
  const fix = getBatch(db, id);
  const ws = listWorkstreams(db, { batchId: id })[0];
  if (ws === undefined) throw new Error('the fix batch has no workstream');
  return { fix, ws };
}

describe('what a fix run changed', () => {
  it("leaves out the files a merge of main brought into the pull request's branch", async () => {
    const { batch: root, head } = await shipped(h);
    const { fix, ws } = await cutFix(root, head);
    // The run's session started on the pull request's head.
    h.state.write((w) => {
      patchWorkstream(w, ws.id, null, { baseHead: head });
    });
    h.teammatePush('main', 'src/ui/teammate.txt');
    const update = await createBaseUpdates(h.ctx).beforeGate(fix.id, new AbortController().signal);
    expect(update.kind).toBe('merged');
    await commitIn(h, fix, 'src/api/fix.txt');

    const row = getWorkstreamRow(h.store.db, ws.id);
    const tip = gitIn(pathOf(fix), 'rev-parse', 'HEAD');
    const { ranges } = await runCommits(
      { db: h.store.db, git: h.git },
      row,
      pathOf(fix),
      row.baseHead ?? '',
      tip,
    );
    const changes = await diffOfRanges(h.git, pathOf(fix), ranges, 1_000_000);
    expect(changes.files.map((f) => f.path)).toEqual(['src/api/fix.txt']);
  });
});

describe('cutting a fix batch', () => {
  it("starts the copy at the pull request's failing commit on the pull request's own branch", async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);

    const { fix } = await cutFix(root, head);

    expect(fix).toMatchObject({ state: 'OPEN', branch, baseSha: head, ciFixOf: root.id });
    expect(gitIn(pathOf(fix), 'branch', '--show-current')).toBe(branch);
    expect(gitIn(pathOf(fix), 'rev-parse', 'HEAD')).toBe(head);
    expect(h.git$('for-each-ref', '--format=%(refname)', 'refs/heads/10db/')).toBe(
      `refs/heads/${branch}`,
    );
    expect(h.cards()).toEqual([]);
  });

  it('brings in a commit pushed by hand: the local branch moves to the failing head, never past it', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    const handHead = handPush(branch, 'by-hand.txt');
    // The failing head is the one CI ran on, which is the hand push; nothing newer follows it.
    expect(local(branch)).toBe(head);

    const { fix } = await cutFix(root, handHead);

    expect(local(branch)).toBe(handHead);
    expect(fix.state).toBe('OPEN');
    expect(gitIn(pathOf(fix), 'rev-parse', 'HEAD')).toBe(handHead);
    expect(fix.baseSha).toBe(handHead);
  });

  it('makes the local branch from origin when the root batch no longer has one', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    h.git$('branch', '-D', branch);
    expect(local(branch)).toBeNull();

    const { fix } = await cutFix(root, head);

    expect(fix.state).toBe('OPEN');
    expect(local(branch)).toBe(head);
    expect(gitIn(pathOf(fix), 'rev-parse', 'HEAD')).toBe(head);
  });

  const refusals: {
    name: string;
    spoil: (branch: string) => void;
  }[] = [
    {
      name: 'a local branch that has commits the failing head lacks',
      spoil: (branch) => {
        h.git$('switch', '-q', '-c', 'scratch');
        h.commit('local-only.txt');
        h.git$('update-ref', `refs/heads/${branch}`, 'HEAD');
        h.git$('switch', '-q', 'main');
      },
    },
    {
      name: 'a branch checked out in the main checkout',
      spoil: (branch) => {
        h.git$('switch', '-q', branch);
      },
    },
  ];
  it.each(refusals)(
    'is refused for $name and leaves the pull request branch where it was',
    async ({ spoil }) => {
      const { batch: root, head } = await shipped(h);
      const branch = branchOf(root);
      spoil(branch);
      const before = local(branch);
      const { fix, plans } = fixBatchOf(root, head);

      await cutWorktree(h.ctx, fix.id, plans, new AbortController().signal);

      expect(listBatches(h.store.db, {}).map((b) => b.id)).toEqual([root.id]);
      // The cut's refusal, and the stop card the same write raised for the root.
      expect(h.cards()).toHaveLength(2);
      // Neither the local branch nor the pull request's branch on origin was deleted or moved.
      expect(local(branch)).toBe(before);
      expect(onOrigin(h, branch)).toBe(head);
      expect(existsSync(pathOf(fix))).toBe(false);
      expect(h.git$('worktree', 'list', '--porcelain')).not.toContain(pathOf(fix));
    },
  );

  it("takes the branch off the root's kept worktree when it is clean, and is refused, leaving it as it is, while it holds uncommitted work", async () => {
    const world = await committed(h);
    // A hand-made, git-ignored .env 10db didn't seed: with the saving rule asking, the worktree
    // stays after the ship.
    h.askBeforeSaving();
    writeFileSync(join(h.repo, '.git', 'info', 'exclude'), '.env\n');
    writeFileSync(join(pathOf(world.batch), '.env'), 'SECRET=1\n');
    const { batch: root, head } = await shipped(h, { from: world });
    const branch = branchOf(root);
    const kept = pathOf(root);
    writeFileSync(join(kept, 'notes.txt'), 'half done\n');
    const { fix: refused, plans } = fixBatchOf(root, head);

    await cutWorktree(h.ctx, refused.id, plans, new AbortController().signal);

    expect(listBatches(h.store.db, {}).map((b) => b.id)).toEqual([root.id]);
    expect(gitIn(kept, 'branch', '--show-current')).toBe(branch);
    expect(readFileSync(join(kept, 'notes.txt'), 'utf8')).toBe('half done\n');
    expect(h.cards().some((c) => c.body.includes('uncommitted changes'))).toBe(true);

    rmSync(join(kept, 'notes.txt'));
    const { fix } = await cutFix(root, head);

    expect(fix).toMatchObject({ state: 'OPEN', branch });
    expect(gitIn(kept, 'branch', '--show-current')).toBe('');
    expect(readFileSync(join(kept, '.env'), 'utf8')).toBe('SECRET=1\n');

    // That fix ends with its work half done, so its own copy keeps the branch: the fix of a newer
    // failing head is refused with a card that names the copy and the file in it.
    const ended = pathOf(fix);
    writeFileSync(join(ended, 'notes.txt'), 'half done\n');
    h.state.write((w) => {
      transitionBatch(w, fix.id, { to: 'ABANDONED', reason: 'ended' });
    });
    const next = fixBatchOf(root, handPush(branch, 'by-hand.txt'));

    await cutWorktree(h.ctx, next.fix.id, next.plans, new AbortController().signal);

    const card = h.only(h.cards().filter((c) => c.body.includes(`at ${ended},`)));
    expect(card.body).toContain('notes.txt');
    // A CI fix has no start of its own to repeat.
    expect(card.body).not.toContain('start again');
    expect(listBatches(h.store.db, {}).map((b) => b.id)).not.toContain(next.fix.id);
    expect(gitIn(ended, 'branch', '--show-current')).toBe(branch);
    expect(readFileSync(join(ended, 'notes.txt'), 'utf8')).toBe('half done\n');
  });

  it('is refused when origin cannot give the failing head, leaving the branch in place', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    const { fix, plans } = fixBatchOf(root, 'f'.repeat(head.length));

    await cutWorktree(h.ctx, fix.id, plans, new AbortController().signal);

    expect(listBatches(h.store.db, {}).map((b) => b.id)).toEqual([root.id]);
    expect(h.cards()).toHaveLength(2);
    expect(local(branch)).toBe(head);
    expect(onOrigin(h, branch)).toBe(head);
  });

  it('is cut again by startup when the restart interrupted it, still a fix on the pull request branch', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    const { fix } = fixBatchOf(root, head);
    const [queued] = listWorkstreams(h.store.db, { batchId: fix.id });

    const report = await recover();
    await h.jobs.idle();

    expect(report).toMatchObject({ recut: [fix.id], deleted: [] });
    expect(h.cards()).toEqual([]);
    // The same row, so there is still one fix for the pull request, and its task kept its place.
    expect(listBatches(h.store.db, {}).filter((b) => b.ciFixOf === root.id)).toHaveLength(1);
    expect(getBatch(h.store.db, fix.id)).toMatchObject({
      state: 'OPEN',
      branch,
      baseSha: head,
      ciFixOf: root.id,
    });
    expect(listWorkstreams(h.store.db, { batchId: fix.id }).map((ws) => ws.id)).toEqual([
      queued?.id,
    ]);
    expect(gitIn(pathOf(getBatch(h.store.db, fix.id)), 'branch', '--show-current')).toBe(branch);
  });

  it('keeps its staged logs through a startup, which removes those of a finished or gone batch', async () => {
    const { batch: root, head } = await shipped(h);
    const { fix } = fixBatchOf(root, head);
    const staged = (id: BatchDto['id']) => stagedCiLogsDir(realpathSync(h.worktreeRoot), id);
    const gone = mintId('Batch');
    for (const id of [root.id, gone, fix.id])
      stageCiLogs(staged(id), [{ name: 'build.log', text: 'boom\n' }]);

    await recover();
    await h.jobs.idle();

    expect(existsSync(staged(root.id))).toBe(false);
    expect(existsSync(staged(gone))).toBe(false);
    // The cut made again carried them into the copy.
    expect(existsSync(staged(fix.id))).toBe(true);
    const copy = pathOf(getBatch(h.store.db, fix.id));
    expect(readFileSync(join(copy, CI_LOGS_IN_COPY, 'build.log'), 'utf8')).toBe('boom\n');
  });

  it('stops fixing, and offers no plain start of its task, when startup cannot cut it again', async () => {
    const { batch: root, head } = await shipped(h);
    const { fix } = fixBatchOf(root, head);
    // Files at the worktree path only a person can move: the cut is not repeated.
    mkdirSync(pathOf(fix), { recursive: true });
    writeFileSync(join(pathOf(fix), 'notes.txt'), 'mine\n');

    const report = await recover();

    expect(report).toMatchObject({ recut: [], deleted: [fix.id] });
    expect(getBatch(h.store.db, root.id).ciStopped).toBe('no_cut');
    const retries = h
      .cards()
      .flatMap((card) => card.options.map((option) => option.label))
      .filter((label) => label === 'Retry start');
    expect(retries).toEqual([]);
  });
});

describe('shipping a fix batch', () => {
  // Value: protects=the root task's For you list on the pull request; fails_when=a shipped fix batch
  // rewrites it from its own runs alone; why_new=escaped bug in delivery; no_claim=the section's wording.
  it("keeps the root batch's For you section", async () => {
    const { batch: root, head, prUrl } = await shipped(h);
    const [first] = listWorkstreams(h.store.db, { batchId: root.id });
    h.state.write((w) => {
      insertEvidence(w, {
        workstreamId: first?.id ?? mintId('Workstream'),
        kind: EvidenceKind.Watchpoint,
        command: null,
        exitCode: null,
        summary: 'A watchpoint file changed.',
        logPath: null,
        commitShas: [],
        detail: {
          head,
          skipped: null,
          hits: [
            {
              watchpoint: {
                key: 'migrations',
                label: 'Migrations',
                why: 'A revert cannot undo one',
                guidance: 'Check it runs on existing data',
                loudness: WatchpointLoudness.Show,
              },
              files: [
                { path: 'db/a.sql', status: 'A', added: 1, removed: 0, patch: '', clipped: false },
              ],
            },
          ],
        },
      });
    });
    const { fix, ws } = await cutFix(root, head);
    await commitIn(h, fix, 'src/api/fix.txt');
    h.settle(ws.id, 'DONE');

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(h.gh.body(prUrl)).toContain('Migrations');
  });

  it('adds its commits to the existing pull request without force and opens no second one', async () => {
    const { batch: root, head, prUrl } = await shipped(h);
    const branch = branchOf(root);
    const { fix, ws } = await cutFix(root, head);
    const fixed = await commitIn(h, fix, 'src/api/fix.txt');
    h.settle(ws.id, 'DONE');

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id)).toMatchObject({
      state: 'SHIPPED',
      prUrl,
      worktreePath: null,
    });
    expect(onOrigin(h, branch)).toBe(fixed);
    // A fast-forward: the failing head is in the pushed history.
    expect(h.origin$('merge-base', '--is-ancestor', head, fixed)).toBe('');
    expect(h.gh.prCreates()).toHaveLength(1);
    // Re-armed where the root wanted it.
    expect(h.gh.autoMerged).toEqual([prUrl, prUrl]);
    // The root's branch is still there for the pull request.
    expect(local(branch)).toBe(fixed);
    expect(h.cards()).toEqual([]);
  });

  it('ends closed with nothing pushed when it made no commits, though main moved and was merged in', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    const { fix, ws } = await cutFix(root, head);
    // Main moves on, and the branch takes it in, as the per-step check's base update does.
    const moved = h.commit('src/ui/elsewhere.txt');
    h.git$('push', '-q', 'origin', 'main');
    await h.git.mergeIntoBranch({
      repo: pathOf(fix),
      branch,
      from: moved,
      message: 'Merge main',
    });
    expect(gitIn(pathOf(fix), 'rev-parse', 'HEAD')).not.toBe(head);
    h.settle(ws.id, 'DONE');

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id)).toMatchObject({ state: 'CLOSED', worktreePath: null });
    expect(onOrigin(h, branch)).toBe(head);
    expect(h.gh.autoMerged).toHaveLength(1);
    expect(h.gh.prCreates()).toHaveLength(1);
    // The pull request's branch survives the close.
    expect(local(branch)).not.toBeNull();
    expect(h.cards()).toEqual([]);
  });

  it('sets aside the edits a fix left uncommitted, and ends with nothing pushed', async () => {
    const { batch: root, head } = await shipped(h);
    const branch = branchOf(root);
    const { fix, ws } = await cutFix(root, head);
    // A tracked file, edited and never committed: the fix made no commits of its own.
    const edited = join(pathOf(fix), 'src/api/alpha.txt');
    writeFileSync(edited, 'the fix, uncommitted\n');
    h.settle(ws.id, 'DONE');

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id).state).toBe('CLOSED');
    expect(h.cards()).toEqual([]);
    const copies = readdirSync(h.keptRoot, { recursive: true, encoding: 'utf8' }).filter((p) =>
      p.endsWith(join('src', 'api', 'alpha.txt')),
    );
    expect(copies.map((p) => readFileSync(join(h.keptRoot, p), 'utf8'))).toEqual([
      'the fix, uncommitted\n',
    ]);
    expect(onOrigin(h, branch)).toBe(head);
  });

  // A push takes the pull request out of its base's merge queue, which the builder or the queue may
  // have put it in since the fix started: the fix ends with nothing pushed.
  it('ends closed with nothing pushed when the pull request is in the merge queue', async () => {
    const { batch: root, head, prUrl } = await shipped(h);
    const branch = branchOf(root);
    const { fix, ws } = await cutFix(root, head);
    await commitIn(h, fix, 'src/api/fix.txt');
    h.settle(ws.id, 'DONE');
    h.gh.setInMergeQueue(prUrl, true);

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id)).toMatchObject({ state: 'CLOSED', worktreePath: null });
    expect(onOrigin(h, branch)).toBe(head);
    expect(h.gh.autoMerged).toHaveLength(1);
    expect(local(branch)).not.toBeNull();
  });

  it('pushes nothing when the merge queue cannot be read', async () => {
    const { batch: root, head, prUrl } = await shipped(h);
    const branch = branchOf(root);
    const { fix, ws } = await cutFix(root, head);
    await commitIn(h, fix, 'src/api/fix.txt');
    h.settle(ws.id, 'DONE');
    h.gh.failQueueRead.set(prUrl, new GhError('failed', 'HTTP 502'));

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id).state).not.toBe('SHIPPED');
    expect(onOrigin(h, branch)).toBe(head);
  });

  it.each([PrState.Merged, PrState.Closed])(
    'ends closed with nothing pushed when the pull request %s meanwhile',
    async (state) => {
      const { batch: root, head, prUrl } = await shipped(h);
      const branch = branchOf(root);
      const { fix, ws } = await cutFix(root, head);
      await commitIn(h, fix, 'src/api/fix.txt');
      h.settle(ws.id, 'DONE');
      h.gh.setState(prUrl, state);

      h.shipper.checkBatch(fix.id);
      await h.jobs.idle();

      expect(getBatch(h.store.db, fix.id)).toMatchObject({ state: 'CLOSED', worktreePath: null });
      expect(onOrigin(h, branch)).toBe(head);
      expect(h.gh.autoMerged).toHaveLength(1);
      expect(h.gh.prCreates()).toHaveLength(1);
      expect(local(branch)).not.toBeNull();
    },
  );
});

describe('shipping a fix batch into a held pull request', () => {
  const WORKFLOW = '.github/workflows/x.yml';

  const holdCard = (root: BatchDto) =>
    findOpenByFoldKey(h.store.db, h.project.id, guardrailHoldCardKey(root.id));

  /** The inbox the builder answers through, with the held pull request's answers wired to `h`. */
  function answering(): InboxService {
    const answers = createGuardrailHoldAnswers(h.ctx, h.shipper);
    return createInboxService({
      state: h.state,
      onParkedAnswer: () => undefined,
      onFlagAnswerInWrite: (ctx, item, answer) => answers.onAnswerInWrite(ctx, item, answer),
    });
  }

  it('arms nothing for a fix with no guardrail change, and keeps the card open', async () => {
    const { batch: root, head, prUrl } = await shipped(h, { path: WORKFLOW });
    expect(h.gh.autoMerged).toEqual([]);
    const card = holdCard(root);
    const { fix, ws } = await cutFix(root, head);
    await commitIn(h, fix, 'src/api/fix.txt');
    h.settle(ws.id, 'DONE');

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id).state).toBe('SHIPPED');
    expect(h.gh.autoMerged).toEqual([]);
    // Held, so auto-merge went off before the push, whatever the run remembered.
    expect(h.gh.autoMergeOff).toEqual([prUrl]);
    expect(holdCard(root)?.id).toBe(card?.id);
  });

  it('turns auto-merge off before a push that changes the approved diff, and pushes nothing when it cannot', async () => {
    const { batch: root, head, prUrl } = await shipped(h, { path: WORKFLOW });
    const branch = branchOf(root);
    const open = holdCard(root);
    if (open === undefined) throw new Error('the pull request has no open hold card');
    answering().answer(open.id, { choice: 'Merge' });
    await h.jobs.idle();
    expect(h.gh.autoMerged).toEqual([prUrl]);
    const { fix, ws } = await cutFix(root, head);
    await commitIn(h, fix, WORKFLOW, 'name: changed\n');
    h.settle(ws.id, 'DONE');
    h.gh.failNext.set('prDisableAutoMerge', new GhError('failed', 'GitHub refused'));

    h.shipper.checkBatch(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id).state).toBe('FAILED');
    expect(onOrigin(h, branch)).toBe(head);

    h.shipper.ship(fix.id);
    await h.jobs.idle();

    expect(getBatch(h.store.db, fix.id).state).toBe('SHIPPED');
    expect(h.gh.autoMergeOff).toEqual([prUrl]);
    expect(onOrigin(h, branch)).not.toBe(head);
    // The new diff was not approved: it is held again, with a card of its own.
    expect(h.gh.autoMerged).toEqual([prUrl]);
    expect(holdCard(root)).toBeDefined();
  });
});
