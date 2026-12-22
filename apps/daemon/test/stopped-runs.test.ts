import { InboxState, InboxKind, isWaitingCard, type WorkstreamId } from '@10db/contracts';
import { listEventsAfter, listInbox, listSessions } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createStoppedRuns, type StoppedRuns, type StopQuestion } from '../src/delivery';
import { createGit } from '../src/git';
import { silentLogger } from '../src/log';
import type { FakeScriptBook } from '../src/sessions';
import { readStoppedRun, retryWorkstream } from '../src/team';
import { createTestEngine, type TestEngine } from './engine';
import { waitFor } from './fixtures';
import { commit, runnerScenario, turn, write } from './runner-scenario';

let engine: TestEngine;
const { ws } = runnerScenario(() => engine);
let stopped: StoppedRuns | null = null;
afterEach(async () => {
  await stopped?.stop();
  stopped = null;
});

const NOTE = 'The list is drawn before the rows load: wait for them.';
const DIAGNOSIS = JSON.stringify({
  move: 'rebuild',
  why: 'The list never shows its rows.',
  note: NOTE,
});

const build = (opId: string) => [
  write('src/api/a.txt', opId),
  commit(opId, ['src/api/a.txt']),
  turn,
];
const verdict = (opId: string, of: 'approve' | 'reject') => [
  {
    do: 'mcp' as const,
    tool: 'complete_step',
    args: {
      opId,
      summary: 'The empty state has no rows.',
      verdict: of,
      ...(of === 'reject'
        ? { findings: [{ blocking: true, text: 'The empty state has no rows.', fromFix: true }] }
        : {}),
    },
  },
  turn,
];
/** A build that plans first commits nothing until its plan is recorded. */
const plan = {
  do: 'mcp' as const,
  tool: 'complete_step',
  args: { opId: 'op-stop-plan', summary: '1. Wait for the rows.', verdict: null },
};
/** Built, rejected, fixed and rejected again, which is every round a Standard task has. */
const REJECTED_TWICE = [
  build('op-stop-0001'),
  verdict('op-stop-0002', 'reject'),
  build('op-stop-0003'),
  verdict('op-stop-0004', 'reject'),
];

/** What the daemon wires, with the diagnosis answered by `ask`. */
function finishing(ask: Extract<StopQuestion, { kind: 'ready' }>['ask']): StoppedRuns {
  stopped = createStoppedRuns({
    state: engine.state,
    git: createGit(),
    clock: engine.clock,
    logger: silentLogger,
    question: () => ({ kind: 'ready', ask }),
    retry: (id, options) => {
      retryWorkstream(engine.state, id, undefined, null, options);
    },
    park: (id, parked) => {
      engine.runner.parkStoppedRun(id, parked);
    },
    parked: () => undefined,
  });
  return stopped;
}

async function runUntilStopped(id: WorkstreamId): Promise<void> {
  while (ws(id).state === 'QUEUED') {
    engine.launch(id);
    await engine.runner.idle();
  }
}

async function stopsAtItsReview(script: FakeScriptBook[string]): Promise<WorkstreamId> {
  engine = await createTestEngine({ Alpha: script });
  const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
  await runUntilStopped(workstream.id);
  expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'rejected_at_limit' });
  return workstream.id;
}

const cards = () =>
  listInbox(engine.store.db, { states: [InboxState.Open] }).filter(
    (i) => i.kind === InboxKind.Flag,
  );

