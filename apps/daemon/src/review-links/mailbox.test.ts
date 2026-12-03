import {
  GuestAdapter,
  mintId,
  REVIEW_V,
  ReviewInstallId,
  ReviewLabel,
  type ProjectId,
} from '@10db/contracts';
import {
  createTestStore,
  endReviewLink,
  insertReviewLink,
  schema,
  seedProject,
  type ReviewLinkRow,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { KeychainService, REVIEW_CONTROL_TOKEN_ACCOUNT, type Keychain } from '../environment';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createControlClient } from './control-client';
import { createMailbox, type Mailbox } from './mailbox';
import { createRouterSettings } from './router-settings';

const INSTALL = ReviewInstallId.parse('abcdefgh');
const ROUTER = 'https://control.review.test';
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** `n` in base32, `length` characters long. */
function base32(n: number, length: number): string {
  let out = '';
  for (let rest = n; out.length < length; rest = Math.floor(rest / 32))
    out = BASE32.charAt(rest % 32) + out;
  return out;
}

const labelOf = (n: number) => ReviewLabel.parse(`${INSTALL}${base32(n, 18)}`);
let notes = 0;
function note(label: string, send: number, extra: Record<string, unknown> = {}) {
  notes += 1;
  return {
    v: REVIEW_V,
    id: base32(notes, 16),
    label,
    sendId: `send-${String(send).padStart(4, '0')}`,
    generation: 1,
    receivedAt: '2026-11-28T09:00:00.000Z',
    route: '/settings',
    pick: null,
    text: 'The button is too far down.',
    ...extra,
  };
}

let state: StateStore;
let projectId: ProjectId;
let close: () => void;
let batch: unknown[];
let acks: unknown[];
let ackFails: boolean;
let mailbox: Mailbox;

beforeEach(() => {
  const made = createTestStore();
  close = made.close;
  state = createStateStore(made.store, createEventBus());
  projectId = seedProject(made.store).id;
  createRouterSettings(state).save({
    address: ROUTER,
    install: INSTALL,
    domain: 'review.test',
    tunnelHostname: 'tunnel.review.test',
  });
  const secrets = new Map([[REVIEW_CONTROL_TOKEN_ACCOUNT, `rc1.${INSTALL}.tag.secret`]]);
  const keychain: Keychain = {
    service: KeychainService.Dev,
    read: (account) => secrets.get(account) ?? null,
    readAsync: (account) => Promise.resolve(secrets.get(account) ?? null),
    write: (account, secret) => void secrets.set(account, secret),
    remove: (account) => void secrets.delete(account),
    items: () => Promise.resolve([]),
  };
  batch = [];
  acks = [];
  ackFails = false;
  // The router is the network: a fake answers `GET /mail` and records `POST /mail/ack`.
  const fetchFn: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (init?.method === 'GET' && url.pathname === '/mail')
      return Promise.resolve(Response.json({ v: REVIEW_V, notes: batch }));
    if (init?.method === 'POST' && url.pathname === '/mail/ack') {
      if (ackFails) return Promise.reject(new TypeError('fetch failed'));
      acks.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(new Response(null, { status: 404 }));
  };
  mailbox = createMailbox({
    state,
    client: createControlClient({ keychain, fetch: fetchFn }),
    clock: new ManualClock(new Date('2026-11-28T10:00:00.000Z')),
    logger: silentLogger,
    crops: { wake: () => undefined },
  });
});
afterEach(() => {
  mailbox.stop();
  close();
});

function link(n: number): ReviewLinkRow {
  return state.write((w) =>
    insertReviewLink(w, {
      projectId,
      passId: mintId('Pass'),
      taskId: mintId('Task'),
      route: '/settings',
      name: 'Sam',
      stakeholderId: null,
      label: labelOf(n),
      hostname: `${labelOf(n)}.review.test`,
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
  ).link;
}

const rows = () => state.db.select().from(schema.reviewNotes).all();
const lastAck = () => acks.at(-1);
const applied = (id: string) => ({ id, answer: 'applied' });
const refused = (id: string, reason: string) => ({ id, answer: 'refused', reason });

describe('the mailbox pull', () => {
  it('applies a note once, and answers it again after a lost answer', async () => {
    const shared = link(1);
    const first = note(shared.label, 1);
    batch = [first];
    await mailbox.pull();
    expect(rows().map((row) => [row.id, row.linkId, row.state, row.late])).toEqual([
      [first.id, shared.id, 'received', false],
    ]);
    expect(lastAck()).toEqual({ v: REVIEW_V, answers: [applied(first.id)] });

    await mailbox.pull();
    expect(rows()).toHaveLength(1);
    expect(acks).toHaveLength(2);
    expect(lastAck()).toEqual({ v: REVIEW_V, answers: [applied(first.id)] });

    const second = note(shared.label, 2);
    batch = [first, second];
    ackFails = true;
    await mailbox.pull();
    expect(rows().map((row) => row.id)).toEqual([first.id, second.id]);
    expect(acks).toHaveLength(2);

    ackFails = false;
    await mailbox.pull();
    expect(rows()).toHaveLength(2);
    expect(lastAck()).toEqual({ v: REVIEW_V, answers: [applied(first.id), applied(second.id)] });
  });

  it("refuses what it can't take and applies the rest", async () => {
    const shared = link(1);
    const ended = link(2);
    state.write((w) => endReviewLink(w, ended.id));

    const sends = Array.from({ length: 20 }, (_, i) => note(shared.label, i + 1));
    batch = sends;
    await mailbox.pull();
    expect(lastAck()).toEqual({ v: REVIEW_V, answers: sends.map((n) => applied(n.id)) });

    const more = Array.from({ length: 30 }, (_, i) => note(shared.label, i + 21));
    const fiftyFirst = note(shared.label, 51);
    const tooLong = note(shared.label, 1, { text: 'x'.repeat(4_001) });
    const stranger = note(labelOf(9), 1);
    const late = note(ended.label, 1);
    const good = note(shared.label, 1);
    batch = [tooLong, { id: 'not an id' }, stranger, ...more, fiftyFirst, late, good];
    await mailbox.pull();
    expect(lastAck()).toEqual({
      v: REVIEW_V,
      answers: [
        refused(tooLong.id, 'malformed'),
        refused(stranger.id, 'unknown_link'),
        ...more.map((n) => applied(n.id)),
        refused(fiftyFirst.id, 'over_limit'),
        applied(late.id),
        applied(good.id),
      ],
    });
    const stored = new Map<string, typeof schema.reviewNotes.$inferSelect>(
      rows().map((row) => [row.id, row]),
    );
    expect(stored.size).toBe(52);
    for (const refusal of [tooLong, stranger, fiftyFirst])
      expect(stored.has(refusal.id)).toBe(false);
    expect(stored.get(late.id)?.late).toBe(true);
    expect(stored.get(late.id)?.linkId).toBe(ended.id);
    expect(stored.get(good.id)?.late).toBe(false);
  });
});
