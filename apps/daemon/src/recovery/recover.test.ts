import { ManualClock } from '../clock';
import { baseRedKey, createDeliveryJobs } from '../delivery';
import { execFileSync, spawn } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Answerer,
  TaskStatus,
  briefOf,
  mintId,
  type NextAction,
  type ProjectDto,
  type WorkstreamState,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  acquireClaims,
  acquireLease,
  activeClaims,
  insertBatch,
  insertTask,
  insertToolOp,
  insertWorkstream,
  createTestStore,
  findOpenByFoldKey,
  getWorkstream,
  getWorkstreamRow,
  insertEvidence,
  insertHandoff,
  insertPerson,
  setRoutingRules,
  insertSession,
  listEventsAfter,
  listInbox,
  listSessions,
  markSessionStarted,
  patchWorkstream,
  seedProject,
  setTaskStatus,
  transitionWorkstream,
  updateInboxItem,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTempRepo,
  isolatedGitEnv,
  SANDBOXED,
  seedWorkstream,
  tempDir,
  waitFor,
} from '../../test/fixtures';
import { alive, orphanGateGroup } from '../../test/orphan-gate';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createGit, type Git } from '../git';
import { createInboxService, type InboxService } from '../inbox';
import { livePlanCard, raiseBuilderCheck, raisePlanApproval } from '../runner';
import { silentLogger } from '../log';
import { recoverOnStartup, systemProcesses } from './index';

let base: Store;
let close: () => void;
let state: StateStore;
let inbox: InboxService;
let repo: { path: string; cleanup(): void };
let parked: string[];

function setUp(): void {
  ({ store: base, close } = createTestStore());
  state = createStateStore(base, createEventBus());
  parked = [];
  inbox = createInboxService({ state, onParkedAnswer: (t) => parked.push(t.workstreamId) });
  repo = createTempRepo();
}
function tearDown(): void {
  close();
  repo.cleanup();
}
beforeEach(setUp);
afterEach(tearDown);

/** A new store and repository in place of the ones before, so the next case starts clean. */
function fresh(): void {
  tearDown();
  setUp();
}

/** Moves a fresh workstream through `states` and leaves a live session and a stale lease behind. */
function inState(
  states: readonly WorkstreamState[],
  opts: {
    title?: string;
    pid?: number | null;
    pidStart?: string | null;
    project?: ProjectDto;
  } = {},
) {
  const seeded = seedWorkstream(base, {
    title: opts.title ?? 'Alpha',
    ...(opts.project ? { project: opts.project } : { repoPath: repo.path }),
  });
  const session = state.write((ctx) => {
    for (const to of states) transitionWorkstream(ctx, seeded.workstream.id, { to, fence: null });
    const s = insertSession(ctx, {
      workstreamId: seeded.workstream.id,
      provider: 'claude',
      model: 'sonnet',
      effort: 'medium',
      mode: 'managed',
      mcpTokenHash: mintId('Session'),
    });
    markSessionStarted(ctx, s.id, 'provider-1', opts.pid ?? null, opts.pidStart ?? null);
    patchWorkstream(ctx, seeded.workstream.id, null, { currentSessionId: s.id });
    // A lease held by a daemon that no longer exists; recovery must clear it.
    acquireLease(ctx, seeded.workstream.id, 'dead-daemon', ctx.now);
    return s;
  });
  return { ...seeded, session };
}

const recover = (extra: { cleanShutdown?: boolean; frozenKill?: boolean; git?: Git } = {}) =>
  recoverOnStartup({
    state,
    inbox,
    git: createGit(),
    processes: systemProcesses,
    jobs: createDeliveryJobs(silentLogger),
    clock: new ManualClock(),
    maxRecoveryAttempts: 3,
    logger: silentLogger,
    ...extra,
  });

/** A real git whose reads of HEAD and of commits since a base are recorded in `reads`. */
function watchingGit() {
  const reads: string[] = [];
  const git = createGit();
  const watching: Git = {
    ...git,
    head: (...args: Parameters<typeof git.head>) => (reads.push('head'), git.head(...args)),
    commitsSince: (...args: Parameters<typeof git.commitsSince>) => (
      reads.push('commitsSince'),
      git.commitsSince(...args)
    ),
  };
  return { git: watching, reads };
}

const flowStep = (role: 'plan' | 'implement' | 'review', sessionFloor: number): WorkstreamStep => ({
  role,
  personaId: null,
  personaName: role,
  tools: role === 'implement' ? 'edit' : 'read_only',
  profileId: null,
  model: 'sonnet',
  effort: 'medium',
  need: 40,
  reason: 'test',
  overBudget: false,
  pinned: false,
  status: 'running',
  attempts: 0,
  startedAt: null,
  sessionFloor,
  result: null,
  earlier: [],
  sentBack: 0,
  setting: null,
  chosenByBuilder: false,
});

/**
 * A standard-flow workstream on its review step. The implement step's session wrote a handoff and
 * never reported a provider session; the review has run no session yet.
 */
