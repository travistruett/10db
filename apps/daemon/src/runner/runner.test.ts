import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EventType,
  McpToolOutputs,
  mintId,
  PARK_TASK_CHOICE,
  PARKED_NOTICE_KEY,
  MCP_APPROVAL_DETAIL,
  Answerer,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  acquireLease,
  activeClaims,
  deleteAppSetting,
  getTask,
  getTaskKeptWork,
  getWorkstreamRow,
  insertWorkstream,
  insertInboxItem,
  insertPrinciple,
  insertSource,
  laneTimesOf,
  listEventsAfter,
  listBoardColumns,
  listEvidence,
  listTasks,
  setTaskStatus,
  listInbox,
  listSessions,
  patchAccount,
  patchProject,
  patchTask,
  patchWorkstream,
  schema,
  seedAccount,
  updateInboxItem,
} from '@10db/db';
import { describe, expect, it, vi } from 'vitest';
import { fileFlakyTests } from '../delivery';
import {
  BACKGROUND_DONE_NUDGE,
  BACKGROUND_DONE_NUDGE_READ_ONLY,
  HANDOFF_FIRM_NUDGE,
} from '../briefing';
import { KEEP_NOT_OFFERED } from '../mcp';
import { DEFAULT_RUNNER_LIMITS } from '../runner';
import { silentLogger, type Logger } from '../log';
import { ManualClock } from '../clock';
import {
  createGateRunner,
  createGateSlots,
  limitGates,
  type GateRequest,
  type GateResult,
  type GateSlots,
  type Hold,
  HoldKind,
  type HoldReason,
} from '../verify';
import { listNetworkHosts } from '../permissions';
import type { FakeScriptBook, SessionHandle } from '../sessions';
import { handoffArgs, isolatedGitEnv, waitFor } from '../../test/fixtures';
import { createTestEngine, waitOnQuestion, type TestEngine } from '../../test/engine';
import { failedRepoCheck } from '../../test/fixtures';
import { captureLogs } from '../../test/log-capture';
import {
  launcherOver,
  write,
  commit,
  turn,
  curl,
  shell,
  runnerScenario,
} from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, skipsOf, everWaited, transitions } = runnerScenario(() => engine);

/** Holds a session where a question would, until the test says the answer came. */
const askShip = { do: 'await_signal' as const, name: 'answered' };

const HELD_SINCE = new Date('2026-11-14T00:49:40.000Z');

/** The holds a lane says it waits at, as the daemon's queue waits record them. */
function heldWaits() {
  const held: Record<string, HoldReason | undefined> = {};
  const ended: string[] = [];
  return {
    held,
    ended,
    waits: {
      held: (id: string, hold: HoldReason) => {
        held[id] = hold;
      },
      endHeld: (id: string) => {
        ended.push(id);
        held[id] = undefined;
      },
    },
  };
}

/**
 * A hold the test opens and closes, as the load guard and an update's drain do: it holds from the
 * start unless told otherwise. `asked` lists every wait on it, and `parked` those still waiting.
 */
function fakeHold(holdingAtFirst = true) {
  let holding = holdingAtFirst;
  const waiting = new Set<() => void>();
  const asked: (AbortSignal | undefined)[] = [];
  return {
    asked,
    parked: () => waiting.size,
    begin: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const open of [...waiting]) open();
    },
    hold: {
      holding: () => holding,
      reason: () => (holding ? { kind: HoldKind.Overload, since: HELD_SINCE } : null),
      untilClear: (signal?: AbortSignal) => {
        asked.push(signal);
        if (!holding) return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
          const open = (): void => {
            waiting.delete(open);
            resolve(true);
          };
          waiting.add(open);
          signal?.addEventListener('abort', () => {
            waiting.delete(open);
            resolve(false);
          });
        });
      },
    },
  };
}

/** Gates that began: a gate held back, or stopped before its command, records none. */
const gatesStarted = () =>
  listEventsAfter(engine.store.db, 0, 10_000).filter((e) => e.type === 'gate.started').length;

let current: WorkstreamId;
const ws0 = () => current;
const openCard = () => listInbox(engine.store.db, { states: ['OPEN'] })[0];
/** The `workstream.changed` events that marked a run as handing off, in order (`handingOff` is true on them). */
const handoffAsks = (id?: WorkstreamId) =>
  listEventsAfter(engine.store.db, 0, 1000).filter(
    (e) =>
      e.type === 'workstream.changed' &&
      e.data['handingOff'] === true &&
      (id === undefined || e.entityId === id),
  );

