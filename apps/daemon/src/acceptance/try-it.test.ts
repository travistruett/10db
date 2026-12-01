import {
  AcceptanceChoice,
  AcceptanceVerdict,
  Answerer,
  BatchState,
  EvidenceKind,
  InboxKind,
  InboxState,
  PullRequestChecks,
  PullRequestState,
  WorkstreamState,
  type AcceptanceDetail,
  type WorkstreamId,
} from '@10db/contracts';
import {
  createTestStore,
  getBatch,
  getTask,
  insertBatch,
  insertEvidence,
  insertTask,
  insertWorkstream,
  listInbox,
  recordPullRequestStatus,
  seedProject,
  transitionBatch,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService, type InboxService } from '../inbox';
import { applyAcceptanceAnswer, raiseAcceptanceCard } from './card';
import { raiseTryItCards, type TryItDeps } from './try-it';

const CRITERION = 'The phone app says Tailscale is off on your phone instead of loading forever';

let close: () => void;
let base: Store;
let state: StateStore;
let inbox: InboxService;

beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onAcceptanceAnswer: (ctx, item, answer) => {
      applyAcceptanceAnswer(ctx, item, answer);
    },
  });
});
afterEach(() => {
  close();
});

function depsWith(installed: boolean | null): TryItDeps {
  return { state, installed: () => Promise.resolve(installed), log: { warn: () => undefined } };
}

/** A run whose acceptance check left one criterion only the builder can check, with no Review after it. */
function seedRun(opts: { batched: boolean; alsoUnmet?: string }) {
  const project = seedProject(base);
  const batch = opts.batched
    ? base.write((ctx) =>
        insertBatch(ctx, { projectId: project.id, title: 'B', baseBranch: 'main' }),
      ).value
    : null;
  const task = base.write((ctx) =>
    insertTask(ctx, project.id, {
      title: 'Say Tailscale is off',
      acceptanceCriteria: [CRITERION, ...(opts.alsoUnmet === undefined ? [] : [opts.alsoUnmet])],
      areas: ['api'],
    }),
  ).value;
  const run = base.write((ctx) =>
    insertWorkstream(ctx, task.id, {
      batchId: batch?.id ?? null,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    }),
  ).value;
  const detail: AcceptanceDetail = {
    criteria: [
      { criterion: CRITERION, verdict: AcceptanceVerdict.Unclear, note: 'unclear' },
      ...(opts.alsoUnmet === undefined
        ? []
        : [
            {
              criterion: opts.alsoUnmet,
              verdict: AcceptanceVerdict.NotMet,
              note: 'read as not met',
            },
          ]),
    ],
    unasked: null,
    sentBack: false,
    reviewFollows: false,
    tryIt: false,
  };
  base.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run.id,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: 'Acceptance: 1 unclear',
      logPath: null,
      commitShas: [],
      detail,
    }),
  );
  return { project, task, run, batch };
}

function finish(id: WorkstreamId): void {
  state.write((ctx) => {
    for (const to of [
      WorkstreamState.Starting,
      WorkstreamState.Verifying,
      WorkstreamState.Done,
    ] as const)
      transitionWorkstream(ctx, id, { to, fence: null });
  });
}

const openCards = () => listInbox(state.db, { states: [InboxState.Open] });

