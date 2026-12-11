import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ChangesScope } from '@10db/contracts';
import { openHolds } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { grantSharedHold, keepHold } from './shared-chain';
import { keepTurnWork } from './kept-work';
import { SignOffFrom, signOffSteps } from './sign-off';
import { passTurnChanges } from './turn-changes';
import { createTurnFiles, taskTurns, turnFileDiff } from './turns';

// Workbench spec §4.3, §11: a page's turns, each with the files it changed against the turn before.

let w: PassWorld;
afterEach(() => {
  w.close();
});

describe("a page's turns", () => {
  it('lists the shared files a turn kept through its hold after its page files, and none in a turn that held no shared area', async () => {
    w = await openPassWorld();
    const settings = w.runOf(w.settings);
    const shared = w.startTurn(w.settings);
    const granted = await grantSharedHold(w.deps, { workstreamId: settings, area: 'src' });
    if (!granted?.ok) throw new Error('src was not granted');
    w.write('src/button.ts', 'button\nwider\n');
    w.write('src/settings/page.tsx', 'settings work\n');
    const [hold] = openHolds(w.h.store.db, w.opened.pass.id);
    if (!hold) throw new Error('no hold');
    // The turn's end: the hold is kept and let go, then the page's work is kept.
    await keepHold(w.deps, { claimId: hold.claimId });
    w.endTurn(shared);
    await keepTurnWork(w.deps, { workstreamId: settings, turnId: shared.id });
    const later = w.startTurn(w.settings);
    w.write('src/settings/page.tsx', 'settings work, again\n');
    w.endTurn(later);
    await keepTurnWork(w.deps, { workstreamId: settings, turnId: later.id });
    const people = w.startTurn(w.people);
    w.write('src/people/page.tsx', 'people work\n');
    w.endTurn(people);
    await keepTurnWork(w.deps, { workstreamId: w.runOf(w.people), turnId: people.id });

    const deps = { db: w.h.store.db, git: w.h.git, files: createTurnFiles(w.h.git) };
    expect((await taskTurns(deps, w.settings.id)).map((t) => [t.id, t.files])).toEqual([
      [
        shared.id,
        [
          { path: 'src/settings/page.tsx', added: 1, removed: 1, firstLine: 1, deleted: false },
          { path: 'src/button.ts', added: 2, removed: 0, firstLine: 1, deleted: false },
        ],
      ],
      [
        later.id,
        [{ path: 'src/settings/page.tsx', added: 1, removed: 1, firstLine: 1, deleted: false }],
      ],
    ]);
    expect((await taskTurns(deps, w.people.id)).map((t) => t.files)).toEqual([
      [{ path: 'src/people/page.tsx', added: 1, removed: 1, firstLine: 1, deleted: false }],
    ]);
    const changed = await turnFileDiff(deps, w.settings.id, shared.id, 'src/button.ts');
    expect(changed.hunks.map((h) => h.after)).toEqual([expect.stringContaining('button\nwider')]);
    const all = await passTurnChanges(deps, settings, 'all');
    expect(all?.files.map((f) => f.path).sort()).toEqual([
      'src/button.ts',
      'src/settings/page.tsx',
    ]);
  });

  it("shows only the page's own turns in its changes, the latest turn even when it kept nothing", async () => {
    w = await openPassWorld();
    const turnOf = async (task: PassWorld['settings'], edit?: [string, string]) => {
      const turn = w.startTurn(task);
      if (edit) w.write(...edit);
      w.endTurn(turn);
      await keepTurnWork(w.deps, { workstreamId: w.runOf(task), turnId: turn.id });
    };
    const shown = async (scope: ChangesScope) => {
      const deps = { db: w.h.store.db, git: w.h.git };
      return (await passTurnChanges(deps, w.runOf(w.settings), scope))?.files.map((f) => f.path);
    };
    await turnOf(w.settings, ['src/settings/page.tsx', 'settings work\n']);
    await turnOf(w.people, ['src/people/page.tsx', 'people work\n']);
    w.ready(w.people);
    await signOffSteps(
      { ...w.deps, stopLane: () => Promise.resolve() },
      { taskId: w.people.id, from: SignOffFrom.Page },
    );
    await turnOf(w.settings);

    expect(await shown('last')).toEqual([]);
    expect(await shown('all')).toEqual(['src/settings/page.tsx']);

    await turnOf(w.settings, ['src/settings/page.tsx', 'settings work, again\n']);
    // A turn that ended and kept nothing is still the latest one.
    w.endTurn(w.startTurn(w.settings));
    expect(await shown('last')).toEqual([]);
  });

  it('marks a file the turn deleted, and gives a file it only removed lines from its first changed line, quoted or past the patch read', async () => {
    w = await openPassWorld();
    // Git quotes the first name; the last sorts after a change larger than one patch read.
    w.commit('src/settings/a é.tsx', 'one\ntwo\nthree\n');
    w.commit('src/settings/big.tsx', 'big\n');
    w.commit('src/settings/z.tsx', 'one\ntwo\nthree\n');
    const turn = w.startTurn(w.settings);
    w.write('src/settings/a é.tsx', 'one\nthree\n');
    w.write('src/settings/big.tsx', 'line\n'.repeat(60_000));
    rmSync(join(w.copy, 'src/settings/old.tsx'));
    w.write('src/settings/z.tsx', 'one\nthree\n');
    w.endTurn(turn);
    await keepTurnWork(w.deps, { workstreamId: w.runOf(w.settings), turnId: turn.id });

    const deps = { db: w.h.store.db, git: w.h.git, files: createTurnFiles(w.h.git) };
    const [listed] = await taskTurns(deps, w.settings.id);
    expect(listed?.files.map((f) => [f.path, f.deleted, f.firstLine])).toEqual([
      ['src/settings/a é.tsx', false, 2],
      ['src/settings/big.tsx', false, 1],
      ['src/settings/old.tsx', true, null],
      ['src/settings/z.tsx', false, 2],
    ]);
  });
});
