import {
  InboxItemDto,
  InboxState,
  mintId,
  SendState,
  type InboxItemId,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryCount } from '../query-count';
import * as schema from '../schema';
import { insertInboxItem, listInbox } from './inbox';
import { sendForCard } from './stakeholder-sends';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

/** An open card with a failed send and then a live one, each with a recipient, so both reads have work to do. */
function cardWithSends(projectId: ProjectId, n: number): InboxItemId {
  return store.write((ctx) => {
    const card = insertInboxItem(ctx, {
      projectId,
      kind: 'question',
      title: `Question ${String(n)}`,
      body: '',
      options: [],
      recommendation: null,
      category: 'design',
      urgency: 'normal',
      detail: null,
      foldKey: null,
      targets: [],
    });
    for (const [state, createdAt] of [
      [SendState.Failed, '2026-01-01T00:00:00.000Z'],
      [SendState.Sent, '2026-01-02T00:00:00.000Z'],
    ] as const) {
      const id = mintId('StakeholderSend');
      ctx.tx
        .insert(schema.stakeholderSends)
        .values({
          id,
          inboxItemId: card.id,
          state,
          text: 'hi',
          hits: [],
          createdAt,
          updatedAt: createdAt,
        })
        .run();
      ctx.tx
        .insert(schema.stakeholderSendPeople)
        .values({
          sendId: id,
          userId: `U${String(n)}`,
          personId: null,
          name: 'Ada',
          recipient: true,
          position: 0,
        })
        .run();
    }
    return card.id;
  }).value;
}

function queriesOfList(): number {
  const before = queryCount();
  listInbox(store.db, { states: [InboxState.Open] });
  return queryCount() - before;
}

describe('listInbox', () => {
  it('reads the same send for each card as sendForCard, in a number of queries that does not grow with the cards', () => {
    const project = seedProject(store);
    const ids = [1, 2].map((n) => cardWithSends(project.id, n));
    const few = queriesOfList();
    for (const n of [3, 4, 5, 6, 7, 8]) ids.push(cardWithSends(project.id, n));
    expect(queriesOfList()).toBe(few);

    const listed = listInbox(store.db, { states: [InboxState.Open] });
    expect(listed.map((card) => card.id).sort()).toEqual([...ids].sort());
    for (const card of listed) {
      expect(card.send).toEqual(sendForCard(store.db, card.id));
      expect(card.send?.state).toBe(SendState.Sent);
      expect(card.send?.people).toHaveLength(1);
    }
  });

  it('lists an open card whose stored answer label is past the bound, cut to fit the contract', () => {
    const project = seedProject(store);
    const long = `Move to Personal ChatGPT · someone@example.com · ${'9'.repeat(48)}`;
    store.write((ctx) =>
      insertInboxItem(ctx, {
        projectId: project.id,
        kind: 'flag',
        title: 'Plan is at 99% of its weekly limit',
        body: '',
        options: [{ label: long, description: 'Move there' }],
        recommendation: null,
        category: 'design',
        urgency: 'normal',
        detail: null,
        foldKey: null,
        targets: [],
      }),
    );
    const listed = listInbox(store.db, { states: [InboxState.Open] });
    expect(listed).toHaveLength(1);
    for (const card of listed) expect(InboxItemDto.safeParse(card).success).toBe(true);
  });
});
