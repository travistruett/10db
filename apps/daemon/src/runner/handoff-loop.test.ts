import { getWorkstream, listEventsAfter, listSessions } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { handoffArgs } from '../../test/fixtures';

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

it('raises the line once after three context hand-offs that add nothing to an earlier commit, then fails the run on the fourth', async () => {
  engine = await createTestEngine({
    Alpha: [
      commitsThenHandsOff,
      readsAndHandsOff(1),
      readsAndHandsOff(2),
      readsAndHandsOff(3),
      // The relaxed session is not asked to hand off at 50%, only at 85%.
      [reading(10), reading(50), reading(90), handOff('op-loop-4'), turn],
      readsAndHandsOff(5),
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
});
