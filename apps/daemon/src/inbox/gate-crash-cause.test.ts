import {
  createTestStore,
  findOpenByFoldKey,
  getInboxItem,
  getWorkstreamRow,
  listInbox,
  pageActivity,
  pageInbox,
  insertEvidence,
  insertTask,
  insertWorkstream,
  seedProject,
  updateInboxItem,
  type Store,
} from '@10db/db';
import {
  Answerer,
  BuilderOwns,
  CARD_NO_PUSH,
  EvidenceKind,
  EventType,
  InboxListState,
  InboxPageQuery,
  shouldNotifyOpened,
  Urgency,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { CARD_WAIT_MS, endDueWaits } from './card-waits';
import {
  BY_ANSWER,
  CardTier,
  createInboxService,
  decidedByBuilder,
  flagCard,
  type InboxService,
} from './index';
import { SymptomKind } from './cause-detail';
import { causeFor } from './cause';
import {
  attachToGateCrashCause,
  closeGateCrashCause,
  crashedFoldKey,
  gateCrashKey,
  type GateCrashSymptom,
} from './gate-crash-cause';
import { failedCardKey } from './failed-card-choices';
import { attachCrashedPeers } from './gate-crash-peers';
import { closeEndedGateCrashes } from './gate-crash-sweep';
import { flagFailedRun, openFailedCardFor } from './failed-card';

let close: () => void;
let store: Store;
let clock: ManualClock;
let projectId: ProjectId;
let run: WorkstreamId;
beforeEach(() => {
  clock = new ManualClock(new Date('2026-12-02T10:00:00.000Z'));
  ({ store, close } = createTestStore(() => clock.now()));
  projectId = seedProject(store, { name: 'Ampsio' }).id;
  const task = store.write((ctx) =>
    insertTask(ctx, projectId, {
      title: 'T',
      description: '',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    }),
  ).value;
  run = store.write((ctx) =>
    insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
  ).value.id;
});
afterEach(() => {
  close();
});

const card = () => findOpenByFoldKey(store.db, projectId, gateCrashKey(projectId));

const crash = (id: string): GateCrashSymptom => ({
  foldKey: crashedFoldKey(id),
  line: `"Task ${id}": server conn crashed?`,
});

function attach(symptom: GateCrashSymptom, open = true) {
  return store.write((ctx) =>
    attachToGateCrashCause(ctx, projectId, symptom, { open, crashLabel: 'server conn crashed?' }),
  ).value;
}

function gateRun(exitCode: number): void {
  store.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Gate,
      command: 'make check',
      exitCode,
      summary: 'gate',
      logPath: null,
      commitShas: [],
    }),
  );
}

const sweep = (): number => store.write((ctx) => closeEndedGateCrashes(ctx)).value;

