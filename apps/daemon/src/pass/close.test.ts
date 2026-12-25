import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Answerer,
  CloseStep,
  ConflictError,
  Delivery,
  PassClosePageChoice,
  PassCopyState,
  PassLandStep,
  PassLandWait,
  SharedChoiceKind,
  TaskMessageKind,
  type PassCloseRequest,
  type PassId,
  type ProjectInput,
  type TaskDto,
} from '@10db/contracts';
import {
  getBatch,
  getPass,
  getPassChecks,
  getPassLanding,
  getPassProgress,
  getProject,
  getTask,
  findOpenByFoldKey,
  getWorkstreamRow,
  insertSystemNotice,
  listTaskThread,
  offerAllowThis,
  offerToAgent,
  openHolds,
  openPassTurn,
  patchProject,
  schema,
  setClosePlan,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { waitFor } from '../../test/fixtures';
import { openPassWorld, type PassWorld } from '../../test/pass-world';
import { SetupPhase, timedSetup } from '../../test/setup-timing';
import {
  createPassPullRequests,
  jobKey,
  JobQueue,
  passGateKind,
  type PassPullRequests,
} from '../delivery';
import { silentLogger } from '../log';
import { systemProcesses } from '../recovery';
import { createGateRunner } from '../verify';
import {
  closeSteps,
  createPassCloses,
  gateFailedKey,
  type CloseDeps,
  type CloseShip,
  type PassCloses,
} from './close';
import { closeGateOf } from './close-lists';
import { passFolderCardKey } from './folder';
import {
  grantSharedHold,
  joinPass,
  keepHold,
  keepTurnWork,
  putBackKeptWork,
  startAbandon,
  type PassWorkDeps,
} from './index';

// Workbench spec §5.4, §5.5, §12: Close Pass signs off the pages set to it, lands what is kept, gates,
// takes the other pages out, pushes, fast-forwards the folder's branch and closes, step by recorded
// step; a failed gate reopens the pass, and an Abandon takes a closing pass over.

const stopped = (): Promise<void> => Promise.resolve();

let w: PassWorld & { readonly withPeople: boolean };
let prs: PassPullRequests | null = null;
/** Stops the world's ship and closes it: after each test, and between the rows a test loops over. */
async function closeWorld(): Promise<void> {
  await prs?.stop();
  prs = null;
  w.close();
}
afterEach(closeWorld);

async function world(project: Partial<ProjectInput>, people: 'join' | 'park' = 'join') {
  w = { ...(await openPassWorld({ project, people })), withPeople: people === 'join' };
}

/** The close's deps on `base`, with 7b's real ship over the harness and its fake gh. */
function closeDeps(base: PassWorkDeps = w.deps, retire = false): CloseDeps {
  prs = createPassPullRequests({
    ...w.h.ctx,
    state: base.state,
    gate: createGateRunner({ sandbox: null, logger: silentLogger }),
    dataDir: w.h.dataDir,
    sessionEnv: () => ({ PATH: '/usr/bin:/bin' }),
    identifyProcess: (pid) => systemProcesses.identify(pid),
    review: null,
  });
  return {
    ...base,
    describePage: w.deps.describePage,
    stopLane: stopped,
    wrote: stopped,
    ship: prs,
    gateWhere: (pass) => closeGateOf(passGateKind(getProject(base.state.db, pass.projectId))),
    ...(retire ? { retireCopy: (passId: PassId) => w.copies.retire(passId) } : {}),
  };
}

/** Each page in this pass has one kept turn. */
function editPages(): Promise<void> {
  return timedSetup(SetupPhase.Turns, () =>
    w.arrange(async () => {
      for (const [task, path] of [
        [w.settings, 'src/settings/page.tsx'],
        [w.people, 'src/people/page.tsx'],
      ] as const) {
        if (!w.withPeople && task.id === w.people.id) continue;
        const turn = w.startTurn(task);
        w.write(path, `${task.title} work\n`);
        w.endTurn(turn);
        await keepTurnWork(w.deps, { workstreamId: w.runOf(task), turnId: turn.id });
      }
    }),
  );
}

/** `task` takes a turn holding `src`, in which `path` is written, kept as a turn's end keeps it. */
function sharedTurn(task: TaskDto, path: string): Promise<void> {
  return timedSetup(SetupPhase.Turns, () =>
    w.arrange(async () => {
      const turn = w.startTurn(task);
      const granted = await grantSharedHold(w.deps, { workstreamId: w.runOf(task), area: 'src' });
      if (!granted?.ok) throw new Error('src was not granted');
      w.write(path, `${task.title} shared\n`);
      for (const hold of openHolds(w.h.store.db, w.opened.pass.id))
        await keepHold(w.deps, { claimId: hold.claimId });
      w.endTurn(turn);
      await keepTurnWork(w.deps, { workstreamId: w.runOf(task), turnId: turn.id });
    }),
  );
}

/** Close Pass confirmed on the lists as shown: Settings signed off, People taken out if joined. */
async function confirm(
  deps: CloseDeps,
  files: PassCloseRequest['files'] = [],
  shared: PassCloseRequest['shared'] = [],
) {
  const closes = createPassCloses(deps);
  const shown = await closes.preview(w.opened.pass.id);
  const answer = await closes.close(w.opened.pass.id, {
    token: shown.token,
    pages: [
      { taskId: w.settings.id, choice: PassClosePageChoice.SignOff },
      ...(w.withPeople ? [{ taskId: w.people.id, choice: PassClosePageChoice.TakeOut }] : []),
    ],
    files,
    shared,
  });
  expect(answer.outcome).toBe('closing');
  await w.h.jobs.idle();
  return closes;
}

const passState = () => getPass(w.h.store.db, w.opened.pass.id).state;
const batchState = () => getBatch(w.h.store.db, w.opened.pass.batchId).state;
const read = (path: string) => readFileSync(join(w.copy, path), 'utf8');
const landed = () =>
  w.h
    .git$('log', '--reverse', '--format=%s', `${w.opened.pass.startSha}..${w.branch}`)
    .split('\n')
    .filter(Boolean);

describe('Finish', () => {
  it('closes: signs off, places, takes out, pushes, and writes no other file', async () => {
    await world({ gateCommand: 'true' });
    await editPages();
    w.write('docs/new.md', 'a file no page owns\n');

    await confirm(closeDeps(), [
      { path: 'docs/new.md', placeIn: w.settings.id },
      { path: 'notes.md', placeIn: null },
    ]);

    expect(passState()).toBe('CLOSED');
    expect(batchState()).toBe('SHIPPED');
    expect(landed()).toEqual(['Settings: UI work', 'Settings: UI work: docs/new.md']);
    const tip = w.git$('rev-parse', w.branch);
    // People's page is back as it was, its work kept.
    expect(read('src/people/page.tsx')).toBe('people\n');
    expect(w.git$('show', `refs/10db/kept/${w.people.id}:src/people/page.tsx`)).toBe(
      'People: UI work work',
    );
    expect(getTask(w.h.store.db, w.people.id).passId).toBeNull();
    expect(getWorkstreamRow(w.h.store.db, w.runOf(w.settings)).state).toBe('DONE');
    expect(w.git$('for-each-ref', `refs/10db/passes/${w.opened.pass.id}/${w.settings.id}`)).toBe(
      '',
    );
    // Pushed, and its pull request opened ready for review, never set to merge itself.
    expect(w.h.origin$('rev-parse', w.branch)).toBe(tip);
    expect(w.h.gh.prCreates()).toMatchObject([{ head: w.branch, draft: false }]);
    expect(getPassChecks(w.h.store.db, w.opened.pass.id).gate.state).toBe('passed');
  });

  it('reopens the pass when its gate fails in a scratch worktree before any take-out, or in the folder after the take-outs, and a signed-off page it names takes the fix', async () => {
    const rows = [
      {
        name: 'in a scratch worktree, before any take-out',
        project: { gateCommand: "echo 'the gate says no'; false" },
        takenOut: false,
        notice: /^The gate failed on [0-9a-f]{7}, run in a scratch worktree/,
        fixes: false,
      },
      {
        name: 'in the folder, after the take-outs, naming Settings’ page',
        project: {
          gateCommand: "echo 'src/settings/page.tsx: the gate says no'; false",
          delivery: 'local' as const,
        },
        takenOut: true,
        notice:
          /^The gate failed in the pass's copy, after People: UI work was taken out, so the pass is open again without it:/,
        fixes: true,
      },
    ];
    for (const [at, { name, project, takenOut, notice, fixes }] of rows.entries()) {
      if (at > 0) await closeWorld();
      await world(project);
      await editPages();
      const signedOff = w.runOf(w.settings);

      await confirm(closeDeps());

      // The page the failure names takes it as its next message, in a new run; none is started for a
      // failure that names no page.
      const fix = w.runOf(w.settings);
      expect.soft(fix !== signedOff, name).toBe(fixes);
      if (fixes) {
        const row = getWorkstreamRow(w.h.store.db, fix);
        expect.soft(row.state, name).toBe('QUEUED');
        const message = listTaskThread(w.h.store.db, w.settings.id).findLast(
          (m) => m.kind === TaskMessageKind.Message,
        );
        expect.soft(message?.body, name).toContain('src/settings/page.tsx: the gate says no');
        expect
          .soft(row.nextAction, name)
          .toMatchObject({ kind: 'feedback', messageId: message?.id });
      }

      expect.soft(passState(), name).toBe('OPEN');
      expect.soft(getPassProgress(w.h.store.db, w.opened.pass.id).closeStep, name).toBeNull();
      expect.soft(batchState(), name).toBe('OPEN');
      expect.soft(w.h.cards(), name).toEqual([]);
      expect
        .soft(
          w.h.notices().filter((n) => n.key === gateFailedKey(w.opened.pass.id)),
          name,
        )
        .toMatchObject([
          {
            tone: 'warning',
            taskId: null,
            line: 'The gate failed as UI Workbench pass "Polish" closed',
          },
        ]);
      // Step 2 stands: Settings is signed off; nothing was pushed or fast-forwarded.
      expect.soft(landed(), name).toEqual(['Settings: UI work']);
      expect.soft(w.git$('symbolic-ref', '--short', 'HEAD'), name).toBe(w.branch);
      expect.soft(getTask(w.h.store.db, w.people.id).passId === null, name).toBe(takenOut);
      // The Workbench says so in red, the log's tail under its first line.
      const said = getPassProgress(w.h.store.db, w.opened.pass.id).notices;
      expect
        .soft(
          said.map((n) => n.kind),
          name,
        )
        .toEqual(['gate_failed']);
      expect.soft(said[0]?.text, name).toMatch(notice);
      expect
        .soft(said[0]?.text.split('\n').slice(1).join('\n'), name)
        .toContain('the gate says no');
    }
  }, 120_000);

  describe('after its failed gate took a page out and Add Page put it back', () => {
    const ends = [
      {
        name: 'an Abandon finishes',
        // An Abandon deletes the page's changes, the saved work it carried back in included.
        kept: null,
        end: async (deps: CloseDeps) => {
          await startAbandon(deps, w.opened.pass.id);
          return 'ABANDONED';
        },
      },
      {
        name: 'the next close finishes',
        kept: 'People: UI work work',
        end: async (deps: CloseDeps) => {
          deps.state.write((ctx) => patchProject(ctx, w.h.project.id, { gateCommand: 'true' }));
          const closes = createPassCloses(deps);
          const shown = await closes.preview(w.opened.pass.id);
          await closes.close(w.opened.pass.id, {
            token: shown.token,
            pages: [{ taskId: w.people.id, choice: PassClosePageChoice.TakeOut }],
            files: [],
            shared: [],
          });
          await deps.jobs.idle();
          expect
            .soft(getPassProgress(deps.state.db, w.opened.pass.id).notices, 'the next close')
            .toEqual([]);
          return 'SETTLED';
        },
      },
    ];
    const rows = ends.flatMap((row) => [
      { ...row, restart: false, name: `${row.name} in one daemon` },
      { ...row, restart: true, name: `${row.name} after a restart` },
    ]);
    it('an Abandon or the next close finishes, in one daemon or after a restart', async () => {
      for (const [at, { name, end, restart, kept }] of rows.entries()) {
        if (at > 0) await closeWorld();
        await world({ gateCommand: 'false', delivery: 'local' });
        await editPages();
        await confirm(closeDeps());
        expect(getTask(w.h.store.db, w.people.id).passId, name).toBeNull();
        await joinPass(
          w.h.ctx,
          w.opened.pass.id,
          { pages: [], taskIds: [w.people.id], firstMessage: null },
          Answerer.Builder,
          { leaseMs: 60_000, putBack: (input) => putBackKeptWork(w.deps, input) },
        );
        expect(read('src/people/page.tsx'), name).toBe('People: UI work work\n');

        const state = await end(closeDeps(restart ? w.restart() : w.deps));

        expect.soft(passState(), name).toBe(state);
        expect
          .soft(getTask(w.h.store.db, w.people.id), name)
          .toMatchObject({ passId: null, status: 'open' });
        expect.soft(read('src/people/page.tsx'), name).toBe('people\n');
        if (kept === null)
          expect
            .soft(
              w.git$('for-each-ref', '--format=%(refname)', `refs/10db/kept/${w.people.id}`),
              name,
            )
            .toBe('');
        else
          expect
            .soft(w.git$('show', `refs/10db/kept/${w.people.id}:src/people/page.tsx`), name)
            .toBe(kept);
      }
    }, 240_000);
  });

  // Two closes, each with a scratch gate: longer than one test's default under a full run's load.
  it(
    'lands, at the next close, a shared change chosen Drop when the gate failed before its take-out',
    {
      timeout: 120_000,
    },
    async () => {
      await world({ gateCommand: 'true' });
      // The gate fails the first time it runs and passes after.
      const flag = join(w.h.dataDir, 'gate-ran');
      w.h.state.write((ctx) =>
        patchProject(ctx, w.h.project.id, {
          gateCommand: `test -e '${flag}' || { touch '${flag}'; exit 1; }`,
        }),
      );
      await editPages();
      await sharedTurn(w.people, 'src/button.ts');

      await confirm(closeDeps(), [], [{ seq: 1, choice: SharedChoiceKind.Drop }]);
      expect(passState()).toBe('OPEN');

      // People is signed off at the next close, with its change kept: the change lands before it.
      const closes = createPassCloses(closeDeps());
      const shown = await closes.preview(w.opened.pass.id);
      await closes.close(w.opened.pass.id, {
        token: shown.token,
        pages: [{ taskId: w.people.id, choice: PassClosePageChoice.SignOff }],
        files: [],
        shared: [],
      });
      await w.h.jobs.idle();

      expect(passState()).toBe('CLOSED');
      expect(landed()).toEqual([
        'Settings: UI work',
        'Shared change 1 of People: UI work',
        'People: UI work',
      ]);
      expect(w.git$('show', `${w.branch}:src/button.ts`)).toBe('People: UI work shared');
    },
  );

  it('waits with the pass card while its copy is off its branch, and goes on once it is back', async () => {
    await world({ gateCommand: null });
    await editPages();
    const closes = createPassCloses({ ...closeDeps(), folderPollMs: 10 });
    const shown = await closes.preview(w.opened.pass.id);
    const folderCard = () =>
      findOpenByFoldKey(w.h.store.db, w.h.project.id, passFolderCardKey(w.opened.pass.id));
    // The close is confirmed, and the builder moves the copy before its first step runs.
    w.h.state.write((ctx) => {
      setClosePlan(ctx, w.opened.pass.id, {
        token: shown.token,
        pages: [
          { taskId: w.settings.id, choice: PassClosePageChoice.SignOff },
          { taskId: w.people.id, choice: PassClosePageChoice.TakeOut },
        ],
        files: [],
        shared: [],
      });
    });
    w.git$('switch', '-q', '-c', 'elsewhere');

    closes.continueClose(w.opened.pass.id);
    await waitFor(() => folderCard() !== undefined, 60_000);

    // Nothing is landed or taken out while the copy holds another branch's files.
    expect(passState()).toBe('CLOSING');
    expect(landed()).toEqual([]);

    w.git$('switch', '-q', w.branch);
    await waitFor(() => passState() === 'CLOSED', 60_000);
    await w.h.jobs.idle();

    expect(landed()).toEqual(['Settings: UI work']);
    expect(folderCard()).toBeUndefined();
  });

  describe('where nothing can merge', () => {
    const base = () => w.h.git$('rev-parse', 'main');

    // Keep one two-page Local close below. The landing races need only the page being signed off.
    async function localLanding(gateCommand: string | null) {
      await world({ delivery: Delivery.Local, gateCommand }, 'park');
      await editPages();
    }

    it("lands a local pass into Your folder by fast-forward only, leaving the builder's edit and no copy", async () => {
      await world({ delivery: Delivery.Local, gateCommand: null });
      await editPages();
      const folder = w.h.project.repoPath;
      writeFileSync(join(folder, 'src/shared.ts'), 'edited by the builder\n');
      const before = base();

      await confirm(closeDeps(w.deps, true));
      await waitFor(
        () => getPass(w.h.store.db, w.opened.pass.id).copy.state === PassCopyState.Gone,
        60_000,
      );

      expect(passState()).toBe('SETTLED');
      const tip = w.h.git$('rev-parse', w.branch);
      expect(tip).not.toBe(before);
      expect(base()).toBe(tip);
      expect(readFileSync(join(folder, 'src/settings/page.tsx'), 'utf8')).toBe(
        'Settings: UI work work\n',
      );
      expect(readFileSync(join(folder, 'src/shared.ts'), 'utf8')).toBe('edited by the builder\n');
      expect(w.h.git$('status', '--porcelain')).toBe('M src/shared.ts');
      expect(existsSync(w.copy)).toBe(false);
    });

    it('saves a file the builder left out of the close before the copy goes, never deleting it', async () => {
      await localLanding(null);
      writeFileSync(join(w.copy, 'src/stray.ts'), 'left out of the close\n');

      await confirm(closeDeps(w.deps, true), [{ path: 'src/stray.ts', placeIn: null }]);
      await waitFor(
        () => getPass(w.h.store.db, w.opened.pass.id).copy.state === PassCopyState.Gone,
        60_000,
      );

      expect(existsSync(w.copy)).toBe(false);
      expect(
        w.h
          .notices()
          .some((n) => n.key.startsWith('worktree-saved:') && n.line.includes('Saved 1')),
      ).toBe(true);
    });

    it('waits, writing nothing in Your folder and holding no queue, while the builder has an edit where it lands, then lands', async () => {
      await localLanding(null);
      const folder = w.h.project.repoPath;
      const edited = join(folder, 'src/settings/page.tsx');
      writeFileSync(edited, 'the builder is working here\n');
      const before = base();

      const closes = await confirm(closeDeps());

      expect(passState()).toBe('CLOSING');
      expect(base()).toBe(before);
      expect(readFileSync(edited, 'utf8')).toBe('the builder is working here\n');
      const waiting = getPassProgress(w.h.store.db, w.opened.pass.id).notices.find(
        (n) => n.kind === 'close',
      );
      expect(waiting?.text).toContain('src/settings/page.tsx');
      expect(waiting?.text).not.toContain('git ');
      // The wait ended its job: a Board copy's landing in the ship queue runs meanwhile.
      let ran = false;
      w.h.ctx.jobs.run(jobKey(w.opened.batch, JobQueue.Ship), () => {
        ran = true;
        return Promise.resolve();
      });
      await w.h.jobs.idle();
      expect(ran).toBe(true);

      // The builder commits the edit on the base, which moves it under the landing: the close merges the
      // new base in again rather than landing the old tip, and the two edits of one file do not merge.
      w.h.git$('commit', '-q', '-am', 'the builder finished their edit');
      const theirs = w.h.git$('rev-parse', 'main');
      closes.continueClose(w.opened.pass.id);
      await w.h.jobs.idle();

      expect(passState()).toBe('OPEN');
      expect(base()).toBe(theirs);
      expect(
        getPassProgress(w.h.store.db, w.opened.pass.id).notices.find((n) =>
          n.text.includes('src/settings/page.tsx'),
        )?.sendable,
      ).toBe(true);
    });

    it('merges a base that moved after the gate, gates again and lands, recording no step backwards', async () => {
      await localLanding('true');
      const deps = closeDeps();
      let gates = 0;
      const ship = {
        ...deps.ship,
        gatePassTip: async (i: Parameters<CloseShip['gatePassTip']>[0]) => {
          const ran = await deps.ship.gatePassTip(i);
          gates += 1;
          // The base moves right after the close's own gate: its first look at the copy.
          if (gates === 1) w.h.commit('docs/base-moved.md', 'the base moved\n');
          return ran;
        },
      };

      await confirm({ ...deps, ship });

      expect(passState()).toBe('SETTLED');
      expect(gates).toBe(2);
      const tip = w.h.git$('rev-parse', w.branch);
      expect(base()).toBe(tip);
      expect(w.h.git$('show', `${tip}:docs/base-moved.md`)).toBe('the base moved');
      expect(getPassProgress(w.h.store.db, w.opened.pass.id).closeStep).toBe(CloseStep.Closed);
      expect(
        getPassProgress(w.h.store.db, w.opened.pass.id).notices.filter((n) => n.kind === 'close'),
      ).toEqual([]);
    });

    it('waits when the base keeps moving, then merges it in, gates again and lands once it is still', async () => {
      await localLanding('true');
      const deps = closeDeps();
      const clock = new ManualClock();
      let gates = 0;
      const ship = {
        ...deps.ship,
        gatePassTip: async (i: Parameters<CloseShip['gatePassTip']>[0]) => {
          const ran = await deps.ship.gatePassTip(i);
          gates += 1;
          // The base moves after the close's own gate and after each of the four gates of the landing
          // that follow, so the landing races it three times and waits on the fourth.
          if (gates <= 5) w.h.commit(`docs/moved-${String(gates)}.md`, 'the base moved\n');
          return ran;
        },
      };

      const closes = await confirm({ ...deps, ship, clock });

      expect(passState()).toBe('CLOSING');
      expect(getPassLanding(w.h.store.db, w.opened.pass.id)).toMatchObject({
        step: PassLandStep.Merging,
        wait: PassLandWait.BaseMoving,
      });
      // The base is still for the wait: the next look brings it in, gates the merged tip and lands.
      clock.advance(11 * 60_000);
      closes.recheck();
      await w.h.jobs.idle();

      expect(passState()).toBe('SETTLED');
      expect(gates).toBe(6);
      const tip = w.h.git$('rev-parse', w.branch);
      expect(base()).toBe(tip);
      expect(w.h.git$('show', `${tip}:docs/moved-5.md`)).toBe('the base moved');
    });

    it('gates a tip again that a stopped gate left merged but ungated, before it lands', async () => {
      await localLanding('true');
      const deps = closeDeps();
      let gates = 0;
      const ship = {
        ...deps.ship,
        gatePassTip: async (i: Parameters<CloseShip['gatePassTip']>[0]) => {
          gates += 1;
          // The base moves after the close's own gate; the landing's gate is then stopped by an update.
          if (gates === 2) return { ...(await deps.ship.gatePassTip(i)), aborted: true };
          const ran = await deps.ship.gatePassTip(i);
          if (gates === 1) w.h.commit('docs/base-moved.md', 'the base moved\n');
          return ran;
        },
      };

      const closes = await confirm({ ...deps, ship });
      // The stop left the pass closing with the base merged in its branch and Your folder untouched.
      expect(passState()).toBe('CLOSING');
      expect(base()).not.toBe(w.h.git$('rev-parse', w.branch));
      expect(w.h.git$('show', `${w.branch}:docs/base-moved.md`)).toBe('the base moved');

      closes.continueClose(w.opened.pass.id);
      await w.h.jobs.idle();

      expect(passState()).toBe('SETTLED');
      expect(gates).toBe(3);
      expect(base()).toBe(w.h.git$('rev-parse', w.branch));
    });
  });

  it("closes by the fast-forward alone with no origin, settling at once, and drops the pass's Allow this offers, leaving a Send to Agent offer", async () => {
    await world({ gateCommand: null });
    await editPages();
    w.git$('remote', 'remove', 'origin');
    const { denied, finding } = w.h.store.write((ctx) => {
      const stopped = insertSystemNotice(ctx, w.settings.id, 'Auto mode stopped this Bash call');
      offerAllowThis(ctx, stopped.id, 'I approve this exact Bash call.');
      const review = insertSystemNotice(ctx, w.settings.id, 'Review: the label is cut off');
      offerToAgent(ctx, review.id, 'Fix the label');
      return { denied: stopped, finding: review };
    }).value;

    await confirm(closeDeps());

    expect(passState()).toBe('SETTLED');
    expect(
      listTaskThread(w.h.store.db, w.settings.id)
        .filter((m) => m.id === denied.id || m.id === finding.id)
        .map((m) => [m.id, m.sendable, m.allowThis]),
    ).toEqual([
      [denied.id, false, false],
      [finding.id, true, false],
    ]);
    expect(batchState()).toBe('SHIPPED');
    expect(w.h.gh.prCreates()).toEqual([]);
  });

  it('goes on from its recorded step after a kill before the gate or after the push, making nothing twice', async () => {
    const rows = [
      { name: 'before the gate', kill: 'gatePassTip' as const, step: 2 },
      { name: 'after the push', kill: 'pushPassBranch' as const, step: 5 },
    ];
    for (const [at, { name, kill, step }] of rows.entries()) {
      if (at > 0) await closeWorld();
      await world({ gateCommand: 'true' });
      await editPages();
      const deps = closeDeps();
      const crashing: CloseDeps = {
        ...deps,
        ship: {
          ...deps.ship,
          gatePassTip:
            kill === 'gatePassTip'
              ? () => Promise.reject(new Error('the daemon stopped'))
              : (i) => deps.ship.gatePassTip(i),
          pushPassBranch:
            kill === 'pushPassBranch'
              ? async (passId, signal) => {
                  await deps.ship.pushPassBranch(passId, signal);
                  throw new Error('the daemon stopped');
                }
              : (passId, signal) => deps.ship.pushPassBranch(passId, signal),
        },
      };
      await confirm(crashing);
      expect.soft(passState(), name).toBe('CLOSING');
      expect.soft(getPassProgress(w.h.store.db, w.opened.pass.id).closeStep, name).toBe(step);

      await closeSteps(closeDeps(w.restart()), w.opened.pass.id, new AbortController().signal);

      expect.soft(passState(), name).toBe('CLOSED');
      expect.soft(landed(), name).toEqual(['Settings: UI work']);
      expect.soft(w.h.gh.prCreates(), name).toHaveLength(1);
    }
  }, 120_000);

  const STOPS = [
    {
      name: 'its gate was stopped by something other than an Abandon',
      ship: (real: CloseShip, again: () => void): Partial<CloseShip> => {
        let stopped = false;
        return {
          gatePassTip: (i) => {
            if (stopped) {
              again();
              return real.gatePassTip(i);
            }
            stopped = true;
            return Promise.resolve({
              passed: false,
              aborted: true,
              logPath: '',
              tail: '',
            });
          },
        };
      },
      notice:
        /^The close stopped while running the gate in a separate copy: the gate was stopped before it finished\./,
    },
  ];

  it('goes on with Continue Close after its gate was stopped by something other than an Abandon', async () => {
    for (const [at, { name, ship, notice }] of STOPS.entries()) {
      if (at > 0) await closeWorld();
      await world({ gateCommand: 'true' });
      await editPages();
      const deps = closeDeps();
      const stuckNow = () =>
        getPassProgress(w.h.store.db, w.opened.pass.id).notices.find((n) => n.id === 'close');
      // Whether the stopped close's notice was still up when the close went on.
      let stuckWhenAgain: unknown = null;
      const closes = await confirm({
        ...deps,
        ship: {
          ...deps.ship,
          ...ship(deps.ship, () => {
            stuckWhenAgain = stuckNow() ?? false;
          }),
        },
      });
      expect.soft(passState(), name).toBe('CLOSING');
      const stuck = stuckNow();
      expect.soft(stuck?.text, name).toMatch(notice);
      expect.soft(stuck?.text, name).not.toMatch(/UNIQUE|pass_take_outs/);
      expect.soft(stuck?.text, name).toMatch(/Continue Close goes on from where it stopped/);

      const again = closes.continueClose(w.opened.pass.id);
      await w.h.jobs.idle();

      expect.soft(again.outcome, name).toBe('closing');
      expect.soft(stuckWhenAgain, name).toBe(false);
      expect.soft(passState(), name).toBe('CLOSED');
      expect.soft(landed(), name).toEqual(['Settings: UI work']);
      expect.soft(getPassProgress(w.h.store.db, w.opened.pass.id).notices, name).toEqual([]);
      // Only a closing pass is continued.
      expect.soft(() => closes.continueClose(w.opened.pass.id), name).toThrow(ConflictError);
    }
  }, 120_000);

  it('goes on when Close Pass is asked again while its job is stopping on an error', async () => {
    await world({ gateCommand: 'true' });
    await editPages();
    const deps = closeDeps();
    let failed = false;
    let again: Promise<unknown> = Promise.resolve();
    const closes: PassCloses = createPassCloses({
      ...deps,
      ship: {
        ...deps.ship,
        pushPassBranch: (passId, signal) => {
          if (failed) return deps.ship.pushPassBranch(passId, signal);
          failed = true;
          // The builder asks again just as the push fails, before the job has stopped.
          again = closes.close(passId, { token: '', pages: [], files: [], shared: [] });
          return Promise.reject(new Error('origin is offline'));
        },
      },
    });
    const shown = await closes.preview(w.opened.pass.id);
    await closes.close(w.opened.pass.id, {
      token: shown.token,
      pages: [{ taskId: w.settings.id, choice: PassClosePageChoice.SignOff }],
      files: [],
      shared: [],
    });
    await w.h.jobs.idle();
    await again;
    await w.h.jobs.idle();

    expect(await again).toMatchObject({ outcome: 'closing' });
    expect(passState()).toBe('CLOSED');
    expect(getPassProgress(w.h.store.db, w.opened.pass.id).notices).toEqual([]);
  });

  it('lets go of a hold it cannot keep, and closes', async () => {
    await world({ gateCommand: 'true' });
    await editPages();
    w.startTurn(w.people);
    const granted = await grantSharedHold(w.deps, { workstreamId: w.runOf(w.people), area: 'src' });
    if (!granted?.ok) throw new Error('src was not granted');
    w.write('src/button.ts', 'button\n');
    const [hold] = openHolds(w.h.store.db, w.opened.pass.id);
    if (!hold) throw new Error('no hold');
    w.h.state.write((ctx) => {
      setClosePlan(ctx, w.opened.pass.id, {
        token: 't',
        pages: [{ taskId: w.people.id, choice: PassClosePageChoice.TakeOut }],
        files: [],
        shared: [],
      });
    });
    // People's turn held src when the close began, and the hold's record is gone since.
    w.h.store.db
      .update(schema.passHolds)
      .set({ recordSha: '0'.repeat(40) })
      .run();
    w.git$('update-ref', '-d', `refs/10db/passes/${w.opened.pass.id}/holds/${hold.claimId}`);

    await closeSteps(closeDeps(), w.opened.pass.id, new AbortController().signal);

    expect(passState()).toBe('CLOSED');
    expect(openHolds(w.h.store.db, w.opened.pass.id)).toEqual([]);
  });

  const REFUSALS = [
    {
      name: 'a Drop of a change the page set to Sign Off Now is built with once its turn is kept',
      stop: async () => {
        // Settings' turn was open when the close was asked: stopping it keeps the turn, built with
        // every shared change granted so far.
        const turn = openPassTurn(w.h.store.db, w.settings.id);
        if (turn === undefined) throw new Error('no open turn');
        w.endTurn(turn);
        await keepTurnWork(w.deps, { workstreamId: w.runOf(w.settings), turnId: turn.id });
      },
      refused: /Shared change 1 cannot be dropped: Settings: UI work is set to Sign Off Now/,
    },
    {
      name: 'Sign Off Now for a page whose run failed as it stopped',
      stop: () => {
        w.h.settle(w.runOf(w.settings), 'FAILED');
        return Promise.resolve();
      },
      refused: /Settings: UI work cannot be signed off now: its run failed/,
    },
  ];

  it('refuses, after the agents stop, a Drop of a change a page set to Sign Off Now is built with once its turn is kept, and Sign Off Now for a page whose run failed as it stopped', async () => {
    for (const [at, { name, stop, refused }] of REFUSALS.entries()) {
      if (at > 0) await closeWorld();
      await world({ gateCommand: 'true' });
      await sharedTurn(w.people, 'src/button.ts');
      w.startTurn(w.settings);
      w.write('src/settings/page.tsx', 'mid-turn\n');
      let stopped = false;
      const closes = createPassCloses({
        ...closeDeps(),
        stopLane: async (ws) => {
          if (ws !== w.runOf(w.settings) || stopped) return;
          stopped = true;
          await stop();
        },
      });
      const shown = await closes.preview(w.opened.pass.id);

      await expect
        .soft(
          closes.close(w.opened.pass.id, {
            token: shown.token,
            pages: [
              { taskId: w.settings.id, choice: PassClosePageChoice.SignOff },
              { taskId: w.people.id, choice: PassClosePageChoice.TakeOut },
            ],
            files: [],
            shared: [{ seq: 1, choice: SharedChoiceKind.Drop }],
          }),
          name,
        )
        .rejects.toThrow(refused);

      expect.soft(passState(), name).toBe('OPEN');
      expect.soft(getPassProgress(w.h.store.db, w.opened.pass.id).closePlan, name).toBeNull();
    }
  }, 120_000);

  it(
    "is taken over by an Abandon while its gate runs: the gate's signal is raised and the pass ends ABANDONED",
    { timeout: 120_000 },
    async () => {
      await world({ gateCommand: 'sleep 60' });
      await editPages();
      const deps = closeDeps();
      const closes = createPassCloses(deps);
      const shown = await closes.preview(w.opened.pass.id);
      await closes.close(w.opened.pass.id, {
        token: shown.token,
        pages: [],
        files: [],
        shared: [],
      });
      await waitFor(
        () => getPassChecks(w.h.store.db, w.opened.pass.id).gate.state === 'running',
        30_000,
      );

      const asked = Date.now();
      const abandoned = await startAbandon(
        {
          ...deps,
          stopShip: async (passId) => {
            await deps.ship.stopPassChecks(passId);
            await closes.abort(passId);
          },
        },
        w.opened.pass.id,
      );

      // The gate's abort ended it: a gate left to run would hold the Abandon for its whole minute.
      expect(Date.now() - asked).toBeLessThan(20_000);
      expect(passState()).toBe('ABANDONED');
      expect(batchState()).toBe('ABANDONED');
      expect(abandoned.reverted.sort()).toEqual([w.settings.id, w.people.id].sort());
      expect(existsSync(join(w.copy, 'src/settings/page.tsx'))).toBe(true);
      expect(read('src/settings/page.tsx')).toBe('settings\n');
      expect(getPassChecks(w.h.store.db, w.opened.pass.id).gate.state).not.toBe('running');
    },
  );
});