function onReviewStep() {
  const seeded = seedWorkstream(base, { repoPath: repo.path });
  const id = seeded.workstream.id;
  state.write((ctx) => {
    for (const to of ['STARTING', 'RUNNING'] as const)
      transitionWorkstream(ctx, id, { to, fence: null });
    const implementer = insertSession(ctx, {
      workstreamId: id,
      provider: 'claude',
      model: 'sonnet',
      effort: 'medium',
      mode: 'managed',
      mcpTokenHash: mintId('Session'),
    });
    insertHandoff(ctx, {
      workstreamId: id,
      sessionId: implementer.id,
      cause: 'unasked',
      content: {
        objective: { task: 'scripted', acceptanceCriteria: [], nonGoals: [] },
        progress: { done: [], notDone: [], nextAction: 'Commit the file' },
        codeState: { uncommittedSummary: '' },
        reasoning: { decisions: [], tradeOffs: [], rejected: [] },
        validation: { checks: [], environmentProblems: [] },
        continuity: { blockers: [], pendingQuestions: [], backgroundJobs: [], notes: '' },
      },
      gitHead: 'abc',
      gitChangedFiles: [],
      gitCommits: [],
    });
    patchWorkstream(ctx, id, null, {
      steps: [{ ...flowStep('implement', 0), status: 'done' }, flowStep('review', 1)],
      stepIndex: 1,
    });
  });
  return id;
}

/** A real process to stand in for an orphan, with the identity recovery checks before signalling it. */
async function orphanProcess(detached = false) {
  const child = detached
    ? spawn('sh', ['-c', 'sleep 60'], { detached: true, stdio: 'ignore' })
    : spawn('sleep', ['60']);
  const pid = child.pid;
  if (pid === undefined) throw new Error('spawn failed');
  const startedAt = await systemProcesses.identify(pid);
  if (startedAt === null) throw new Error('ps could not see the child');
  const exited = new Promise((r) => child.once('exit', r));
  return { child, pid, startedAt, exited };
}

function ask(ws: ReturnType<typeof inState>, title: string, signal: AbortSignal) {
  return inbox.ask({
    projectId: ws.project.id,
    workstreamId: ws.workstream.id,
    sessionId: ws.session.id,
    kind: 'question',
    title,
    body: '',
    options: [
      { label: 'A', description: '' },
      { label: 'B', description: '' },
    ],
    recommendation: null,
    category: 'other',
    urgency: 'normal',
    detail: null,
    signal,
  });
}

