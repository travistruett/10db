import {
  jobKey,
  JobQueue,
  subscribeLaneBranchSweep,
  sweepEndedLaneBranches,
  taskChangedFiles,
  workstreamChanges,
} from '../delivery';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CardType,
  isCardType,
  McpToolName,
  McpToolOutputs,
  ToolCallKind,
  ToolCallStatus,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getTaskKeptWork,
  insertWorkstream,
  listEvidence,
  listInbox,
  listSessions,
  listToolOpResults,
  patchProject,
  releaseClaims,
  schema,
  setTaskKeptWork,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GATE_FILES_POLL_MS } from './gate-foreign-hold';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { EMPTY_SETUP, type LaneSandbox, type LaneSession } from '../sandbox';
import type { FakeScriptBook, LaneSessionSpec } from '../sessions';
import { isolatedGitEnv, tempDir, waitFor } from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { noticesPosted } from '../../test/notices-posted';
import { write, commit, turn, runnerScenario } from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, skipsOf } = runnerScenario(() => engine);

describe('a step that ends with changes in its claims', () => {
  const gateEvidence = (id: Parameters<typeof ws>[0]) =>
    listEvidence(engine.store.db, id).filter((e) => e.kind === 'gate');

  it('goes back to the same step, naming the files in its claims only, no gate runs on them, and a change outside its claims is left to the watcher', async () => {
    engine = await createTestEngine({
      Alpha: [
        [write('src/api/a.txt'), turn],
        [commit('op-uncom-0001', ['src/api/a.txt']), turn],
      ],
    });
    // Outside the claims: the watcher's, so the step neither names it nor waits on it for the gate.
    mkdirSync(join(engine.repoPath, 'src/ui'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/ui/elsewhere.txt'), 'x');
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      stepIndex: 0,
      attempt: 1,
      nextAction: { kind: 'uncommitted', paths: ['src/api/a.txt'] },
    });
    expect(gateEvidence(workstream.id)).toEqual([]);

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.adapter.prompts[1]?.prompt).toContain('- src/api/a.txt');
    expect(gateEvidence(workstream.id)).toHaveLength(1);
  });

  it("leaves what the checkout held before the task first ran, naming only the task's own change", async () => {
    engine = await createTestEngine({
      Alpha: [
        [write('src/api/a.txt'), turn],
        [commit('op-uncom-0002', ['src/api/a.txt']), turn],
      ],
    });
    // The builder's edit in a shared checkout, inside the task's claims and older than the task.
    mkdirSync(join(engine.repoPath, 'src/api'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/api/builder.txt'), 'theirs');
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'uncommitted', paths: ['src/api/a.txt'] },
    });

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(gateEvidence(workstream.id)).toHaveLength(1);
  });

  it('finishes on its own commit once its session leaves an edit another writer made while it ran', async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          write('src/api/a.txt'),
          { do: 'background', tasks: ['dev server'] },
          { do: 'await_signal', name: 'builder-wrote' },
          { do: 'background', tasks: [] },
          commit('op-uncom-0003', ['src/api/a.txt']),
          turn,
        ],
        [
          {
            do: 'mcp',
            tool: 'report_deviation',
            args: {
              opId: 'op-uncom-0004',
              cause: 'Another writer is editing this checkout.',
              severity: 'warn',
              reason: 'This task never changed src/api/builder.txt.',
              leaveUncommitted: ['src/api/builder.txt'],
            },
          },
          turn,
        ],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    // The builder edits inside the task's claims after the task first launched, while a command the
    // session left running runs, so 10db can't tell the edit from the session's own.
    await waitFor(() => existsSync(join(engine.repoPath, 'src/api/a.txt')) || undefined);
    writeFileSync(join(engine.repoPath, 'src/api/builder.txt'), 'theirs');
    engine.adapter.signal('builder-wrote');
    await engine.runner.idle();
    expect(ws(workstream.id).nextAction).toEqual({
      kind: 'uncommitted',
      paths: ['src/api/builder.txt'],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const head = repoGit('rev-parse', 'HEAD');
    const own = repoGit('rev-parse', `10db/lane/${workstream.id.slice(-8)}`);

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    // No second commit: the gate passed on the step's one commit, which lands on the base once, and
    // the builder's edit stays theirs.
    expect(repoGit('rev-parse', 'HEAD^')).toBe(head);
    expect(repoGit('rev-parse', `10db/lane/${workstream.id.slice(-8)}`)).toBe(own);
    expect(gateEvidence(workstream.id).map((e) => e.commitShas)).toEqual([[own]]);
    expect(repoGit('status', '--porcelain')).toBe('?? src/api/builder.txt');
  });

  // Value: protects=a Commit Directly run's commits reach the base only once its checks pass, and a
  // failed run's work leaves the base and Your folder for its own branch; fails_when=a blocked run's
  // checkpoint commit lands on the base, or its files stay in the folder for the next lane's gate;
  // why_new=escaped bug: two blocked Ampsio lanes left checkpoint commits on build, failing every later gate;
  // no_claim=a take-out or landing a crash cut short.
  it("a blocked run's commit never reaches the base: its work moves to its lane branch, and a retry lands it once, after which the branch goes", async () => {
    // The script of a lane that asks about one of the commits, written once the commit is known.
    const asking: FakeScriptBook['Alpha'] = [];
    engine = await createTestEngine({
      Beta: asking,
      Alpha: [
        [
          write('src/api/a.txt'),
          commit('op-retry-0001', ['src/api/a.txt']),
          // An untracked secret in the run's area, which no take-out may commit or remove.
          write('src/api/.env.local', 'API_KEY=kept-out'),
          // Skipped, sent out to the network; the session is then refused, so the run fails.
          { do: 'tool', toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
          { do: 'billing_refused', message: 'The account is out of credit.' },
        ],
        [
          write('src/api/b.txt'),
          commit('op-retry-0002', ['src/api/b.txt']),
          { do: 'tool', toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
          { do: 'billing_refused', message: 'The account is out of credit.' },
        ],
        [turn],
      ],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const inFolder = (path: string): boolean => existsSync(join(engine.repoPath, path));
    // A Retry as the scheduler starts it: the run launches once its kept-work gate lets it. While it
    // waits for its lane and claims its saved work stays out of Your folder, where another lane's
    // gate would read it; the work goes back as the run starts.
    const retry = async (id: WorkstreamId): Promise<void> => {
      engine.retry(id);
      expect(engine.keptWork.ready(ws(id))).toBe(true);
      await engine.jobs.idle();
      expect([inFolder('src/api/a.txt'), inFolder('src/api/b.txt')]).toEqual([false, false]);
      engine.launch(id);
      await engine.runner.idle();
      await engine.jobs.idle();
    };
    const start = repoGit('rev-parse', 'HEAD');
    const { task, workstream } = engine.addTask('Alpha');
    const lane = `10db/lane/${workstream.id.slice(-8)}`;
    const laneRefs = (): string =>
      repoGit('for-each-ref', '--format=%(refname)', `refs/heads/${lane}`);
    const sweeper = {
      state: engine.state,
      git: createGit(),
      jobs: engine.jobs,
      logger: silentLogger,
    };
    subscribeLaneBranchSweep(engine.bus, sweeper);
    engine.launch(workstream.id);
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
    // A failed run's branch holds its work, so no sweep takes it.
    await sweepEndedLaneBranches(sweeper, engine.project.id);
    expect(laneRefs()).toBe(`refs/heads/${lane}`);
    // The base never had the run's commit, and Your folder no longer holds its file.
    expect(repoGit('rev-parse', 'HEAD')).toBe(start);
    expect(inFolder('src/api/a.txt')).toBe(false);
    const own = repoGit('rev-parse', lane);
    expect(repoGit('show', `${own}:src/api/a.txt`)).not.toBe('');
    expect(getTaskKeptWork(engine.store.db, task.id)).toEqual({
      keptSha: own,
      keptBaseSha: start,
      claims: [{ kind: 'area', name: 'api' }],
    });
    // The secret stays in Your folder as it was, and no object holds its content.
    const secret = join(engine.repoPath, 'src/api/.env.local');
    expect(readFileSync(secret, 'utf8')).toBe('API_KEY=kept-out');
    expect(repoGit('ls-tree', '-r', '--name-only', own)).not.toContain('.env.local');
    expect(() => repoGit('cat-file', '-e', repoGit('hash-object', secret))).toThrow();
    // The failed card names where the work is, and the secret left in the folder.
    expect(
      listInbox(engine.store.db, { states: ['OPEN'] }).some(
        (card) =>
          card.body.includes(`Its work is on branch ${lane}`) &&
          card.body.includes('secret files 10db never commits') &&
          card.body.includes('src/api/.env.local'),
      ),
    ).toBe(true);
    // The builder commits their own work on the shared branch before pressing Retry.
    writeFileSync(join(engine.repoPath, 'builder.txt'), 'theirs');
    repoGit('add', 'builder.txt');
    repoGit('commit', '-q', '-m', 'Builder work');
    const builders = repoGit('rev-parse', 'HEAD');

    // The retried run fails again: both its commits are on its branch, and neither file stays.
    await retry(workstream.id);
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
    expect(repoGit('rev-parse', 'HEAD')).toBe(builders);
    expect([inFolder('src/api/a.txt'), inFolder('src/api/b.txt')]).toEqual([false, false]);
    const second = repoGit('rev-parse', lane);
    expect(repoGit('rev-parse', `${second}^`)).toBe(own);

    // A second Retry starts on all of the run's work, so its gate checks what then lands.
    await retry(workstream.id);
    expect(ws(workstream.id).state).toBe('DONE');
    // One commit lands on the base, on top of the builder's, once the gate passed.
    expect(repoGit('rev-parse', 'HEAD^')).toBe(builders);
    expect(repoGit('show', 'HEAD:src/api/a.txt')).toBe(repoGit('show', `${own}:src/api/a.txt`));
    expect(repoGit('show', 'HEAD:src/api/b.txt')).toBe(repoGit('show', `${second}:src/api/b.txt`));
    expect(repoGit('status', '--porcelain')).toBe('?? src/api/.env.local');
    expect(gateEvidence(workstream.id).map((e) => e.commitShas)).toEqual([[own, second]]);

    // Landed and done: the branch is gone, and the run's commits are still read without it.
    expect(laneRefs()).toBe('');
    const reading = { db: engine.store.db, git: createGit() };
    const changes = await workstreamChanges(reading, workstream.id);
    expect(changes.commits).toEqual([own, second]);
    expect(changes.files.map((f) => f.path)).toEqual(['src/api/a.txt', 'src/api/b.txt']);
    expect(await taskChangedFiles(reading, task.id)).toEqual(
      expect.arrayContaining(['src/api/a.txt', 'src/api/b.txt']),
    );
    // Another lane that names one of its commits still finds the task that made it.
    asking.push([
      {
        do: 'mcp',
        tool: 'wait_on_prerequisite',
        args: { opId: 'op-wait-removed', commit: own, why: 'That commit has the files' },
      },
      turn,
    ]);
    const asker = engine.addTask('Beta').workstream.id;
    engine.launch(asker);
    await engine.runner.idle();
    await engine.jobs.idle();
    const answers = listToolOpResults(engine.store.db, asker, McpToolName.WaitOnPrerequisite).map(
      (result) => McpToolOutputs.wait_on_prerequisite.parse(result).message,
    );
    expect(answers).toEqual([
      `${task.title} has already landed, so nothing is left to wait for. Carry on.`,
    ]);

    // A branch left from before stays while its task has saved work, and goes once that is dropped.
    repoGit('branch', lane, second);
    engine.state.write((ctx) => {
      setTaskKeptWork(ctx, task.id, { keptSha: second, keptBaseSha: start, claims: [] });
    });
    await sweepEndedLaneBranches(sweeper, engine.project.id);
    expect(laneRefs()).toBe(`refs/heads/${lane}`);
    engine.state.write((ctx) => {
      setTaskKeptWork(ctx, task.id, null);
    });
    await sweepEndedLaneBranches(sweeper, engine.project.id);
    expect(laneRefs()).toBe('');
  });

  // Value: protects=a failed run's take-out keeps only its own work in a shared folder; fails_when=it
  // commits another unfinished lane's committed file onto its own lane branch and resets it in Your
  // folder because no claim covers it now; why_new=escaped bug: an Ampsio run's take-out swept 8 files of
  // two other lanes and reset them, so a verifying lane was gated without its change; no_claim=another
  // lane's uncommitted edits, which have no author to match.
  it("a failed run's take-out leaves another unfinished lane's committed file in Your folder", async () => {
    const blocked = [
      { do: 'tool', toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
      { do: 'billing_refused', message: 'The account is out of credit.' },
    ] as const;
    engine = await createTestEngine({
      Alpha: [
        [...blocked],
        [write('src/api/a.txt'), commit('op-sweep-0001', ['src/api/a.txt']), ...blocked],
      ],
      Beta: [
        [
          write('src/api/b.txt', 'beta\n'),
          commit('op-sweep-0002', ['src/api/b.txt']),
          { do: 'await_signal', name: 'alpha-failed' },
          turn,
        ],
      ],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    // Alpha's task first runs on a clean folder, so nothing in it later is the task's start dirt.
    const alpha = engine.addTask('Alpha', ['api'], [], { flow: 'quick' }).workstream;
    engine.launch(alpha.id);
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(alpha.id)).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
    // Beta commits on its lane, then stays unfinished with its file in Your folder and no claim over
    // it, as a run sent back to the queue is.
    const beta = engine.addTask('Beta', ['api'], [], { flow: 'quick' }).workstream;
    const betaLane = `10db/lane/${beta.id.slice(-8)}`;
    engine.launch(beta.id);
    const betaCommitted = (): true | undefined => {
      try {
        return repoGit('ls-tree', '-r', '--name-only', betaLane).includes('src/api/b.txt')
          ? true
          : undefined;
      } catch {
        return undefined;
      }
    };
    await waitFor(betaCommitted);
    engine.state.write((ctx) => releaseClaims(ctx, beta.id));
    // Alpha's Retry commits its own file and fails again, while Beta's file is in Alpha's area.
    engine.retry(alpha.id);
    await engine.jobs.idle();
    engine.launch(alpha.id);
    await waitFor(() => (ws(alpha.id).state === 'FAILED' ? true : undefined));
    await engine.jobs.idle();
    // Alpha's lane holds only its own file; Beta's stays in Your folder as Beta committed it.
    const alphaLane = `10db/lane/${alpha.id.slice(-8)}`;
    expect(repoGit('ls-tree', '-r', '--name-only', alphaLane).split('\n')).toContain(
      'src/api/a.txt',
    );
    expect(repoGit('ls-tree', '-r', '--name-only', alphaLane).split('\n')).not.toContain(
      'src/api/b.txt',
    );
    expect(readFileSync(join(engine.repoPath, 'src/api/b.txt'), 'utf8')).toBe('beta\n');
    expect(existsSync(join(engine.repoPath, 'src/api/a.txt'))).toBe(false);
    engine.adapter.signal('alpha-failed');
    await engine.runner.idle();
    await engine.jobs.idle();
  });

  // Value: protects=a step in a shared folder is sent back only for its own uncommitted work;
  // fails_when=another unfinished lane's committed file in its claimed area counts as its uncommitted
  // change, so the step is sent back to commit work it never wrote until its attempts run out;
  // why_new=escaped bug: Ampsio runs were sent back for 20 files other lanes committed, and one failed;
  // no_claim=another lane's uncommitted edits, which have no author to match.
  it("a step is not sent back for another unfinished lane's committed file in its area", async () => {
    const blocked = [
      { do: 'tool', toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
      { do: 'billing_refused', message: 'The account is out of credit.' },
    ] as const;
    engine = await createTestEngine({
      Alpha: [
        [...blocked],
        [write('src/api/a.txt'), commit('op-own-0001', ['src/api/a.txt']), turn],
      ],
      Beta: [
        [
          write('src/api/b.txt', 'beta\n'),
          commit('op-own-0002', ['src/api/b.txt']),
          { do: 'await_signal', name: 'alpha-done' },
          turn,
        ],
      ],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    // Alpha's task first runs on a clean folder, so nothing in it later is the task's start dirt.
    const alpha = engine.addTask('Alpha', ['api'], [], { flow: 'quick' }).workstream;
    engine.launch(alpha.id);
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(alpha.id)).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
    // Beta commits on its lane, then stays unfinished with its file in Your folder and no claim over
    // it, as a run sent back to the queue is.
    const beta = engine.addTask('Beta', ['api'], [], { flow: 'quick' }).workstream;
    const betaLane = `10db/lane/${beta.id.slice(-8)}`;
    engine.launch(beta.id);
    const betaCommitted = (): true | undefined => {
      try {
        return repoGit('ls-tree', '-r', '--name-only', betaLane).includes('src/api/b.txt')
          ? true
          : undefined;
      } catch {
        return undefined;
      }
    };
    await waitFor(betaCommitted);
    engine.state.write((ctx) => releaseClaims(ctx, beta.id));
    // Alpha's Retry commits only its own file and finishes, with Beta's file still in its area.
    engine.retry(alpha.id);
    await engine.jobs.idle();
    engine.launch(alpha.id);
    await waitFor(() =>
      ['DONE', 'QUEUED', 'FAILED'].includes(ws(alpha.id).state) ? true : undefined,
    );
    expect(ws(alpha.id).state).toBe('DONE');
    expect(readFileSync(join(engine.repoPath, 'src/api/b.txt'), 'utf8')).toBe('beta\n');
    engine.adapter.signal('alpha-done');
    await engine.runner.idle();
    await engine.jobs.idle();
  });

  // Value: protects=a failed lane run's files stay its own until its take-out has them out of Your
  // folder; fails_when=the failure frees its claims before the take-out's turn, so another run starts on
  // its area and the take-out commits and removes that run's files; why_new=claims and git (core);
  // no_claim=a take-out a restart cut short.
  it("holds a failed lane run's claims until its take-out ends, so no run starts on its files", async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          write('src/api/a.txt'),
          commit('op-hold-0001', ['src/api/a.txt']),
          { do: 'tool', toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
          { do: 'billing_refused', message: 'The account is out of credit.' },
        ],
      ],
      Beta: [[write('src/api/new.txt'), commit('op-hold-0002', ['src/api/new.txt']), turn]],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const alpha = engine.addTask('Alpha', ['api'], [], { flow: 'quick' }).workstream;
    const beta = engine.addTask('Beta', ['api'], [], { flow: 'quick' }).workstream;
    // Your folder's git work is busy when Alpha fails, so its take-out waits its turn.
    let free = (): void => undefined;
    const busy = new Promise<void>((resolve) => {
      free = resolve;
    });
    engine.jobs.run(
      jobKey({ projectId: engine.project.id, worktreePath: null }, JobQueue.Cut),
      () => busy,
    );
    engine.launch(alpha.id);
    await engine.runner.idle();
    expect(ws(alpha.id)).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
    let refused: unknown = null;
    try {
      engine.launch(beta.id);
    } catch (error) {
      refused = error;
    }
    free();
    expect(String(refused)).toContain('claim conflict on api');
    await engine.jobs.idle();
    engine.launch(beta.id);
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(beta.id).state).toBe('DONE');
    // Beta's file landed and stays in Your folder; Alpha's work is on its own branch alone.
    expect(repoGit('show', 'HEAD:src/api/new.txt')).toBe('x');
    expect(existsSync(join(engine.repoPath, 'src/api/new.txt'))).toBe(true);
    expect(existsSync(join(engine.repoPath, 'src/api/a.txt'))).toBe(false);
    expect(
      repoGit('ls-tree', '-r', '--name-only', `10db/lane/${alpha.id.slice(-8)}`).split('\n'),
    ).not.toContain('src/api/new.txt');
  });

  // Value: protects=a base change made after a lane's newest commit of a file is never undone by the
  // lane's landing, and one the lane's commit already took lands; fails_when=the landing takes a file
  // from the lane's tip over a base commit that changed it, or refuses a file a builder's commit in the
  // shared folder took the lane's edits of; why_new=git landing (core); no_claim=a base change to a file
  // the lane never committed again after it.
  it('lands over a base change its lane already holds, and refuses one it does not', async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          write('src/api/g.txt'),
          commit('op-held-0001', ['src/api/g.txt']),
          write('src/api/f.txt', 'a\nb2\nc\nd\n'),
          { do: 'await_signal', name: 'builder-took' },
          write('src/api/f.txt', 'a\nb2\nc\nd\ne\n'),
          commit('op-held-0002', ['src/api/f.txt']),
          turn,
        ],
      ],
      Beta: [
        [
          write('src/api/a.txt', 'run\n'),
          commit('op-undo-0001', ['src/api/a.txt']),
          { do: 'await_signal', name: 'builder-committed' },
          turn,
        ],
      ],
    });
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    mkdirSync(join(engine.repoPath, 'src/api'), { recursive: true });
    writeFileSync(join(engine.repoPath, 'src/api/f.txt'), 'a\nb\nc\n');
    repoGit('add', 'src/api/f.txt');
    repoGit('commit', '-q', '-m', 'Start f');

    // The builder commits the file from the shared folder while the run is editing it, which takes
    // the run's edits with it; the run then commits the file again, holding the builder's commit.
    const alpha = engine.addTask('Alpha', ['api'], [], { flow: 'quick' }).workstream;
    engine.launch(alpha.id);
    await waitFor(() =>
      readFileSync(join(engine.repoPath, 'src/api/f.txt'), 'utf8') === 'a\nb2\nc\nd\n'
        ? true
        : undefined,
    );
    repoGit('add', 'src/api/f.txt');
    repoGit('commit', '-q', '-m', 'Builder takes f');
    engine.adapter.signal('builder-took');
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(alpha.id).state).toBe('DONE');
    expect(repoGit('show', 'HEAD:src/api/f.txt')).toBe('a\nb2\nc\nd\ne');

    // A base change after the run's commit of the file, which the run's work lacks, is never undone.
    const beta = engine.addTask('Beta', ['api'], [], { flow: 'quick' }).workstream;
    engine.launch(beta.id);
    await waitFor(
      () =>
        engine.adapter.observations.find(
          (o) => o.kind === 'mcp_result' && o.detail['tool'] === 'commit' && o.title === 'Beta',
        ) ?? undefined,
    );
    // The builder adds a line to the file in Your folder and commits it on the base.
    writeFileSync(join(engine.repoPath, 'src/api/a.txt'), 'run\nbuilder\n');
    repoGit('add', 'src/api/a.txt');
    repoGit('commit', '-q', '-m', 'Builder line');
    const builders = repoGit('rev-parse', 'HEAD');
    engine.adapter.signal('builder-committed');
    await engine.runner.idle();
    await engine.jobs.idle();
    expect(ws(beta.id)).toMatchObject({ state: 'FAILED', failureKind: 'landing_refused' });
    expect(repoGit('rev-parse', 'HEAD')).toBe(builders);
    expect(repoGit('show', 'HEAD:src/api/a.txt')).toBe('run\nbuilder');
    expect(repoGit('show', `10db/lane/${beta.id.slice(-8)}:src/api/a.txt`)).toBe('run');
  });

  // Value: protects=a task's failures show as one Inbox card that speaks for its newest run;
  // fails_when=each failed run of a task raises a card of its own, or a later run's success leaves it open;
  // why_new=escaped bug: one Ampsio task showed three "Workstream failed" cards, one per run;
  // no_claim=the card's answers act correctly on the newest run (batch-card tests cover those)
  it("folds every failed run of a task into the task's one failed card, which closes when a later run finishes", async () => {
    const blocked = [
      // Skipped, sent out to the network; the session is then refused, so the run fails.
      { do: 'tool' as const, toolName: 'Bash', input: { command: 'curl -s https://example.com' } },
      { do: 'billing_refused' as const, message: 'The account is out of credit.' },
    ];
    // Each run's first session reads the book's first script, so the book changes before the run that works.
    const book: FakeScriptBook = { Alpha: [blocked] };
    engine = await createTestEngine(book);
    const failedCards = () =>
      listInbox(engine.store.db, { states: ['OPEN'] }).filter((i) =>
        isCardType(i, CardType.TaskFailed),
      );
    const { task, workstream } = engine.addTask('Alpha');
    // A run that a start left behind: a new workstream of the same task.
    const later = () =>
      engine.state.write((ctx) =>
        insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
      );
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('FAILED');
    // A failed run keeps its claims until its take-out has its work out of Your folder.
    await engine.jobs.idle();
    const second = later();
    engine.launch(second.id);
    await engine.runner.idle();
    await engine.jobs.idle();
    const third = later();
    engine.launch(third.id);
    await engine.runner.idle();
    expect(ws(third.id).state).toBe('FAILED');
    await engine.jobs.idle();

    const [card, ...more] = failedCards();
    expect(more).toEqual([]);
    expect(card).toMatchObject({
      title: "A task's session stopped with an error",
      targets: [{ workstreamId: third.id, sessionId: null }],
    });

    book['Alpha'] = [[write('src/api/a.txt'), commit('op-fold-0001', ['src/api/a.txt']), turn]];
    const fourth = later();
    engine.launch(fourth.id);
    await engine.runner.idle();
    expect(ws(fourth.id).state).toBe('DONE');
    expect(failedCards()).toEqual([]);
  });

  it('keeps its retry limit while the builder keeps adding files its sessions leave', async () => {
    // The session waits with a command left running, so 10db can't tell the builder's file from its own.
    const whileRunning = (n: number) => [
      { do: 'background' as const, tasks: ['dev server'] },
      { do: 'await_signal' as const, name: `left-${String(n)}` },
      { do: 'background' as const, tasks: [] },
    ];
    const leave = (n: number) => [
      {
        do: 'mcp' as const,
        tool: 'report_deviation',
        args: {
          opId: `op-uncom-left-${String(n)}`,
          cause: 'Another writer is editing this checkout.',
          severity: 'warn',
          reason: 'This task never changed it.',
          leaveUncommitted: [`src/api/builder-${String(n)}.txt`],
        },
      },
      ...whileRunning(n),
      turn,
    ];
    engine = await createTestEngine({
      Alpha: [
        [
          write('src/api/a.txt'),
          commit('op-uncom-left-0', ['src/api/a.txt']),
          ...whileRunning(0),
          turn,
        ],
        leave(1),
        leave(2),
        leave(3),
        leave(4),
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    const deviations = () => engine.store.db.select().from(schema.deviations).all().length;
    engine.launch(workstream.id);
    // Each round the builder adds a file after the session has dealt with the last one.
    // The session waits on its signal once it has committed (the first) or named the last file.
    const paused = (n: number) =>
      n === 1
        ? engine.adapter.observations.some(
            (o) => o.kind === 'mcp_result' && o.detail['tool'] === 'commit',
          )
        : deviations() === n - 1 && engine.adapter.prompts.length === n;
    for (let n = 1; n <= 4; n += 1) {
      await waitFor(() => paused(n) || undefined);
      writeFileSync(join(engine.repoPath, `src/api/builder-${String(n)}.txt`), 'theirs');
      engine.adapter.signal(`left-${String(n - 1)}`);
      await engine.runner.idle();
      expect(ws(workstream.id).nextAction).toEqual({
        kind: 'uncommitted',
        paths: [`src/api/builder-${String(n)}.txt`],
      });
      // None of them counts: the run's edits named no builder's file.
      expect(ws(workstream.id).attempt).toBe(0);
      engine.launch(workstream.id);
    }
    await waitFor(() => paused(5) || undefined);
    engine.adapter.signal('left-4');
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
  });

  // A file another writer leaves after the session ended: its time is ahead of the session's end.
  const writeAfterSession = (path: string): void => {
    writeFileSync(join(engine.repoPath, path), 'theirs');
    const later = (Date.now() + 60 * 60_000) / 1000;
    utimesSync(join(engine.repoPath, path), later, later);
  };

  // Value: protects=a lane is not failed for another writer's edits made after its session ended;
  // fails_when=verify charges an attempt for a path written after the session ended;
  // why_new=escaped bug: two Ampsio tasks failed retry_limit on 2026-12-03 for files other writers left;
  // no_claim=does not prove behavior with a live gate or the real Ampsio dev stack
  it("sends back only the session's own uncommitted file, never one written after it ended or between its sessions, and charges it once", async () => {
    engine = await createTestEngine({
      Alpha: [
        [write('src/api/a.txt'), { do: 'await_signal', name: 'session-ending' }, turn],
        [commit('op-after-0001', ['src/api/a.txt']), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => existsSync(join(engine.repoPath, 'src/api/a.txt')) || undefined);
    writeAfterSession('src/api/theirs.txt');
    engine.adapter.signal('session-ending');
    await engine.runner.idle();

    expect(ws(workstream.id).nextAction).toEqual({
      kind: 'uncommitted',
      paths: ['src/api/a.txt'],
    });
    expect(ws(workstream.id).attempt).toBe(1);

    // Another writer's file lands between the sessions; the next session only commits its own.
    writeFileSync(join(engine.repoPath, 'src/api/between.txt'), 'theirs');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id)).toMatchObject({ state: 'DONE', attempt: 1 });
  });

  // Value: protects=a lane is not charged for another writer's file written after its last commit,
  // while none of its session's calls that may write ran, though the session ran a command later;
  // fails_when=verify charges a file whose time falls between the session's calls that may write;
  // why_new=escaped bug: an Ampsio task failed retry_limit on 2026-12-03 for files written 12 s after its last commit;
  // no_claim=does not prove a write made while one of the session's commands ran is told apart
  it('finishes the step and posts a notice when the only uncommitted claimed file was written after its commit, while none of its calls that may write ran', async () => {
    // The test clock reads as the system clock that stamps the files and the calls.
    const started = new Date();
    const later = (ms: number): string => new Date(started.getTime() + ms).toISOString();
    engine = await createTestEngine(
      {
        Alpha: [
          [
            write('src/api/a.txt'),
            commit('op-after-0002', ['src/api/a.txt']),
            { do: 'await_signal', name: 'checking' },
            {
              do: 'tool_call',
              call: {
                id: 'git-status-after-commit',
                harnessTool: 'exec_command',
                status: ToolCallStatus.Done,
                title: 'git status --short',
                startedAt: later(120_000),
                durationMs: 1_000,
                parentId: null,
                refusal: null,
                deniedBy: null,
                limit: null,
                soft: null,
                failure: null,
                kind: ToolCallKind.Command,
                command: 'git status --short',
                description: null,
                cwd: null,
                outputTail: '',
                outputBytes: 0,
                exitCode: 0,
              },
            },
            turn,
          ],
        ],
      },
      {},
      {},
      { clockStart: started },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(
      () =>
        engine.adapter.observations.some(
          (o) => o.kind === 'mcp_result' && o.detail['tool'] === 'commit',
        ) || undefined,
    );
    // Another writer's file lands a minute after the session's commit and a minute before its last command.
    writeFileSync(join(engine.repoPath, 'src/api/theirs.txt'), 'theirs');
    const between = (started.getTime() + 60_000) / 1000;
    utimesSync(join(engine.repoPath, 'src/api/theirs.txt'), between, between);
    engine.clock.advance(121_000);
    engine.adapter.signal('checking');
    await engine.runner.idle();

    expect(ws(workstream.id)).toMatchObject({ state: 'DONE', attempt: 0 });
    expect(noticesPosted(engine.store.db)).toMatchObject([
      {
        key: `written-by-another:${workstream.id}`,
        tone: 'warning',
        projectId: engine.project.id,
        taskId: ws(workstream.id).taskId,
      },
    ]);
    expect(noticesPosted(engine.store.db)[0]?.body).toContain('src/api/theirs.txt');
  });

  // Value: protects=a run in Your folder is never failed at its retry limit for a file none of its
  // edits since its last commit of it named, and asks about it once before it waits;
  // fails_when=verify charges attempts for another writer's change that its time can't clear, waits
  // on a file no send-back asked about, or stops waiting while the file is still uncommitted;
  // why_new=escaped bug: two Ampsio tasks failed retry_limit on 2026-12-03 for another lane's files;
  // no_claim=a run that also has its own edit uncommitted, which is charged as ever.
  it("asks once, then waits with no further attempt used and says why, on files it did not write, though a command it left running hides the writer's time", async () => {
    engine = await createTestEngine({
      Alpha: [
        [write('src/api/a.txt'), turn],
        [
          commit('op-waits-0001', ['src/api/a.txt']),
          { do: 'background', tasks: ['dev server'] },
          { do: 'await_signal', name: 'another-writes' },
          { do: 'background', tasks: [] },
          turn,
        ],
        [turn],
        [turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    // Its own edit, left uncommitted: charged.
    expect(ws(workstream.id)).toMatchObject({
      attempt: 1,
      nextAction: { kind: 'uncommitted', paths: ['src/api/a.txt'] },
    });

    engine.launch(workstream.id);
    await waitFor(
      () =>
        engine.adapter.observations.some(
          (o) => o.kind === 'mcp_result' && o.detail['tool'] === 'commit',
        ) || undefined,
    );
    // Another writer adds a file, and changes the one this run edited and has committed.
    writeFileSync(join(engine.repoPath, 'src/api/theirs.txt'), 'theirs');
    writeFileSync(join(engine.repoPath, 'src/api/a.txt'), 'theirs');
    engine.adapter.signal('another-writes');
    await engine.runner.idle();
    // Neither is charged, and the session is asked once, in case a command of its own wrote them.
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      attempt: 1,
      nextAction: { kind: 'uncommitted', paths: ['src/api/a.txt', 'src/api/theirs.txt'] },
    });

    engine.launch(workstream.id);
    const held = () =>
      noticesPosted(engine.store.db).find((n) => n.key === `uncommitted-held:${workstream.id}`);
    await waitFor(() => held() ?? (ws(workstream.id).state === 'QUEUED' || undefined));
    expect(ws(workstream.id)).toMatchObject({ state: 'VERIFYING', attempt: 1 });
    expect(held()?.body).toContain('src/api/theirs.txt');
    // With no session it settles nothing, so no held gate may take it for an owner and wait on it.
    expect(engine.runner.gateHoldOf(workstream.id)).toEqual([]);

    rmSync(join(engine.repoPath, 'src/api/theirs.txt'));
    // Back to what the run committed.
    writeFileSync(join(engine.repoPath, 'src/api/a.txt'), 'x');
    await waitFor(() => {
      engine.clock.advance(GATE_FILES_POLL_MS);
      return ws(workstream.id).state === 'DONE' || undefined;
    });
    expect(ws(workstream.id).attempt).toBe(1);
  });

  it('keeps charging a task with its own uncommitted change when it ran before its start was recorded', async () => {
    engine = await createTestEngine({
      Alpha: [[write('src/api/a.txt'), turn], [turn]],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).nextAction).toEqual({ kind: 'uncommitted', paths: ['src/api/a.txt'] });

    // As for a task that ran before 10db recorded what a checkout held, or one taken out of a pass.
    engine.store.db.delete(schema.taskStartDirt).run();
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      nextAction: { kind: 'uncommitted', paths: ['src/api/a.txt'] },
    });
  });

  it('fails the step once it has been sent back as many times as the fix limit allows', async () => {
    const uncommitted = [write('src/api/a.txt'), turn];
    engine = await createTestEngine({
      Alpha: [uncommitted, uncommitted, uncommitted, uncommitted],
    });
    const { workstream } = engine.addTask('Alpha');
    const finished = (): boolean => ['DONE', 'FAILED'].includes(ws(workstream.id).state);
    for (let run = 0; run < 4 && !finished(); run += 1) {
      engine.launch(workstream.id);
      await engine.runner.idle();
    }

    expect(ws(workstream.id).state).toBe('FAILED');
    expect(ws(workstream.id).failureReason).toContain('uncommitted changes');
    expect(ws(workstream.id).failureKind).toBe('retry_limit');
    expect(gateEvidence(workstream.id)).toEqual([]);
  });
});

describe('the session guard', () => {
  // An account's config directory lives under the data directory, which the guard protects.
  const configDir = () => join(engine.dataDir, 'accounts', 'a', 'claude');
  const results = (sessionId: string) =>
    join(configDir(), 'projects', 'p', sessionId, 'tool-results', 'out.txt');
  let workstreamId = '' as Parameters<typeof listSessions>[1];
  // The session id is the fake provider's, derived from the session row; read when the step runs.
  const ownSession = () => `fake-${listSessions(engine.store.db, workstreamId)[0]?.id ?? ''}`;
  const read = (path: () => string) => ({
    do: 'tool' as const,
    toolName: 'Read',
    input: {
      get file_path() {
        return path();
      },
    },
  });
  const start = async (
    steps: (ReturnType<typeof read> | { do: 'activity'; summary: string })[],
  ) => {
    engine = await createTestEngine({ Alpha: [[...steps, turn]] });
    mkdirSync(dirname(results('someone-else')), { recursive: true });
    // The test database's accounts are all this test's; point them at that directory.
    engine.store.db.update(schema.accounts).set({ configDir: configDir() }).run();
    const { workstream } = engine.addTask('Alpha');
    workstreamId = workstream.id;
    engine.launch(workstream.id);
  };
  const denials = () => engine.adapter.observations.filter((o) => o.kind === 'denied_by_guard');
  // T4: the read passes the guard; in a lane the broker then skips the card it would have raised.
  it("lets a session read its own saved output, which reaches the broker, and refuses a read of another session's", async () => {
    await start([
      read(() => {
        // Claude Code has written the output by the time the model reads it.
        const path = results(ownSession());
        mkdirSync(dirname(path), { recursive: true });
        return path;
      }),
      read(() => results('someone-else')),
    ]);
    await waitFor(() => denials().length > 0);
    await waitFor(() => skipsOf(workstreamId)[0]);
    // Only the other session's read is the guard's: the own read passed it and reached the broker.
    expect(denials().map((d) => d.step)).toEqual([1]);
    expect(String(denials()[0]?.detail['reason'])).toContain('sign-in');
    expect(skipsOf(workstreamId)).toMatchObject([{ toolName: 'Read', source: 'broker' }]);
  });

  // An area narrowed while a session runs: its guard judges the area as it is now, not as it was at
  // the start, or a claim on the narrowed name would still cover another lane's files.
  it('judges a write against the areas as they are now, not as the session started with them', async () => {
    engine = await createTestEngine({ Alpha: [[{ do: 'hang' }]] });
    const specs: LaneSessionSpec[] = [];
    engine.adapter.seen = (spec) => {
      specs.push(spec);
      return {};
    };
    const { workstream } = engine.addTask('Alpha', ['api']);
    engine.launch(workstream.id);
    const spec = await waitFor(() => specs[0]);
    const write = () =>
      spec.preToolUse({
        toolName: 'Write',
        input: { file_path: join(engine.repoPath, 'src/api/billing/charge.ts'), content: 'x' },
      }).decision;
    expect(write()).toBe('allow');
    engine.state.write((ctx) =>
      patchProject(ctx, engine.project.id, {
        areas: [
          { name: 'api', globs: ['src/api/*'] },
          { name: 'api-billing', globs: ['src/api/billing/**'] },
          { name: 'ui', globs: ['src/ui/**'] },
        ],
      }),
    );
    expect(write()).toBe('deny');
    await engine.runner.cancel(workstream.id);
  });

  // T4 call 2: a guard ask in a lane is answered at once by the unattended table.
  it('skips a call the broker must see in a lane, whatever the permission mode', async () => {
    engine = await createTestEngine({ Alpha: [[{ do: 'hang' }]] });
    const specs: LaneSessionSpec[] = [];
    engine.adapter.seen = (spec) => {
      specs.push(spec);
      return {};
    };
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const spec = await waitFor(() => specs[0]);
    const decision = (toolName: string, input: Record<string, unknown>) =>
      spec.preToolUse({ toolName, input }).decision;
    expect(decision('Bash', { command: 'SUB=add; pnpm $SUB left-pad@1.3.0' })).toBe('deny');
    expect(decision('WebFetch', { url: 'https://example.net/', prompt: 'x' })).toBe('deny');
    expect(decision('Bash', { command: 'pnpm test' })).toBe('allow');
    expect(skipsOf(workstream.id)).toEqual([
      {
        toolName: 'Bash',
        summary: 'SUB=add; pnpm $SUB left-pad@1.3.0',
        kind: 'unread_hazard',
        source: 'guard',
      },
      {
        toolName: 'WebFetch',
        summary: 'WebFetch {"url":"https://example.net/","prompt":"x"}',
        kind: 'web_or_mcp',
        source: 'guard',
      },
    ]);
    await engine.runner.cancel(workstream.id);
  });
});

/**
 * A stand-in lane session over `dir`, for what a sandboxed gate must hold too: the `lane sandbox`
 * probe below needs the shared `/tmp` and skips there.
 */
const standInSandbox = (dir: string): LaneSandbox => ({
  judgeSetup: () => Promise.reject(new Error('no preview here')),
  forTakeover: () => Promise.reject(new Error('no takeover here')),
  forSession: (input) =>
    Promise.resolve({
      spec: {} as LaneSession['spec'],
      openReads: null,
      fileAccess: {
        checkout: input.project.repoPath,
        home: dir,
        protectedReads: [],
        readList: [],
        configDir: input.configDir,
        providerSessionId: null,
        sandboxTemp: { roots: [dir], own: dir },
      },
      tmpDir: dir,
      commandEnv: {},
      mcpServers: {},
      mcpFailures: [],
      setup: EMPTY_SETUP,
      secretReadsDir: null,
      setProviderSession: () => undefined,
      trackProcesses: () => Promise.resolve(true),
      endProcesses: () => Promise.resolve(),
      processMembers: () => [],
      markOwn: () => undefined,
      endJobs: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
    }),
});

// The judge is the real one.
describe("a lane's settled read-only line", () => {
  let root: ReturnType<typeof tempDir>;
  beforeEach(() => {
    root = tempDir('settled');
  });
  afterEach(() => {
    root.cleanup();
  });

  it("is judged from the hook's cwd, which an earlier call's cd moved", async () => {
    engine = await createTestEngine(
      { Alpha: [[{ do: 'hang' }]] },
      {},
      { laneSandbox: standInSandbox(root.path) },
    );
    const specs: LaneSessionSpec[] = [];
    engine.adapter.seen = (spec) => {
      specs.push(spec);
      return {};
    };
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const spec = await waitFor(() => specs[0]);
    const apps = join(spec.cwd, 'apps');
    mkdirSync(apps);
    symlinkSync('/dev/zero', join(apps, 'zero-link'));
    const cat = { toolName: 'Bash', input: { command: 'cat zero-link' } };
    // Without the hook's cwd the word is read from the copy's root, where no such link exists.
    expect(spec.preToolUse(cat)).toHaveProperty('settled');
    expect(spec.preToolUse({ ...cat, cwd: apps })).not.toHaveProperty('settled');
    await engine.runner.cancel(workstream.id);
  });
});

describe('a run that throws before its session starts', () => {
  let root: ReturnType<typeof tempDir>;
  beforeEach(() => {
    root = tempDir('thrown');
  });
  afterEach(() => {
    root.cleanup();
  });

  it("removes its temp dir and frees the account's start for the next session", async () => {
    const lane = standInSandbox(root.path);
    const tmpDirs: string[] = [];
    engine = await createTestEngine(
      { Alpha: [[{ do: 'hang' }]], Beta: [[{ do: 'hang' }]] },
      {},
      {
        laneSandbox: {
          ...lane,
          forSession: async (input) => {
            const tmpDir = mkdtempSync(join(root.path, 'lane-'));
            tmpDirs.push(tmpDir);
            return {
              ...(await lane.forSession(input)),
              tmpDir,
              dispose: () => {
                rmSync(tmpDir, { recursive: true, force: true });
                return Promise.resolve();
              },
            };
          },
        },
      },
    );
    // Thrown once the start is taken and the temp dir made, with no session opened yet.
    vi.spyOn(engine.adapter, 'capabilities').mockImplementationOnce(() => {
      throw new Error('no capabilities');
    });
    const alpha = engine.addTask('Alpha').workstream;
    engine.launch(alpha.id);
    await engine.runner.idle();
    expect(tmpDirs).toHaveLength(1);
    expect.soft(tmpDirs.filter((dir) => existsSync(dir))).toEqual([]);

    // Another area: the failed task still holds its own.
    const beta = engine.addTask('Beta', ['ui']).workstream;
    engine.launch(beta.id);
    // A leaked start would hold this session back for good.
    await waitFor(() => engine.adapter.prompts[0]);
    await engine.runner.cancel(beta.id);
  });
});
