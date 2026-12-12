import { getWorkstream, listJudgeCalls, listTasks, patchJudgeConfig } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

const turn = { do: 'turn_complete' as const };
const implement = (opId: string) => [
  {
    do: 'tool' as const,
    toolName: 'Write',
    input: { file_path: `src/api/${opId}.txt`, content: opId },
  },
  {
    do: 'mcp' as const,
    tool: 'commit',
    args: { opId, paths: [`src/api/${opId}.txt`], message: 'feat: add a file' },
  },
  turn,
];
const NAMING = 'The helper is named after how it works, not what it answers';
const reject = (opId: string, newRisk?: 'security') => [
  {
    do: 'mcp' as const,
    tool: 'complete_step',
    args: {
      opId,
      summary: `1. ${NAMING}`,
      verdict: 'reject',
      findings: [
        { blocking: true, location: 'src/api/a.ts:3', text: NAMING, ...(newRisk && { newRisk }) },
      ],
    },
  },
  turn,
];

/** A fake OpenRouter that answers every yes/no question with `yes`, and keeps the ids it was asked. */
function openRouterSaying(yes: number) {
  const asked: string[][] = [];
  const fetchFake: typeof fetch = (_input, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      questions?: Record<string, unknown>;
    };
    const ids = Object.keys(body.questions ?? {});
    asked.push(ids);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          model: 'typesafe/jev-1.13-20260917',
          answers: Object.fromEntries(ids.map((id) => [id, { type: 'noul', noul: yes }])),
          usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
  return { asked, openRouter: { fetch: fetchFake } };
}

/** Builds, then reviews once with `review`: the run as it stands after the rejection was handled. */
async function rejectedOnce(yes: number, review: ReturnType<typeof reject>) {
  const world = openRouterSaying(yes);
  engine = await createTestEngine(
    { Alpha: [implement('op-fs-build'), review] },
    { delivery: 'local', gateCommand: 'true', changedCheckCommand: 'true' },
    {},
    { openRouter: world.openRouter },
  );
  engine.state.write((ctx) =>
    patchJudgeConfig(ctx, { decisions: { test_value: { enabled: false } } }),
  );
  const { workstream, task } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
  for (let i = 0; i < 2; i += 1) {
    engine.launch(workstream.id);
    await engine.runner.idle();
  }
  const calls = listJudgeCalls(engine.store.db, 100).filter((c) => c.decision === 'finding_sort');
  const filed = listTasks(engine.store.db, engine.project.id).filter((t) => t.id !== task.id);
  return { world, task, calls, filed, ws: getWorkstream(engine.store.db, workstream.id) };
}

describe("the judge sorting a review's blocking findings", () => {
  it('ships with each blocker filed as a follow-up when every one can wait, without a send-back', async () => {
    const { task, calls, filed, ws } = await rejectedOnce(0.95, reject('op-fs-review-1'));
    expect(ws.state).toBe('DONE');
    expect(ws.steps[1]?.sentBack).toBe(0);
    expect(filed.map((t) => t.title)).toEqual([NAMING]);
    expect(filed[0]?.description).toContain('src/api/a.ts:3');
    expect(filed[0]?.description).toContain(task.title);
    expect(ws.steps[1]?.result).toMatchObject({
      verdict: 'reject',
      followUps: [{ taskId: filed[0]?.id, title: NAMING }],
    });
    expect(calls).toMatchObject([{ answer: 'follow_up', outcome: 'acted', taskId: task.id }]);
  });

  it.each([
    { yes: 0.05, outcome: 'acted' },
    { yes: 0.5, outcome: 'below_floor' },
  ])('sends the work back at $yes, and logs the call as $outcome', async ({ yes, outcome }) => {
    const { calls, filed, ws } = await rejectedOnce(yes, reject('op-fs-review-2'));
    expect(ws).toMatchObject({ state: 'QUEUED', stepIndex: 0, nextAction: { kind: 'revise' } });
    expect(filed).toEqual([]);
    expect(calls).toMatchObject([{ answer: 'fix_now', outcome }]);
  });

  it('asks nothing about a new security problem: it goes back to be fixed', async () => {
    const { world, filed, ws } = await rejectedOnce(0.95, reject('op-fs-review-3', 'security'));
    expect(ws).toMatchObject({ stepIndex: 0, nextAction: { kind: 'revise' } });
    expect(filed).toEqual([]);
    expect(world.asked).toEqual([]);
  });
});