// Both identify processes with `ps`, which is setuid: no sandbox can run it.
describe.skipIf(SANDBOXED)('systemProcesses', () => {
  it('reads a start time in UTC, so a change of time zone does not make a leftover another process', async () => {
    const orphan = await orphanProcess();
    try {
      // Read as UTC it is now; in the Mac's own zone it would be hours off.
      expect(Math.abs(Date.parse(`${orphan.startedAt} UTC`) - Date.now())).toBeLessThan(60_000);
    } finally {
      orphan.child.kill('SIGKILL');
    }
  });

  it('ends a leftover whose start was stored in the Mac’s own zone, killing one that ignores SIGTERM', async () => {
    // A zone CI's machine is not in; `ps` given no zone and `Date` are the Mac's own.
    const zone = 'Pacific/Kiritimati';
    vi.stubEnv('TZ', zone);
    const child = spawn('sh', ['-c', 'trap "" TERM; echo ready; exec sleep 60'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const exited = new Promise<NodeJS.Signals | null>((r) => {
      child.once('exit', (_, s) => {
        r(s);
      });
    });
    const pid = child.pid;
    if (pid === undefined) throw new Error('spawn failed');
    try {
      await new Promise((ready) => child.stdout.once('data', ready));
      const stored = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
        env: { LC_ALL: 'C', TZ: zone },
        encoding: 'utf8',
      }).trim();
      expect(stored).not.toBe(await systemProcesses.identify(pid));
      const other = stored.replace(/\d{4}$/, '1999');
      expect(await systemProcesses.terminate({ pid, startedAt: other })).toBe('not_running');
      expect(child.exitCode ?? child.signalCode).toBeNull();

      expect(await systemProcesses.terminate({ pid, startedAt: stored })).toBe('terminated');

      expect(await exited).toBe('SIGKILL');
    } finally {
      child.kill('SIGKILL');
      vi.unstubAllEnvs();
    }
  });

  it('kills a gate group member that outlives its leader and ignores SIGTERM', async () => {
    const leader = spawn(
      'sh',
      ['-c', '(trap "" TERM; echo ready; while :; do sleep 1; done) & wait'],
      { detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const pid = leader.pid;
    if (pid === undefined) throw new Error('spawn failed');
    try {
      await new Promise((ready) => leader.stdout.once('data', ready));
      const startedAt = await systemProcesses.identify(pid);
      if (startedAt === null) throw new Error('ps could not see the group');

      await systemProcesses.terminate({ pid, startedAt, group: true });

      await vi.waitFor(
        () => {
          expect(() => process.kill(-pid, 0)).toThrow();
        },
        { timeout: 5_000 },
      );
    } finally {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // The group is gone, as it should be.
      }
    }
  });
});

describe('recoverOnStartup', () => {
  // Identifies the process with `ps`, which is setuid: no sandbox can run it.
  it.skipIf(SANDBOXED)(
    'kills the orphaned process of a running workstream, fencing it and re-queueing it to resume, and of a paused one, keeping it paused',
    async () => {
      const orphan = await orphanProcess();
      const ws = inState(['STARTING', 'RUNNING'], { pid: orphan.pid, pidStart: orphan.startedAt });
      const { exited } = orphan;
      const report = await recover();
      await exited;

      expect(report.requeued).toEqual([ws.workstream.id]);
      expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
        state: 'QUEUED',
        currentSessionId: null,
        recoveryAttempts: 1,
        nextAction: { kind: 'resume', providerSessionId: 'provider-1' },
      });
      expect(getWorkstreamRow(state.db, ws.workstream.id).leaseOwner).toBeNull();
      expect(listSessions(state.db, ws.workstream.id)[0]?.exitReason).toBe('daemon_restart');
      const steps = listEventsAfter(state.db, 0, 1000).filter((e) => e.type === 'recovery.step');
      expect(steps[0]?.data).toMatchObject({ step: 'reconciled', sessionsEnded: 1 });

      fresh();
      const pausedOrphan = await orphanProcess();
      const paused = inState(['STARTING', 'RUNNING', 'PAUSED_LIMIT'], {
        pid: pausedOrphan.pid,
        pidStart: pausedOrphan.startedAt,
      });
      await recover();
      await pausedOrphan.exited;
      expect(getWorkstream(state.db, paused.workstream.id).state).toBe('PAUSED_LIMIT');
    },
  );

  // Identifies the process with `ps`, which is setuid: no sandbox can run it.
  it.skipIf(SANDBOXED)(
    'leaves a live process and a gate group alone when its pid now belongs to something else',
    async () => {
      const stranger = await orphanProcess();
      try {
        inState(['STARTING', 'RUNNING'], {
          pid: stranger.pid,
          pidStart: 'Thu Jan  1 00:00:00 1970',
        });
        await recover();
        expect(await systemProcesses.identify(stranger.pid)).toBe(stranger.startedAt);
      } finally {
        stranger.child.kill('SIGKILL');
      }

      fresh();
      const groupStranger = await orphanProcess(true);
      try {
        const ws = inState(['STARTING', 'RUNNING', 'VERIFYING']);
        state.write((ctx) => {
          patchWorkstream(ctx, ws.workstream.id, null, {
            gatePid: groupStranger.pid,
            gatePidStart: 'Thu Jan  1 00:00:00 1970',
          });
        });
        await recover();
        expect(await systemProcesses.identify(groupStranger.pid)).toBe(groupStranger.startedAt);
        expect(getWorkstreamRow(state.db, ws.workstream.id).gatePid).toBeNull();
      } finally {
        groupStranger.child.kill('SIGKILL');
      }
    },
  );

  // Identifies the process with `ps`, which is setuid: no sandbox can run it.
  it.skipIf(SANDBOXED)(
    're-runs verification when the daemon died while verifying, killing the whole orphaned gate group',
    async () => {
      const gate = await orphanGateGroup();
      try {
        const ws = inState(['STARTING', 'RUNNING', 'VERIFYING']);
        state.write((ctx) => {
          patchWorkstream(ctx, ws.workstream.id, null, {
            gatePid: gate.pid,
            gatePidStart: gate.startedAt,
          });
        });
        await recover();
        await gate.exited;
        await waitFor(() => !alive(gate.grandchildPid));
        expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
          state: 'QUEUED',
          nextAction: { kind: 'verify' },
        });
        expect(getWorkstreamRow(state.db, ws.workstream.id).gatePid).toBeNull();
      } finally {
        if (alive(gate.grandchildPid)) process.kill(gate.grandchildPid, 'SIGKILL');
        gate.cleanup();
      }
    },
  );

  it('puts every re-queued workstream first in line, all with one stamp, and stamps none it leaves queued, fails or parks', async () => {
    const queued = seedWorkstream(base, { title: 'Never started', repoPath: repo.path });
    const running = inState(['STARTING', 'RUNNING'], { title: 'Running', project: queued.project });
    const verifying = inState(['STARTING', 'RUNNING', 'VERIFYING'], {
      title: 'Verifying',
      project: queued.project,
    });
    const report = await recover({ cleanShutdown: true });

    expect(report.requeued).toEqual([running.workstream.id, verifying.workstream.id]);
    const stamp = getWorkstream(state.db, running.workstream.id).runNextAt;
    expect(stamp).not.toBeNull();
    expect(getWorkstream(state.db, verifying.workstream.id).runNextAt).toBe(stamp);
    expect(getWorkstream(state.db, queued.workstream.id).runNextAt).toBeNull();

    fresh();
    const failing = inState(['STARTING', 'RUNNING'], { title: 'Failing' });
    state.write((ctx) => {
      patchWorkstream(ctx, failing.workstream.id, null, { recoveryAttempts: 3 });
    });
    const waiting = inState(['STARTING', 'RUNNING', 'WAITING_HUMAN'], {
      title: 'Waiting',
      project: failing.project,
    });
    ask(waiting, 'Which way?', new AbortController().signal);
    const second = await recover();

    expect(second.failed).toEqual([failing.workstream.id]);
    expect(second.parked).toEqual([waiting.workstream.id]);
    expect(getWorkstream(state.db, failing.workstream.id).runNextAt).toBeNull();
    expect(getWorkstream(state.db, waiting.workstream.id).runNextAt).toBeNull();
  });

  it('records HEAD, the dirty files and the last acknowledged operation in the recovery event, from the worktree of a worktree batch', async () => {
    const ws = inState(['STARTING', 'RUNNING']);
    writeFileSync(join(repo.path, 'scratch.txt'), 'uncommitted\n');
    state.write((ctx) => {
      insertToolOp(ctx, {
        workstreamId: ws.workstream.id,
        sessionId: ws.session.id,
        opId: 'op-last',
        tool: 'commit',
        result: {},
      });
    });
    await recover();
    const head = execFileSync('git', ['-C', repo.path, 'rev-parse', 'HEAD'], {
      env: isolatedGitEnv(),
    })
      .toString()
      .trim();
    const step = listEventsAfter(state.db, 0, 1000).find((e) => e.type === 'recovery.step');
    expect(step?.data).toMatchObject({
      head,
      dirtyFiles: ['scratch.txt'],
      lastOpId: 'op-last',
    });

    fresh();
    const outside = tempDir('recover-worktree');
    try {
      const worktree = join(outside.path, 'wt');
      const env = isolatedGitEnv();
      execFileSync('git', ['-C', repo.path, 'worktree', 'add', '-q', '-b', 'batch/one', worktree], {
        env,
        stdio: 'pipe',
      });
      const wtGit = (...args: string[]) =>
        execFileSync('git', ['-C', worktree, ...args], { env, stdio: 'pipe' })
          .toString()
          .trim();
      wtGit(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.invalid',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'on the branch',
      );
      const project = seedProject(base, { repoPath: repo.path });
      const batch = state.write((ctx) =>
        insertBatch(ctx, {
          projectId: project.id,
          title: 'Greetings',
          baseBranch: 'main',
          worktreePath: realpathSync(worktree),
        }),
      );
      const task = state.write((ctx) =>
        insertTask(ctx, project.id, {
          title: 'Alpha',
          acceptanceCriteria: ['it works'],
          areas: ['api'],
        }),
      );
      const workstream = state.write((ctx) =>
        insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
          batchId: batch.id,
        }),
      );
      state.write((ctx) => {
        for (const to of ['STARTING', 'RUNNING'] as const)
          transitionWorkstream(ctx, workstream.id, { to, fence: null });
      });
      writeFileSync(join(worktree, 'scratch.txt'), 'uncommitted\n');
      writeFileSync(join(repo.path, 'main-only.txt'), 'in the main checkout\n');
      await recover();
      const batchStep = listEventsAfter(state.db, 0, 1000).find((e) => e.type === 'recovery.step');
      expect(batchStep?.data).toMatchObject({
        head: wtGit('rev-parse', 'HEAD'),
        dirtyFiles: ['scratch.txt'],
      });
    } finally {
      outside.cleanup();
    }
  });

  it('counts a restart but not a clean shutdown as a recovery attempt, and fails a workstream that used its attempts, with a flag, except on a clean shutdown', async () => {
    const clean = inState(['STARTING', 'RUNNING']);
    const cleanReport = await recover({ cleanShutdown: true });
    expect(cleanReport.requeued).toEqual([clean.workstream.id]);
    expect(getWorkstream(state.db, clean.workstream.id)).toMatchObject({
      state: 'QUEUED',
      recoveryAttempts: 0,
      nextAction: { kind: 'resume' },
    });

    fresh();
    const usedUpClean = inState(['STARTING', 'RUNNING']);
    state.write((ctx) => {
      patchWorkstream(ctx, usedUpClean.workstream.id, null, { recoveryAttempts: 3 });
    });
    const usedUpCleanReport = await recover({ cleanShutdown: true });
    expect(usedUpCleanReport.requeued).toEqual([usedUpClean.workstream.id]);
    expect(usedUpCleanReport.failed).toEqual([]);
    expect(getWorkstream(state.db, usedUpClean.workstream.id)).toMatchObject({
      state: 'QUEUED',
      recoveryAttempts: 3,
    });

    // The app killed the daemon as frozen: a run mid-session is not charged for it either.
    fresh();
    const usedUpFrozen = inState(['STARTING', 'RUNNING']);
    state.write((ctx) => {
      patchWorkstream(ctx, usedUpFrozen.workstream.id, null, { recoveryAttempts: 3 });
    });
    const usedUpFrozenReport = await recover({ frozenKill: true });
    expect(usedUpFrozenReport.requeued).toEqual([usedUpFrozen.workstream.id]);
    expect(usedUpFrozenReport.failed).toEqual([]);
    expect(getWorkstream(state.db, usedUpFrozen.workstream.id)).toMatchObject({
      state: 'QUEUED',
      recoveryAttempts: 3,
    });

    fresh();
    const usedUp = inState(['STARTING', 'RUNNING']);
    state.write((ctx) => {
      patchWorkstream(ctx, usedUp.workstream.id, null, { recoveryAttempts: 3 });
    });
    const usedUpReport = await recover();
    expect(usedUpReport.failed).toEqual([usedUp.workstream.id]);
    expect(getWorkstream(state.db, usedUp.workstream.id)).toMatchObject({
      state: 'FAILED',
      failureKind: 'session_failed',
    });
    const usedUpCards = listInbox(state.db, { states: ['OPEN'] });
    expect(usedUpCards.map((i) => i.kind)).toEqual(['flag']);
    // The count behind the limit also grows on session crashes and stalls, so the card names only the last restart.
    expect(usedUpCards[0]?.detail?.['brief']).toMatchObject({
      yours:
        'This run has no automatic recovery left (limit 3). Session failures, stalls and daemon restarts all count toward it, and the last was a daemon restart. What keeps interrupting the run has to be cleared before it can finish.',
    });
  });

  it('holds a run found starting at two unclean restarts in a row, with one card naming it, unless a clean shutdown came between', async () => {
    const openCards = () => listInbox(state.db, { states: ['OPEN'] });
    const startAgain = (id: (typeof looping)['workstream']['id']) => {
      state.write((ctx) => {
        transitionWorkstream(ctx, id, { to: 'STARTING', fence: null });
      });
    };
    const looping = inState(['STARTING'], { title: 'Fix CI' });
    const first = await recover({ frozenKill: true });
    expect(first.requeued).toEqual([looping.workstream.id]);
    expect(getWorkstream(state.db, looping.workstream.id)).toMatchObject({
      state: 'QUEUED',
      recoveryAttempts: 0,
    });
    startAgain(looping.workstream.id);
    const second = await recover({ frozenKill: true });
    expect(second.held).toEqual([looping.workstream.id]);
    expect(second.requeued).toEqual([]);
    expect(getWorkstream(state.db, looping.workstream.id)).toMatchObject({
      state: 'HELD',
      recoveryAttempts: 0,
    });
    const cards = openCards();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: 'flag' });
    expect(cards[0]?.work?.title).toBe('Fix CI');
    expect(cards[0]?.targets.map((t) => t.workstreamId)).toEqual([looping.workstream.id]);
    // A later restart leaves the held run, and its one card, as they are.
    await recover();
    expect(getWorkstream(state.db, looping.workstream.id).state).toBe('HELD');
    expect(openCards()).toHaveLength(1);

    fresh();
    const cleared = inState(['STARTING']);
    await recover();
    startAgain(cleared.workstream.id);
    await recover({ cleanShutdown: true });
    startAgain(cleared.workstream.id);
    const afterClean = await recover();
    expect(afterClean.held).toEqual([]);
    expect(afterClean.requeued).toEqual([cleared.workstream.id]);
    expect(openCards()).toHaveLength(0);
  });

  it('brings back the next action a restart must keep: a fix, an answer, or a fresh start once a failed gate passed', async () => {
    const gateRows: { name: string; exitCodes: readonly number[]; kind: 'fix' | 'start' }[] = [
      {
        name: 'a restarted fix session comes back as a fix, not from the handoff',
        exitCodes: [2],
        kind: 'fix',
      },
      {
        name: 'a lane whose failed gate has since passed starts fresh, not as a fix',
        exitCodes: [2, 0],
        kind: 'start',
      },
    ];
    for (const row of gateRows) {
      fresh();
      const ws = inState(['STARTING', 'RUNNING']);
      const gates = row.exitCodes.map((exitCode) =>
        state.write((ctx) =>
          insertEvidence(ctx, {
            workstreamId: ws.workstream.id,
            kind: 'gate',
            command: 'make gate',
            exitCode,
            summary: exitCode === 0 ? 'PASS' : 'FAIL badge.test.ts',
            logPath: null,
            commitShas: [],
          }),
        ),
      );
      state.write((ctx) => {
        patchWorkstream(ctx, ws.workstream.id, null, {
          nextAction: {
            kind: 'resume',
            providerSessionId: 'provider-1',
            reason: 'the account resumed',
          },
        });
      });
      await recover();
      const { nextAction } = getWorkstream(state.db, ws.workstream.id);
      expect.soft(nextAction.kind, row.name).toBe(row.kind);
      if (row.kind === 'fix')
        expect
          .soft(nextAction, row.name)
          .toEqual({ kind: 'fix', evidenceId: gates[0]?.id, providerSessionId: null });
    }

    // A next action that carries builder input is kept.
    const inboxId = mintId('InboxItem');
    const evidenceId = mintId('Evidence');
    const inputRows: { name: string; before: NextAction; expected: NextAction }[] = [
      {
        name: 'keeps an answer, resuming the latest provider session',
        before: { kind: 'answer', inboxId, providerSessionId: null },
        expected: { kind: 'answer', inboxId, providerSessionId: 'provider-1' },
      },
      {
        name: 'keeps a fix with its gate evidence',
        before: { kind: 'fix', evidenceId, providerSessionId: null },
        expected: { kind: 'fix', evidenceId, providerSessionId: null },
      },
    ];
    for (const row of inputRows) {
      fresh();
      const ws = inState(['STARTING', 'RUNNING']);
      state.write((ctx) => {
        patchWorkstream(ctx, ws.workstream.id, null, { nextAction: row.before });
      });
      const report = await recover();
      expect.soft(report.requeued, row.name).toEqual([ws.workstream.id]);
      expect.soft(getWorkstream(state.db, ws.workstream.id), row.name).toMatchObject({
        state: 'QUEUED',
        recoveryAttempts: 1,
        nextAction: row.expected,
      });
    }
  });

  it('holds a workstream waiting on an open card on it, routed to someone else or not, and re-queues one whose card is gone', async () => {
    const ws = inState(['STARTING', 'RUNNING', 'WAITING_HUMAN']);
    const { item } = ask(ws, 'Q?', new AbortController().signal);
    const report = await recover();
    expect(report.parked).toEqual([ws.workstream.id]);
    expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
      state: 'HELD',
      currentSessionId: null,
      nextAction: { kind: 'held', cause: 'one_way_door', inboxId: item.id },
    });
    expect(listSessions(state.db, ws.workstream.id)[0]?.exitReason).toBe('daemon_restart');

    // Routed to someone else, it stays parked on its card with its action.
    for (const name of [
      'whose session was still live at the restart',
      'whose session had already parked',
    ]) {
      fresh();
      const routed = inState(['STARTING', 'RUNNING', 'WAITING_HUMAN']);
      const mark = state.write((ctx) => insertPerson(ctx, { handle: 'mark', name: 'Mark' }));
      state.write((ctx) =>
        setRoutingRules(ctx, routed.project.id, {
          rules: [{ category: 'other', area: 'api', personId: mark.id }],
        }),
      );
      const { item: card } = ask(routed, 'Q?', new AbortController().signal);
      expect.soft(card.assignees, name).toEqual(['mark']);
      if (name.includes('already parked'))
        state.write((ctx) => {
          patchWorkstream(ctx, routed.workstream.id, null, {
            currentSessionId: null,
            nextAction: { kind: 'answer', inboxId: card.id, providerSessionId: 'provider-1' },
          });
        });
      const routedReport = await recover();
      expect.soft(routedReport.parked, name).toEqual([routed.workstream.id]);
      expect.soft(getWorkstream(state.db, routed.workstream.id), name).toMatchObject({
        state: 'HELD',
        currentSessionId: null,
        nextAction: { kind: 'held', cause: 'one_way_door', inboxId: card.id },
      });
      expect
        .soft(
          listInbox(state.db, { states: ['OPEN'] }).map((c) => [c.id, c.assignees]),
          name,
        )
        .toEqual([[card.id, ['mark']]]);
    }

    fresh();
    const gone = inState(['STARTING', 'RUNNING', 'WAITING_HUMAN']);
    const goneReport = await recover();
    expect(goneReport.requeued).toEqual([gone.workstream.id]);
    expect(goneReport.parked).toEqual([]);
    expect(getWorkstream(state.db, gone.workstream.id)).toMatchObject({
      state: 'QUEUED',
      currentSessionId: null,
      nextAction: { kind: 'resume', providerSessionId: 'provider-1' },
    });
  });

  it('starts a review step that was running when the daemon died fresh, never from the implementer’s handoff, and marks it failed once the flow used its recovery attempts', async () => {
    const id = onReviewStep();
    await recover();
    expect(getWorkstreamRow(state.db, id)).toMatchObject({
      state: 'QUEUED',
      stepIndex: 1,
      nextAction: { kind: 'start' },
    });

    fresh();
    const usedUp = onReviewStep();
    state.write((ctx) => {
      patchWorkstream(ctx, usedUp, null, { recoveryAttempts: 3 });
    });
    await recover();
    const row = getWorkstreamRow(state.db, usedUp);
    expect(row.state).toBe('FAILED');
    expect(row.steps.map((s) => s.status)).toEqual(['done', 'failed']);
  });

  it('redelivers answers that were mid-delivery', async () => {
    const ws = inState(['STARTING', 'RUNNING', 'WAITING_HUMAN']);
    // The asking session died with the old daemon, so no waiter is live; abort models that.
    const asked = new AbortController();
    const { item } = ask(ws, 'Q2?', asked.signal);
    asked.abort();
    state.write((ctx) =>
      updateInboxItem(ctx, item.id, {
        state: 'DELIVERING',
        answer: { choice: 'A', answerer: Answerer.Builder },
      }),
    );
    const report = await recover();
    expect(report.redelivered).toEqual([item.id]);
    await waitFor(() => parked.length > 0);
  });

  describe('each pre-crash state', () => {
    const cases: {
      name: string;
      path: readonly WorkstreamState[];
      state: WorkstreamState;
      report: 'requeued' | 'none';
      nextAction?: string;
      attempts: number;
    }[] = [
      {
        // A run whose session never reported started lost nothing to the restart.
        name: 'STARTING',
        path: ['STARTING'],
        state: 'QUEUED',
        report: 'requeued',
        nextAction: 'resume',
        attempts: 0,
      },
      {
        name: 'RUNNING',
        path: ['STARTING', 'RUNNING'],
        state: 'QUEUED',
        report: 'requeued',
        nextAction: 'resume',
        attempts: 1,
      },
      {
        name: 'VERIFYING',
        path: ['STARTING', 'RUNNING', 'VERIFYING'],
        state: 'QUEUED',
        report: 'requeued',
        nextAction: 'verify',
        attempts: 1,
      },
      { name: 'QUEUED', path: [], state: 'QUEUED', report: 'none', attempts: 0 },
      {
        name: 'PAUSED_LIMIT',
        path: ['STARTING', 'RUNNING', 'PAUSED_LIMIT'],
        state: 'PAUSED_LIMIT',
        report: 'none',
        attempts: 0,
      },
      {
        name: 'DONE',
        path: ['STARTING', 'RUNNING', 'VERIFYING', 'DONE'],
        state: 'DONE',
        report: 'none',
        attempts: 0,
      },
    ];

    /** Recovers a workstream left in each of `rows`, each in a store of its own. */
    async function recoverEach(rows: typeof cases): Promise<void> {
      for (const c of rows) {
        fresh();
        const ws = inState(c.path);
        const report = await recover();
        expect
          .soft(report.requeued, c.name)
          .toEqual(c.report === 'requeued' ? [ws.workstream.id] : []);
        expect.soft(report.failed, c.name).toEqual([]);
        expect.soft(report.parked, c.name).toEqual([]);
        const after = getWorkstream(state.db, ws.workstream.id);
        expect.soft(after.state, c.name).toBe(c.state);
        expect.soft(after.recoveryAttempts, c.name).toBe(c.attempts);
        if (c.nextAction) expect.soft(after.nextAction.kind, c.name).toBe(c.nextAction);
        const terminal = c.state === 'DONE';
        // Terminal workstreams are not recovery's business: their rows stay as they were.
        expect
          .soft(getWorkstreamRow(state.db, ws.workstream.id).leaseOwner, c.name)
          .toBe(terminal ? 'dead-daemon' : null);
        expect.soft(after.currentSessionId === null, c.name).toBe(!terminal);
        expect
          .soft(listSessions(state.db, ws.workstream.id)[0]?.exitReason ?? null, c.name)
          .toBe(terminal ? null : 'daemon_restart');
      }
    }

    it('re-queues live work, ending its session and clearing its lease', async () => {
      await recoverEach(cases.filter((c) => c.report === 'requeued'));
    });

    it('leaves queued, paused and terminal work in its state, counting no attempt', async () => {
      await recoverEach(cases.filter((c) => c.report === 'none'));
    });
  });
});