describe('the card that asks the builder to try a change', () => {
  it('waits for the batch to ship and its pull request to merge, then asks once in plain words', async () => {
    const { run, batch } = seedRun({ batched: true });
    if (batch === null) throw new Error('no batch');
    finish(run.id);

    await raiseTryItCards(depsWith(null), [run.id]);
    expect(openCards()).toEqual([]);

    state.write((ctx) => {
      transitionBatch(ctx, batch.id, { to: BatchState.Open });
      transitionBatch(ctx, batch.id, { to: BatchState.Shipping });
      transitionBatch(ctx, batch.id, {
        to: BatchState.Shipped,
        patch: { prUrl: 'https://github.com/o/r/pull/1' },
      });
      recordPullRequestStatus(ctx, batch.id, {
        state: PullRequestState.Open,
        checks: PullRequestChecks.Passing,
        failingChecks: [],
        checkedAt: new Date().toISOString(),
        unknownReason: null,
      });
    });
    expect(await raiseTryItCards(depsWith(null), [run.id])).toBe(0);

    state.write((ctx) => {
      recordPullRequestStatus(ctx, batch.id, {
        state: PullRequestState.Merged,
        checks: PullRequestChecks.Passing,
        failingChecks: [],
        checkedAt: new Date().toISOString(),
        unknownReason: null,
      });
    });
    // 10db's own installed app does not hold the merge yet.
    expect(await raiseTryItCards(depsWith(false), [run.id])).toBe(0);
    expect(await raiseTryItCards(depsWith(true), [run.id])).toBe(1);
    expect(await raiseTryItCards(depsWith(true), [run.id])).toBe(0);

    const [card, ...rest] = openCards();
    expect(rest).toEqual([]);
    expect(card?.kind).toBe(InboxKind.Acceptance);
    expect(card?.body).toContain('is installed. Try it:');
    expect(card?.body).toContain(CRITERION);
    expect(`${card?.title ?? ''} ${card?.body ?? ''}`).not.toMatch(/review|proof|criteri/i);
    expect(getBatch(state.db, batch.id).state).toBe(BatchState.Shipped);
  });

  it('leaves a criterion only the builder can check off the card raised at the gate, and asks it once landed', async () => {
    const other = 'The settings page saves the port';
    const { run, project, task } = seedRun({ batched: false, alsoUnmet: other });
    const detail: AcceptanceDetail = {
      criteria: [
        { criterion: CRITERION, verdict: AcceptanceVerdict.Unclear, note: 'unclear' },
        { criterion: other, verdict: AcceptanceVerdict.NotMet, note: 'read as not met' },
      ],
      unasked: null,
      sentBack: false,
      reviewFollows: false,
      tryIt: false,
    };
    const gateCard = state.write((ctx) =>
      raiseAcceptanceCard(ctx, {
        workstreamId: run.id,
        projectId: project.id,
        taskTitle: task.title,
        detail,
        reviewFollows: false,
        evalLines: [],
        commits: 1,
      }),
    );
    if (gateCard === null) throw new Error('no card was raised for the other criterion');
    expect(gateCard.body).toContain(other);
    expect(gateCard.body).not.toContain(CRITERION);

    // Looks Done on that card accepts only what it listed.
    inbox.answer(gateCard.id, { choice: AcceptanceChoice.Accept }, Answerer.Builder);
    finish(run.id);
    expect(await raiseTryItCards(depsWith(null), [run.id])).toBe(1);
    const [card, ...rest] = openCards();
    expect(rest).toEqual([]);
    expect(card?.body).toContain(CRITERION);
    expect(card?.body).not.toContain(other);
  });

  it('keeps the effects of the answers: works keeps, still broken files a fix, skip drops the criterion', async () => {
    const { run, task } = seedRun({ batched: false });
    // A run delivered in place is asked about only once it is done.
    expect(await raiseTryItCards(depsWith(null), [run.id])).toBe(0);
    finish(run.id);
    expect(await raiseTryItCards(depsWith(null), [run.id])).toBe(1);
    const [card] = openCards();
    if (card === undefined) throw new Error('no card');
    expect(card.body).toContain('has landed. Open');
    expect(card.options.map((o) => o.label)).toEqual([
      AcceptanceChoice.Accept,
      AcceptanceChoice.SendBack,
      AcceptanceChoice.Drop,
    ]);
    expect(() => inbox.answer(card.id, { choice: AcceptanceChoice.Drop }, Answerer.Agent)).toThrow(
      /Only the builder/,
    );

    inbox.answer(card.id, { choice: AcceptanceChoice.Drop }, Answerer.Builder);
    expect(getTask(state.db, task.id).acceptanceCriteria).toEqual([]);
    // Answered, so it is never asked again.
    expect(await raiseTryItCards(depsWith(null), [run.id])).toBe(0);
  });
});