describe('a gate that keeps crashing the same way is one card per project', () => {
  it('opens on the first crash line, takes a second run as a line, recommends Run Gate Again, and closes after two passing gates', () => {
    expect(attach(crash('1'))).toBe('opened');
    expect(card()?.body).toContain('"Task 1": server conn crashed?');
    expect(attach(crash('2'), false)).toBe('attached');
    // A repeat of the same run changes nothing; the same run's new line replaces its old one.
    expect(attach(crash('2'), false)).toBe('attached');
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
    expect(card()?.options[0]?.label).toBe('Run Gate Again');
    expect(card()?.recommendation).toBe('Run Gate Again');

    clock.advance(60_000);
    gateRun(1);
    gateRun(0);
    expect(sweep()).toBe(0);
    clock.advance(60_000);
    gateRun(0);
    expect(sweep()).toBe(1);
    expect(card()).toBeUndefined();
  });

  it('routes a crash symptom through the cause seam, and a reopen within a day is not pushed', () => {
    const symptom = { kind: SymptomKind.GateCrash, ...crash('1') };
    expect(store.write((ctx) => causeFor(ctx, projectId, symptom)).value).toBeNull();
    attach(crash('1'));
    expect(store.write((ctx) => causeFor(ctx, projectId, symptom)).value?.isNew).toBe(false);
    const first = card();
    expect(first && shouldNotifyOpened(first)).toBe(true);

    store.write((ctx) => {
      closeGateCrashCause(ctx, projectId, 'two checks passed');
    });
    clock.advance(60 * 60_000);
    attach(crash('3'));
    const again = card();
    expect(again?.detail?.[CARD_NO_PUSH]).toBe(true);
    expect(again && shouldNotifyOpened(again)).toBe(false);

    store.write((ctx) => {
      closeGateCrashCause(ctx, projectId, 'two checks passed');
    });
    clock.advance(25 * 60 * 60_000);
    attach(crash('4'));
    expect(card()?.detail?.[CARD_NO_PUSH]).toBeUndefined();
  });

  it('counts a run that crashed twice before the card opened, and takes its failed card onto the cause', () => {
    const failed = store.write((ctx) => getWorkstreamRow(ctx.tx, run)).value;
    store.write((ctx) => {
      flagFailedRun(ctx, failed, { body: 'The check crashed again and no other run hit it.' });
    });
    expect(openFailedCardFor(store.db, failed)).toBeDefined();

    // The second run's crash opens the card, and names the first run among those it crashed.
    store.write((ctx) => {
      attachToGateCrashCause(ctx, projectId, crash('2'), {
        open: true,
        crashLabel: 'server conn crashed?',
      });
      attachCrashedPeers(ctx, projectId, [run]);
    });
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
    expect(card()?.body).toContain('"T": server conn crashed?');
    expect(openFailedCardFor(store.db, failed)).toBeUndefined();

    // A run with no failed card is not on the card, and naming the first again changes nothing.
    store.write((ctx) => {
      attachCrashedPeers(ctx, projectId, [run]);
    });
    expect(card()?.title).toBe("Ampsio's gate keeps crashing: server conn crashed? (2 runs)");
  });
});

