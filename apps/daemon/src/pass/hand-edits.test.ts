import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { listTaskThreadRows, openHolds } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { SetupPhase, timedSetup } from '../../test/setup-timing';
import { foldHandEdits, grantSharedHold, keepHold, keepTurnWork, passKeptRef } from './index';

// Workbench spec §6.4: when the builder sends a message, files of the page that differ from what its
// last turn left are the builder's hand edits: kept at once, named on the thread and to the agent.
// Shared files are named too, and stay out of the page's kept work.

let w: PassWorld;
afterEach(() => {
  w.close();
});

const notices = (world: PassWorld) =>
  listTaskThreadRows(world.h.store.db, world.settings.id)
    .filter((m) => m.kind === 'notice')
    .map((m) => m.body);

/** Turn 1 of Settings: the agent edits its page and a shared file, and the turn's work is kept. */
function afterFirstTurn(world: PassWorld) {
  return timedSetup(SetupPhase.Turns, () =>
    world.arrange(async () => {
      const turn = world.startTurn(world.settings);
      world.write('src/settings/page.tsx', 'settings\nby the agent\n');
      // Long enough that deleting it would fill the note's whole line cap.
      world.write('src/settings/old.tsx', 'old\n'.repeat(300));
      const granted = await grantSharedHold(world.deps, {
        workstreamId: world.runOf(world.settings),
        area: 'src',
      });
      if (!granted?.ok) throw new Error('src was not granted');
      world.write('src/button.ts', 'a button\n');
      const [hold] = openHolds(world.h.store.db, world.opened.pass.id);
      if (!hold) throw new Error('no hold on src');
      await keepHold(world.deps, { claimId: hold.claimId });
      const kept = await keepTurnWork(world.deps, {
        workstreamId: world.runOf(world.settings),
        turnId: turn.id,
      });
      world.endTurn(turn);
      return kept;
    }),
  );
}

describe('foldHandEdits', () => {
  it("keeps the builder's edits since the last turn as one more kept commit, named on the thread and to the agent", async () => {
    w = await openPassWorld();
    const before = await afterFirstTurn(w);
    w.write('src/settings/page.tsx', 'settings\nby the agent\nand by hand\n');
    unlinkSync(join(w.copy, 'src/settings/old.tsx'));
    // A shared file is the builder's too; what the agent's hold kept in `button.ts` is not.
    w.write('src/shared.ts', 'shared\nthemed by hand\n');
    // A secret file in the page is never kept, so the fold does not name it.
    w.write('src/settings/.env.local', 'TOKEN=1\n');
    const indexFile = join(w.git$('rev-parse', '--absolute-git-dir'), 'index');
    const indexBefore = readFileSync(indexFile);

    const fold = await foldHandEdits(w.deps, { workstreamId: w.runOf(w.settings) });

    expect(fold.byHand).toEqual([
      { path: 'src/settings/old.tsx', added: 0, removed: 300, firstLine: null },
      { path: 'src/settings/page.tsx', added: 1, removed: 0, firstLine: null },
      { path: 'src/shared.ts', added: 1, removed: 0, firstLine: null },
    ]);
    expect(fold.whileWorking).toBeNull();
    // The edits ride the task's kept work, on the turn's commit.
    const ref = passKeptRef(w.opened.pass.id, w.settings.id);
    expect(fold.kept).toMatchObject({ made: true, keptSha: w.git$('rev-parse', ref) });
    expect(w.git$('rev-parse', `${ref}^`)).toBe(before.keptSha);
    expect(w.git$('show', `${ref}:src/settings/page.tsx`)).toBe(
      'settings\nby the agent\nand by hand',
    );
    // Reading the edits never touches the copy's own index.
    expect(readFileSync(indexFile).equals(indexBefore)).toBe(true);
    expect(w.git$('diff', '--cached', '--name-only')).toBe('');
    // The shared file never joins the page's kept work, which a sign-off lands.
    expect(w.git$('show', `${ref}:src/shared.ts`)).toBe('shared');
    expect(notices(w)).toEqual([
      'You edited 3 files by hand:\n' +
        '- src/settings/old.tsx +0 −300\n' +
        '- src/settings/page.tsx +1 −0\n' +
        '- src/shared.ts +1 −0',
    ]);
    expect(fold.agentNote).toMatch(
      /^Since your last turn I edited these files by hand; keep my changes:\n- src\/settings\/old\.tsx \+0 −300\n- src\/settings\/page\.tsx \+1 −0\n- src\/shared\.ts \+1 −0\n\n`````diff\ndiff --git a\/src\/settings\/old\.tsx/,
    );
    // The long deletion is cut to its share, and every other file still shows its change.
    expect(fold.agentNote).toContain('…and more\ndiff --git a/src/settings/page.tsx');
    expect(fold.agentNote).toContain('+and by hand');
    expect(fold.agentNote).toContain('+themed by hand');
    expect(fold.agentNote).not.toContain('.env.local');

    // A shared edit is told once, and putting it back is an edit of its own.
    const quiet = await foldHandEdits(w.deps, { workstreamId: w.runOf(w.settings) });
    expect(quiet).toMatchObject({ byHand: [], agentNote: null });
    w.write('src/shared.ts', 'shared\n');
    const back = await foldHandEdits(w.deps, { workstreamId: w.runOf(w.settings) });
    expect(back.byHand).toEqual([{ path: 'src/shared.ts', added: 0, removed: 1, firstLine: null }]);
  });

  it('does nothing when nothing changed since the last turn', async () => {
    w = await openPassWorld();
    const before = await afterFirstTurn(w);
    const fold = await foldHandEdits(w.deps, { workstreamId: w.runOf(w.settings) });
    expect(fold).toMatchObject({ byHand: [], whileWorking: null, agentNote: null });
    expect(fold.kept).toMatchObject({ keptSha: before.keptSha, made: false, turnFiles: [] });
    expect(notices(w)).toEqual([]);
  });

  it("leaves an edit made during the page's own turn to that turn", async () => {
    w = await openPassWorld();
    w.startTurn(w.settings);
    w.write('src/settings/page.tsx', 'mid-turn\n');
    const fold = await foldHandEdits(w.deps, { workstreamId: w.runOf(w.settings) });
    expect(fold).toMatchObject({ byHand: [], whileWorking: null, agentNote: null });
    expect(w.git$('for-each-ref', 'refs/10db/passes/')).not.toContain(w.settings.id);
    expect(notices(w)).toEqual([]);
  });
});
