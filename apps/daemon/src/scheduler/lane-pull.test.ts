import { InboxState, Rigor, type TaskDto } from '@10db/contracts';
import { insertTask, listInbox, listWorkstreams, patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus } from '../events';
import { createFolderHold } from '../folder-hold';
import { createGit } from '../git';
import { createAutoStartCards } from '../inbox';
import { silentLogger } from '../log';
import { createLanePull, createScheduler } from '../scheduler';
import { startTaskWithPlan } from '../team';
import { createTestEngine, type TestEngine } from '../../test/engine';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

/** A session that does one commit and ends. */
const finish = (name: string) => [
  [
    {
      do: 'tool' as const,
      toolName: 'Write',
      input: { file_path: `src/api/${name}.txt`, content: 'x' },
    },
    {
      do: 'mcp' as const,
      tool: 'commit',
      args: { opId: `op-${name}-001`, paths: [`src/api/${name}.txt`], message: `Commit ${name}` },
    },
    { do: 'turn_complete' as const },
  ],
];

describe('the lane pull', () => {
  it('starts one Ready task into a free lane, up to the day’s limit, and only while on', async () => {
    engine = await createTestEngine({ First: finish('first'), Refused: finish('refused') });
    const db = engine.store.db;
    const file = (title: string): TaskDto =>
      engine.state.write((ctx) =>
        insertTask(ctx, engine.project.id, {
          title,
          acceptanceCriteria: ['it works'],
          areas: ['api'],
          rigor: Rigor.Light,
        }),
      );
    let held = false;
    let refuse = true;
    let globalCap = 4;
    const tried: string[] = [];
    const caps = {
      get global() {
        return globalCap;
      },
    };
    const lanePull = createLanePull({
      state: engine.state,
      clock: engine.clock,
      caps,
      held: () => held,
      accounts: engine.accounts,
      ceiling: { reached: () => null, raise: () => undefined },
      cards: createAutoStartCards({ state: engine.state, inbox: engine.inbox }),
      joiningProblem: () => null,
      start: (task) => {
        tried.push(task.title);
        if (refuse && task.title === 'Refused') throw new Error('the checkout has changes');
        startTaskWithPlan(engine.state, task.id, { selfStarted: true, pulled: true });
      },
      logger: silentLogger,
    });
    const scheduler = createScheduler({
      folderHold: createFolderHold({ state: engine.state, bus: createEventBus() }),
      state: engine.state,
      clock: engine.clock,
      caps,
      instanceId: 'test-daemon',
      leaseMs: 60_000,
      tickMs: 2_000,
      logger: silentLogger,
      runner: engine.runner,
      accounts: { ...engine.accounts, prepare: () => undefined },
      branches: createGit(),
      onWrongBranch: () => undefined,
      onWorktreeMissing: () => undefined,
      keptWork: { ready: () => true },
      pull: () => {
        lanePull.run();
      },
    });
    const tick = async (): Promise<void> => {
      await scheduler.tick();
      await engine.runner.idle();
    };
    const runs = () => listWorkstreams(db, { projectId: engine.project.id });
    const turn = (autoStart: boolean, autoStartPerDay = 2) =>
      engine.state.write((ctx) =>
        patchProject(ctx, engine.project.id, { autoStart, autoStartPerDay }),
      );

    file('Refused');
    file('First');
    file('Second');
    file('Third');

    // Off until the builder turns it on.
    await tick();
    expect(runs()).toHaveLength(0);

    // A capacity hold and a full cap pull nothing.
    turn(true);
    held = true;
    await tick();
    held = false;
    globalCap = 0;
    await tick();
    globalCap = 4;
    expect(tried).toEqual([]);

    // A refused start is not tried again, and the next pass takes the task below it.
    await tick();
    expect(runs()).toHaveLength(0);
    await tick();
    expect(tried).toEqual(['Refused', 'First']);
    expect(runs()).toMatchObject([{ taskTitle: 'First', state: 'QUEUED' }]);
    expect(runs()[0]?.pulledAt).not.toBeNull();

    // Off: nothing new starts, and the run already started goes on.
    turn(false);
    await tick();
    await tick();
    expect(runs()).toMatchObject([{ taskTitle: 'First', state: 'DONE' }]);

    // On again, up to the day's limit of two, with one card however many ticks find it reached.
    refuse = false;
    turn(true);
    await tick();
    expect(tried.at(-1)).toBe('Refused');
    await tick();
    await tick();
    await tick();
    expect(runs()).toHaveLength(2);
    const cards = listInbox(db, { states: [InboxState.Open] }).filter((c) =>
      c.title.startsWith('Auto-start'),
    );
    expect(cards).toHaveLength(1);
  });
});
