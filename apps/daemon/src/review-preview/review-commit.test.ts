import { mintId, WorkstreamState, type TaskDto } from '@10db/contracts';
import { getWorkstreamRow, openHolds } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import {
  grantSharedHold,
  keepCommitToolPaths,
  keepHold,
  keepTurnWork,
  startSignOff,
  takeOutSteps,
  TakeOutWithin,
} from '../pass';
import { makeReviewCommit, type ReviewCommit } from './index';

// Review loop spec §3.3: a link's review commit is what Sign Off would put on the pass's branch for its
// page now, for each row of the table.

const stopped = (): Promise<void> => Promise.resolve();
const LINK = mintId('ReviewLink');

let w: PassWorld;
afterEach(() => {
  w.close();
});

/** `task` takes a turn in which `edit` writes; holding `src` when `shared`, kept at the turn's end. */
async function turn(task: TaskDto, edit: () => void, shared = false): Promise<void> {
  const open = w.startTurn(task);
  const ws = w.runOf(task);
  if (shared) {
    const granted = await grantSharedHold(w.deps, { workstreamId: ws, area: 'src' });
    if (!granted?.ok) throw new Error('src was not granted');
  }
  edit();
  for (const hold of openHolds(w.h.store.db, w.opened.pass.id))
    if (hold.taskId === task.id) await keepHold(w.deps, { claimId: hold.claimId });
  w.endTurn(open);
  await keepTurnWork(w.deps, { workstreamId: ws, turnId: open.id });
}

const review = (task: TaskDto, generation: number) =>
  makeReviewCommit(w.deps, { linkId: LINK, generation, taskId: task.id });
const treeOf = (rev: string) => w.h.git$('rev-parse', `${rev}^{tree}`);
const commitOf = (made: ReviewCommit) => {
  if (made.kind !== 'commit') throw new Error(`no commit: ${JSON.stringify(made)}`);
  return made;
};

describe('makeReviewCommit', () => {
  it("builds the tip, the tip with the page's work laid on, the tip once signed off, and nothing once the page has left its pass", async () => {
    w = await openPassWorld();

    // No kept commit yet: the tip.
    const first = commitOf(await review(w.settings, 1));
    expect(first).toMatchObject({ keptSha: null, throughTurn: null });
    expect(treeOf(first.sha)).toBe(treeOf(w.branch));

    // Open and unsigned: a page file and an unlanded shared change, on a tip that moved since the keep.
    await turn(
      w.settings,
      () => {
        w.write('src/shared.ts', 'shared\nsettings\n');
        w.write('src/settings/page.tsx', 'settings page\n');
      },
      true,
    );
    await turn(w.people, () => {
      w.write('src/people/page.tsx', 'people page\n');
    });
    w.h.commit('README.md', 'landed meanwhile\n');
    // Mid-turn, the commit tool keeps a shared change and leaves its hold open.
    const second = w.startTurn(w.settings);
    const granted = await grantSharedHold(w.deps, {
      workstreamId: w.runOf(w.settings),
      area: 'src',
    });
    if (!granted?.ok) throw new Error('src was not granted');
    w.write('src/shared.ts', 'shared\nsettings\nagain\n');
    w.write('src/settings/page.tsx', 'settings page, again\n');
    await keepCommitToolPaths(w.deps, {
      workstreamId: w.runOf(w.settings),
      paths: ['src/shared.ts', 'src/settings/page.tsx'],
      opId: 'commit-tool-1',
      judge: () => null,
    });
    const open = commitOf(await review(w.settings, 2));
    expect(open.keptSha).not.toBeNull();
    expect(w.h.git$('show', `${open.sha}:src/shared.ts`)).toBe('shared\nsettings\nagain');
    expect(w.h.git$('show', `${open.sha}:src/people/page.tsx`)).toBe('people');
    w.endTurn(second);
    await keepTurnWork(w.deps, { workstreamId: w.runOf(w.settings), turnId: second.id });
    w.ready(w.settings);

    startSignOff({ ...w.deps, stopLane: stopped }, w.settings.id);
    await w.deps.jobs.idle();
    expect(getWorkstreamRow(w.h.store.db, w.runOf(w.settings)).state).toBe(WorkstreamState.Done);
    expect(treeOf(open.sha)).toBe(treeOf(w.branch));
    // A rerun of the generation, as after a restart, answers its ref with the facts it was made from.
    expect(await review(w.settings, 2)).toEqual(open);

    // Signed off, the pass still open: the tip.
    const after = commitOf(await review(w.settings, 3));
    expect(after.keptSha).toBeNull();
    expect(treeOf(after.sha)).toBe(treeOf(w.branch));

    // Taken out: none.
    await takeOutSteps(
      { ...w.deps, stopLane: stopped, wrote: stopped },
      { taskId: w.people.id, within: TakeOutWithin.Alone },
    );
    expect(await review(w.people, 1)).toEqual({
      kind: 'none',
      reason: 'the page is no longer in a pass',
    });
  });
});