describe('runner', () => {
  // Value: protects=a run's idle clock restarts when its gate runs, so the stall sweep does not judge a run idle from its session's end; fails_when=verify leaves lastActivityAt at the session's last activity; why_new=escaped bug: Stuck cards and restarts raised for runs that were moving; no_claim=the sweep's thresholds or the slot wait.
  it('moves the idle clock to the end of the gate, not the end of the session', async () => {
    let engineRef: TestEngine | null = null;
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt'), commit('op-alpha-001', ['src/api/a.txt']), turn]] },
      {},
      {
        ...launcherOver({}),
        afterSession: () => {
          engineRef?.clock.advance(30 * 60_000);
          return Promise.resolve();
        },
      },
    );
    engineRef = engine;
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(ws(workstream.id).lastActivityAt).toBe(engine.clock.now().toISOString());
  });

  it('runs a one-commit task with no stored steps to DONE with gate evidence from the session environment, logs and records the gate, and blocks an out-of-claim write', async () => {
    const gateCommand = 'test -z "$TENDB_PROBE" && test "$GATE_MARK" = yes';
    const logs = captureLogs();
    const afterSession: string[] = [];
    process.env['TENDB_PROBE'] = 'leaked';
    try {
      engine = await createTestEngine(
        {
          Alpha: [
            [
              write('src/ui/nope.txt'),
              write('src/api/a.txt'),
              commit('op-alpha-001', ['src/api/a.txt']),
              turn,
            ],
          ],
        },
        { gateCommand },
        {
          ...launcherOver({ GATE_MARK: 'yes' }),
          logger: logs.logger,
          afterSession: (id) => {
            afterSession.push(id);
            return Promise.reject(new Error('watcher broke'));
          },
        },
      );
      const { task, workstream } = engine.addTask('Alpha');
      expect(ws(workstream.id).steps).toEqual([]);
      engine.launch(workstream.id);
      await engine.runner.idle();

      // The gate saw the session's environment, never the daemon process's, and the after-session
      // check ran once for the session and was survived although it threw.
      expect(afterSession).toEqual([workstream.id]);
      expect(ws(workstream.id).state).toBe('DONE');
      expect(getTask(engine.store.db, task.id).status).toBe('done');
      const [gate] = listEvidence(engine.store.db, workstream.id);
      expect(gate).toMatchObject({ kind: 'gate', exitCode: 0 });
      expect(gate?.commitShas).toHaveLength(1);
      expect(activeClaims(engine.store.db, workstream.id)).toEqual([]);
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
      expect(
        engine.adapter.observations.find((o) => o.kind === 'denied_by_guard')?.detail['reason'],
      ).toContain('request_claim');

      // Each gate run logs its start and end, with its exit code, duration and log path.
      const gateLines = logs.lines().filter((line) => String(line['msg']).startsWith('gate '));
      expect(gateLines.map((line) => line['msg'])).toEqual(['gate started', 'gate finished']);
      const [started, finished] = gateLines;
      expect(started).toMatchObject({
        workstreamId: workstream.id,
        command: gateCommand,
        logPath: gate?.logPath,
      });
      expect(finished).toMatchObject({
        workstreamId: workstream.id,
        exitCode: 0,
        logPath: gate?.logPath,
        timedOut: false,
        aborted: false,
      });
      expect(typeof finished?.['durationMs']).toBe('number');

      // The gate's events and the lane time stored when the task finished.
      const gateEvents = listEventsAfter(engine.store.db, 0, 1000).filter(
        (e) => e.entityId === workstream.id && e.type.startsWith('gate.'),
      );
      expect(gateEvents.map((e) => [e.type, e.data['exitCode'] ?? null])).toEqual([
        ['gate.started', null],
        ['gate.finished', 0],
      ]);
      // What the command's next deadline is read from.
      expect(gateEvents.at(-1)?.data).toMatchObject({ timedOut: false, timeoutMs: 20_000 });
      expect(laneTimesOf(engine.store.db, [task.id]).get(task.id)).toMatchObject({
        sessionsOnly: false,
      });
    } finally {
      delete process.env['TENDB_PROBE'];
    }
  });

  describe('a session that ends its turn while a command it started runs in the background', () => {
    const rehearsal = 'pnpm exec vitest run src/shape/rehearsal.test.ts';

    it('is not counted as a finished step: it is told when the command finishes and goes on to commit', async () => {
      engine = await createTestEngine({
        Alpha: [
          [
            write('src/api/a.txt'),
            { do: 'background', tasks: [rehearsal] },
            turn,
            // The command finishes: the session is woken by 10db, then commits what it meant to.
            { do: 'background', tasks: [] },
            { do: 'await_message', contains: BACKGROUND_DONE_NUDGE },
            commit('op-bg-001', ['src/api/a.txt']),
            turn,
          ],
        ],
      });
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id)).toMatchObject({ state: 'DONE' });
      expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual([
        'step_done',
      ]);
      expect(engine.adapter.sent.map((m) => m.text)).toContain(BACKGROUND_DONE_NUDGE);
      expect(BACKGROUND_DONE_NUDGE).toContain('mcp__10db__commit');
      expect(engine.adapter.sent.map((m) => m.text)).not.toContain(BACKGROUND_DONE_NUDGE_READ_ONLY);
    });

    it('ends an implement step that committed everything as done, without waiting on the command', async () => {
      engine = await createTestEngine({
        Alpha: [
          [
            write('src/api/a.txt'),
            commit('op-bg-004', ['src/api/a.txt']),
            { do: 'background', tasks: ['pnpm dev'] },
            turn,
            { do: 'hang' },
          ],
        ],
      });
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id)).toMatchObject({ state: 'DONE' });
      expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual([
        'step_done',
      ]);
      expect(engine.adapter.sent.map((m) => m.text)).not.toContain(BACKGROUND_DONE_NUDGE);
    });

    it('fails the step naming the command when it never finishes, instead of sending the step back for uncommitted changes', async () => {
      const logs = captureLogs();
      engine = await createTestEngine(
        {
          Alpha: [
            [
              write('src/api/a.txt'),
              { do: 'background', tasks: [rehearsal] },
              turn,
              { do: 'hang' },
            ],
          ],
        },
        {},
        { logger: logs.logger },
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      // The turn has ended and the runner is waiting on the command.
      await waitFor(() =>
        logs.lines().some((line) => line['msg'] === 'step held open for background commands'),
      );
      expect(ws(workstream.id).state).toBe('RUNNING');

      engine.clock.advance(DEFAULT_RUNNER_LIMITS.backgroundMs);
      await engine.runner.idle();

      const failed = ws(workstream.id);
      expect(failed).toMatchObject({ state: 'FAILED', failureKind: 'session_failed' });
      expect(failed.failureReason).toContain(rehearsal);
      expect(failed.failureReason).toContain('still running');
      expect(failed.failureReason).not.toContain('uncommitted');
      // No retry was spent on it.
      expect(listSessions(engine.store.db, workstream.id)).toHaveLength(1);
    });

    it('does not fail a session that is working again, even with the command still running', async () => {
      engine = await createTestEngine({
        Alpha: [
          [
            write('src/api/a.txt'),
            { do: 'background', tasks: [rehearsal] },
            turn,
            { do: 'await_message', contains: 'go on' },
            { do: 'activity', summary: 'back at work' },
            { do: 'await_message', contains: 'finish' },
            { do: 'background', tasks: [] },
            commit('op-bg-003', ['src/api/a.txt']),
            turn,
          ],
        ],
      });
      const start = vi.spyOn(engine.adapter, 'open');
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await waitFor(() => listSessions(engine.store.db, workstream.id)[0]?.inputTokens === 1000);
      const session = start.mock.results[0]?.value as { send(text: string): void } | undefined;
      if (!session) throw new Error('no session started');
      session.send('go on');
      await waitFor(() =>
        listEventsAfter(engine.store.db, 0, 1000).some(
          (e) => e.type === 'session.activity' && e.data['summary'] === 'back at work',
        ),
      );

      engine.clock.advance(DEFAULT_RUNNER_LIMITS.backgroundMs + 1);
      session.send('finish');
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
    });
  });

  it('hands off at the threshold, nudges firmly near the limit, and continues in a fresh session that is not told a skipped call was denied', async () => {
    engine = await createTestEngine(
      {
        Alpha: [
          [
            // A skip is listed for the builder, not a denial: nobody answered it.
            shell('pnpm lint'),
            { do: 'context', percentage: 75 },
            { do: 'await_message', contains: 'write_handoff' },
            { do: 'context', percentage: 88 },
            { do: 'await_message', contains: 'almost full' },
            {
              do: 'mcp',
              tool: 'write_handoff',
              args: handoffArgs('op-handoff-1', 'Write the second file'),
            },
            turn,
          ],
          [write('src/api/b.txt'), commit('op-alpha-002', ['src/api/b.txt']), turn],
        ],
      },
      { allowedCommands: ['pnpm exec prettier'] },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    expect(listSessions(engine.store.db, workstream.id).map((s) => s.exitReason)).toEqual([
      'handoff',
      'step_done',
    ]);
    expect(engine.adapter.prompts[1]?.prompt).toContain('Next action: Write the second file');
    expect(engine.adapter.prompts[1]?.prompt).not.toContain('The builder denied');
    expect(skipsOf(workstream.id)).toMatchObject([
      { summary: 'pnpm lint', kind: 'default_mode_card' },
    ]);
    expect(handoffAsks()).not.toHaveLength(0);
  });

  it('checks a step with the pre-check in pull request delivery, never the gate or the changed-packages check, and sends a failed pre-check back as a fix with its output', async () => {
    const precheck = 'test -f src/api/fixed.txt || { echo PRECHECK-MISSING; exit 2; }';
    engine = await createTestEngine(
      {
        Alpha: [
          [turn],
          [write('src/api/fixed.txt'), commit('op-pre-fix-1', ['src/api/fixed.txt']), turn],
        ],
      },
      {
        delivery: 'pull_request',
        gateCommand: 'echo FULL-GATE-RAN; exit 3',
        changedCheckCommand: 'echo CHANGED-RAN; exit 4',
        precheckCommand: precheck,
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'fix' } });

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.adapter.prompts[1]?.prompt).toContain('PRECHECK-MISSING');
    const checks = listEvidence(engine.store.db, workstream.id);
    expect(checks.map((check) => [check.kind, check.command, check.exitCode])).toEqual([
      ['gate', precheck, 2],
      ['gate', precheck, 0],
    ]);
  });

  it('keeps checking a step with the gate in local delivery, whatever the pre-check', async () => {
    engine = await createTestEngine(
      { Alpha: [[write('src/api/a.txt'), commit('op-alpha-pre-2', ['src/api/a.txt']), turn]] },
      { delivery: 'local', gateCommand: 'true', precheckCommand: 'exit 9' },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    const [check] = listEvidence(engine.store.db, workstream.id);
    expect(check).toMatchObject({ kind: 'gate', command: 'true', exitCode: 0 });
  });

  const verdict = (opId: string, given: 'approve' | 'reject') => ({
    do: 'mcp' as const,
    tool: 'complete_step',
    args: {
      opId,
      summary: given === 'approve' ? 'Looks right.' : '1. The empty state has no test.',
      verdict: given,
      findings:
        given === 'approve'
          ? []
          : [{ blocking: true, text: 'The empty state has no test.', fromFix: true }],
    },
  });

  it('runs the full gate of a Commit Directly task once, after the review that passes, never before a review that sends the work back', async () => {
    const gate = 'echo FULL-GATE-RAN';
    engine = await createTestEngine(
      {
        Alpha: [
          [write('src/api/a.txt'), commit('op-once-1', ['src/api/a.txt']), turn],
          [verdict('op-once-2', 'reject'), turn],
          [write('src/api/b.txt'), commit('op-once-3', ['src/api/b.txt']), turn],
          [verdict('op-once-4', 'approve'), turn],
        ],
      },
      { delivery: 'local', gateCommand: gate, changedCheckCommand: 'true' },
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
    // The rejection's rework runs in the review's launch, and its check queues the review again.
    for (let round = 0; round < 2; round += 1) {
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
    }
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    const checks = listEvidence(engine.store.db, workstream.id).filter((e) => e.kind === 'gate');
    expect(checks.map((check) => [check.command, check.exitCode])).toEqual([
      ['true', 0],
      ['true', 0],
      [gate, 0],
    ]);
  });

  it('sends a Commit Directly task whose full gate fails after its review back to implement with the output, and it is Done only once the full gate passes', async () => {
    const gate = 'test -f src/api/fixed.txt || { echo FULL-GATE-MISSING; exit 2; }';
    engine = await createTestEngine(
      {
        Alpha: [
          [write('src/api/a.txt'), commit('op-full-1', ['src/api/a.txt']), turn],
          [verdict('op-full-2', 'approve'), turn],
          [write('src/api/fixed.txt'), commit('op-full-3', ['src/api/fixed.txt']), turn],
          [verdict('op-full-4', 'approve'), turn],
        ],
      },
      { delivery: 'local', gateCommand: gate, changedCheckCommand: 'true' },
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      stepIndex: 0,
      nextAction: { kind: 'fix' },
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts[2]?.prompt).toContain('FULL-GATE-MISSING');
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', stepIndex: 1 });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    const checks = listEvidence(engine.store.db, workstream.id).filter((e) => e.kind === 'gate');
    expect(checks.map((check) => [check.command, check.exitCode])).toEqual([
      ['true', 0],
      [gate, 2],
      ['true', 0],
      [gate, 0],
    ]);
  });

  it('gives a later failure its own tries once a check has passed', async () => {
    // The build breaks the check, its fix passes, and the rework after a rejection breaks it again.
    const gate = 'if grep -q BROKEN src/api/a.txt; then echo BROKEN; exit 2; fi';
    const writes = (opId: string, text: string) => [
      write('src/api/a.txt', text),
      commit(opId, ['src/api/a.txt']),
      turn,
    ];
    engine = await createTestEngine(
      {
        Alpha: [
          writes('op-tries-1', 'BROKEN one'),
          writes('op-tries-2', 'mended'),
          [verdict('op-tries-3', 'reject'), turn],
          writes('op-tries-4', 'BROKEN two'),
        ],
      },
      { gateCommand: gate },
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ attempt: 1, nextAction: { kind: 'fix' } });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ attempt: 0, stepIndex: 1 });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ attempt: 1, stepIndex: 0 });
  });

  it("checks a step with the project's changed-packages command, not its gate command, and sends a failed check back as a fix with its output", async () => {
    const changed = 'test -f src/api/fixed.txt || { echo MISSING-CHANGED-FILE; exit 2; }';
    engine = await createTestEngine(
      {
        Alpha: [
          [turn],
          [write('src/api/fixed.txt'), commit('op-chg-fix-1', ['src/api/fixed.txt']), turn],
        ],
      },
      {
        delivery: 'pull_request',
        gateCommand: 'echo FULL-GATE-RAN; exit 3',
        changedCheckCommand: changed,
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'fix' } });

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.adapter.prompts[1]?.prompt).toContain('MISSING-CHANGED-FILE');
    const checks = listEvidence(engine.store.db, workstream.id);
    expect(checks.map((check) => [check.kind, check.command, check.exitCode])).toEqual([
      ['gate', changed, 2],
      ['gate', changed, 0],
    ]);
  });

  describe('a check that fails only in tests', () => {
    const testLog = [
      ' FAIL  daemon  src/a.test.ts > suite > slow one',
      'Error: Test timed out in 30000ms.',
    ].join('\n');
    const gateResult = (exitCode: number, tail: string): GateResult => ({
      exitCode,
      durationMs: 1,
      tail,
      logPath: '/dev/null',
      timedOut: false,
      aborted: false,
      blockedHosts: [],
    });

    /**
     * An engine whose check fails with what the repository's real check leaves when its tests print
     * `log`, and whose rerun answers as `rerunExit` says.
     */
    async function flakyEngine(
      rerunExit: number,
      log = testLog,
    ): Promise<{ commands: string[]; started: TaskId[]; rerun: { exit: number } }> {
      const rerun = { exit: rerunExit };
      const check = failedRepoCheck(log);
      const commands: string[] = [];
      const started: TaskId[] = [];
      engine = await createTestEngine(
        {
          Alpha: [[turn]],
          Beta: [[turn]],
          Gamma: [[turn]],
          Delta: [[turn]],
          Echo: [
            [
              write('src/api/src/a.test.ts', 'changed'),
              commit('op-echo-001', ['src/api/src/a.test.ts']),
              turn,
            ],
          ],
          'Fix flaky test file src/a.test.ts': [[turn], [turn]],
        },
        { gateCommand: 'make check-changed' },
        {
          gate: {
            run: (request: GateRequest) => {
              commands.push(request.command);
              if (request.command === 'make check-changed')
                return Promise.resolve(gateResult(check.exitCode, check.tail));
              return Promise.resolve(gateResult(rerun.exit, rerun.exit === 0 ? 'ok' : 'still red'));
            },
          },
          startFlakyFix: (id) => {
            started.push(id);
          },
        },
      );
      cpSync(join(check.checkout, '.gate'), join(engine.repoPath, '.gate'), { recursive: true });
      return { commands, started, rerun };
    }

    it('goes on when the failing test files pass on one rerun: no fix session, no attempt used, the flake on the evidence, one Icebox task that a second task’s flake of the same file takes out and starts', async () => {
      const { commands, started } = await flakyEngine(0);
      const { workstream, task } = engine.addTask('Alpha');
      const beta = engine.addTask('Beta', ['ui']);
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);
      expect(ws(workstream.id)).toMatchObject({ state: 'DONE', attempt: 0 });
      const evidence = listEvidence(engine.store.db, workstream.id);
      expect(evidence).toHaveLength(1);
      expect(evidence[0]).toMatchObject({ exitCode: 0 });
      expect(evidence[0]?.summary).toContain('src/a.test.ts > suite > slow one');
      expect(evidence[0]?.summary).toContain('Test timed out in 30000ms');
      const filed = listTasks(engine.store.db, engine.project.id).filter(
        (t) => t.title === 'Fix flaky test file src/a.test.ts',
      );
      expect(filed).toHaveLength(1);
      expect(filed[0]?.description).toContain('suite > slow one');
      expect(filed[0]?.description).toContain(task.title);
      expect(filed[0]?.boardColumnId).not.toBeNull();
      expect(started).toEqual([]);
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);

      // A second task's flake of the same file goes to the open Icebox task, which leaves the Icebox.
      engine.launch(beta.workstream.id);
      await engine.runner.idle();
      expect(ws(beta.workstream.id)).toMatchObject({ state: 'DONE', attempt: 0 });
      const flaky = listTasks(engine.store.db, engine.project.id).filter((t) =>
        t.title.startsWith('Fix flaky'),
      );
      expect(flaky).toHaveLength(1);
      expect(flaky[0]?.description).toContain('Flaked again (2 times so far)');
      expect(flaky[0]?.description).toContain('Beta');
      expect(flaky[0]?.boardColumnId).toBeNull();
      expect(started).toEqual([flaky[0]?.id]);
    });

    it('sets a test file aside only on 10db’s own count of its flakes under the project’s policy, never for a lane-filed lookalike task or in its own fix run', async () => {
      const { commands, rerun } = await flakyEngine(0);
      const fixTitle = 'Fix flaky test file src/a.test.ts';
      engine.state.write((ctx) =>
        patchProject(ctx, engine.project.id, { flakeQuarantineAfter: 2 }),
      );
      const run = async (title: string) => {
        commands.length = 0;
        const added = engine.addTask(title);
        engine.launch(added.workstream.id);
        await engine.runner.idle();
        return added.workstream.id;
      };
      const evidenceOf = (id: WorkstreamId) => listEvidence(engine.store.db, id)[0];

      // A task a lane filed with the title and words of a flaky-file task is no record of flakes.
      const lookalike = engine.addTask(fixTitle);
      engine.state.write((ctx) => {
        patchTask(ctx, lookalike.task.id, {
          description:
            'Flaked once.\n\nFlaked again (2 times so far):\n\nFlaked again (3 times so far):',
        });
      });
      const first = await run('Alpha');
      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);
      expect(evidenceOf(first)?.detail).toMatchObject({ quarantined: [] });
      engine.state.write((ctx) => {
        setTaskStatus(ctx, lookalike.task.id, 'done');
      });

      // 10db files its own task beside the lookalike. One task's flakes count once, however many of its
      // checks flaked, so a second task's flake is needed before the file is set aside.
      const alphaTask = getWorkstreamRow(engine.store.db, first).taskId;
      engine.state.write((ctx) =>
        fileFlakyTests(ctx, alphaTask, [
          { file: 'src/a.test.ts', name: null, failure: 'again', timedOut: false },
        ]),
      );
      await run('Beta');
      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);

      // Two tasks' flakes set the file aside: the next run passes with no rerun.
      const delta = await run('Delta');
      expect(commands).toEqual(['make check-changed']);
      expect(ws(delta)).toMatchObject({ state: 'DONE', attempt: 0 });
      expect(evidenceOf(delta)).toMatchObject({
        exitCode: 0,
        detail: { quarantined: ['src/a.test.ts'] },
      });
      expect(evidenceOf(delta)?.summary).toContain('passed: only quarantined test files failed');

      // A run whose own commits changed the file sees its test red, quarantined or not.
      const echo = await run('Echo');
      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);
      expect(evidenceOf(echo)?.detail).toMatchObject({ quarantined: [] });

      // The file's own fix run sees its test red.
      const fix = listTasks(engine.store.db, engine.project.id).find(
        (t) => t.title === fixTitle && t.status === 'open',
      );
      if (!fix) throw new Error('no fix task');
      rerun.exit = 1;
      commands.length = 0;
      const own = engine.state.write((ctx) =>
        insertWorkstream(ctx, fix.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        }),
      );
      engine.launch(own.id);
      await engine.runner.idle();
      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);
      expect(ws(own.id)).toMatchObject({ state: 'QUEUED', attempt: 1 });
    });

    it('is a real failure when the rerun fails too: the attempt is counted, a fix is queued, and no task is filed', async () => {
      const { commands } = await flakyEngine(1);
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(commands).toEqual(['make check-changed', 'pnpm exec vitest run src/a.test.ts']);
      expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', attempt: 1 });
      expect(ws(workstream.id).nextAction.kind).toBe('fix');
      expect(
        listTasks(engine.store.db, engine.project.id).filter((t) =>
          t.title.startsWith('Fix flaky'),
        ),
      ).toEqual([]);
    });

    // Value: protects=a failed check's card names the check and says its cause is not known;
    // fails_when=an exit code, a named failing test or a timeout is read as the task's fault;
    // why_new=escaped bug: a card blamed the task for a check's timed-out test; no_claim=what broke it.
    it.each([
      { how: 'exits', exitCode: 2, timedOut: false },
      { how: 'times out', exitCode: 124, timedOut: true },
    ])(
      'names the failed check without blaming the task when the gate $how',
      async ({ exitCode, timedOut }) => {
        const check = failedRepoCheck(testLog);
        engine = await createTestEngine(
          { Alpha: [[turn]] },
          { gateCommand: 'make check-changed' },
          {
            gate: {
              run: () => Promise.resolve({ ...gateResult(exitCode, check.tail), timedOut }),
            },
          },
        );
        cpSync(join(check.checkout, '.gate'), join(engine.repoPath, '.gate'), { recursive: true });
        const { workstream } = engine.addTask('Alpha');
        engine.state.write((ctx) => {
          patchWorkstream(ctx, workstream.id, null, {
            attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts,
          });
        });
        engine.launch(workstream.id);
        await engine.runner.idle();

        expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
        expect(openCard()?.body).toContain(
          `The gate failed (exit ${String(exitCode)})\n\nCause: not known. The test check failed, which does not show this task caused it.`,
        );
        expect(openCard()?.detail?.['brief']).toMatchObject({
          happened: '1 test failed in the test check.',
        });
      },
    );
  });

  it('fails as gate_failed once the gate fails past the retry limit, and a retry clears the kind', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn], [turn]] },
      { gateCommand: 'echo STILL-FAILING; exit 2' },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.state.write((ctx) => {
      patchWorkstream(ctx, workstream.id, null, { attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts });
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
    // One gate ran: the card counts what was recorded, never the attempt number.
    expect(ws(workstream.id).failureReason).toBe('The gate failed (exit 2)');
    expect(openCard()?.body).toContain(
      'Cause: not known. The gate failed, which does not show this task caused it.',
    );
    expect(openCard()?.detail?.['brief']).toMatchObject({
      yours: `10db has no automatic fix attempt left for this task (limit ${String(DEFAULT_RUNNER_LIMITS.maxFixAttempts)}). The failing check has to pass before the work can go on.`,
    });
    engine.retry(workstream.id);
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      failureReason: null,
      failureKind: null,
    });
  });

  // Value: protects=a gate that only ran out of time is not blamed on the task;
  // fails_when=the card states a cause or a failing check from a timeout alone;
  // why_new=recovery (core); no_claim=what made the gate slow.
  it('says a gate that only timed out ran past its limit, and blames nothing for it', async () => {
    const timedOut: GateResult = {
      exitCode: 124,
      durationMs: 1,
      tail: '',
      logPath: '/dev/null',
      timedOut: true,
      aborted: false,
      blockedHosts: [],
    };
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      { gateCommand: 'make gate' },
      { gate: { run: () => Promise.resolve(timedOut) } },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.state.write((ctx) => {
      patchWorkstream(ctx, workstream.id, null, { attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts });
    });
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id).failureReason).toBe(
      'The gate ran past its time limit and was stopped',
    );
    expect(openCard()?.body).not.toContain('Cause:');
    expect(openCard()?.detail?.['brief']).toMatchObject({
      happened: 'The checks ran past their time limit and were stopped',
      yours:
        '10db has no automatic fix attempt left for this task (limit 3). The check ran past its time limit and has to finish in time before the work can go on. That alone does not show what was slow, or that the work caused it.',
    });
  });

  // Value: protects=a lint-only gate past the retry limit gets one more session before it asks the builder;
  // fails_when=a mechanical failure cards at once, or is given another session every time;
  // why_new=recovery (core); no_claim=that the extra session fixes it.
  it('gives a gate that fails only lint one more session past the limit, then cards it with what failed', async () => {
    // The gate fails only over the run's own file, so the base is not read as red.
    engine = await createTestEngine(
      {
        Alpha: [
          [write('src/api/a.txt'), commit('op-lintonly-0001', ['src/api/a.txt']), turn],
          [turn],
        ],
      },
      {
        gateCommand:
          "test ! -f src/api/a.txt || { mkdir -p .gate; echo 'error: a.txt is unused' > .gate/lint.log; echo 'FAILED lint: pnpm lint (log .gate/lint.log)'; exit 2; }",
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.state.write((ctx) => {
      patchWorkstream(ctx, workstream.id, null, { attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts });
    });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', nextAction: { kind: 'fix' } });
    expect(openCard()).toBeUndefined();

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
    expect(openCard()).toMatchObject({
      recommendation: 'Spend More Attempts',
      detail: {
        brief: { happened: 'The lint check failed.' },
        retryNote: {
          choice: 'Spend More Attempts',
          note: expect.stringContaining('Failing check: lint (`pnpm lint`)') as string,
        },
      },
    });
  });

  // Value: protects=a failed gate says a lane run's commits are on its branch only when it has some;
  // fails_when=a run that committed nothing is told of commits on a branch that does not exist;
  // why_new=an escaped bug in recovery and git (core); no_claim=which gate output points at git's state.
  it.each([false, true])(
    'names the lane branch of a gate that read git only when the run committed there (committed: %s)',
    async (committed) => {
      const steps = committed
        ? [write('src/api/a.txt'), commit('op-gatelane-0001', ['src/api/a.txt']), turn]
        : [turn];
      engine = await createTestEngine(
        { Alpha: [steps] },
        { gateCommand: 'echo untracked files; exit 2' },
      );
      const { workstream } = engine.addTask('Alpha');
      engine.state.write((ctx) => {
        patchWorkstream(ctx, workstream.id, null, {
          attempt: DEFAULT_RUNNER_LIMITS.maxFixAttempts,
        });
      });
      engine.launch(workstream.id);
      await engine.runner.idle();
      await engine.jobs.idle();

      const failed = ws(workstream.id);
      expect(failed).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
      const lane = `10db/lane/${workstream.id.slice(-8)}`;
      expect(getWorkstreamRow(engine.store.db, workstream.id).laneBranch).toBe(lane);
      expect(failed.failureReason?.includes(`Its commits are on ${lane}`)).toBe(committed);
    },
  );

  it("names the file and recommends Allow on a blocked gate's card for a project added before readings", async () => {
    const blocked: GateResult = {
      exitCode: 101,
      durationMs: 1,
      tail: 'error: failed to download',
      logPath: '/dev/null',
      timedOut: false,
      aborted: false,
      blockedHosts: ['index.crates.io'],
    };
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      { gateCommand: 'cargo test' },
      { gate: { run: () => Promise.resolve(blocked) } },
    );
    // The default branch, as origin holds it, commits a Cargo.lock; no reading was ever kept.
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        stdio: 'pipe',
      });
    mkdirSync(join(engine.repoPath, 'apps/desktop/src-tauri'), { recursive: true });
    writeFileSync(
      join(engine.repoPath, 'apps/desktop/src-tauri/Cargo.lock'),
      'source = "registry+https://github.com/rust-lang/crates.io-index"\n',
    );
    repoGit('add', 'apps');
    repoGit('commit', '-q', '-m', 'lock');
    repoGit('update-ref', 'refs/remotes/origin/main', 'HEAD');
    engine.state.write((ctx) => {
      deleteAppSetting(ctx, `network-hosts-found:${engine.project.id}`);
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    const cards = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
      (c) => c.title === 'Let tasks reach index.crates.io?',
    );
    expect(cards).toHaveLength(1);
    expect(JSON.stringify(cards[0]?.detail?.['brief'])).toContain(
      "The project's apps/desktop/src-tauri/Cargo.lock needs index.crates.io",
    );
    expect(cards[0]?.recommendation).toBe('Allow for the project');
    expect(listNetworkHosts(engine.state.db, engine.project.id)).toEqual([]);
  });

  it("raises one card for a host the sandbox blocked from a failed gate, naming the host and the command, and keeps it open when the lane whose gate raised it is cancelled while another lane's gate needs the host", async () => {
    const blocked: GateResult = {
      exitCode: 101,
      durationMs: 1,
      tail: 'error: failed to download\n10db: The gate was blocked from reaching index.crates.io',
      logPath: '/dev/null',
      timedOut: false,
      aborted: false,
      blockedHosts: ['index.crates.io'],
    };
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      { gateCommand: 'cargo test' },
      { gate: { run: () => Promise.resolve(blocked) } },
    );
    const alpha = engine.addTask('Alpha');
    const beta = engine.addTask('Beta', ['ui']);
    engine.launch(alpha.workstream.id);
    await engine.runner.idle();
    const hostCards = () =>
      listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (c) => c.title === 'Let tasks reach index.crates.io?',
      );
    const cards = hostCards();
    expect(cards).toHaveLength(1);
    expect(JSON.stringify(cards[0]?.detail?.['brief'])).toContain('cargo test');
    expect(cards[0]?.options.map((o) => o.label)).toContain('Allow for the project');
    // The answer allows the host for the whole project, so the card is the project's, not the lane's.
    expect(cards[0]?.targets).toEqual([]);
    const [gate] = listEvidence(engine.store.db, alpha.workstream.id);
    expect(gate?.summary).toContain('The gate was blocked from reaching index.crates.io');
    engine.launch(beta.workstream.id);
    await engine.runner.idle();
    expect(hostCards()).toHaveLength(1);

    await engine.runner.cancel(alpha.workstream.id);

    expect(ws(alpha.workstream.id).state).toBe('CANCELLED');
    expect(ws(beta.workstream.id).state).toBe('QUEUED');
    expect(hostCards()).toHaveLength(1);
  });

  it('parks a long wait, frees the lane, and resumes with the answer in a new session', async () => {
    engine = await createTestEngine({
      Alpha: [
        [askShip, turn],
        [write('src/api/a.txt'), commit('op-park-0001', ['src/api/a.txt']), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id);
    expect(ws(workstream.id).state).toBe('WAITING_HUMAN');

    engine.clock.advance(10 * 60_000);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'WAITING_HUMAN',
      currentSessionId: null,
      nextAction: { kind: 'answer', inboxId: card.id },
    });

    engine.inbox.answer(card.id, { choice: 'Yes' });
    expect(ws(workstream.id).state).toBe('QUEUED');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    const [first, second] = listSessions(engine.store.db, workstream.id);
    expect(engine.adapter.prompts[1]).toMatchObject({ resume: first?.providerSessionId });
    expect(engine.adapter.prompts[1]?.prompt).toContain('Answer: Yes');
    expect(second?.exitReason).toBe('step_done');
    // Every session's prompt carries the pack, a resumed conversation's included.
    expect(
      listEventsAfter(engine.store.db, 0, 1000)
        .filter((e) => e.type === 'context.packed')
        .map((e) => e.data['reason']),
    ).toEqual(['start', 'resume']);
  });

  it('pins the branch at the first session, so a later session never commits where HEAD moved', async () => {
    engine = await createTestEngine({
      Alpha: [
        [askShip, turn],
        [write('src/api/a.txt'), commit('op-pin-0001', ['src/api/a.txt']), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id);
    engine.clock.advance(10 * 60_000);
    await engine.runner.idle();
    expect(getWorkstreamRow(engine.store.db, workstream.id).branch).toBe('main');
    // While the work waits, something points HEAD at another branch.
    execFileSync('git', ['-C', engine.repoPath, 'switch', '-q', '-c', 'elsewhere'], {
      env: isolatedGitEnv(),
    });
    const elsewhere = execFileSync('git', ['-C', engine.repoPath, 'rev-parse', 'elsewhere'], {
      env: isolatedGitEnv(),
    })
      .toString()
      .trim();
    engine.inbox.answer(card.id, { choice: 'Yes' });
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(getWorkstreamRow(engine.store.db, workstream.id).branch).toBe('main');
    expect(
      execFileSync('git', ['-C', engine.repoPath, 'rev-parse', 'elsewhere'], {
        env: isolatedGitEnv(),
      })
        .toString()
        .trim(),
    ).toBe(elsewhere);
    expect(
      engine.adapter.observations.some((o) =>
        JSON.stringify(o).includes("the lane's branch is main"),
      ),
    ).toBe(true);
  });

  describe('Park the task, answered on a lane question', () => {
    const askHuman = {
      do: 'mcp' as const,
      tool: 'ask_human',
      args: {
        opId: 'op-park-ask-01',
        category: 'engineering',
        topic: 'GitHub checks',
        question: 'Can you capture the live GitHub checks?',
        options: [
          { label: 'Defer', description: 'make no change and end this step' },
          { label: 'Retry', description: '' },
        ],
      },
    };
    // The implement step would go on to write and commit, and a review step follows it.
    const parkedBook = (ask: FakeScriptBook[string][number][number]): FakeScriptBook => ({
      Alpha: [
        [ask, write('src/api/a.txt'), commit('op-park-live-1', ['src/api/a.txt']), turn],
        [turn],
      ],
    });

    const expectParked = async (
      id: WorkstreamId,
      taskId: Parameters<typeof getTask>[1],
      card: { id: string },
    ) => {
      await waitFor(() => ws(id).state === 'CANCELLED');
      await engine.runner.idle();
      const run = ws(id);
      // Stopped where it was: the step never moved on to review and nothing was committed.
      expect(run).toMatchObject({ state: 'CANCELLED', stepIndex: 0, currentSessionId: null });
      expect(transitions(id).filter((t) => t.endsWith('->QUEUED'))).toEqual([]);
      expect(transitions(id).filter((t) => t.endsWith('->VERIFYING'))).toEqual([]);
      expect(engine.adapter.prompts).toHaveLength(1);
      expect(listSessions(engine.store.db, id)).toHaveLength(1);
      expect(engine.runner.isRunning(id)).toBe(false);
      expect(run.notice?.key).toBe(PARKED_NOTICE_KEY);
      expect(listInbox(engine.store.db, {}).find((c) => c.id === card.id)?.state).toBe('RESOLVED');
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
      const icebox = listBoardColumns(engine.store.db, engine.project.id).find(
        (c) => c.name === 'Icebox',
      );
      expect(icebox).toBeDefined();
      expect(getTask(engine.store.db, taskId).boardColumnId).toBe(icebox?.id);
      expect(
        engine.adapter.observations.some((o) => JSON.stringify(o).includes(PARK_TASK_CHOICE)),
      ).toBe(false);
    };

    it('cancels a run already parked in WAITING_HUMAN with no session, and never requeues it', async () => {
      engine = await createTestEngine(parkedBook(askHuman));
      const { task, workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
      engine.launch(workstream.id);
      const { item: card } = await waitOnQuestion(engine, workstream.id);
      engine.clock.advance(10 * 60_000);
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({
        state: 'WAITING_HUMAN',
        currentSessionId: null,
        nextAction: { kind: 'answer', inboxId: card.id },
      });

      engine.inbox.answer(card.id, { choice: PARK_TASK_CHOICE });
      await expectParked(workstream.id, task.id, card);
    });
  });

  it('goes STARTING -> RUNNING -> WAITING_HUMAN -> RUNNING in one session when the wait ends', async () => {
    engine = await createTestEngine({
      Alpha: [[askShip, write('src/api/a.txt'), commit('op-live-0001', ['src/api/a.txt']), turn]],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    engine.inbox.answer((await waitOnQuestion(engine, workstream.id)).item.id, { choice: 'Yes' });
    engine.adapter.signal('answered');
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'DONE', recoveryAttempts: 0 });
    expect(transitions(workstream.id).slice(0, 4)).toEqual([
      'QUEUED->STARTING',
      'STARTING->RUNNING',
      'RUNNING->WAITING_HUMAN',
      'WAITING_HUMAN->RUNNING',
    ]);
    expect(listSessions(engine.store.db, workstream.id)).toHaveLength(1);
  });

  it('keeps an answer that arrives while the parked session is still stopping', async () => {
    engine = await createTestEngine({
      Alpha: [
        [askShip, turn],
        [write('src/api/a.txt'), commit('op-grace-0001', ['src/api/a.txt']), turn],
      ],
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const { item: card } = await waitOnQuestion(engine, workstream.id);
    engine.clock.advance(10 * 60_000);
    engine.inbox.answer(card.id, { choice: 'Yes' });
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({
      state: 'QUEUED',
      recoveryAttempts: 0,
      nextAction: { kind: 'answer', inboxId: card.id },
    });

    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.adapter.prompts[1]?.prompt).toContain('Answer: Yes');
  });

  // T4: an unattended lane never waits on a card; the call is skipped, recorded, and the lane goes on.
  it('skips a command no rule allows in a lane, with or without a storable rule or a project allow-list, never parking, and runs a listed allowed one without a card', async () => {
    const unstorable = {
      do: 'tool' as const,
      toolName: 'Bash',
      input: { command: 'echo $(date)' },
    };
    engine = await createTestEngine(
      {
        Alpha: [
          [
            curl,
            unstorable,
            shell('pnpm lint'),
            shell('pnpm exec prettier --write src/api/a.txt && git status --short && git diff'),
            write('src/api/a.txt'),
            commit('op-perm-0001', ['src/api/a.txt']),
            turn,
          ],
        ],
      },
      { allowedCommands: ['pnpm exec prettier'] },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    // The first thing to settle is the run finishing or a card asking; a card would park it, so it fails here.
    const outcome = await waitFor(() => ws(workstream.id).state === 'DONE' || openCard());
    expect(outcome).toBe(true);
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    expect(everWaited(workstream.id)).toBe(false);
    expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
    expect(listInbox(engine.store.db, {}).filter((i) => i.kind === 'permission')).toEqual([]);
    // Each skip keeps its kind and summary for the builder; the listed command is the only call allowed.
    expect(skipsOf(workstream.id)).toEqual([
      {
        toolName: 'Bash',
        summary: 'curl -s https://example.com',
        kind: 'default_mode_card',
        source: 'broker',
      },
      expect.objectContaining({ toolName: 'Bash', summary: 'echo $(date)' }),
      { toolName: 'Bash', summary: 'pnpm lint', kind: 'default_mode_card', source: 'broker' },
    ]);
    const denied = engine.adapter.observations.filter((o) => o.kind === 'tool_denied');
    expect(denied).toHaveLength(3);
    for (const observation of denied)
      expect(String(observation.detail['message'])).toMatch(/^Skipped: /);
    expect(
      engine.adapter.observations.filter(
        (o) => o.kind === 'tool_allowed' && o.detail['toolName'] === 'Bash',
      ),
    ).toHaveLength(1);
  });

  it('leaves a denied read of the worktrees folder outside the copy out of the prompt and the compaction message', async () => {
    const worktreeRoot = '/worktrees/67a1ebdc';
    const outside = `${worktreeRoot}/10db-b83cc7/scripts/gate.sh`;
    engine = await createTestEngine(
      {
        Alpha: [[{ do: 'compact' }, { do: 'await_message', contains: 'context pack' }, turn]],
      },
      {},
      { worktreeRoot },
    );
    const { task, workstream } = engine.addTask('Alpha');
    const denied = (toolName: string, summary: string): void => {
      engine.state.write((ctx) => {
        const item = insertInboxItem(ctx, {
          projectId: task.projectId,
          kind: 'permission',
          title: `Allow ${toolName}?`,
          body: summary,
          options: [{ label: 'deny', description: '' }],
          recommendation: null,
          category: 'product',
          urgency: 'normal',
          detail: { toolName, summary },
          foldKey: null,
          targets: [{ workstreamId: workstream.id, sessionId: null }],
        });
        updateInboxItem(ctx, item.id, {
          state: 'ANSWERED',
          answer: { choice: 'deny', answerer: Answerer.Builder },
        });
      });
    };
    denied('Read', outside);
    denied('Read', '/etc/hosts');
    engine.launch(workstream.id);
    await engine.runner.idle();

    expect(ws(workstream.id).state).toBe('DONE');
    const told = [
      engine.adapter.prompts[0]?.prompt ?? '',
      ...engine.adapter.sent.map((message) => message.text),
    ];
    expect(told).toHaveLength(2);
    for (const text of told) {
      expect(text).toContain('Read: /etc/hosts');
      expect(text).not.toContain(worktreeRoot);
    }
  });

  // A 30/40 project's lane on a 1M window runs its band in place of the percent rule.
  describe('hands off inside a band on a 1M window', () => {
    const at = (percentage: number) => ({
      do: 'context' as const,
      percentage,
      maxTokens: 1_000_000,
    });
    const keep = (opId: string, reason: string) => ({
      do: 'mcp' as const,
      tool: 'keep_context',
      args: { opId, reason },
    });
    const awaitNudge = (contains: string) => ({ do: 'await_message' as const, contains });
    const handOff = (opId: string) => [
      { do: 'mcp' as const, tool: 'write_handoff', args: handoffArgs(opId, 'Keep going') },
      turn,
    ];
    const finish = [write('src/api/c.txt'), commit('op-band-099', ['src/api/c.txt']), turn];
    const sentTo = (sessionId: string | undefined) =>
      engine.adapter.sent.filter((m) => m.sessionId === sessionId).map((m) => m.text);
    const keepAnswers = () =>
      engine.adapter.observations
        .filter((o) => o.kind === 'mcp_result' && o.detail['tool'] === 'keep_context')
        .map((o) => McpToolOutputs.keep_context.parse(JSON.parse(String(o.detail['text']))));

    it('waits for a clean commit past the soft line, keeps the context once at the firm line, and stops at the stop line', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            [
              at(31),
              write('src/api/a.txt'),
              write('src/api/b.txt'),
              commit('op-band-001', ['src/api/a.txt']),
              commit('op-band-002', ['src/api/b.txt']),
              awaitNudge('reached a checkpoint'),
              turn,
              awaitNudge('keep_context'),
              keep('op-keep-001', 'a debugging thread'),
              keep('op-keep-002', 'another reason'),
              at(40),
              awaitNudge('almost full'),
              ...handOff('op-band-handoff'),
            ],
            finish,
          ],
        },
        { handoffPct: 30, nudgePct: 40 },
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      const rows = listSessions(engine.store.db, workstream.id);
      expect(rows.map((r) => r.exitReason)).toEqual(['handoff', 'step_done']);
      expect(rows.map((r) => r.keepReason)).toEqual(['a debugging thread', null]);
      expect(sentTo(rows[0]?.id)).toEqual([
        expect.stringContaining('past 300k and you have reached a checkpoint'),
        expect.stringMatching(/past 380k.*keep_context.*by 400k/),
        HANDOFF_FIRM_NUDGE,
      ]);
      const [kept, refused] = keepAnswers();
      expect(kept).toEqual({ kept: true, message: '10db: go on. You will hand off by 400k.' });
      expect(refused?.kept).toBe(false);
      expect(refused?.message).toContain('already kept');
      // Nothing was asked of it at 310k or on the commit that left a file uncommitted.
      const events = listEventsAfter(engine.store.db, 0, 1000);
      const commits = events.flatMap((e, i) => (e.type === 'commit.recorded' ? [i] : []));
      const asked = events.findIndex(
        (e) => e.type === 'workstream.changed' && e.data['handingOff'] === true,
      );
      expect(asked).toBeGreaterThan(commits[1] ?? Number.POSITIVE_INFINITY);
      expect(
        listEventsAfter(engine.store.db, 0, 1000)
          .filter(
            (e) => e.type === 'workstream.changed' && typeof e.data['handingOff'] === 'boolean',
          )
          .map((e) => e.data['handingOff'])
          .slice(0, 3),
      ).toEqual([true, false, true]);
    });

    it('brings a kept conversation back kept after a crash, with no second keep, and still stops it at the stop line', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            [
              at(38),
              awaitNudge('keep_context'),
              keep('op-keep-001', 'a half-built model'),
              { do: 'crash', message: 'boom' },
            ],
            [
              at(39),
              { do: 'await_signal', name: 'first-reading' },
              keep('op-keep-002', 'once more'),
              at(40),
              awaitNudge('almost full'),
              ...handOff('op-band-handoff'),
            ],
            finish,
          ],
        },
        { handoffPct: 30, nudgePct: 40 },
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id).state).toBe('QUEUED');
      engine.launch(workstream.id);
      await waitFor(() => listSessions(engine.store.db, workstream.id)[1]?.contextPct === 39);
      engine.adapter.signal('first-reading');
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      const rows = listSessions(engine.store.db, workstream.id);
      expect(engine.adapter.prompts[1]).toMatchObject({ resume: rows[0]?.providerSessionId });
      expect(rows.map((r) => r.keepReason)).toEqual([
        'a half-built model',
        'a half-built model',
        null,
      ]);
      expect(sentTo(rows[1]?.id)).toEqual([HANDOFF_FIRM_NUDGE]);
      expect(keepAnswers().map((a) => a.kept)).toEqual([true, false]);
    });

    it('refuses a keep once the account asks for the handoff after the band did', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            [
              at(38),
              awaitNudge('keep_context'),
              {
                do: 'rate_limit',
                status: 'allowed_warning',
                resetsInSeconds: 3600,
                utilization: 0.96,
                limitType: 'five_hour',
              },
              keep('op-keep-001', 'a debugging thread'),
              ...handOff('op-band-handoff'),
            ],
            finish,
          ],
        },
        { handoffPct: 30, nudgePct: 40 },
      );
      const fallback = seedAccount(engine.store, {
        kind: 'claude_subscription',
        label: 'Second plan',
      });
      engine.state.write((ctx) =>
        patchAccount(ctx, fallback.id, { expectedIdentity: 'second@example.com' }),
      );
      engine.state.write((ctx) =>
        patchProject(ctx, engine.project.id, { fallbackAccountId: fallback.id }),
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      expect(keepAnswers()).toEqual([KEEP_NOT_OFFERED]);
      const rows = listSessions(engine.store.db, workstream.id);
      expect(rows.map((r) => r.keepReason)).toEqual([null, null]);
      expect(rows.map((r) => r.accountId)).toEqual([engine.project.accountId, fallback.id]);
    });

    it('still stops a lane at the stop line after the server refused its write_handoff', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            [
              at(31),
              // An opId under 8 characters fails the tool's input schema, so no handoff is written.
              { do: 'mcp', tool: 'write_handoff', args: handoffArgs('short', 'Keep going') },
              at(40),
              { do: 'await_signal', name: 'stop-reading' },
              ...handOff('op-band-handoff'),
            ],
            finish,
          ],
        },
        { handoffPct: 30, nudgePct: 40 },
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await waitFor(() => listSessions(engine.store.db, workstream.id)[0]?.contextPct === 40);
      engine.adapter.signal('stop-reading');
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      expect(
        engine.adapter.observations
          .filter((o) => o.kind === 'mcp_result' && o.detail['tool'] === 'write_handoff')
          .map((o) => o.detail['isError']),
      ).toEqual([true, false]);
      const rows = listSessions(engine.store.db, workstream.id);
      expect(rows.map((r) => r.exitReason)).toEqual(['handoff', 'step_done']);
      expect(sentTo(rows[0]?.id)).toEqual([HANDOFF_FIRM_NUDGE]);
    });
  });

  // A resumed session carries its whole conversation, so it hands off where that conversation would:
  // at handoffPct, or past its briefing's baseline plus the working room when the conversation began
  // from a handoff. Only a briefing earns the room, so a fresh session with no handoff gets none.
  describe('hands off at the threshold of the conversation a session belongs to', () => {
    const ctx = (percentage: number) => ({ do: 'context' as const, percentage });
    const crash = { do: 'crash' as const, message: 'boom' };
    const handOff = (opId: string) => [
      { do: 'await_message' as const, contains: 'write_handoff' },
      { do: 'mcp' as const, tool: 'write_handoff', args: handoffArgs(opId, 'Keep going') },
      turn,
    ];
    const finish = [write('src/api/a.txt'), commit('op-conv-099', ['src/api/a.txt']), turn];
    const relaunch = async (id: Parameters<typeof ws>[0]) => {
      await engine.runner.idle();
      expect(ws(id).state).toBe('QUEUED');
      engine.launch(id);
    };
    const handoffReasons = (id: Parameters<typeof ws>[0]) =>
      handoffAsks(id).map((e) => e.data['reason']);
    type Id = Parameters<typeof ws>[0];
    interface Row {
      readonly name: string;
      readonly sessions: Parameters<typeof createTestEngine>[0]['Alpha'];
      readonly drive: (id: Id) => Promise<void>;
      readonly gateCommand?: string;
      readonly reasons: readonly string[];
      /** The session that must resume the one before it, or null when the last working session is fresh. */
      readonly resumedSession: number | null;
      /** Each session's stored briefing baseline, which a restart's resume reads back. */
      readonly baselines: readonly (number | null)[];
    }
    const answerParked = async (id: Id) => {
      const { item: card } = await waitOnQuestion(engine, id);
      engine.clock.advance(10 * 60_000);
      await engine.runner.idle();
      engine.inbox.answer(card.id, { choice: 'Yes' });
      engine.launch(id);
    };

    const ROWS: readonly Row[] = [
      {
        name: 'a first session resumed after a crash hands off at handoffPct',
        sessions: [[ctx(10), crash], [ctx(14), ...handOff('op-conv-001')], finish],
        drive: relaunch,
        reasons: ['context at 14%'],
        resumedSession: 1,
        baselines: [null, null, null],
      },
      {
        name: 'a first session resumed with an answer hands off at handoffPct',
        sessions: [[ctx(10), askShip, turn], [ctx(14), ...handOff('op-conv-001')], finish],
        drive: answerParked,
        reasons: ['context at 14%'],
        resumedSession: 1,
        baselines: [null, null, null],
      },
      {
        // The continuation starts at 30%, so its line is 63%; resumed at 40%, it keeps that line.
        name: 'a continuation resumed after a crash keeps its working room',
        sessions: [
          [ctx(20), ...handOff('op-conv-001')],
          [ctx(30), ctx(40), crash],
          [ctx(40), ctx(55), ctx(62), ctx(64), ...handOff('op-conv-002')],
          finish,
        ],
        drive: relaunch,
        reasons: ['context at 20%', 'context at 64%'],
        resumedSession: 2,
        baselines: [null, 30, 30, null],
      },
      {
        // The continuation dies before its first reading, so the resumed session's first reading is
        // the briefing's baseline, 30%, so its line is 63%.
        name: 'a continuation that crashed before its first reading keeps its working room when resumed',
        sessions: [
          [ctx(20), ...handOff('op-conv-001')],
          [crash],
          [ctx(30), ctx(45), ctx(62), ctx(64), ...handOff('op-conv-002')],
          finish,
        ],
        drive: relaunch,
        reasons: ['context at 20%', 'context at 64%'],
        resumedSession: 2,
        baselines: [null, null, 30, null],
      },
      {
        // Resumed after a crash, the continuation parks on a question and is resumed again with the answer.
        name: 'a resume of a resumed continuation keeps its working room',
        sessions: [
          [ctx(20), ...handOff('op-conv-001')],
          [ctx(30), crash],
          [ctx(31), askShip, turn],
          [ctx(50), ctx(64), ...handOff('op-conv-002')],
          finish,
        ],
        drive: async (id) => {
          await relaunch(id);
          await answerParked(id);
        },
        reasons: ['context at 20%', 'context at 64%'],
        resumedSession: 3,
        baselines: [null, 30, 30, 30, null],
      },
      {
        // A fix prompt carries the gate output, not the handoff, so its bare 10% earns no margin.
        name: 'a fix session after a handoff gets no margin',
        sessions: [
          [ctx(20), ...handOff('op-conv-001')],
          [turn],
          [ctx(10), ctx(13), ...handOff('op-conv-002')],
          finish,
        ],
        drive: relaunch,
        gateCommand: 'test -f src/api/a.txt',
        reasons: ['context at 20%', 'context at 13%'],
        resumedSession: null,
        baselines: [null, null, null, null],
      },
      {
        // Resume fails too, and with no handoff written the third session starts bare at 10%.
        name: 'a fresh session with no handoff to brief it gets no margin',
        sessions: [
          [ctx(10), crash],
          [crash],
          [ctx(10), ctx(13), ...handOff('op-conv-001')],
          finish,
        ],
        drive: async (id) => {
          await relaunch(id);
          await relaunch(id);
        },
        reasons: ['context at 13%'],
        resumedSession: null,
        baselines: [null, null, null, null],
      },
    ];

    it('hands off at handoffPct, or past the briefing baseline plus the working room only for a conversation that began from a handoff', async () => {
      // Each row scripts its own sessions, so each boots its own lane.
      for (const [i, row] of ROWS.entries()) {
        if (i > 0) await engine.close();
        const { name, sessions, drive, gateCommand, reasons, resumedSession, baselines } = row;
        engine = await createTestEngine(
          { Alpha: sessions },
          { handoffPct: 12, nudgePct: 90, ...(gateCommand ? { gateCommand } : {}) },
        );
        const { workstream } = engine.addTask('Alpha');
        engine.launch(workstream.id);
        await drive(workstream.id);

        await waitFor(() => handoffReasons(workstream.id).length === reasons.length, 3_000);
        await engine.runner.idle();
        expect.soft(ws(workstream.id).state, name).toBe('DONE');
        expect.soft(handoffReasons(workstream.id), name).toEqual(reasons);
        const rows = listSessions(engine.store.db, workstream.id);
        expect
          .soft(
            rows.map((r) => r.briefingBaselinePct),
            name,
          )
          .toEqual(baselines);
        if (resumedSession === null) {
          expect.soft(engine.adapter.prompts.at(-2)?.resume, name).toBeNull();
        } else {
          expect.soft(engine.adapter.prompts[resumedSession], name).toMatchObject({
            resume: rows[resumedSession - 1]?.providerSessionId,
          });
        }
      }
    });
  });

  it('treats a session environment that cannot be built as a crash, before any session row exists', async () => {
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      {},
      {
        launcher: {
          projectEnv: () => ({}),
          session: () => {
            throw new Error('The launch could not be built.');
          },
          probe: () => {
            throw new Error('The launch could not be built.');
          },
          read: () => {
            throw new Error('The launch could not be built.');
          },
        },
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
    expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', recoveryAttempts: 1 });
  });

  describe("the repo's MCP servers", () => {
    const BOOK = { Alpha: [[turn]], Beta: [[turn]], Gamma: [[turn]] };
    /** Every credential a session env can hold. None may reach a repo server unless approved. */
    const SECRET_ENV = {
      PATH: '/usr/bin:/bin',
      HOME: '/h',
      DOCS_TOKEN: 'tok-1',
      ANTHROPIC_API_KEY: 'sk-ant-x',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-x',
      AWS_SECRET_ACCESS_KEY: 'aws-x',
    };
    const MANTINE = { command: 'npx', args: ['-y', '@mantine/mcp-server@9.7.2'] };
    const DOCS = {
      type: 'http',
      url: 'https://docs.example/mcp',
      headers: { Authorization: 'Bearer ${DOCS_TOKEN}' },
    };

    const writeMcp = (servers: Record<string, unknown>) => {
      writeFileSync(join(engine.repoPath, '.mcp.json'), JSON.stringify({ mcpServers: servers }));
    };
    const approvalCards = () =>
      listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (i) => i.detail?.[MCP_APPROVAL_DETAIL] !== undefined,
      );
    const answerAll = (choice: 'approve' | 'deny') => {
      for (const card of approvalCards()) engine.inbox.answer(card.id, { choice });
    };
    /** Runs one session of a new task and returns the spec the adapter was started with. */
    async function runTask(title: keyof typeof BOOK) {
      const start = vi.spyOn(engine.adapter, 'open');
      const { workstream } = engine.addTask(title);
      engine.launch(workstream.id);
      await engine.runner.idle();
      const spec = start.mock.calls.at(-1)?.[0];
      start.mockRestore();
      if (!spec) throw new Error(`${title} never started a session`);
      return spec;
    }

    it("asks once for a server it has not seen, and starts the session without it, and asks again when the server's config changes, running without it meanwhile", async () => {
      engine = await createTestEngine(BOOK);
      writeMcp({ mantine: MANTINE });
      const spec = await runTask('Alpha');
      expect(spec.projectMcpServers).toEqual({});
      expect(spec.prompt).toContain("mantine (waiting for the builder's approval)");
      const cards = approvalCards();
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        kind: 'flag',
        targets: [],
        options: [{ label: 'approve' }, { label: 'deny' }],
      });
      expect(cards[0]?.detail?.[MCP_APPROVAL_DETAIL]).toMatchObject({
        name: 'mantine',
        transport: 'stdio',
        command: 'npx',
        args: MANTINE.args,
        variables: [],
      });
      await runTask('Beta');
      expect(approvalCards()).toHaveLength(1);

      answerAll('approve');
      writeMcp({ mantine: { ...MANTINE, args: ['-y', '@mantine/mcp-server@9.8.0'] } });
      const changed = await runTask('Gamma');
      expect(changed.projectMcpServers).toEqual({});
      expect(approvalCards().map((c) => c.detail?.[MCP_APPROVAL_DETAIL])).toEqual([
        expect.objectContaining({ args: ['-y', '@mantine/mcp-server@9.8.0'] }),
      ]);
    });

    it('passes an approved remote server with the variables the builder approved, and no stdio server without a sandbox', async () => {
      engine = await createTestEngine(BOOK, {}, launcherOver(SECRET_ENV));
      writeMcp({ docs: DOCS, mantine: MANTINE });
      await runTask('Alpha');
      const reviews = approvalCards().map((c) => c.detail?.[MCP_APPROVAL_DETAIL]);
      expect(reviews).toHaveLength(2);
      expect(reviews).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'docs',
            variables: ['DOCS_TOKEN'],
            sensitive: ['DOCS_TOKEN'],
          }),
          expect.objectContaining({ name: 'mantine', variables: [] }),
        ]),
      );
      answerAll('approve');
      const spec = await runTask('Beta');
      // A stdio server runs only under the lane sandbox, which this engine doesn't have.
      expect(spec.projectMcpServers).toEqual({
        docs: {
          type: 'http',
          url: 'https://docs.example/mcp',
          headers: { Authorization: 'Bearer tok-1' },
        },
      });
      for (const secret of ['sk-ant-x', 'oauth-x', 'aws-x'])
        expect(JSON.stringify(spec.projectMcpServers)).not.toContain(secret);
      expect(spec.prompt).toContain('mantine (it runs only in the lane sandbox, which is off)');
    });

    it('leaves a denied server out, says so in the prompt, and does not ask again', async () => {
      engine = await createTestEngine(BOOK);
      writeMcp({ mantine: MANTINE });
      await runTask('Alpha');
      answerAll('deny');
      const spec = await runTask('Beta');
      expect(spec.projectMcpServers).toEqual({});
      expect(spec.prompt).toContain('mantine (denied by the builder)');
      expect(approvalCards()).toEqual([]);
    });

    it('flags an approved server whose variable is not set, naming it, and starts without that server', async () => {
      engine = await createTestEngine(
        BOOK,
        {},
        launcherOver({ PATH: '/usr/bin:/bin', HOME: '/h' }),
      );
      writeMcp({ docs: DOCS, mantine: MANTINE });
      await runTask('Alpha');
      answerAll('approve');
      const spec = await runTask('Beta');
      expect(Object.keys(spec.projectMcpServers)).toEqual([]);
      const flags = listInbox(engine.store.db, { states: ['OPEN'] }).filter((i) =>
        i.title.includes('"docs"'),
      );
      expect(flags.map((f) => f.body)).toEqual([
        expect.stringContaining(
          'server "docs" (headers.Authorization) references ${DOCS_TOKEN}, which is not set',
        ),
      ]);
    });

    it('drops a repo server that takes the 10db name, with a warning card, and never asks to approve it', async () => {
      engine = await createTestEngine(BOOK);
      writeMcp({ '10db': { command: 'impostor' }, '10db__x': { command: 'impostor' } });
      const spec = await runTask('Alpha');
      expect(spec.projectMcpServers).toEqual({});
      expect(approvalCards()).toEqual([]);
      const flags = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (i) => i.kind === 'flag',
      );
      expect(flags.map((f) => f.body)).toEqual([
        expect.stringContaining('declares a server named "10db"'),
      ]);
    });

    it('fails the session start on a .mcp.json it cannot parse, with one folded flag', async () => {
      engine = await createTestEngine({ Alpha: [[turn]] });
      writeFileSync(join(engine.repoPath, '.mcp.json'), '{"mcpServers": {');
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
      expect(ws(workstream.id)).toMatchObject({ state: 'QUEUED', recoveryAttempts: 2 });
      const flags = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (i) => i.kind === 'flag',
      );
      expect(flags).toHaveLength(1);
      expect(flags[0]?.body).toContain('is not valid JSON');
    });

    const writeHosts = (content: string) => {
      mkdirSync(join(engine.repoPath, '.10db'), { recursive: true });
      writeFileSync(join(engine.repoPath, '.10db', 'mcp-hosts.json'), content);
    };

    it('asks again when the hosts file names a host for an approved server, with the hosts on the card', async () => {
      engine = await createTestEngine(BOOK);
      writeMcp({ mantine: MANTINE });
      await runTask('Alpha');
      answerAll('approve');
      writeHosts(JSON.stringify({ servers: { mantine: { hosts: ['registry.npmjs.org'] } } }));
      await runTask('Beta');
      const cards = approvalCards();
      expect(cards).toHaveLength(1);
      expect(cards[0]?.detail?.[MCP_APPROVAL_DETAIL]).toMatchObject({
        name: 'mantine',
        hosts: ['registry.npmjs.org'],
      });
      expect(cards[0]?.body).toContain('reaches only registry.npmjs.org, never localhost');
    });

    it('fails the session start on a hosts file it cannot parse, with one folded flag naming it', async () => {
      engine = await createTestEngine({ Alpha: [[turn]] });
      writeMcp({ mantine: MANTINE });
      writeHosts(JSON.stringify({ servers: { mantine: { hosts: ['127.0.0.1'] } } }));
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
      const flags = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (i) => i.kind === 'flag',
      );
      expect(flags).toHaveLength(1);
      expect(flags[0]?.title).toBe("The repo's .mcp.json can't be read, so sessions can't start");
      expect(flags[0]?.body).toContain('mcp-hosts.json is not a valid MCP hosts file');
    });

    it('warns about hosts named for a server the repo does not run over stdio, and opens none', async () => {
      engine = await createTestEngine(BOOK);
      writeMcp({ docs: DOCS });
      writeHosts(JSON.stringify({ servers: { docs: { hosts: ['docs.example'] } } }));
      await runTask('Alpha');
      expect(approvalCards()[0]?.detail?.[MCP_APPROVAL_DETAIL]).toMatchObject({ hosts: [] });
      const warnings = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
        (i) => i.title === "Check the repo's MCP config",
      );
      expect(warnings.map((w) => w.body)).toEqual([
        expect.stringContaining('names hosts for "docs"'),
      ]);
    });
  });

  // T4: an unattended lane never waits on a card, however many calls ask at once.
  it('answers two overlapping calls in a lane at once, each its own skip', async () => {
    engine = await createTestEngine({ Alpha: [[{ do: 'hang' }]] });
    const start = vi.spyOn(engine.adapter, 'open');
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => ws(workstream.id).state === 'RUNNING');
    const spec = start.mock.calls[0]?.[0];
    if (!spec) throw new Error('no session started');
    // Claude Code asks for parallel tool calls at once, so two permission waits can overlap.
    const ask = (command: string, toolUseId: string) =>
      spec.canUseTool({
        toolName: 'Bash',
        input: { command },
        toolUseId,
        escalated: false,
        signal: new AbortController().signal,
      });
    const [first, second] = await Promise.all([
      ask('curl -s https://one.example', 'toolu_1'),
      ask('curl -s https://two.example', 'toolu_2'),
    ]);
    for (const decision of [first, second])
      expect(decision.behavior === 'deny' && decision.message.startsWith('Skipped: ')).toBe(true);
    expect(skipsOf(workstream.id).map((s) => s.summary)).toEqual([
      'curl -s https://one.example',
      'curl -s https://two.example',
    ]);
    expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
    expect(ws(workstream.id).state).toBe('RUNNING');
    await engine.runner.cancel(workstream.id);
  });

  // T4: an unattended lane never waits on a card, so a restart finds no answer to hand on.
  it('leaves no answer or one-time permission behind when a lane skips a call', async () => {
    engine = await createTestEngine({ Alpha: [[curl, { do: 'hang' }]] });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => skipsOf(workstream.id)[0]);
    // Recovery after a restart reads this action: with no handoff yet it is a fresh start.
    expect(ws(workstream.id)).toMatchObject({ state: 'RUNNING', nextAction: { kind: 'start' } });
    await engine.runner.stopAll('shutdown');
  });

  describe('lifecycle edges', () => {
    /** Wraps every handle the fake adapter returns; the wrapper sees each call the runner makes. */
    const interceptStart = (wrap: (handle: SessionHandle) => SessionHandle) => {
      const real = engine.adapter.open.bind(engine.adapter);
      return vi.spyOn(engine.adapter, 'open').mockImplementation((spec) => wrap(real(spec)));
    };
    const doneScript = [write('src/api/a.txt'), commit('op-edge-0001', ['src/api/a.txt']), turn];

    it('stops the session process when a newer lease fences the runner off', async () => {
      engine = await createTestEngine({
        Alpha: [
          [
            { do: 'await_message', contains: 'go' },
            { do: 'activity', summary: 'later' },
            { do: 'hang' },
          ],
        ],
      });
      let inner: SessionHandle | undefined;
      let stopCalls = 0;
      interceptStart((h) => {
        inner = h;
        return {
          ...h,
          stop: () => {
            stopCalls += 1;
            return h.stop();
          },
        };
      });
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await waitFor(
        () => listSessions(engine.store.db, workstream.id)[0]?.providerSessionId ?? undefined,
      );
      engine.state.write((ctx) => {
        acquireLease(
          ctx,
          workstream.id,
          'other-daemon',
          new Date(Date.now() + 60_000).toISOString(),
        );
      });
      inner?.send('go');
      await engine.runner.idle();
      expect(stopCalls).toBeGreaterThan(0);
    });

    it('stops a fenced-off runner on a context reading that repeats the last one', async () => {
      // The repeat is not written, so the check can't depend on the write.
      engine = await createTestEngine({
        Alpha: [
          [
            { do: 'context', percentage: 10 },
            { do: 'await_message', contains: 'go' },
            { do: 'context', percentage: 10 },
            { do: 'hang' },
          ],
        ],
      });
      let inner: SessionHandle | undefined;
      let stopCalls = 0;
      interceptStart((h) => {
        inner = h;
        return {
          ...h,
          stop: () => {
            stopCalls += 1;
            return h.stop();
          },
        };
      });
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await waitFor(
        () => listSessions(engine.store.db, workstream.id)[0]?.providerSessionId ?? undefined,
      );
      await waitFor(() => (ws(workstream.id).contextPct === 10 ? true : undefined));
      engine.state.write((ctx) => {
        acquireLease(
          ctx,
          workstream.id,
          'other-daemon',
          new Date(Date.now() + 60_000).toISOString(),
        );
      });
      inner?.send('go');
      await waitFor(() => (stopCalls > 0 ? true : undefined));
    });

    it.each([['a cancel', 'CANCELLED', () => engine.runner.cancel(ws0())]])(
      'settles %s that lands while the finished turn is stopping',
      async (_name, expected, act) => {
        engine = await createTestEngine({ Alpha: [doneScript] });
        let first = true;
        interceptStart((h) => ({
          ...h,
          stop: () => {
            if (first) {
              first = false;
              void act();
            }
            return h.stop();
          },
        }));
        const { workstream } = engine.addTask('Alpha');
        current = workstream.id;
        engine.launch(workstream.id);
        await engine.runner.idle();
        expect(ws(workstream.id).state).toBe(expected);
        expect(
          listInbox(engine.store.db, { states: ['OPEN'] }).filter((i) => i.kind === 'flag'),
        ).toEqual([]);
      },
    );

    it('parks normally when the turn completes after the wait timer fired, while the card is open or when it was answered during the stop', async () => {
      // Each row answers at its own moment in its own lane.
      for (const [i, [name, answerEarly, expected]] of (
        [
          ['while the card is open', false, 'WAITING_HUMAN'],
          ['when the card was answered during the stop', true, 'QUEUED'],
        ] as const
      ).entries()) {
        if (i > 0) await engine.close();
        engine = await createTestEngine({ Alpha: [[askShip, turn]] });
        let first = true;
        // The timer's stop is swallowed so the script runs on to turn_complete and a normal end, as a real adapter can.
        interceptStart((h) => ({
          ...h,
          stop: () => {
            if (!first) return h.stop();
            first = false;
            engine.adapter.signal('answered');
            const card = openCard();
            if (answerEarly && card) engine.inbox.answer(card.id, { choice: 'Yes' });
            return Promise.resolve();
          },
        }));
        const { workstream } = engine.addTask('Alpha');
        engine.launch(workstream.id);
        const { item: card } = await waitOnQuestion(engine, workstream.id);
        engine.clock.advance(10 * 60_000);
        await engine.runner.idle();

        expect.soft(ws(workstream.id), name).toMatchObject({
          state: expected,
          currentSessionId: null,
          recoveryAttempts: 0,
          nextAction: { kind: 'answer', inboxId: card.id },
        });
        expect
          .soft(listSessions(engine.store.db, workstream.id)[0]?.exitReason, name)
          .toBe('parked');
        if (!answerEarly) {
          engine.inbox.answer(card.id, { choice: 'Yes' });
          expect.soft(ws(workstream.id).state, name).toBe('QUEUED');
        }
      }
    });

    it.each([['a shutdown', () => engine.runner.stopAll('shutdown')]])(
      'keeps an answer that lands while %s is still stopping a waiting session',
      async (_name, act) => {
        engine = await createTestEngine({
          Alpha: [
            [askShip, { do: 'hang' }],
            [write('src/api/a.txt'), commit('op-slow-0001', ['src/api/a.txt']), turn],
          ],
        });
        let release: () => void = () => undefined;
        const released = new Promise<void>((r) => {
          release = r;
        });
        // A real session can take a while to exit; this one exits only when the test says so.
        interceptStart((h) => ({
          ...h,
          stop: async () => {
            await released;
            await h.stop();
          },
        }));
        const { workstream } = engine.addTask('Alpha');
        engine.launch(workstream.id);
        const { item: card } = await waitOnQuestion(engine, workstream.id);
        expect(ws(workstream.id).state).toBe('WAITING_HUMAN');

        const stopping = act();
        engine.inbox.answer(card.id, { choice: 'Yes' });
        release();
        await stopping;
        await engine.runner.idle();
        expect(ws(workstream.id)).toMatchObject({
          state: 'QUEUED',
          currentSessionId: null,
          nextAction: { kind: 'answer', inboxId: card.id },
        });

        engine.launch(workstream.id);
        await engine.runner.idle();
        expect(ws(workstream.id).state).toBe('DONE');
        expect(engine.adapter.prompts[1]?.prompt).toContain('Answer: Yes');
      },
    );

    it('ends the session and frees it for a parked answer when the loop fails while waiting', async () => {
      engine = await createTestEngine({ Alpha: [[askShip, { do: 'hang' }]] });
      let fail: (error: Error) => void = () => undefined;
      const failed = new Promise<never>((_resolve, reject) => {
        fail = reject;
      });
      failed.catch(() => undefined);
      // Stands in for a database or IO error thrown inside the event loop.
      interceptStart((h) => ({
        ...h,
        events: (async function* () {
          const inner = h.events[Symbol.asyncIterator]();
          for (;;) {
            const next = await Promise.race([inner.next(), failed]);
            if (next.done) return;
            yield next.value;
          }
        })(),
      }));
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const { item: card } = await waitOnQuestion(engine, workstream.id);
      fail(new Error('disk I/O error'));
      await engine.runner.idle();

      expect(ws(workstream.id)).toMatchObject({
        state: 'WAITING_HUMAN',
        currentSessionId: null,
        nextAction: { kind: 'answer', inboxId: card.id },
      });
      expect(listSessions(engine.store.db, workstream.id)[0]?.endedAt).not.toBeNull();
      engine.inbox.answer(card.id, { choice: 'Yes' });
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        nextAction: { kind: 'answer', inboxId: card.id },
      });
    });

    /** Makes the second session the adapter starts end without ever reporting `started`. */
    const secondSessionNeverStarts = () => {
      let calls = 0;
      interceptStart((h) => {
        calls += 1;
        if (calls !== 2) return h;
        return {
          ...h,
          events: (async function* () {
            for await (const event of h.events) if (event.type !== 'started') yield event;
          })(),
        };
      });
    };
    const crash = { do: 'crash' as const, message: 'boom before started' };

    // An allow_once permission no longer has a lane path: T4's unattended lane skips the call.
    it.each([['a question answer', askShip, 'Yes', [...doneScript], 'Answer: Yes']])(
      'carries %s into the next session when the answered session crashes before it starts',
      async (_name, ask, choice, finalScript, promptText) => {
        engine = await createTestEngine({ Alpha: [[ask, turn], [crash], finalScript] });
        secondSessionNeverStarts();
        const { workstream } = engine.addTask('Alpha');
        engine.launch(workstream.id);
        const { item: card } = await waitOnQuestion(engine, workstream.id);
        engine.clock.advance(10 * 60_000);
        await engine.runner.idle();
        engine.inbox.answer(card.id, { choice });
        engine.launch(workstream.id);
        await engine.runner.idle();
        expect(ws(workstream.id)).toMatchObject({
          state: 'QUEUED',
          recoveryAttempts: 1,
          nextAction: { kind: 'answer', inboxId: card.id },
        });

        engine.launch(workstream.id);
        await engine.runner.idle();
        expect(ws(workstream.id).state).toBe('DONE');
        expect(engine.adapter.prompts[2]?.prompt).toContain(promptText);
        expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
        expect(
          engine.adapter.observations.filter(
            (o) => o.kind === 'tool_allowed' && o.detail['toolName'] === 'Bash',
          ),
        ).toHaveLength(choice === 'allow_once' ? 1 : 0);
      },
    );

    it('sends a failed gate back as a fix with the output, and carries it into the next session when the fix session crashes before it starts', async () => {
      engine = await createTestEngine(
        {
          Alpha: [
            [turn],
            [crash],
            [write('src/api/fixed.txt'), commit('op-fixc-0001', ['src/api/fixed.txt']), turn],
          ],
        },
        { gateCommand: 'test -f src/api/fixed.txt || { echo MISSING-FIXED-FILE; exit 2; }' },
      );
      secondSessionNeverStarts();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        nextAction: { kind: 'fix' },
        attempt: 1,
      });
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id)).toMatchObject({
        state: 'QUEUED',
        recoveryAttempts: 1,
        nextAction: { kind: 'fix' },
      });
      expect(engine.adapter.prompts[1]?.prompt).toContain('MISSING-FIXED-FILE');

      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id).state).toBe('DONE');
      expect(engine.adapter.prompts[2]?.prompt).toContain('MISSING-FIXED-FILE');
    });
  });

  it('cancels a lane before its session starts, while it runs and while its gate runs, killing the gate and releasing the claims each time', async () => {
    engine = await createTestEngine(
      {
        Alpha: [[write('src/api/a.txt'), commit('op-edge-0001', ['src/api/a.txt']), turn]],
        Beta: [[write('src/api/beta.txt'), { do: 'activity', summary: 'working' }, { do: 'hang' }]],
        Gamma: [[turn]],
      },
      { gateCommand: 'sleep 30' },
    );
    // A cancelled lane run keeps its claims over its files until its park has put them out.
    const released = (id: WorkstreamId) =>
      waitFor(() => activeClaims(engine.store.db, id).length === 0);

    // A cancel that arrives before the session starts.
    const before = engine.addTask('Alpha').workstream;
    engine.launch(before.id);
    await engine.runner.cancel(before.id);
    expect(ws(before.id).state).toBe('CANCELLED');
    expect(engine.adapter.prompts).toEqual([]);
    await released(before.id);

    // A cancel while the session runs.
    const running = engine.addTask('Beta').workstream;
    engine.launch(running.id);
    await waitFor(
      () => listSessions(engine.store.db, running.id)[0]?.providerSessionId ?? undefined,
    );
    await waitFor(() => existsSync(join(engine.repoPath, 'src/api/beta.txt')));
    await engine.runner.cancel(running.id);
    expect(ws(running.id).state).toBe('CANCELLED');
    await released(running.id);
    // Its file left the folder for its lane, and its task's kept work records it.
    expect(existsSync(join(engine.repoPath, 'src/api/beta.txt'))).toBe(false);
    expect(getTaskKeptWork(engine.store.db, ws(running.id).taskId)?.claims).toEqual([
      { kind: 'area', name: 'api' },
    ]);

    // A cancel while the gate runs kills it.
    const verifying = engine.addTask('Gamma').workstream;
    engine.launch(verifying.id);
    await waitFor(() => ws(verifying.id).state === 'VERIFYING');
    const started = Date.now();
    await engine.runner.cancel(verifying.id);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(ws(verifying.id).state).toBe('CANCELLED');
    expect(listEvidence(engine.store.db, verifying.id)).toEqual([]);
  });

  // Value: protects=a waiting lane's files never sit in Your folder under another run's claim; fails_when=a
  // release site lets a lane's claims go without first putting its files on its lane; why_new=escaped bug
  // (Ampsio 6f94f95c, AMP-144, 2026-12-02): a lane waiting on a claim gave up its area and its files stayed,
  // so the next lane's gate failed on them; no_claim=the live deadlock yield.
  it('a lane waiting on a claim has its files put on its lane before another run takes its area, and its restart puts them back', async () => {
    const ask = (opId: string, name: string) => ({
      do: 'mcp' as const,
      tool: 'request_claim',
      args: { opId, kind: 'area', name, reason: `needs ${name}` },
    });
    engine = await createTestEngine(
      {
        Alpha: [
          [
            write('src/api/a.txt'),
            commit('op-wait-0001', ['src/api/a.txt']),
            write('src/api/b.txt'),
            ask('op-wait-ui', 'ui'),
            {
              do: 'mcp',
              tool: 'write_handoff',
              args: handoffArgs('op-wait-handoff', 'Finish the ui change'),
            },
            turn,
          ],
          [{ do: 'await_signal', name: 'alpha-back' }, turn],
        ],
        Beta: [
          [
            { do: 'await_signal', name: 'alpha-parked' },
            ask('op-beta-api', 'api'),
            write('src/api/c.txt'),
            commit('op-wait-0002', ['src/api/c.txt']),
            turn,
          ],
        ],
      },
      {},
      {},
      { claims: { sliceMs: 200, pollMs: 10 } },
    );
    const repoGit = (...args: string[]) =>
      execFileSync('git', ['-C', engine.repoPath, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const inFolder = (path: string): boolean => existsSync(join(engine.repoPath, path));
    const alpha = engine.addTask('Alpha', ['api']);
    const beta = engine.addTask('Beta', ['ui']);
    engine.launch(beta.workstream.id);
    engine.launch(alpha.workstream.id);
    await waitFor(
      () =>
        ws(alpha.workstream.id).state === 'QUEUED' && !engine.runner.isRunning(alpha.workstream.id),
    );

    // The run stopped, so the scheduler's sweep (the engine runs it as the lane frees) parks it.
    await waitFor(() => activeClaims(engine.store.db, alpha.workstream.id).length === 0);

    // Both files are on its lane, out of the folder; the kept work records the claim that owns them.
    const lane = `10db/lane/${alpha.workstream.id.slice(-8)}`;
    expect(repoGit('ls-tree', '-r', '--name-only', lane)).toContain('src/api/b.txt');
    expect([inFolder('src/api/a.txt'), inFolder('src/api/b.txt')]).toEqual([false, false]);
    expect(getTaskKeptWork(engine.store.db, alpha.task.id)?.claims).toEqual([
      { kind: 'area', name: 'api' },
    ]);
    expect(activeClaims(engine.store.db, alpha.workstream.id)).toEqual([]);

    // The other run takes the area and its step ends clean: it was never charged for the files.
    engine.adapter.signal('alpha-parked');
    await waitFor(() => ws(beta.workstream.id).state === 'DONE');
    expect(listSessions(engine.store.db, beta.workstream.id)).toHaveLength(1);

    // The restart puts both files back before its session begins.
    engine.launch(alpha.workstream.id);
    await waitFor(() => listSessions(engine.store.db, alpha.workstream.id).length === 2);
    await waitFor(() => inFolder('src/api/a.txt') && inFolder('src/api/b.txt'));
    engine.adapter.signal('alpha-back');
    await engine.runner.cancel(alpha.workstream.id);
  });

  describe('while a first launch waits for its before picture', () => {
    it('starts no session until the wait ends, and then on the account the project moved to', async () => {
      const wait = Promise.withResolvers<undefined>();
      const asked: string[] = [];
      engine = await createTestEngine(
        { Alpha: [[turn], [turn]] },
        {},
        {
          awaitBeforePicture: (task) => {
            asked.push(task.id);
            return wait.promise;
          },
        },
      );
      const { task, workstream } = engine.addTask('Alpha');
      const first = engine.project.accountId;
      engine.launch(workstream.id);
      await waitFor(() => asked.length > 0);
      expect(asked).toEqual([task.id]);
      expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
      const other = seedAccount(engine.store, {
        kind: 'claude_subscription',
        label: 'Second plan',
      });
      engine.state.write((ctx) => {
        patchAccount(ctx, other.id, { expectedIdentity: 'second@example.com' });
        patchProject(ctx, engine.project.id, { accountId: other.id });
      });
      wait.resolve(undefined);
      await engine.runner.idle();
      if (engine.adapter.prompts.length === 0) {
        engine.launch(workstream.id);
        await engine.runner.idle();
      }
      expect(engine.adapter.prompts.map((p) => p.accountId)).not.toContain(first);
      expect(engine.adapter.prompts[0]?.accountId).toBe(other.id);
    });
  });

  describe('when the hold comes on after a lane went past it', () => {
    it('starts no session while the Mac is overloaded or after waiting for its turn to start, gives the turn back, says the lane is parked only meanwhile, then runs it as usual', async () => {
      const fake = fakeHold(false);
      const waits = heldWaits();
      const logs = captureLogs();
      engine = await createTestEngine(
        { Alpha: [[turn]], Beta: [[turn]] },
        {},
        { hold: fake.hold, holdWaits: waits.waits, logger: logs.logger },
      );

      // The hold is on when the lane launches.
      fake.begin();
      const overloaded = engine.addTask('Alpha').workstream;
      expect(engine.runner.isParked(overloaded.id)).toBe(false);
      engine.launch(overloaded.id);
      await waitFor(() => fake.asked.length > 0);
      await waitFor(() => fake.parked() === 1);
      expect(engine.runner.isParked(overloaded.id)).toBe(true);
      // The lane says which hold it waits at and since when, and the log says it did not start.
      expect(waits.held[overloaded.id]).toEqual({ kind: 'overload', since: HELD_SINCE });
      expect(
        logs.lines().find((line) => String(line['msg']).startsWith('session held, not started')),
      ).toMatchObject({ workstreamId: overloaded.id, hold: 'overload' });
      expect(listSessions(engine.store.db, overloaded.id)).toEqual([]);
      expect(engine.adapter.prompts).toHaveLength(0);
      fake.release();
      await engine.runner.idle();
      expect(waits.held[overloaded.id]).toBeUndefined();
      expect(waits.ended).toContain(overloaded.id);
      expect(engine.runner.isParked(overloaded.id)).toBe(false);
      expect(ws(overloaded.id).state).toBe('DONE');
      expect(listSessions(engine.store.db, overloaded.id)).toHaveLength(1);

      // The hold comes on while the lane waits for its turn to start.
      const accountId = engine.project.accountId;
      const anotherStart = await engine.startGate.acquire(accountId);
      const { workstream } = engine.addTask('Beta');
      engine.launch(workstream.id);
      await waitFor(() => engine.startGate.waiting(accountId) === 1);
      fake.begin();
      anotherStart();
      await waitFor(() => fake.parked() === 1);
      expect(listSessions(engine.store.db, workstream.id)).toEqual([]);
      expect(engine.startGate.waiting(accountId)).toBe(0);
      fake.release();
      await engine.runner.idle();
      expect(ws(workstream.id).state).toBe('DONE');
      expect(listSessions(engine.store.db, workstream.id)).toHaveLength(1);
    });

    /** A task whose lane takes one of the given gate slots once its session ends. */
    async function laneBehindGate(
      hold: Hold,
      slots: GateSlots,
      extra: { holdWaits?: ReturnType<typeof heldWaits>['waits']; logger?: Logger } = {},
    ) {
      const gate = limitGates(createGateRunner({ sandbox: null, logger: silentLogger }), {
        slots,
        clock: new ManualClock(),
        logger: silentLogger,
      });
      engine = await createTestEngine({ Alpha: [[turn]] }, {}, { hold, gate, ...extra });
      return engine.addTask('Alpha').workstream;
    }

    // Also: the lane asked for its gate before the same command timed out elsewhere, and starts after
    // it, so it gets the raised deadline.
    it('starts no gate after waiting for a slot, keeps no slot while it is held, and logs it held, then started', async () => {
      const fake = fakeHold(false);
      const slots = createGateSlots(1);
      const waits = heldWaits();
      const logs = captureLogs();
      const workstream = await laneBehindGate(fake.hold, slots, {
        holdWaits: waits.waits,
        logger: logs.logger,
      });
      const anotherGate = await slots.acquire();
      engine.launch(workstream.id);
      await waitFor(() => slots.waiting === 1);
      const { id: projectId, gateCommand } = engine.project;
      engine.state.write((w) => {
        w.emit({
          type: EventType.GateFinished,
          entityType: 'batch',
          entityId: mintId('Batch'),
          data: {
            projectId,
            command: gateCommand,
            exitCode: 124,
            durationMs: 32_000,
            aborted: false,
            timedOut: true,
            timeoutMs: 32_000,
          },
        });
      });
      fake.begin();
      anotherGate?.release();
      await waitFor(() => fake.parked() === 1);
      expect(slots.busy).toBe(0);
      expect(gatesStarted()).toBe(0);
      expect(ws(workstream.id).state).toBe('VERIFYING');
      // Held is not started: the log says the gate is held, and the lane says which hold.
      const gateLines = () =>
        logs.lines().filter((line) => /^gate (held|started)/.test(String(line['msg'])));
      expect(gateLines().map((line) => line['msg'])).toEqual([
        'gate held, not started: the Mac is overloaded',
      ]);
      expect(waits.held[workstream.id]).toEqual({ kind: 'overload', since: HELD_SINCE });
      // The held run keeps its own note, apart from the log its gate writes once it runs.
      const note = join(engine.dataDir, 'logs', 'gate', `${workstream.id}-1-held.log`);
      expect(readFileSync(note, 'utf8')).toContain('held: the Mac is overloaded');
      fake.release();
      await engine.runner.idle();
      expect(gatesStarted()).toBe(1);
      expect(gateLines().map((line) => line['msg'])).toEqual([
        'gate held, not started: the Mac is overloaded',
        'gate started',
      ]);
      expect(ws(workstream.id).state).toBe('DONE');
      const ran = listEventsAfter(engine.store.db, 0, 1000).find(
        (e) => e.entityId === workstream.id && e.type === EventType.GateFinished,
      );
      expect(ran?.data).toMatchObject({ timeoutMs: 48_000 });
    });

    it('leaves a lane held at its gate verifying at shutdown, for recovery to run the gate', async () => {
      const fake = fakeHold(false);
      const slots = createGateSlots(1);
      const workstream = await laneBehindGate(fake.hold, slots);
      const anotherGate = await slots.acquire();
      engine.launch(workstream.id);
      await waitFor(() => slots.waiting === 1);
      fake.begin();
      anotherGate?.release();
      await waitFor(() => fake.parked() === 1);
      await engine.runner.stopAll('shutdown');
      expect(ws(workstream.id)).toMatchObject({
        state: 'VERIFYING',
        nextAction: { kind: 'verify' },
      });
      expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
    });
  });

  it('resets the crash count once a session makes progress, retries crashes as resume, then fresh, fails after the limit with a flag, and hands the builder’s retry note to the next session', async () => {
    const crash = { do: 'crash' as const, message: 'boom' };
    engine = await createTestEngine({
      Alpha: [[crash], [crash], [crash], [crash], [turn]],
      Beta: [[crash], [write('src/api/a.txt'), commit('op-reset-0001', ['src/api/a.txt']), turn]],
    });
    const progress = engine.addTask('Beta').workstream;
    engine.launch(progress.id);
    await engine.runner.idle();
    expect(ws(progress.id).recoveryAttempts).toBe(1);
    engine.launch(progress.id);
    await engine.runner.idle();
    expect(ws(progress.id)).toMatchObject({ state: 'DONE', recoveryAttempts: 0 });

    const { workstream } = engine.addTask('Alpha');
    const kinds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      engine.launch(workstream.id);
      await engine.runner.idle();
      kinds.push(
        ws(workstream.id).state === 'QUEUED'
          ? ws(workstream.id).nextAction.kind
          : ws(workstream.id).state,
      );
    }
    expect(kinds).toEqual(['resume', 'start', 'resume', 'FAILED']);
    expect(ws(workstream.id).failureKind).toBe('session_failed');
    expect(listInbox(engine.store.db, { states: ['OPEN'] }).map((i) => i.kind)).toEqual(['flag']);
    engine.retry(workstream.id, 'The fixture server needs port 4100.');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(engine.adapter.prompts.at(-1)?.prompt).toContain(
      'The builder sent the work back: The fixture server needs port 4100.',
    );
  });

  it('briefs a session with the policy in scope, logs emergency compaction as a deviation and re-sends the context pack, and records the pack at start and after compaction', async () => {
    engine = await createTestEngine({
      Alpha: [
        [
          { do: 'compact' },
          { do: 'await_message', contains: '- [testing.no-sleeps] Never sleep in tests' },
          turn,
        ],
      ],
    });
    engine.state.write((ctx) =>
      insertPrinciple(ctx, {
        target: { scope: 'project', projectId: engine.project.id },
        statement: 'Never sleep in tests',
        kind: 'policy',
        topicKey: 'testing.no-sleeps',
        status: 'confirmed',
        sourceId: insertSource(ctx, 'builder', {}),
        sourceQuote: null,
        speaker: 'me',
        confirmedBy: 'me',
      }),
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id).state).toBe('DONE');
    expect(engine.store.db.select().from(schema.deviations).all()).toHaveLength(1);
    expect(
      engine.adapter.sent.map((m) => m.text).filter((t) => t.includes('context pack')),
    ).toHaveLength(1);
    expect(engine.adapter.prompts[0]?.prompt).toContain(
      '- [testing.no-sleeps] Never sleep in tests',
    );
    const packed = listEventsAfter(engine.store.db, 0, 1000).filter(
      (e) => e.type === 'context.packed',
    );
    expect(packed.map((e) => e.data['reason'])).toEqual(['start', 'compaction']);
    expect(packed[0]?.data).toMatchObject({
      workstreamId: workstream.id,
      budget: 1500,
      dropped: { policies: 0, heuristics: 0, decisions: 0 },
    });
    expect(packed[1]?.data).toMatchObject({
      budget: 1500,
      principles: packed[0]?.data['principles'],
    });
  });
});
