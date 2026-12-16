import { GuestAdapter, mintId, ReviewLabel, type PersonId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  endReviewLink,
  getReviewLink,
  insertReviewLink,
  listReviewGenerations,
  setReviewGeneration,
  setReviewLinkState,
  toReviewLinkDto,
} from './review-links';
import type { Store } from './store';
import { insertPerson, removePerson } from './team';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;

beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

function shareWith(stakeholderId: PersonId | null) {
  const project = seedProject(store);
  return store.write((w) =>
    insertReviewLink(w, {
      projectId: project.id,
      passId: mintId('Pass'),
      taskId: mintId('Task'),
      route: '/settings',
      name: 'Sam',
      stakeholderId,
      label: ReviewLabel.parse('abcdefgh234567abcdijklmnop'),
      hostname: 'abcdefgh234567abcdijklmnop.10db.page',
      secretHash: 'ab'.repeat(32),
      url: 'https://x.example/#secret',
      passwordSet: false,
      commands: {
        build: 'make',
        start: 'serve',
        teardown: null,
        login: null,
        docker: false,
        browserHosts: [],
      },
      adapter: GuestAdapter.parse({}),
      expiresAt: '2026-12-05T00:00:00.000Z',
    }),
  ).value;
}

describe('a review link', () => {
  it('stays Ended once revoked, whatever a late build writes', () => {
    const { link } = shareWith(null);
    expect(link.following).toBe(false);
    expect(toReviewLinkDto(store.db, { ...link, following: true }).following).toBe(false);
    store.write((w) => endReviewLink(w, link.id));
    store.write((w) => setReviewGeneration(w, link.id, 1, { state: 'ended' }));
    const wrote = store.write((w) =>
      setReviewLinkState(w, link.id, { state: 'ready', failure: null, liveGeneration: 1 }),
    ).value;
    const generationWrote = store.write((w) =>
      setReviewGeneration(w, link.id, 1, { state: 'live', port: 4100 }),
    ).value;
    expect([wrote, generationWrote]).toEqual([false, false]);
    expect(getReviewLink(store.db, link.id)?.state).toBe('ended');
    expect(listReviewGenerations(store.db, link.id)[0]?.state).toBe('ended');
  });

  it('forgets its stakeholder when the person is removed', () => {
    const person = store.write((w) => insertPerson(w, { handle: 'sam', name: 'Sam' })).value;
    const { link } = shareWith(person.id);
    store.write((w) => {
      removePerson(w, person.id);
    });
    expect(getReviewLink(store.db, link.id)?.stakeholderId).toBeNull();
  });
});