describe("a failure waits thirty minutes before it is the builder's", () => {
  const RETRY = { label: 'Retry', description: 'Run the task again' };
  let events: string[];
  let state: StateStore;
  let inbox: InboxService;
  beforeEach(() => {
    const bus = createEventBus();
    events = [];
    bus.subscribe((event) => events.push(event.type));
    state = createStateStore(store, bus);
    inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  });
  const failedRun = () => store.write((ctx) => getWorkstreamRow(ctx.tx, run)).value;
  const fail = () => {
    state.write((ctx) => {
      flagFailedRun(ctx, failedRun(), { body: 'The run failed.', options: [RETRY] });
    });
  };
  const failedCard = () => openFailedCardFor(store.db, failedRun());
  const inOpen = () =>
    pageInbox(store.db, InboxPageQuery.parse({ state: InboxListState.Open }), {
      connectedTeams: [],
    });
  const settle = () =>
    endDueWaits(state, (error) => {
      throw error;
    });

  it('keeps a first failure out of Open, its count and the push, and an agent can answer it at once', () => {
    fail();
    const card = failedCard();
    if (card === undefined) throw new Error('no failed card');
    expect(inOpen()).toMatchObject({ total: 0, items: [] });
    expect(shouldNotifyOpened(card)).toBe(false);

    inbox.answer(card.id, { choice: RETRY.label }, Answerer.Agent);
    expect(getInboxItem(store.db, card.id).answer?.answerer).toBe(Answerer.Agent);
    const told = pageActivity(store.db, { project: projectId, pageSize: 50 }).rows.filter((row) =>
      row.line.startsWith('An agent answered'),
    );
    expect(told).toHaveLength(1);
    expect(told[0]?.line).toContain(RETRY.label);
  });

  it('reaches Open once, after thirty minutes, keeping what a repeat and a left-out review changed', () => {
    fail();
    const waiting = failedCard();
    if (waiting === undefined) throw new Error('no failed card');
    // The run failed again, and a left-out review gave the card another answer.
    clock.advance(10 * 60_000);
    fail();
    expect(failedCard()?.detail?.['waitsUntil']).toBe(waiting.detail?.['waitsUntil']);
    const LEFT_OUT = { label: 'Ship Anyway', description: 'Ship what passed' };
    inbox.reword(waiting.id, waiting.body, { options: [RETRY, LEFT_OUT] });
    expect(settle()).toBe(0);
    expect(inOpen().total).toBe(0);

    clock.advance(CARD_WAIT_MS);
    expect(settle()).toBe(1);
    expect(settle()).toBe(0);
    const open = inOpen();
    expect(open.total).toBe(1);
    expect(open.items[0]?.options.map((o) => o.label)).toEqual(['Retry', 'Ship Anyway']);
    expect(events.filter((type) => type === EventType.InboxTriaged)).toHaveLength(1);
    const now = listInbox(store.db, { states: ['OPEN'] })[0];
    expect(now && shouldNotifyOpened(now)).toBe(true);
  });

  // Value: protects=a task that comes to wait on a waiting failure card makes it the builder's at once;
  // fails_when=the wait outlives the first dependent, so a held-up task sits behind a card the builder cannot see;
  // why_new=core: what reaches the builder; no_claim=the wait's own thirty minutes.
  it('ends the wait when another task comes to wait on the card, and says so once', () => {
    fail();
    expect(inOpen().total).toBe(0);
    state.write((ctx) =>
      causeFor(ctx, projectId, {
        kind: SymptomKind.WaitsOn,
        foldKey: 'waits-on:other',
        line: '"Other" waits on it',
        dependencyRunId: run,
      }),
    );
    expect(failedCard()?.detail?.['waitsUntil']).toBeUndefined();
    expect(inOpen().total).toBe(1);
    expect(events.filter((type) => type === EventType.InboxTriaged)).toHaveLength(1);
  });

  // Value: protects=a failure card never stays hidden: a wait too far ahead ends, and a card that needs the builder ends it;
  // fails_when=a wrong clock or a repeat that is not a waiting failure leaves the card out of Open for good;
  // why_new=core: what reaches the builder; no_claim=a row that cannot be written.
  it('ends a wait that lies beyond what a wait lasts, and a repeat that needs the builder at once ends it', () => {
    fail();
    const waiting = failedCard();
    if (waiting === undefined) throw new Error('no failed card');
    store.write((ctx) =>
      updateInboxItem(ctx, waiting.id, {
        detail: { ...waiting.detail, waitsUntil: '2099-01-01T00:00:00.000Z' },
      }),
    );
    expect(settle()).toBe(1);
    expect(inOpen().total).toBe(1);

    inbox.withdraw(waiting.id);
    fail();
    const again = failedCard();
    expect(again?.detail?.['waitsUntil']).toBeUndefined();
    inbox.withdraw(again?.id ?? waiting.id);
    clock.advance(25 * 60 * 60_000);
    fail();
    const held = failedCard();
    if (held === undefined) throw new Error('no failed card');
    expect(held.detail?.['waitsUntil']).toBeDefined();
    events.length = 0;
    state.write((ctx) =>
      flagCard(ctx, {
        projectId,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.YourHands),
        workstreamId: null,
        title: 'It needs you now',
        body: 'It cannot go on by itself.',
        foldKey: failedCardKey(failedRun().taskId),
        refresh: true,
        brief: { happened: 'a', yours: 'b', did: ['c'], ifLeft: 'd' },
      }),
    );
    expect(failedCard()?.detail?.['waitsUntil']).toBeUndefined();
    expect(inOpen().total).toBe(1);
    expect(events.filter((type) => type === EventType.InboxTriaged)).toHaveLength(1);
  });

  it('puts a second failure inside a day in Open at once, and a first one a day later waits again', () => {
    fail();
    const first = failedCard();
    if (first === undefined) throw new Error('no failed card');
    // The builder retried: the card closes.
    inbox.withdraw(first.id);
    clock.advance(60 * 60_000);
    fail();
    expect(failedCard()?.detail?.['waitsUntil']).toBeUndefined();
    expect(inOpen().total).toBe(1);

    inbox.withdraw(failedCard()?.id ?? first.id);
    clock.advance(25 * 60 * 60_000);
    fail();
    expect(failedCard()?.detail?.['waitsUntil']).toBeDefined();
    expect(inOpen().total).toBe(0);
  });
});
