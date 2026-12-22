import { briefOf, InboxState, RETRY_NOTE_DETAIL, RetryNote } from '@10db/contracts';
import { getWorkstream, insertTask, listEventsAfter, listInbox, listSessions } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { handoffArgs } from '../../test/fixtures';
import { BatchCardChoice, createBatchCardAnswers } from '../delivery';
import { createInboxService } from '../inbox';
import type { FakeScriptBook } from '../sessions';
import { builderNotesOf, retryWorkstream } from '../team';

// A step whose sessions only read and hand off on their context, changing nothing, is given room once and
// then stopped: the read-only loop that two 12-05 runs spent six minutes in.

let engine: TestEngine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

const reading = (percentage: number) => ({ do: 'context' as const, percentage });
const handOff = (opId: string) => ({
  do: 'mcp' as const,
  tool: 'write_handoff',
  args: handoffArgs(opId, 'Read the rest'),
});
const turn = { do: 'turn_complete' as const };
/** A session that does some work first: a hand-off lists the run's commits, so this one moves it on. */
const commitsThenHandsOff = [
  reading(10),
  { do: 'tool' as const, toolName: 'Write', input: { file_path: 'src/api/a.txt', content: 'x' } },
  {
    do: 'mcp' as const,
    tool: 'commit',
    args: { opId: 'op-loop-commit', paths: ['src/api/a.txt'], message: 'Work' },
  },
  reading(50),
  handOff('op-loop-0'),
  turn,
];
/** A session that reads past the briefed line and hands off, with no file written and no commit. */
const readsAndHandsOff = (n: number) => [
  reading(10),
  reading(50),
  handOff(`op-loop-${String(n)}`),
  turn,
];

it('raises the line once after three context hand-offs that add nothing to an earlier commit, then fails the run on the fourth, and a Retry on its card goes on from the hand-off without making 10db’s note the builder’s', async () => {
  engine = await createTestEngine({
    Alpha: [
      commitsThenHandsOff,
      readsAndHandsOff(1),
      readsAndHandsOff(2),
      readsAndHandsOff(3),
      // The relaxed session is not asked to hand off at 50%, only at 85%.
      [reading(10), reading(50), reading(90), handOff('op-loop-4'), turn],
      // The session the builder's Retry starts.
      [turn],
    ],
  });
  const { workstream } = engine.addTask('Alpha');
  engine.launch(workstream.id);
  await engine.runner.idle();
  const db = engine.store.db;

  const row = getWorkstream(db, workstream.id);
  expect.soft(row.state).toBe('FAILED');
  expect.soft(row.failureKind).toBe('handoff_loop');
  expect.soft(listSessions(db, workstream.id)).toHaveLength(5);
  const asked = listEventsAfter(db, 0, 1000)
    .filter((e) => e.type === 'workstream.changed' && e.entityId === workstream.id)
    .map((e) => e.data['reason'])
    .filter((reason) => typeof reason === 'string' && reason.startsWith('context at'));
  expect
    .soft(asked)
    .toEqual([
      'context at 50%',
      'context at 50%',
      'context at 50%',
      'context at 50%',
      'context at 90%',
    ]);

  // 10db tries a run its hand-offs stopped by itself first, so its card comes only once it has given up.
  expect.soft(listInbox(db, { states: [InboxState.Open] })).toEqual([]);
  engine.runner.parkStoppedRun(workstream.id, { why: 'It kept stopping.', needs: 'nothing' });
  const card = listInbox(db, { states: [InboxState.Open] }).find(
    (item) => item.detail?.[RETRY_NOTE_DETAIL] !== undefined,
  );
  if (card === undefined) throw new Error('the failed run raised no card with a retry note');
  // The last hand-off named no blocker, so its next action is not passed off as one.
  expect.soft(briefOf(card)?.happened).not.toContain('Read the rest');

  const { state } = engine;
  const noShip = (): never => {
    throw new Error('this card asks to ship nothing');
  };
  const inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onFlagAnswer: createBatchCardAnswers({
      retry: (id, note, context) => {
        retryWorkstream(state, id, note, null, { context });
      },
      shipper: { shipAnyway: noShip, shipWithout: noShip },
    }),
  });
  const { note } = RetryNote.parse(card.detail?.[RETRY_NOTE_DETAIL]);
  inbox.answer(card.id, { choice: BatchCardChoice.Retry, note });

  // Every judge reads a builder's note as their instruction, and this one quotes a session.
  expect.soft(builderNotesOf(db, workstream.id)).toEqual([]);
  expect.soft(getWorkstream(db, workstream.id).nextAction.kind).toBe('continue_from_handoff');
  engine.launch(workstream.id);
  await engine.runner.idle();
  const briefed = engine.adapter.prompts[5]?.prompt;
  expect.soft(briefed).toContain('Read the rest');
  expect.soft(briefed).toContain(note);
});

it('parks a step on the prerequisite it waits on after three hand-offs that changed nothing, instead of failing it', async () => {
  const script: FakeScriptBook['Alpha'] = [
    readsAndHandsOff(1),
    readsAndHandsOff(2),
    readsAndHandsOff(3),
  ];
  engine = await createTestEngine({ Alpha: script });
  const { task, workstream } = engine.addTask('Alpha');
  const prerequisite = engine.state.write((ctx) =>
    insertTask(ctx, task.projectId, {
      title: 'Make the account link open its account',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  );
  script.push([
    reading(10),
    {
      do: 'mcp',
      tool: 'wait_on_prerequisite',
      args: { opId: 'op-loop-wait', taskId: prerequisite.id, why: 'The link does not navigate' },
    },
    handOff('op-loop-4'),
    turn,
  ]);
  engine.launch(workstream.id);
  await engine.runner.idle();

  const row = getWorkstream(engine.store.db, workstream.id);
  expect.soft(row.failureKind).toBeNull();
  expect.soft(row.state).toBe('QUEUED');
  expect.soft(listSessions(engine.store.db, workstream.id)).toHaveLength(4);
});