describe('recoverOnStartup for a project without a gate command', () => {
  const checkCards = () => listInbox(state.db, {}).filter((i) => i.kind === 'check');

  /** A workstream of a gate-less project held on its branch on a check card in `cardState`. */
  function waitingForCheck(
    cardState: 'OPEN' | 'ANSWERED' | 'CANCELLED' | null,
    nextAction: NextAction = { kind: 'start' },
    existing?: ProjectDto,
  ) {
    const project = existing ?? seedProject(base, { repoPath: repo.path, gateCommand: null });
    const seeded = seedWorkstream(base, { project, title: mintId('Task') });
    const id = seeded.workstream.id;
    const card = state.write((ctx) => {
      for (const to of ['STARTING', 'RUNNING', 'VERIFYING', 'HELD'] as const)
        transitionWorkstream(ctx, id, { to, fence: null });
      const item =
        cardState === null
          ? null
          : raiseBuilderCheck(ctx, {
              workstreamId: id,
              projectId: project.id,
              evalLines: [],
              baseHead: 'a'.repeat(40),
              head: 'b'.repeat(40),
              commits: ['b'.repeat(40)],
            });
      if (item && cardState !== null && cardState !== 'OPEN')
        updateInboxItem(ctx, item.id, {
          state: cardState,
          ...(cardState === 'ANSWERED'
            ? { answer: { choice: 'approve', answerer: Answerer.Builder } }
            : {}),
        });
      patchWorkstream(ctx, id, null, {
        nextAction: item ? { kind: 'builder_review', inboxId: item.id } : nextAction,
      });
      return item;
    });
    return { ...seeded, card };
  }

  it('keeps a held workstream on an open check card and keeps it across restarts, reading no git', async () => {
    const ws = waitingForCheck('OPEN');
    const { git, reads } = watchingGit();
    for (let i = 0; i < 2; i += 1) {
      const report = await recover({ git });
      expect(report.parked).toEqual([ws.workstream.id]);
      expect(report.requeued).toEqual([]);
      expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
        state: 'HELD',
        currentSessionId: null,
        nextAction: { kind: 'builder_review', inboxId: ws.card?.id },
      });
      expect(checkCards().map((c) => c.id)).toEqual([ws.card?.id]);
    }
    expect(reads).toEqual([]);
    expect(parked).toEqual([]);
  });

  it('closes an answered check card without handing it to a session, then raises it again', async () => {
    const ws = waitingForCheck('ANSWERED');
    const first = await recover();
    expect(first.parked).toEqual([ws.workstream.id]);
    expect(first.redelivered).toEqual([ws.card?.id]);
    expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
      state: 'HELD',
      nextAction: { kind: 'builder_review', inboxId: ws.card?.id },
    });
    expect(checkCards().map((c) => c.state)).toEqual(['RESOLVED']);
    // The card is closed and the work still waits, so the next restart asks again, once.
    await recover();
    const live = checkCards().filter((c) => c.state === 'OPEN');
    expect(live).toHaveLength(1);
    expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
      state: 'HELD',
      nextAction: { kind: 'builder_review', inboxId: live[0]?.id },
    });
    expect(parked).toEqual([]);
  });

  it('raises the card again, once, reading git for it, when the waiting workstream lost its check card', async () => {
    const ws = waitingForCheck('CANCELLED');
    const { git, reads } = watchingGit();
    for (let i = 0; i < 2; i += 1) {
      const report = await recover({ git });
      expect(report.parked).toEqual([ws.workstream.id]);
      expect(getWorkstream(state.db, ws.workstream.id).state).toBe('HELD');
      if (i === 0) expect(reads).toEqual(['head', 'commitsSince']);
    }
    const live = checkCards().filter((c) => c.state === 'OPEN');
    expect(live).toHaveLength(1);
    expect(getWorkstream(state.db, ws.workstream.id).nextAction).toEqual({
      kind: 'builder_review',
      inboxId: live[0]?.id,
    });
    expect(getWorkstream(state.db, ws.workstream.id).state).not.toBe('DONE');
  });

  // Value: protects=a run held on a red base stays held across a restart with its one card;
  // fails_when=recovery requeues it, counts a recovery attempt, or leaves it on a closed card;
  // why_new=recovery is core and this is the new base_red action; no_claim=the resume timer is not run.
  it('leaves a run held on a red base waiting, charges it no recovery attempt, and raises its card again', async () => {
    const project = seedProject(base, { repoPath: repo.path, gateCommand: null });
    const held = [seedWorkstream(base, { project }), seedWorkstream(base, { project })];
    state.write((ctx) => {
      for (const ws of held) {
        for (const to of ['STARTING', 'RUNNING', 'VERIFYING', 'WAITING_HUMAN'] as const)
          transitionWorkstream(ctx, ws.workstream.id, { to, fence: null });
        patchWorkstream(ctx, ws.workstream.id, null, {
          nextAction: {
            kind: 'base_red',
            inboxId: mintId('InboxItem'),
            heldAt: 'a'.repeat(40),
            branch: 'main',
            keys: ['test:a'],
          },
        });
      }
    });
    for (let i = 0; i < 2; i += 1) {
      const report = await recover();
      expect(report.parked.sort()).toEqual(held.map((ws) => ws.workstream.id).sort());
      expect(report.requeued).toEqual([]);
    }
    const live = findOpenByFoldKey(state.db, project.id, baseRedKey(project.id, 'main'));
    expect(live && briefOf(live)?.happened).toMatch(/^2 tasks wait/);
    for (const ws of held)
      expect(getWorkstreamRow(state.db, ws.workstream.id)).toMatchObject({
        state: 'WAITING_HUMAN',
        recoveryAttempts: 0,
        nextAction: { kind: 'base_red', inboxId: live?.id },
      });
  });
});

