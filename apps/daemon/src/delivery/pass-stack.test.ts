import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  PASS_RETARGET_CHOICE,
  PassNoticeKind,
  PassState,
  type ProjectInput,
} from '@10db/contracts';
import {
  closePass,
  getBatch,
  getPass,
  getPassProgress,
  setClosePlan,
  setPassPullRequest,
  transitionBatch,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { nothingKept, openPassWorld, type PassWorld } from '../../test/pass-world';
import { copyFolderOf, openPassInCopy } from '../../test/open-pass-in-copy';
import { ManualClock } from '../clock';
import { GhError, PrState } from '../github';
import {
  answerPassRetargetCard,
  createPrWatch,
  resumePassSettles,
  subscribePassSettles,
  type PrWatch,
} from './index';
import { passPrBase } from './pass-pr';
import { settleClosedPass } from './pass-settle';

// Workbench spec §5.3, D24: a pass opened on a closed one stacks on it, its pull request based on the
// closed pass's branch. When the lower pass merges, the stacked pass's pull request is retargeted and
// takes the base by one merge that changes no file, once, whatever a crash cut short; when it closes
// unmerged the stacked pass offers Retarget. A local project's record pull requests follow the same.

let w: PassWorld;
let watch: PrWatch | null = null;
let unsubscribe: () => void = () => undefined;
afterEach(async () => {
  unsubscribe();
  await watch?.stop();
  watch = null;
  w.close();
});

async function world(project: Partial<ProjectInput> = {}): Promise<void> {
  w = await openPassWorld({ project });
  unsubscribe = subscribePassSettles(w.h.bus, w.h.ctx);
}

function writeAt(folder: string, path: string, content: string): void {
  const file = join(folder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * Pass A as a close leaves it: its page committed on its branch in its copy, pushed, its pull request
 * ready, its batch SHIPPED, the pass CLOSED, or SETTLED where the project's pass settles at its close.
 */
async function closedPass(settled = false) {
  const { pass, batch } = w.opened;
  const tip = w.commit('src/settings/page.tsx', 'signed off\n');
  for (const task of [w.settings, w.people]) w.h.settle(w.runOf(task), 'DONE');
  w.git$('push', '-q', 'origin', w.branch);
  const url = w.h.gh.openPr(w.branch, PrState.Open, 'main');
  w.h.state.write((ctx) => {
    setPassPullRequest(ctx, pass.id, { url, draft: false });
    setClosePlan(ctx, pass.id, { token: 't', pages: [], files: [], shared: [] });
    transitionBatch(ctx, batch.id, { to: 'SHIPPING' });
    transitionBatch(ctx, batch.id, { to: 'SHIPPED' });
    closePass(ctx, pass.id, { settled });
  });
  await w.h.jobs.idle();
  return { passId: pass.id, url, tip, branch: w.branch };
}

/** Pass B, opened on A: its page committed and pushed, its pull request based on A's branch. */
async function stacked(a: Awaited<ReturnType<typeof closedPass>>) {
  const task = w.h.addTask('More: UI work', { areas: ['people'] });
  const opened = await openPassInCopy(
    w.h.ctx,
    { projectId: w.h.project.id, name: 'More pages', taskIds: [task.id] },
    { leaseMs: 60_000, putBack: nothingKept },
    w.copies,
  );
  const folder = copyFolderOf(w.h.ctx, opened);
  const branch = opened.batch.branch ?? '';
  writeAt(folder, 'src/people/page.tsx', 'people, more\n');
  w.h.gitAt(folder, 'add', 'src/people/page.tsx');
  w.h.gitAt(folder, 'commit', '-q', '-m', 'people');
  const tip = w.h.gitAt(folder, 'rev-parse', 'HEAD');
  w.h.gitAt(folder, 'push', '-q', 'origin', branch);
  const url = w.h.gh.openPr(branch, PrState.Open, a.branch);
  w.h.state.write((ctx) => {
    setPassPullRequest(ctx, opened.pass.id, { url, draft: true });
  });
  return { passId: opened.pass.id, start: opened.pass.startSha, branch, tip, url };
}

/** The base on origin as a squash merge of the pull request leaves it: the pass's tip's tree. */
const squashOnOrigin = (tip: string): string =>
  w.h.origin$('commit-tree', '-p', 'main', '-m', 'squash', `${tip}^{tree}`);

async function watchRound(): Promise<void> {
  watch ??= createPrWatch({ ctx: w.h.ctx, clock: new ManualClock(), intervalMs: 120_000 });
  watch.start();
  await watch.idle();
  await w.h.jobs.idle();
}

const edits = (url: string) =>
  w.h.gh.calls.filter(
    (c) => c.method === 'prEditBase' && (c.args as { readonly url: string }).url === url,
  );
const baseOf = async (url: string) =>
  (await w.h.gh.prView({ repo: 'acme/widgets', ref: url }))?.baseRef;
const retargetCards = () => w.h.cards().filter((c) => c.detail?.['kind'] === 'pass_retarget');

describe('a pass stacked on a closed one (D24)', () => {
  it('when the closed pass merges, its pull request is retargeted and the stacked pass takes the base by one merge that changes no file, once, also after a crash between the two', async () => {
    for (const [i, { name, crashed }] of [
      { name: 'no crash', crashed: false },
      // A daemon killed after the merge and before the settle: the rerun finds the base merged in.
      { name: 'after a crash between the merge and the settle', crashed: true },
    ].entries()) {
      if (i > 0) {
        unsubscribe();
        await watch?.stop();
        watch = null;
        w.close();
      }
      await world();
      const a = await closedPass();
      const b = await stacked(a);
      expect.soft(getPassProgress(w.h.store.db, b.passId).stackedOn, name).toBe(a.passId);
      expect.soft(b.start, name).toBe(a.tip);
      expect.soft(passPrBase(w.h.store.db, getPass(w.h.store.db, b.passId)), name).toBe(a.branch);
      const squash = squashOnOrigin(a.tip);
      w.h.origin$('update-ref', 'refs/heads/main', squash);
      w.h.gh.setState(a.url, PrState.Merged);
      if (crashed) {
        w.h.git$('fetch', '-q', 'origin', 'main');
        await w.h.git.mergeKeepingTree({
          repo: w.h.project.repoPath,
          branch: b.branch,
          theirs: squash,
          message: 'm',
        });
      }

      await watchRound();
      await settleClosedPass(w.h.ctx, a.passId, new AbortController().signal);

      expect.soft(getPass(w.h.store.db, a.passId).state, name).toBe(PassState.Settled);
      expect.soft(edits(b.url), name).toHaveLength(1);
      const head = w.h.git$('rev-parse', `refs/heads/${b.branch}`);
      expect
        .soft(w.h.git$('rev-parse', `${head}^1`, `${head}^2`), name)
        .toBe(`${b.tip}\n${squash}`);
      expect
        .soft(w.h.git$('rev-parse', `${head}^{tree}`), name)
        .toBe(w.h.git$('rev-parse', `${b.tip}^{tree}`));
      expect.soft(w.h.origin$('rev-parse', `refs/heads/${b.branch}`), name).toBe(head);
      expect.soft(passPrBase(w.h.store.db, getPass(w.h.store.db, b.passId)), name).toBe('main');
    }
  });

  it('when the closed pass closes unmerged, the stacked one says so and offers Retarget though the read of its pull request fails, and an answer that did not go through is carried out at the next look', async () => {
    await world();
    const a = await closedPass();
    const b = await stacked(a);
    w.h.gh.setState(a.url, PrState.Closed);
    w.h.gh.failNext.set('prView', new GhError('unreachable', 'gh could not reach GitHub'));

    await watchRound();

    const card = w.h.only(retargetCards());
    expect(getPassProgress(w.h.store.db, b.passId).notices).toEqual([
      expect.objectContaining({ kind: PassNoticeKind.StackUnmerged, cardId: card.id }),
    ]);
    expect(edits(b.url)).toEqual([]);

    // The answer is recorded, and the daemon acts on it; the edit fails once.
    w.h.gh.failNext.set('prEditBase', new GhError('failed', 'HTTP 502: Bad Gateway'));
    w.h.inbox.answer(card.id, { choice: PASS_RETARGET_CHOICE });
    answerPassRetargetCard(w.h.ctx, card, { choice: PASS_RETARGET_CHOICE });
    await w.h.jobs.idle();
    expect(await baseOf(b.url)).toBe(a.branch);

    // A restart looks at the closed pass again: what was answered is carried out, not asked again.
    resumePassSettles(w.h.ctx);
    await w.h.jobs.idle();

    expect(await baseOf(b.url)).toBe('main');
    expect(retargetCards()).toEqual([]);
    expect(getPassProgress(w.h.store.db, b.passId).notices).toEqual([]);
    expect(getBatch(w.h.store.db, getPass(w.h.store.db, b.passId).batchId).baseBranch).toBe('main');
  });
});

describe('a pass on a local project (spec §5.3)', () => {
  it("bases a later pass's record pull request on the settled pass's branch while that one's is unmerged, retargets it on the base once it merges, and at start-up when that did not go through", async () => {
    await world({ delivery: 'local' });
    const a = await closedPass(true);
    // The close's landing left the base at the pass's tip.
    w.h.git$('merge', '-q', '--ff-only', a.branch);
    const b = await stacked(a);
    expect(getPass(w.h.store.db, a.passId).state).toBe(PassState.Settled);
    expect(getPassProgress(w.h.store.db, b.passId).stackedOn).toBe(a.passId);
    expect(passPrBase(w.h.store.db, getPass(w.h.store.db, b.passId))).toBe(a.branch);

    w.h.gh.setState(a.url, PrState.Merged);
    w.h.gh.failNext.set('prEditBase', new GhError('failed', 'HTTP 502: Bad Gateway'));
    await watchRound();
    await watchRound();
    expect(await baseOf(b.url)).toBe(a.branch);

    resumePassSettles(w.h.ctx);
    await w.h.jobs.idle();

    expect(await baseOf(b.url)).toBe('main');
  });
});
