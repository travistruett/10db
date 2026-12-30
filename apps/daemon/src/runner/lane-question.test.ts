import { CARD_BODY_CUT_NOTE, CARD_BODY_MAX, EventType, type WorkstreamId } from '@10db/contracts';
import {
  assumptionOfCard,
  getWorkstream,
  projectMetrics,
  insertPerson,
  listDecisions,
  listInbox,
  setRoutingRules,
  withdrawDecision,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { waitFor } from '../../test/fixtures';
import type { FakeScriptBook } from '../sessions';

let engine: TestEngine;
afterEach(async () => {
  await engine.close();
});

const ws = (id: WorkstreamId) => getWorkstream(engine.store.db, id);

/** What each `ask_human` call of the engine's lanes returned, oldest first. */
const askResults = () =>
  engine.adapter.observations
    .filter((o) => o.kind === 'mcp_result' && o.detail['tool'] === 'ask_human')
    .map((o) => JSON.parse(String(o.detail['text'])) as Record<string, unknown>);

const ask = {
  do: 'mcp',
  tool: 'ask_human',
  args: {
    opId: 'op-lane-ask-0001',
    category: 'product',
    topic: 'Tax',
    question: 'Charge tax?',
    options: [
      { label: 'Yes', description: '' },
      { label: 'No', description: '' },
    ],
    assume: 'Yes',
    undo: 'Remove the tax line',
  },
} as const;

// Escaped bug: a lane's product question routed to a stakeholder parked the run for 21.5 hours.
describe('a lane question routed to a person', () => {
  it('goes ahead on its assumption, raises one card and records one assumption', async () => {
    const book: FakeScriptBook = { Alpha: [[ask, ask, { do: 'turn_complete' }]] };
    engine = await createTestEngine(book);
    const mark = engine.store.write((ctx) =>
      insertPerson(ctx, {
        handle: 'mark',
        name: 'Mark',
        slack: [{ teamId: 'T1', userId: 'U1', sendMode: 'review', dailyLimit: 10 }],
      }),
    ).value;
    engine.store.write((ctx) =>
      setRoutingRules(ctx, engine.project.id, {
        rules: [{ category: 'product', area: null, personId: mark.id }],
      }),
    );
    const states: string[] = [];
    engine.bus.subscribe((event) => {
      const to = event.data['to'];
      if (event.type === EventType.WorkstreamChanged && typeof to === 'string') states.push(to);
    });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => ws(workstream.id).state === 'DONE');

    expect(states).not.toContain('WAITING_HUMAN');
    const results = askResults();
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ answer: 'Yes', assumed: true });
    expect(results[1]).toEqual(results[0]);

    const cards = listInbox(engine.store.db, { states: ['OPEN'] });
    expect(cards).toHaveLength(1);
    const [card] = cards;
    if (card === undefined) throw new Error('no card');
    expect(card).toMatchObject({ assignees: ['mark'], recommendation: 'Yes' });
    expect(card.title).toBe('Went ahead with “Yes”');
    expect(card.body).toContain('went ahead assuming Yes. To undo: Remove the tax line');
    expect(card.options.map((o) => o.label)).toEqual(['Yes', 'No']);
    expect(assumptionOfCard(engine.store.db, card.id)).toMatchObject({
      assumed: 'Yes',
      outcome: 'open',
    });
  });

  it('titles a 200-word question with its topic and first sentence, and keeps the whole question in the body', async () => {
    // Words of an ordinary length: the question alone is longer than the ceiling on a card's body.
    const question = `Should checkout charge tax on every order? ${'orders '.repeat(191)}end here.`;
    expect(question.split(' ')).toHaveLength(200);
    expect(question.length).toBeGreaterThan(CARD_BODY_MAX);
    const long = {
      ...ask,
      args: {
        ...ask.args,
        question,
        consequences: 'Every invoice changes.',
        oneWayDoor: true,
        assume: undefined,
        undo: undefined,
      },
    };
    engine = await createTestEngine({ Alpha: [[long, { do: 'turn_complete' }]] });
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await waitFor(() => ws(workstream.id).state === 'DONE');

    const [card] = listInbox(engine.store.db, { states: ['OPEN'] });
    if (card === undefined) throw new Error('no card');
    expect(card.title.length).toBeLessThanOrEqual(80);
    expect(card.title).toBe('Tax: Should checkout charge tax on every order?');
    expect(card.body).toBe(`${question}\n${CARD_BODY_CUT_NOTE}`);
  });
});

describe('a lane question the builder has answered before', () => {
  const asks = (opId: string) => [
    [{ ...ask, args: { ...ask.args, opId } }, { do: 'turn_complete' } as const],
  ];
  const run = async (title: string, area: string) => {
    const { workstream } = engine.addTask(title, [area]);
    engine.launch(workstream.id);
    await waitFor(() => ws(workstream.id).state === 'DONE');
  };
  const openCards = () => listInbox(engine.store.db, { states: ['OPEN'] });

  it("gets the builder's answer with no card, until the decision is withdrawn", async () => {
    engine = await createTestEngine(
      {
        Alpha: asks('op-lane-ask-alpha'),
        Beta: asks('op-lane-ask-beta1'),
        Gamma: asks('op-lane-ask-gamma'),
      },
      {
        answerFromRecords: true,
        areas: ['one', 'two', 'three'].map((name) => ({ name, globs: [`src/${name}/**`] })),
      },
    );
    await run('Alpha', 'one');
    const [first] = openCards();
    if (first === undefined) throw new Error('no card');
    engine.inbox.answer(first.id, { choice: 'No' });

    await run('Beta', 'two');
    expect(askResults()[1]).toMatchObject({ answer: 'No', assumed: false });
    expect(openCards().filter((c) => c.body.startsWith('Charge tax?'))).toEqual([]);
    // The builder's one answer is counted, and the question answered from it asked nothing of them.
    const { now } = projectMetrics(engine.store.db, engine.project.id, engine.clock.now(), 7);
    expect(now).toMatchObject({ cardsRaised: 1, cardsAnswered: 1 });

    const [decision] = listDecisions(engine.store.db, { projectId: engine.project.id });
    if (decision === undefined) throw new Error('no decision');
    // Knowledge keeps the lane's own question, not the card's "Went ahead: …" title.
    expect(decision.question).toBe('Charge tax?');
    engine.state.write((ctx) => {
      withdrawDecision(ctx, decision.id, { by: 'builder', reason: 'Changed my mind' });
    });
    await run('Gamma', 'three');
    expect(askResults()[2]).toMatchObject({ answer: 'Yes', assumed: true });
    expect(openCards().filter((c) => c.body.startsWith('Charge tax?'))).toHaveLength(1);
  });
});