describe('recoverOnStartup for a workstream waiting for the builder to approve its plan', () => {
  const planCards = () => listInbox(state.db, {}).filter((i) => i.kind === 'plan');

  /** A held workstream whose plan is done, parked on a plan card in `cardState`. */
  function waitingForPlan(cardState: 'OPEN' | 'CANCELLED') {
    const seeded = seedWorkstream(base, { repoPath: repo.path });
    const id = seeded.workstream.id;
    const card = state.write((ctx) => {
      for (const to of ['STARTING', 'RUNNING', 'HELD'] as const)
        transitionWorkstream(ctx, id, { to, fence: null });
      const item = raisePlanApproval(ctx, {
        workstreamId: id,
        projectId: seeded.project.id,
        plan: 'PLAN: edit src/api/a.txt.',
      });
      if (cardState !== 'OPEN') updateInboxItem(ctx, item.id, { state: cardState });
      const planned: WorkstreamStep = {
        ...flowStep('plan', 0),
        status: 'done',
        result: {
          summary: 'PLAN: edit src/api/a.txt.',
          verdict: null,
          sessionId: mintId('Session'),
          at: new Date().toISOString(),
        },
      };
      patchWorkstream(ctx, id, null, {
        steps: [planned, { ...flowStep('implement', 0), status: 'pending' }],
        stepIndex: 0,
        nextAction: { kind: 'plan_approval', inboxId: item.id },
      });
      return item;
    });
    return { ...seeded, card };
  }

  it('keeps the plan card and the parked task across restarts, and raises the card again, once, with the plan, when it was lost', async () => {
    const ws = waitingForPlan('OPEN');
    for (let i = 0; i < 2; i += 1) {
      const report = await recover();
      expect(report.parked).toEqual([ws.workstream.id]);
      expect(report.requeued).toEqual([]);
      expect(getWorkstream(state.db, ws.workstream.id)).toMatchObject({
        state: 'HELD',
        currentSessionId: null,
        nextAction: { kind: 'plan_approval', inboxId: ws.card.id },
      });
      expect(planCards().map((c) => c.id)).toEqual([ws.card.id]);
    }
    expect(parked).toEqual([]);

    fresh();
    const lost = waitingForPlan('CANCELLED');
    for (let i = 0; i < 2; i += 1) {
      const report = await recover();
      expect(report.parked).toEqual([lost.workstream.id]);
      expect(getWorkstream(state.db, lost.workstream.id).state).toBe('HELD');
    }
    const live = planCards().filter((c) => c.state === 'OPEN');
    expect(live).toHaveLength(1);
    expect(live[0]?.body).toContain('PLAN: edit src/api/a.txt.');
    expect(livePlanCard(state.db, lost.workstream.id)?.id).toBe(live[0]?.id);
    expect(getWorkstream(state.db, lost.workstream.id).nextAction).toEqual({
      kind: 'plan_approval',
      inboxId: live[0]?.id,
    });
  });
});

