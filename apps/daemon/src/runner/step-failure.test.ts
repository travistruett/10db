import { getWorkstream, listInbox, listJudgeCalls } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

/** A fake OpenRouter that answers every one-of question with `choice`. */
function openRouterChoosing(choice: string, confidence: number) {
  const fetchFake: typeof fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          model: 'typesafe/jev-1.13-20260917',
          answers: {
            decision: {
              type: 'choice',
              choice,
              confidence,
              probabilities: { [choice]: confidence },
            },
          },
          usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  return { fetch: fetchFake };
}

/** One implement session whose check then fails, with the judge answering `choice`. */
async function failedOnce(choice: string, confidence: number) {
  engine = await createTestEngine(
    { Alpha: [[{ do: 'turn_complete' as const }]] },
    { gateCommand: 'test -f src/api/fixed.txt || { echo MISSING-FIXED-FILE; exit 2; }' },
    {},
    { openRouter: openRouterChoosing(choice, confidence) },
  );
  const { workstream, task } = engine.addTask('Alpha', ['api'], [], { flow: 'standard' });
  const planned = getWorkstream(engine.store.db, workstream.id).steps[0]?.model;
  engine.launch(workstream.id);
  await engine.runner.idle();
  const ws = getWorkstream(engine.store.db, workstream.id);
  const calls = listJudgeCalls(engine.store.db, 100).filter((c) => c.decision === 'step_failure');
  const cards = listInbox(engine.store.db, { states: ['OPEN'] });
  return { task, ws, calls, cards, planned };
}

describe('the judge choosing what a failed step does', () => {
  it('raises a card instead of retrying when it sends the failure to the builder', async () => {
    const { task, ws, calls, cards } = await failedOnce('ask_builder', 0.95);
    expect(ws).toMatchObject({ state: 'FAILED', failureKind: 'gate_failed' });
    expect(cards.map((c) => c.title.includes(task.title))).toEqual([true]);
    expect(cards[0]?.options.map((o) => o.label)).toEqual([
      'Spend More Attempts',
      'Change the Task',
      'Drop It',
    ]);
    // The card must not claim the tries ran out: this run had them all left but one.
    expect(JSON.stringify(cards[0])).toContain('chose to ask you');
    expect(JSON.stringify(cards[0])).not.toContain('used all the tries');
    expect(calls).toMatchObject([{ answer: 'ask_builder', outcome: 'acted', taskId: task.id }]);
  });

  it.each([
    { choice: 'retry', confidence: 0.95, outcome: 'acted', climbs: false },
    { choice: 'step_up', confidence: 0.95, outcome: 'acted', climbs: true },
    { choice: 'ask_builder', confidence: 0.5, outcome: 'below_floor', climbs: true },
  ])(
    'sends the work back on $choice at $confidence, and logs the call as $outcome',
    async ({ choice, confidence, outcome, climbs }) => {
      const { ws, calls, cards, planned } = await failedOnce(choice, confidence);
      expect(ws).toMatchObject({ state: 'QUEUED', attempt: 1, nextAction: { kind: 'fix' } });
      const step = ws.steps[0];
      expect(step?.model !== planned || step?.reason.includes('escalated')).toBe(climbs);
      expect(cards).toEqual([]);
      expect(calls).toMatchObject([{ answer: choice, outcome }]);
    },
  );
});
