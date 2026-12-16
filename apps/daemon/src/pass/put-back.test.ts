import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AbandonStep } from '@10db/contracts';
import {
  abandonPassAndBatch,
  getTask,
  getTaskKeptWork,
  listTaskThreadRows,
  setAbandonStep,
  setTaskKeptWork,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { SetupPhase, timedSetup } from '../../test/setup-timing';
import type { PutBackKeptWork } from '../delivery';
import {
  foldHandEdits,
  keepTurnWork,
  keptRef,
  putBackKeptWork,
  resumePassWork,
  takeOutSteps,
  TakeOutWithin,
} from './index';
import { copyFolderOf, openPassInCopy as openPass } from '../../test/open-pass-in-copy';

// Workbench spec §5.4: a later pass that takes a taken-out task puts its kept work back, all of it or
// none: a file still as the take-out left it takes the kept version, any other merges three ways, and
// when one does not merge nothing is written and the thread names it.

let w: PassWorld;
afterEach(() => {
  w.close();
});

const stopLane = (): Promise<void> => Promise.resolve();
const wrote = (): Promise<void> => Promise.resolve();
const read = (rel: string) => readFileSync(join(w.copy, rel), 'utf8');
const lastNotice = () =>
  listTaskThreadRows(w.h.store.db, w.settings.id)
    .filter((m) => m.kind === 'notice')
    .at(-1)?.body;

/** Settings worked a turn (its page edited in a block of lines, a file added, one deleted), then taken out. */
async function takenOut(): Promise<void> {
  w = await openPassWorld();
  await timedSetup(SetupPhase.Turns, () =>
    w.arrange(async () => {
      w.commit('src/settings/long.tsx', 'one\ntwo\nthree\nfour\nfive\nsix\n');
      const turn = w.startTurn(w.settings);
      w.write('src/settings/long.tsx', 'one\ntwo, by the task\nthree\nfour\nfive\nsix\n');
      w.write('src/settings/new.tsx', 'added by the task\n');
      unlinkSync(join(w.copy, 'src/settings/old.tsx'));
      await keepTurnWork(w.deps, { workstreamId: w.runOf(w.settings), turnId: turn.id });
      w.endTurn(turn);
      await takeOutSteps(
        { ...w.deps, stopLane, wrote },
        { taskId: w.settings.id, within: TakeOutWithin.Alone },
      );
    }),
  );
  expect(read('src/settings/long.tsx')).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
}

const putBack = () => putBackKeptWork(w.deps, { repo: w.copy, taskId: w.settings.id });

const runOfSettings = () => {
  const run = getTask(w.h.store.db, w.settings.id).workstreamId;
  if (run === null) throw new Error('Settings has no run');
  return run;
};

/**
 * The first pass is abandoned; a later pass takes Settings, and its own copy is cut from the base the
 * first pass's work reached, putting the saved work back with `put`. Returns that copy's folder.
 */
async function inLaterPass(put: PutBackKeptWork): Promise<string> {
  await takeOutSteps(
    { ...w.deps, stopLane, wrote },
    { taskId: w.people.id, within: TakeOutWithin.Alone },
  );
  w.h.state.write((ctx) => {
    setAbandonStep(ctx, w.opened.pass.id, AbandonStep.Abandoning);
    abandonPassAndBatch(ctx, w.opened.pass.id);
  });
  // What landed on the pass's branch is in the base now, as a merged pull request leaves it.
  w.git$('push', '-q', 'origin', 'HEAD:main');
  const ctx = { ...w.h.ctx, putBack: put };
  const later = await openPass(
    ctx,
    { projectId: w.h.project.id, name: 'Again', taskIds: [w.settings.id] },
    { leaseMs: 60_000, putBack: put },
  );
  return copyFolderOf(ctx, later);
}

describe('putBackKeptWork', () => {
  it('gives each file still as the take-out left it the kept version, and finds every one on a rerun after a restart cut it short', async () => {
    await takenOut();
    const saved = getTaskKeptWork(w.h.store.db, w.settings.id);
    expect(await putBack()).toEqual({
      applied: ['src/settings/long.tsx', 'src/settings/new.tsx', 'src/settings/old.tsx'],
      left: [],
    });
    expect(read('src/settings/long.tsx')).toBe('one\ntwo, by the task\nthree\nfour\nfive\nsix\n');
    expect(read('src/settings/new.tsx')).toBe('added by the task\n');
    expect(existsSync(join(w.copy, 'src/settings/old.tsx'))).toBe(false);
    // The work is in the folder now; its ref stays until it lands.
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toBeNull();
    expect(w.git$('for-each-ref', keptRef(w.settings.id))).not.toBe('');
    expect(lastNotice()).toBe('Put back its saved work: 3 files.');

    // The daemon died before the write that ends the put-back.
    w.h.state.write((ctx) => {
      setTaskKeptWork(ctx, w.settings.id, saved);
    });

    expect(await putBack()).toEqual({
      applied: ['src/settings/long.tsx', 'src/settings/new.tsx', 'src/settings/old.tsx'],
      left: [],
    });
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toBeNull();
  });

  it('writes nothing while one file does not merge, and merges a file changed since three ways once all do', async () => {
    await takenOut();
    const saved = getTaskKeptWork(w.h.store.db, w.settings.id);
    w.write('src/settings/long.tsx', 'one\ntwo\nthree\nfour\nfive\nsix, edited since\n');
    w.write('src/settings/new.tsx', 'the builder made this file too\n');

    expect(await putBack()).toEqual({ applied: [], left: ['src/settings/new.tsx'] });
    expect(read('src/settings/long.tsx')).toBe('one\ntwo\nthree\nfour\nfive\nsix, edited since\n');
    expect(read('src/settings/new.tsx')).toBe('the builder made this file too\n');
    expect(existsSync(join(w.copy, 'src/settings/old.tsx'))).toBe(true);
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toEqual(saved);
    expect(lastNotice()).toBe(
      `Its saved work (${(saved?.keptSha ?? '').slice(0, 8)}) was not put back: it no longer applies cleanly here, so no file was written and it stays saved at ${keptRef(w.settings.id)}.\n` +
        'The saved work does not merge with:\n' +
        '- src/settings/new.tsx',
    );

    unlinkSync(join(w.copy, 'src/settings/new.tsx'));
    expect(await putBack()).toEqual({
      applied: ['src/settings/long.tsx', 'src/settings/new.tsx', 'src/settings/old.tsx'],
      left: [],
    });
    expect(read('src/settings/long.tsx')).toBe(
      'one\ntwo, by the task\nthree\nfour\nfive\nsix, edited since\n',
    );
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toBeNull();
  });

  it('runs when a later pass takes the task', async () => {
    await takenOut();
    const later = await inLaterPass((input) => putBackKeptWork(w.deps, input));
    expect(readFileSync(join(later, 'src/settings/long.tsx'), 'utf8')).toBe(
      'one\ntwo, by the task\nthree\nfour\nfive\nsix\n',
    );
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toBeNull();
    // What went back is the task's own work, kept with it in the new pass: never a hand edit.
    expect(await foldHandEdits(w.deps, { workstreamId: runOfSettings() })).toMatchObject({
      byHand: [],
      whileWorking: null,
    });
  });

  it('keeps the work saved whole when a file does not go back, and a second take-out keeps it on its own', async () => {
    await takenOut();
    const first = getTaskKeptWork(w.h.store.db, w.settings.id);
    // The builder's file reaches the base the later pass's copy is cut from.
    w.commit('src/settings/new.tsx', 'the builder made this file too\n');
    const later = await inLaterPass((input) => putBackKeptWork(w.deps, input));

    // Nothing went back, so the work is still saved as it was, at its ref.
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toEqual(first);
    expect(w.git$('rev-parse', keptRef(w.settings.id))).toBe(first?.keptSha);
    expect(readFileSync(join(later, 'src/settings/long.tsx'), 'utf8')).toBe(
      'one\ntwo\nthree\nfour\nfive\nsix\n',
    );

    // The page works in the new pass and is taken out again: the saved work is not written over.
    writeFileSync(
      join(later, 'src/settings/long.tsx'),
      'one\ntwo, by the task\nthree, again\nfour\nfive\nsix\n',
    );
    await takeOutSteps(
      { ...w.deps, stopLane, wrote },
      { taskId: w.settings.id, within: TakeOutWithin.Alone },
    );
    const second = getTaskKeptWork(w.h.store.db, w.settings.id);
    const ref = keptRef(w.settings.id);
    expect(second?.keptSha).toBe(w.git$('rev-parse', ref));
    expect(w.git$('rev-parse', `${ref}^2`)).toBe(first?.keptSha);
    expect(w.git$('show', `${ref}:src/settings/long.tsx`)).toBe(
      'one\ntwo, by the task\nthree, again\nfour\nfive\nsix',
    );
    expect(w.git$('show', `${ref}^2:src/settings/new.tsx`)).toBe('added by the task');
  });

  it('recovers saved work left on a ready copy by an earlier release at start-up', async () => {
    await takenOut();
    // Earlier releases marked the copy ready even when the restore did no work. A rejected
    // restore now holds the copy for Try Again, which pass-open.test.ts exercises separately.
    const later = await inLaterPass(() => Promise.resolve({ applied: [], left: [] }));
    const readLater = () => readFileSync(join(later, 'src/settings/long.tsx'), 'utf8');
    expect(readLater()).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).not.toBeNull();

    const restarted = { ...w.restart(), stopLane, wrote };
    await resumePassWork(restarted, w.copies);
    await restarted.jobs.idle();

    expect(readLater()).toBe('one\ntwo, by the task\nthree\nfour\nfive\nsix\n');
    expect(getTaskKeptWork(w.h.store.db, w.settings.id)).toBeNull();
  });
});
