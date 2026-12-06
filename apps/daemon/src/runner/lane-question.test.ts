import { EventType, type WorkstreamId } from '@10db/contracts';
import {
  assumptionOfCard,
  getWorkstream,
  insertPerson,
  listInbox,
  setRoutingRules,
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

const ask = {
  do: 'mcp',
  tool: 'ask_human',
  args: {
    opId: 'op-lane-ask-0001',
    category: 'product',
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
    const results = engine.adapter.observations
      .filter((o) => o.kind === 'mcp_result' && o.detail['tool'] === 'ask_human')
      .map((o) => JSON.parse(String(o.detail['text'])) as Record<string, unknown>);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ answer: 'Yes', assumed: true });
    expect(results[1]).toEqual(results[0]);

    const cards = listInbox(engine.store.db, { states: ['OPEN'] });
    expect(cards).toHaveLength(1);
    const [card] = cards;
    if (card === undefined) throw new Error('no card');
    expect(card).toMatchObject({ assignees: ['mark'], recommendation: 'Yes' });
    expect(card.body).toContain('went ahead assuming Yes. To undo: Remove the tax line');
    expect(card.options.map((o) => o.label)).toEqual(['Yes', 'No']);
    expect(assumptionOfCard(engine.store.db, card.id)).toMatchObject({
      assumed: 'Yes',
      outcome: 'open',
    });
  });
});