describe('a run its review stopped', () => {
  // Value: protects=10db finishes a stopped run by itself, with the diagnosis in hand and one model up;
  // fails_when=it raises a card first, retries blind or on the same model, or calls its own retry the builder's;
  // why_new=core recovery: 10db starts work by itself; no_claim=that a real model's diagnosis is right.
  it('is tried again with what stopped it, planning first on a stronger model, and finishes with no card', async () => {
    const id = await stopsAtItsReview([
      ...REJECTED_TWICE,
      [plan, ...build('op-stop-0005')],
      verdict('op-stop-0006', 'approve'),
    ]);
    expect(cards()).toEqual([]);
    const model = ws(id).steps[0]?.model;

    let asked = '';
    finishing((prompt) => {
      asked = prompt;
      return Promise.resolve(DIAGNOSIS);
    }).check(id);
    await waitFor(() => ws(id).state === 'QUEUED');
    expect(asked).toContain('BLOCKING');
    expect(asked).toContain('+op-stop-0003');
    expect(ws(id).steps[0]).toMatchObject({ plansFirst: true });
    expect(ws(id).steps[0]?.model).not.toBe(model);

    await runUntilStopped(id);
    expect(ws(id).state).toBe('DONE');
    expect(engine.adapter.prompts[4]?.prompt).toContain(NOTE);
    expect(cards()).toEqual([]);
    const reasons = listEventsAfter(engine.store.db, 0, 1000).map((e) => e.data['reason']);
    expect(reasons).toContain('10db tried again');
    expect(reasons).not.toContain('retried by the builder');
  });

  // Value: protects=two tries bound what 10db spends, and code that did not change is not reviewed again;
  // fails_when=a third try starts, an unchanged build is reviewed, or the parked run asks the builder;
  // why_new=core recovery: 10db starts work by itself; no_claim=what the Inbox draws.
  it('is parked quietly after two tries that changed nothing, neither of them reviewed', async () => {
    const id = await stopsAtItsReview([...REJECTED_TWICE, [turn], [turn]]);
    const runs = finishing(() => Promise.resolve(DIAGNOSIS));
    for (const tries of [1, 2]) {
      runs.check(id);
      await waitFor(() => ws(id).state === 'QUEUED');
      expect(readStoppedRun(engine.store.db, id)?.tries).toHaveLength(tries);
      await runUntilStopped(id);
      expect(ws(id)).toMatchObject({ state: 'FAILED', stepIndex: 1 });
      expect(listSessions(engine.store.db, id)).toHaveLength(4 + tries);
      expect(cards()).toEqual([]);
    }
    runs.check(id);
    await waitFor(() => cards().length > 0);
    expect(ws(id).state).toBe('FAILED');
    expect(cards()).toHaveLength(1);
    expect(cards().every(isWaitingCard)).toBe(true);
    expect(cards()[0]).toMatchObject({
      title: "10db couldn't finish a task",
      detail: { brief: { happened: 'The list never shows its rows.' } },
    });
  });

  // Value: protects=a restart neither loses a stopped run nor tries it twice, and someone else's retry wins;
  // fails_when=a run due at the stop is left with no card and no try, or a retry by someone else keeps 10db's tries;
  // why_new=core recovery: 10db starts work by itself; no_claim=the whole daemon's start order.
  it('is tried once after a restart cut its question short, and is left alone once someone else retried it', async () => {
    const id = await stopsAtItsReview([...REJECTED_TWICE, [turn], [turn]]);
    let asked = false;
    const cutShort = finishing((_prompt, { signal }) => {
      asked = true;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new Error('withdrawn'));
        });
      });
    });
    cutShort.start();
    await waitFor(() => asked);
    await cutShort.stop();
    expect(ws(id).state).toBe('FAILED');

    finishing(() => Promise.resolve(DIAGNOSIS)).start();
    await waitFor(() => ws(id).state === 'QUEUED');
    expect(readStoppedRun(engine.store.db, id)?.tries).toHaveLength(1);

    await runUntilStopped(id);
    let answer: (text: string) => void = () => undefined;
    const late = finishing(
      () =>
        new Promise((resolve) => {
          answer = resolve;
          engine.retry(id, 'Use the new list.');
        }),
    );
    late.check(id);
    await waitFor(() => ws(id).state === 'QUEUED');
    answer(DIAGNOSIS);
    await late.stop();
    expect(readStoppedRun(engine.store.db, id)).toMatchObject({ state: 'theirs', tries: [] });
    expect(ws(id).nextAction).toMatchObject({ kind: 'fix' });
  });

  // Value: protects=a run whose checks keep failing is finished by 10db, from the check's own output;
  // fails_when=it raises a card first, or its try starts without the output or on the same model;
  // why_new=core recovery: 10db starts work by itself; no_claim=that a real model fixes the check.
  it('is tried again with the output of the check that kept failing, and finishes with no card', async () => {
    engine = await createTestEngine(
      { Alpha: [build('op-stop-0001'), [turn], [turn], [turn], build('op-stop-0005')] },
      { gateCommand: "grep -q op-stop-0005 src/api/a.txt || { echo 'error: no rows'; exit 2; }" },
    );
    const { workstream } = engine.addTask('Alpha', ['api'], [], { flow: 'quick' });
    await runUntilStopped(workstream.id);
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
    expect(cards()).toEqual([]);
    const model = ws(workstream.id).steps[0]?.model;

    let asked = '';
    finishing((prompt) => {
      asked = prompt;
      return Promise.resolve(JSON.stringify({ move: 'fix', why: 'No rows.', note: NOTE }));
    }).check(workstream.id);
    await waitFor(() => ws(workstream.id).state === 'QUEUED');
    expect(asked).toContain('error: no rows');
    expect(ws(workstream.id).steps[0]?.model).not.toBe(model);

    await runUntilStopped(workstream.id);
    expect(ws(workstream.id).state).toBe('DONE');
    const told = engine.adapter.prompts.at(-1)?.prompt;
    expect(told).toContain('error: no rows');
    expect(told).toContain(NOTE);
    expect(cards()).toEqual([]);
  });
});