// Value: protects=a cancelled lane stays cancelled through a restart and gives up its claims;
// fails_when=recovery requeues a run whose task is Cancelled; why_new=escaped bug: a cancelled
// copy-setup lane came back after a restart and kept its claims; no_claim=lane-branch take-out.
describe('a lane whose task is cancelled', () => {
  it('ends CANCELLED at start-up with its claims and cards released; a lane-branch run keeps its claims', async () => {
    const plain = inState(['STARTING', 'RUNNING', 'VERIFYING']);
    const lane = inState(['STARTING', 'RUNNING', 'VERIFYING'], { project: plain.project });
    const card = state.write((ctx) => {
      patchWorkstream(ctx, lane.workstream.id, null, { branch: 'main', laneBranch: 'lane/x' });
      for (const [ws, name] of [
        [plain, 'api'],
        [lane, 'web'],
      ] as const)
        acquireClaims(ctx, {
          projectId: ws.project.id,
          workstreamId: ws.workstream.id,
          requests: [{ kind: 'area', name }],
          leaseExpiresAt: ctx.now,
        });
      setTaskStatus(ctx, plain.task.id, TaskStatus.Cancelled);
      setTaskStatus(ctx, lane.task.id, TaskStatus.Cancelled);
      return raiseBuilderCheck(ctx, {
        workstreamId: plain.workstream.id,
        projectId: plain.project.id,
        evalLines: [],
        baseHead: 'a'.repeat(40),
        head: 'b'.repeat(40),
        commits: ['b'.repeat(40)],
      });
    });

    await recover();

    expect(getWorkstream(state.db, plain.workstream.id).state).toBe('CANCELLED');
    expect(activeClaims(state.db, plain.workstream.id)).toHaveLength(0);
    expect(listInbox(state.db).find((i) => i.id === card.id)?.state).toBe('CANCELLED');
    expect(getWorkstream(state.db, lane.workstream.id).state).toBe('CANCELLED');
    expect(activeClaims(state.db, lane.workstream.id)).toHaveLength(1);
  });
});
