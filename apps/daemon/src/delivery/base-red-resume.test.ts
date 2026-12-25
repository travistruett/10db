import { execFileSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BaseVerdict, type WorkstreamId } from '@10db/contracts';
import {
  activeClaims,
  findOpenByFoldKey,
  getWorkstreamRow,
  insertBatch,
  insertWorkstream,
  listBaseGateVerdicts,
  listTasks,
  moveTask,
  patchWorkstream,
  transitionBatch,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { isolatedGitEnv, tempDir, waitFor } from '../../test/fixtures';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { recoverOnStartup, systemProcesses } from '../recovery';
import { createBaseRedResume } from './base-red-resume';
import { syncBaseRedCards } from './base-red-hold';
import { baseRedKey } from './cards';
import { createDeliveryJobs } from './jobs';

/** Fails while the base has the file BROKEN; its output names no test, so its one key is `exit:1`. */
const GATE = 'test ! -f BROKEN';
const turn = { do: 'turn_complete' as const };
const MODEL = { model: 'claude-sonnet-5-5', effort: 'medium' } as const;

let engine: TestEngine | null = null;
afterEach(async () => {
  await engine?.close();
  engine = null;
});

describe('runs held on a red base branch', () => {
  // Value: protects=a gate that fails only on its base's own failures holds the run on one card with no
  // attempt, and when the base moves exactly one held run gates in the card's turn, its pass releases the
  // rest and the card goes, across a restart, and a card its last run left another way is withdrawn;
  // fails_when=a held run takes the fix loop or an attempt, both gate at once, recovery requeues one, a
  // pass leaves the other held or the card open, or a cancelled run's card stays open; why_new=recovery
  // and gate scheduling are core; no_claim=a worktree or copy's tip and fetch, or the File Fix Task answer.
  it('holds two runs on one card, gates one when the base moves, and releases the other on its pass', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn], [turn]], Beta: [[turn]], Gamma: [[turn]] },
      { gateCommand: GATE },
    );
    const e = engine;
    const git = (...args: string[]): string =>
      execFileSync('git', args, {
        cwd: e.repoPath,
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    writeFileSync(join(e.repoPath, 'BROKEN'), 'x');
    git('add', 'BROKEN');
    git('commit', '-q', '-m', 'break the base');
    const broken = git('rev-parse', 'HEAD');
    const ws = (id: WorkstreamId) => getWorkstreamRow(e.store.db, id);

    // Alpha's first gate finds no record of the base: its fix loop, and its clean tree records red at HEAD.
    const alpha = e.addTask('Alpha').workstream.id;
    e.launch(alpha);
    await e.runner.idle();
    expect(ws(alpha)).toMatchObject({ state: 'QUEUED', attempt: 1, nextAction: { kind: 'fix' } });
    expect(listBaseGateVerdicts(e.store.db, e.project.id, GATE)).toMatchObject([
      { commitSha: broken, verdict: BaseVerdict.Red, keys: ['exit:1'] },
    ]);

    const resume = createBaseRedResume({
      state: e.state,
      git: createGit(),
      fetch: () => Promise.reject(new Error('a shared folder fetches nothing')),
      clock: e.clock,
      onLaneFreed: () => undefined,
      logger: silentLogger,
    });

    // A run held alone and then cancelled leaves no run on its card: the timer withdraws it.
    const gamma = e.addTask('Gamma', ['ui']).workstream.id;
    e.launch(gamma);
    await e.runner.idle();
    const lone = ws(gamma).nextAction;
    if (lone.kind !== 'base_red') throw new Error('Gamma is not held');
    await waitFor(() => activeClaims(e.store.db, gamma).length === 0);
    await e.runner.cancel(gamma);
    await resume.tick();
    expect(
      findOpenByFoldKey(e.store.db, e.project.id, baseRedKey(e.project.id, lone.branch)),
    ).toBeUndefined();

    // Now the base is known red: Alpha's next gate and Beta's are held, and Beta counts no attempt.
    e.launch(alpha);
    await e.runner.idle();
    const beta = e.addTask('Beta', ['ui']).workstream.id;
    e.launch(beta);
    await e.runner.idle();
    for (const id of [alpha, beta])
      expect(ws(id)).toMatchObject({
        state: 'WAITING_HUMAN',
        nextAction: { kind: 'base_red', heldAt: broken, keys: ['exit:1'] },
      });
    expect(ws(beta).attempt).toBe(0);
    const held = ws(beta).nextAction;
    if (held.kind !== 'base_red') throw new Error('Beta is not held');
    const key = baseRedKey(e.project.id, held.branch);
    const card = findOpenByFoldKey(e.store.db, e.project.id, key);
    expect(card?.id).toBe(held.inboxId);
    expect(ws(alpha).nextAction).toMatchObject({ inboxId: held.inboxId });
    await waitFor(() => [alpha, beta].every((id) => activeClaims(e.store.db, id).length === 0));

    // A restart leaves both waiting on the same card, and charges no recovery attempt.
    await recoverOnStartup({
      state: e.state,
      inbox: e.inbox,
      git: createGit(),
      processes: systemProcesses,
      jobs: createDeliveryJobs(silentLogger),
      clock: e.clock,
      maxRecoveryAttempts: 3,
      logger: silentLogger,
    });
    for (const id of [alpha, beta])
      expect(ws(id)).toMatchObject({
        state: 'WAITING_HUMAN',
        recoveryAttempts: 0,
        nextAction: { kind: 'base_red', inboxId: held.inboxId },
      });

    const queued = () => [alpha, beta].filter((id) => ws(id).state === 'QUEUED');

    // The base has not moved: both wait on.
    await resume.tick();
    expect(queued()).toEqual([]);

    // The base moves: exactly one run gates in the card's turn, and a second tick sends no other.
    git('rm', '-q', 'BROKEN');
    git('commit', '-q', '-m', 'fix the base');
    await resume.tick();
    await resume.tick();
    const [first, ...others] = queued();
    expect(others).toEqual([]);
    if (first === undefined) throw new Error('no held run went to gate');
    expect(ws(first).nextAction).toEqual({ kind: 'verify', baseRed: held.inboxId });
    const second = first === alpha ? beta : alpha;
    expect(ws(second)).toMatchObject({ state: 'WAITING_HUMAN', nextAction: { kind: 'base_red' } });

    // Its pass records the base green, releases the other run and withdraws the card.
    e.launch(first);
    await e.runner.idle();
    expect(ws(first).state).toBe('DONE');
    expect(ws(second)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'verify' } });
    expect(ws(second).nextAction).not.toHaveProperty('baseRed');
    expect(findOpenByFoldKey(e.store.db, e.project.id, key)).toBeUndefined();
    expect(listBaseGateVerdicts(e.store.db, e.project.id, GATE)[0]).toMatchObject({
      commitSha: git('rev-parse', 'HEAD'),
      verdict: BaseVerdict.Green,
    });

    e.launch(second);
    await e.runner.idle();
    expect(ws(second).state).toBe('DONE');
    expect([alpha, beta].map((id) => ws(id).attempt)).toEqual([1, 0]);
  });

  // Value: protects=two unrelated tasks in their own copies that fail the same test on one base are
  // held for the base, not sent to fix it; fails_when=no record is written for a run that is not yet held,
  // so a copy project never starts a hold; why_new=recovery of held runs, an escaped bug; no_claim=a
  // failure with no test name, or the runs' resume.
  it('holds the second of two unrelated runs in worktrees that fail the same test', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      {
        gateCommand:
          "test ! -f BROKEN || { mkdir -p .gate; echo ' FAIL  src/base.test.ts > holds' > .gate/test.log; " +
          "echo 'FAILED test: make test (log .gate/test.log)'; exit 1; }",
        workspaceMode: 'worktree',
        delivery: 'pull_request',
        prTitlePrefix: 'feat(app)',
      },
    );
    const e = engine;
    const git = (...args: string[]): string =>
      execFileSync('git', args, {
        cwd: e.repoPath,
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    writeFileSync(join(e.repoPath, 'BROKEN'), 'x');
    git('add', 'BROKEN');
    git('commit', '-q', '-m', 'break the base');
    const broken = git('rev-parse', 'HEAD');
    const worktrees = tempDir('base-red-worktrees');
    const run = async (title: string, area: string) => {
      const path = join(worktrees.path, title);
      git('worktree', 'add', '-q', '-b', `batch/${title}`, path);
      const batch = e.state.write((ctx) => {
        const inserted = insertBatch(ctx, {
          projectId: e.project.id,
          title,
          baseBranch: 'main',
          worktreePath: realpathSync(path),
        });
        return transitionBatch(ctx, inserted.id, {
          to: 'OPEN',
          patch: { branch: `batch/${title}`, baseSha: broken },
        });
      });
      const id = e.addTask(title, [area], [], undefined, batch.id).workstream.id;
      e.launch(id);
      await e.runner.idle();
      return getWorkstreamRow(e.store.db, id);
    };

    expect(await run('Alpha', 'api')).toMatchObject({ attempt: 1, nextAction: { kind: 'fix' } });
    expect(await run('Beta', 'ui')).toMatchObject({
      state: 'WAITING_HUMAN',
      attempt: 0,
      nextAction: { kind: 'base_red', heldAt: broken },
    });
    expect(
      listBaseGateVerdicts(e.store.db, e.project.id, e.project.gateCommand ?? ''),
    ).toMatchObject([{ commitSha: broken, verdict: BaseVerdict.Red }]);
    worktrees.cleanup();
  });

  // Value: protects=File Fix Task on a base-red card stands while its task is open; fails_when=the next
  // tick or restart raises the card again, so a second answer files a second copy of the task;
  // or the fix task is held on the base it is to fix, with no card to say so; why_new=escaped bugs in the
  // recovery of held runs; no_claim=what happens once the fix task closes.
  it('raises no second card after File Fix Task, and never holds the fix task', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn], [turn]], 'main passes its checks again': [[turn]] },
      { gateCommand: GATE },
    );
    const e = engine;
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: e.repoPath, env: isolatedGitEnv() });
    };
    writeFileSync(join(e.repoPath, 'BROKEN'), 'x');
    git('add', 'BROKEN');
    git('commit', '-q', '-m', 'break the base');
    const alpha = e.addTask('Alpha').workstream.id;
    for (const _ of ['records the base red', 'held']) {
      e.launch(alpha);
      await e.runner.idle();
    }
    const held = getWorkstreamRow(e.store.db, alpha).nextAction;
    if (held.kind !== 'base_red') throw new Error('Alpha is not held');
    const key = baseRedKey(e.project.id, held.branch);

    e.inbox.answer(held.inboxId, { choice: 'File Fix Task' });
    const tasks = () => listTasks(e.store.db, e.project.id).length;
    const filed = tasks();
    await createBaseRedResume({
      state: e.state,
      git: createGit(),
      fetch: () => Promise.reject(new Error('a shared folder fetches nothing')),
      clock: e.clock,
      onLaneFreed: () => undefined,
      logger: silentLogger,
    }).tick();

    expect(findOpenByFoldKey(e.store.db, e.project.id, key)).toBeUndefined();
    expect(getWorkstreamRow(e.store.db, alpha).nextAction).toMatchObject({
      inboxId: held.inboxId,
    });
    expect(tasks()).toBe(filed);

    // The base's own failure is the fix task's to fix: held with the others, nothing would fix the base.
    const fix = listTasks(e.store.db, e.project.id).find((t) =>
      t.title.includes('passes its checks'),
    );
    if (fix === undefined) throw new Error('no fix task was filed');
    await waitFor(() => activeClaims(e.store.db, alpha).length === 0);
    const run = e.state.write((ctx) => {
      moveTask(ctx, fix.id, { to: null, after: null, before: null });
      return insertWorkstream(ctx, fix.id, { first: MODEL });
    }).id;
    e.launch(run);
    await e.runner.idle();
    expect(getWorkstreamRow(e.store.db, run)).toMatchObject({
      attempt: 1,
      nextAction: { kind: 'fix' },
    });
  });

  it('counts every failure on the card, and files a fix task while the one held run gates', async () => {
    engine = await createTestEngine({ Alpha: [[turn], [turn]] }, { gateCommand: GATE });
    const e = engine;
    const commit = (file: string): void => {
      writeFileSync(join(e.repoPath, file), 'x');
      for (const args of [
        ['add', file],
        ['commit', '-q', '-m', file],
      ])
        execFileSync('git', args, { cwd: e.repoPath, env: isolatedGitEnv() });
    };
    commit('BROKEN');
    const alpha = e.addTask('Alpha').workstream.id;
    for (const _ of ['records the base red', 'held']) {
      e.launch(alpha);
      await e.runner.idle();
    }
    const held = getWorkstreamRow(e.store.db, alpha).nextAction;
    if (held.kind !== 'base_red') throw new Error('Alpha is not held');
    const card = () =>
      findOpenByFoldKey(e.store.db, e.project.id, baseRedKey(e.project.id, held.branch));

    // A turn held again on twelve failures, then the timer's sync, which reads the runs' ten.
    const keys = Array.from({ length: 12 }, (_, i) => `test ${String(i)}`);
    e.state.write((w) => {
      patchWorkstream(w, alpha, null, { nextAction: { ...held, keys: keys.slice(0, 10) } });
      syncBaseRedCards(w, e.project.id, held.branch, { commit: held.heldAt, keys });
    });
    expect(card()?.body).toContain('and 2 more');
    e.state.write((w) => syncBaseRedCards(w, e.project.id, held.branch));
    expect(card()?.body).toContain('and 2 more');

    commit('other');
    await createBaseRedResume({
      state: e.state,
      git: createGit(),
      fetch: () => Promise.reject(new Error('a shared folder fetches nothing')),
      clock: e.clock,
      onLaneFreed: () => undefined,
      logger: silentLogger,
    }).tick();
    expect(getWorkstreamRow(e.store.db, alpha).nextAction.kind).toBe('verify');
    const tasks = listTasks(e.store.db, e.project.id).length;
    e.inbox.answer(held.inboxId, { choice: 'File Fix Task' });
    expect(listTasks(e.store.db, e.project.id)).toHaveLength(tasks + 1);
  });
});
