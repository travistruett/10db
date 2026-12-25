import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClaimKind, WorkstreamState, type WorkstreamId } from '@10db/contracts';
import {
  acquireClaims,
  activeClaims,
  claimRequestsForTask,
  findOpenByFoldKey,
  getProject,
  getTaskKeptWork,
  getWorkstreamRow,
  insertWorkstream,
  patchWorkstream,
  transitionWorkstream,
  type WorkstreamRow,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { SecretHandling, type Git } from '../git';
import { flagFailedRun } from '../inbox';
import { createParkSweep } from '../scheduler';
import { parkLane, ParkReason, type OwedPark } from './lane-park';
import { sweepStrandedLanes } from './lane-stranded';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

type Crash = 'after_commit' | 'after_record' | 'edit_before_restore' | null;

/**
 * A failed lane run in the project's own folder: one file committed on its lane and one left uncommitted,
 * both in its area, and a file in another area that a running task's claim owns. Without `commit`, the
 * run committed nothing and has no lane branch.
 */
async function world(crash: { at: Crash }, { commit } = { commit: true }) {
  h = createDeliveryHarness(
    {},
    {
      // The daemon stopping between two of the park's steps: git does what it was asked, then the step fails.
      wrapGit: (git: Git): Git => ({
        ...git,
        commitOnBranch: async (input) => {
          const made = await git.commitOnBranch(input);
          if (crash.at === 'after_commit') throw new Error('the daemon stopped after the commit');
          return made;
        },
        restoreFiles: (...args) => {
          if (crash.at === 'edit_before_restore') {
            // The run's file changes again after it was committed and before it is put back.
            crash.at = null;
            writeFileSync(join(h.repo, 'src/api/uncommitted.ts'), 'edited\n');
          }
          if (crash.at === 'after_record') throw new Error('the daemon stopped before the restore');
          return git.restoreFiles(...args);
        },
      }),
    },
  );
  h.commit('src/api/base.ts', 'base\n');
  const base = h.git$('rev-parse', 'HEAD');
  const project = getProject(h.store.db, h.project.id);
  const run = (title: string, area: string): WorkstreamId => {
    const task = h.addTask(title, { areas: [area] });
    return h.state.write((ctx) => {
      const ws = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      patchWorkstream(ctx, ws.id, null, {
        branch: 'main',
        laneBranch: `10db/lane/${ws.id.slice(-8)}`,
      });
      const claimed = acquireClaims(ctx, {
        projectId: project.id,
        workstreamId: ws.id,
        requests: claimRequestsForTask(task, project),
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      if (!claimed.ok) throw new Error('the claim was refused');
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Running, fence: null });
      return ws.id;
    });
  };
  const failed = run('Alpha', 'api');
  const other = run('Beta', 'ui');
  const lane = `10db/lane/${failed.slice(-8)}`;
  mkdirSync(join(h.repo, 'src/ui'), { recursive: true });
  writeFileSync(join(h.repo, 'src/api/committed.ts'), 'committed\n');
  writeFileSync(join(h.repo, 'src/api/uncommitted.ts'), 'uncommitted\n');
  writeFileSync(join(h.repo, 'src/ui/theirs.ts'), 'theirs\n');
  // A changed secret in no run's claim: a park must not hash it, which would write its bytes to the store.
  mkdirSync(join(h.repo, 'loose'), { recursive: true });
  writeFileSync(join(h.repo, 'loose/.env.local'), 'API_KEY=park-secret\n');
  // The run's commit, made on its lane while the folder stays on the base, as the commit tool does.
  if (commit)
    await h.git.commitOnBranch({
      repo: h.repo,
      branch: lane,
      checkedOut: 'main',
      startAt: base,
      paths: ['src/api/committed.ts'],
      message: 'The run’s commit',
      opId: 'op-park-0001',
      secrets: SecretHandling.LeaveOut,
    });
  h.state.write((ctx) => {
    transitionWorkstream(ctx, failed, { to: WorkstreamState.Failed, fence: null });
  });
  return { failed, other, lane, base };
}

/** Raises the run's failed card, as the runner does before the run's work is taken out. */
function raiseFailedCard(id: WorkstreamId): () => string {
  const row = getWorkstreamRow(h.store.db, id);
  h.state.write((ctx) => {
    flagFailedRun(ctx, row, { body: 'The run failed.' });
  });
  return () => findOpenByFoldKey(h.store.db, h.project.id, `failed:${row.taskId}`)?.body ?? '';
}

const owedFailed =
  (id: WorkstreamId) =>
  (row: WorkstreamRow): OwedPark | null =>
    row.id === id &&
    row.state === WorkstreamState.Failed &&
    activeClaims(h.store.db, row.id).length > 0
      ? { reason: ParkReason.Failed, takenBy: [] }
      : null;

describe('parking a lane run in Your folder', () => {
  it.each<Crash>([null, 'after_commit', 'after_record'])(
    'holds the run’s files on its lane and lets go of its claims once, after a crash at %s',
    async (at) => {
      const crash = { at: null as Crash };
      const { failed, other, lane, base } = await world(crash);
      const park = () => parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal);
      crash.at = at;

      if (at !== null) {
        expect(await park()).toMatchObject({ kind: 'held', cause: 'git' });
        // The claims stay over files that are still in the folder.
        expect(activeClaims(h.store.db, failed)).toHaveLength(1);
        expect(existsSync(join(h.repo, 'src/api/uncommitted.ts'))).toBe(true);
        crash.at = null;
      }
      const parked = await park();

      const tip = h.git$('rev-parse', lane);
      expect(parked).toMatchObject({ kind: 'kept', keptSha: tip, keptBaseSha: base });
      // Both of the run's files are on its lane; neither is in the folder.
      for (const file of ['committed', 'uncommitted'] as const) {
        expect(h.git$('show', `${tip}:src/api/${file}.ts`)).toBe(file);
        expect(existsSync(join(h.repo, `src/api/${file}.ts`))).toBe(false);
      }
      // The secret is where it was, and no object holds its bytes.
      const secret = join(h.repo, 'loose/.env.local');
      expect(existsSync(secret)).toBe(true);
      expect(() => h.git$('cat-file', '-e', h.git$('hash-object', secret))).toThrow();
      // The other run's file is still its own, in the folder.
      expect(existsSync(join(h.repo, 'src/ui/theirs.ts'))).toBe(true);
      expect(h.git$('ls-tree', '-r', '--name-only', tip)).not.toContain('src/ui');
      expect(getTaskKeptWork(h.store.db, getWorkstreamRow(h.store.db, failed).taskId)).toEqual({
        keptSha: tip,
        keptBaseSha: base,
        claims: [{ kind: ClaimKind.Area, name: 'api' }],
      });
      expect(activeClaims(h.store.db, failed)).toEqual([]);
      expect(activeClaims(h.store.db, other)).toHaveLength(1);
    },
  );

  it('shows one project card while the folder is off the base, and closes it when the work is aside', async () => {
    const { failed } = await world({ at: null });
    const key = `lane-park-off-base:${h.project.id}`;
    const park = () => parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal);
    h.git$('checkout', '-q', '-b', 'elsewhere');

    expect(await park()).toMatchObject({ kind: 'held', cause: 'off_base', detail: 'elsewhere' });
    const card = findOpenByFoldKey(h.store.db, h.project.id, key);
    expect(card?.body).toContain('elsewhere');
    expect(card?.body).toContain('Alpha');
    expect(activeClaims(h.store.db, failed)).toHaveLength(1);

    h.git$('checkout', '-q', 'main');
    expect(await park()).toMatchObject({ kind: 'kept' });
    expect(findOpenByFoldKey(h.store.db, h.project.id, key)).toBeUndefined();
  });

  it.each([true, false])(
    'says on the failed card that the files stayed off the base, naming a lane only if it exists (committed: %s)',
    async (commit) => {
      const { failed, lane } = await world({ at: null }, { commit });
      const body = raiseFailedCard(failed);
      h.git$('checkout', '-q', '-b', 'elsewhere');

      await parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal);

      expect(body()).toContain('left where they are');
      expect(body().includes(lane)).toBe(commit);
    },
  );

  it('names on the failed card a secret left in Your folder by a run with nothing else to keep', async () => {
    const { failed, lane } = await world({ at: null }, { commit: false });
    for (const file of ['committed', 'uncommitted']) rmSync(join(h.repo, `src/api/${file}.ts`));
    writeFileSync(join(h.repo, 'src/api/.env.local'), 'API_KEY=park-secret\n');
    const body = raiseFailedCard(failed);

    const parked = await parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal);

    expect(parked).toEqual({ kind: 'nothing' });
    expect(body()).toContain('left in Your folder: src/api/.env.local');
    expect(body()).not.toContain(lane);
  });

  it('closes the off-base card when its run stops owing a park without a park settling', async () => {
    const { failed } = await world({ at: null });
    const key = `lane-park-off-base:${h.project.id}`;
    h.git$('checkout', '-q', '-b', 'elsewhere');
    expect(
      await parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal),
    ).toMatchObject({
      kind: 'held',
    });
    expect(findOpenByFoldKey(h.store.db, h.project.id, key)).toBeDefined();

    h.state.write((ctx) => {
      transitionWorkstream(ctx, failed, { to: WorkstreamState.Queued, fence: null });
    });
    const sweep = createParkSweep({
      db: h.store.db,
      ctx: h.ctx,
      gate: { parking: () => () => undefined, isParking: () => false },
      isRunning: () => false,
      now: () => Date.now(),
      logger: h.ctx.logger,
    });
    await sweep.run(new Map());

    expect(findOpenByFoldKey(h.store.db, h.project.id, key)).toBeUndefined();
  });

  it('finishes a take-out a stop cut short with the first sweep of a fresh scheduler', async () => {
    const crash = { at: null as Crash };
    const { failed, lane, base } = await world(crash);
    crash.at = 'after_record';
    expect(
      await parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal),
    ).toMatchObject({ kind: 'held', cause: 'git' });
    expect(existsSync(join(h.repo, 'src/api/uncommitted.ts'))).toBe(true);
    crash.at = null;

    // A new daemon: nothing remembered, so the sweep reads the failed run and its claims afresh.
    const restarted = createParkSweep({
      db: h.store.db,
      ctx: h.ctx,
      gate: { parking: () => () => undefined, isParking: () => false },
      isRunning: () => false,
      now: () => Date.now(),
      logger: h.ctx.logger,
    });
    await restarted.run(new Map());

    const tip = h.git$('rev-parse', lane);
    for (const file of ['committed', 'uncommitted'] as const) {
      expect(h.git$('show', `${tip}:src/api/${file}.ts`)).toBe(file);
      expect(existsSync(join(h.repo, `src/api/${file}.ts`))).toBe(false);
    }
    expect(getTaskKeptWork(h.store.db, getWorkstreamRow(h.store.db, failed).taskId)).toMatchObject({
      keptSha: tip,
      keptBaseSha: base,
    });
    expect(activeClaims(h.store.db, failed)).toEqual([]);
  });

  it('keeps the newest bytes of a file that changed between its commit and its put-back', async () => {
    const crash = { at: null as Crash };
    const { failed, lane } = await world(crash);
    crash.at = 'edit_before_restore';

    const parked = await parkLane(h.ctx, failed, owedFailed(failed), new AbortController().signal);

    expect(parked).toMatchObject({ kind: 'kept' });
    expect(h.git$('show', `${lane}:src/api/uncommitted.ts`)).toBe('edited');
    expect(existsSync(join(h.repo, 'src/api/uncommitted.ts'))).toBe(false);
  });

  // Queued runs' unclaimed files once failed every gate in a builder's folder.
  it('takes idle unclaimed runs’ lane files out of the folder and records them as kept work', async () => {
    const writeLate = { tip: '' };
    h = createDeliveryHarness(
      {},
      {
        wrapGit: (git: Git): Git => ({
          ...git,
          // Runs for each run after its files were matched to its lane tip, and before the restore.
          filesChangedBetween: (repo, from, tip) => {
            if (tip === writeLate.tip)
              writeFileSync(join(h.repo, 'src/api/late.ts'), 'written since\n');
            return git.filesChangedBetween(repo, from, tip);
          },
        }),
      },
    );
    h.commit('src/api/base.ts', 'base\n');
    const base = h.git$('rev-parse', 'HEAD');
    const idle = (title: string, area: string, next: 'start' | 'verify'): WorkstreamId => {
      const task = h.addTask(title, { areas: [area] });
      return h.state.write((ctx) => {
        const ws = insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        patchWorkstream(ctx, ws.id, null, {
          branch: 'main',
          laneBranch: `10db/lane/${ws.id.slice(-8)}`,
          nextAction: { kind: next },
        });
        return ws.id;
      });
    };
    const commitOn = async (id: WorkstreamId, files: Record<string, string>): Promise<string> => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(h.repo, path, '..'), { recursive: true });
        writeFileSync(join(h.repo, path), text);
      }
      const lane = `10db/lane/${id.slice(-8)}`;
      await h.git.commitOnBranch({
        repo: h.repo,
        branch: lane,
        checkedOut: 'main',
        startAt: base,
        paths: Object.keys(files),
        message: 'The run’s commit',
        opId: `op-${id.slice(-8)}`,
        secrets: SecretHandling.LeaveOut,
      });
      return h.git$('rev-parse', lane);
    };
    const alpha = idle('Alpha', 'api', 'start');
    const beta = idle('Beta', 'ui', 'start');
    const checking = idle('Gamma', 'api', 'verify');
    const alphaTip = await commitOn(alpha, {
      'src/api/alpha.ts': 'alpha\n',
      'src/api/edited.ts': 'alpha\n',
      'src/shared.ts': 'both\n',
    });
    const betaTip = await commitOn(beta, { 'src/ui/beta.ts': 'beta\n', 'src/shared.ts': 'both\n' });
    await commitOn(checking, { 'src/api/checking.ts': 'checking\n' });
    // A run that failed at its gate still names the gate as its next step; its gate is over.
    const failed = idle('Epsilon', 'api', 'verify');
    const failedTip = await commitOn(failed, { 'src/api/failed.ts': 'failed\n' });
    h.state.write((ctx) => {
      transitionWorkstream(ctx, failed, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, failed, { to: WorkstreamState.Running, fence: null });
      transitionWorkstream(ctx, failed, { to: WorkstreamState.Failed, fence: null });
    });
    // A working run of another task holds the area Beta's file is in, and has a file of its own there.
    const working = idle('Delta', 'ui', 'start');
    h.state.write((ctx) => {
      const claimed = acquireClaims(ctx, {
        projectId: h.project.id,
        workstreamId: working,
        requests: [{ kind: ClaimKind.Area, name: 'ui' }],
        leaseExpiresAt: '2999-01-01T00:00:00.000Z',
      });
      if (!claimed.ok) throw new Error('the claim was refused');
      transitionWorkstream(ctx, working, { to: WorkstreamState.Starting, fence: null });
      transitionWorkstream(ctx, working, { to: WorkstreamState.Running, fence: null });
    });
    writeFileSync(join(h.repo, 'src/ui/delta.ts'), 'delta\n');
    // Edited since the lane's commit: no lane's bytes, so nobody's to move.
    writeFileSync(join(h.repo, 'src/api/edited.ts'), 'edited by hand\n');

    // A file written after the sweep matched it to its lane tip holds bytes on no branch.
    const late = idle('Zeta', 'api', 'start');
    writeLate.tip = await commitOn(late, { 'src/api/late.ts': 'late\n' });
    const moved = await sweepStrandedLanes(
      h.ctx,
      h.project.id,
      () => false,
      () => () => undefined,
      new AbortController().signal,
    );

    expect(moved).toEqual([
      'src/api/alpha.ts',
      'src/api/failed.ts',
      'src/shared.ts',
      'src/ui/beta.ts',
    ]);
    for (const gone of moved) expect(existsSync(join(h.repo, gone))).toBe(false);
    expect(existsSync(join(h.repo, 'src/api/edited.ts'))).toBe(true);
    expect(existsSync(join(h.repo, 'src/ui/delta.ts'))).toBe(true);
    expect(readFileSync(join(h.repo, 'src/api/late.ts'), 'utf8')).toBe('written since\n');
    // A run about to be verified keeps its files: the verification reads them.
    expect(existsSync(join(h.repo, 'src/api/checking.ts'))).toBe(true);
    const kept = (id: WorkstreamId) =>
      getTaskKeptWork(h.store.db, getWorkstreamRow(h.store.db, id).taskId);
    expect(kept(alpha)).toMatchObject({ keptSha: alphaTip, keptBaseSha: base });
    expect(kept(alpha)?.claims).toContainEqual({ kind: ClaimKind.Area, name: 'api' });
    expect(kept(beta)).toMatchObject({ keptSha: betaTip, keptBaseSha: base });
    expect(kept(failed)).toMatchObject({ keptSha: failedTip });
    expect(kept(checking)).toBeNull();
  });
});
