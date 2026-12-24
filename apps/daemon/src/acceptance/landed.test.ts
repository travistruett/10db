import {
  AcceptanceVerdict,
  Answerer,
  EvidenceKind,
  InboxKind,
  InboxState,
  BatchState,
  CriterionClass,
  HoldCause,
  LEFT_OUT_NOTICE_KEY,
  mintId,
  OWNED_MEASURE_NOTE,
  WorkstreamState,
  type AcceptanceCriterionResult,
  type AcceptanceDetail,
  type BatchId,
  type InboxItemDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  cancelNeverStartedTask,
  createTestStore,
  followUpChainOf,
  getTask,
  insertAcceptanceFollowUp,
  insertBatch,
  insertEvidence,
  insertInboxItem,
  insertTask,
  insertWorkstream,
  listEvidence,
  listInbox,
  listQaChecklist,
  patchWorkstream,
  seedProject,
  setWorkstreamNotice,
  transitionBatch,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import {
  createInboxService,
  createOutOfMovesAnswers,
  OutOfMovesChoice,
  OutOfMovesDetail,
  OutOfMovesKind,
  type InboxService,
} from '../inbox';
import {
  createUnprovenMoves,
  landedRunsDueHourly,
  recentlyLandedRuns,
  settleFixTaskSource,
  settleLandedRuns,
} from './landed';

const LANE = 'The API answers 404 for an unknown id';
const HANDS = 'The phone app says Tailscale is off on your phone instead of loading forever';

let close: () => void;
let base: Store;
let state: StateStore;
let inbox: InboxService;

beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  const noop = () => undefined;
  inbox = createInboxService({
    state,
    onParkedAnswer: noop,
    onFlagAnswer: createOutOfMovesAnswers({
      db: state.db,
      ...createUnprovenMoves(state),
      moreFixes: noop,
      fixWithNote: noop,
      abandon: noop,
      shipWithout: noop,
      retry: noop,
      cancel: () => Promise.resolve(),
      restartStalled: () => Promise.resolve('not_active'),
      stopHung: noop,
      restarting: noop,
      log: { error: noop, warn: noop, info: noop, debug: noop } as never,
    }),
  });
});
afterEach(() => {
  close();
});

const sweep = (...ids: WorkstreamId[]) => settleLandedRuns({ state, log: { warn: noop } }, ids);
function noop(): void {
  return undefined;
}

/** A run delivered in place that finished, whose acceptance check left the lane-provable criterion not met. */
function landRun(
  taskId: TaskId,
  criterion: string,
  others: string[] = [],
  sentBack = false,
  member: { batchId: BatchId; leftOut: boolean } | null = null,
  /** The commits the run made; none means its change was empty. */
  commitShas: readonly string[] = ['c0ffee0123456789'],
  /** The results the acceptance check read, in place of the one not met and the unclear others. */
  results: readonly AcceptanceCriterionResult[] | null = null,
): WorkstreamId {
  const run = base.write((ctx) =>
    insertWorkstream(ctx, taskId, {
      batchId: member?.batchId ?? null,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    }),
  ).value;
  const detail: AcceptanceDetail = {
    criteria: results?.slice() ?? [
      { criterion, verdict: AcceptanceVerdict.NotMet, note: 'not met' },
      ...others.map((c) => ({ criterion: c, verdict: AcceptanceVerdict.Unclear, note: 'unclear' })),
    ],
    unasked: null,
    sentBack,
    reviewFollows: false,
    tryIt: false,
  };
  base.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run.id,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: 'Acceptance',
      logPath: null,
      commitShas: [...commitShas],
      detail,
    }),
  );
  state.write((ctx) => {
    for (const to of [
      WorkstreamState.Starting,
      WorkstreamState.Verifying,
      member?.leftOut ? WorkstreamState.Held : WorkstreamState.Done,
    ] as const)
      transitionWorkstream(ctx, run.id, { to, fence: null });
    if (!member?.leftOut) return;
    patchWorkstream(ctx, run.id, null, {
      nextAction: {
        kind: 'held',
        cause: HoldCause.Blocked,
        inboxId: mintId('InboxItem'),
        providerSessionId: null,
      },
    });
    setWorkstreamNotice(ctx, run.id, {
      key: LEFT_OUT_NOTICE_KEY,
      line: 'Left out of its batch: its commits were reverted.',
      tone: 'info',
      body: 'Its commits were reverted.',
    });
  });
  return run.id;
}

/** A run that landed with a gate check: its read before landing left `criterion` for 10db to time, then its landing. */
function landTimed(taskId: TaskId, criterion: string, withCheck = true): WorkstreamId {
  const run = landRun(taskId, criterion);
  // The run's own read, before it landed: 10db times this criterion at landing.
  base.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: 'Acceptance',
      logPath: null,
      commitShas: [],
      detail: {
        criteria: [{ criterion, verdict: AcceptanceVerdict.Unread, note: OWNED_MEASURE_NOTE }],
        unasked: null,
        sentBack: false,
        reviewFollows: false,
        tryIt: false,
      },
    }),
  );
  base.write((ctx) =>
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Landing,
      command: null,
      exitCode: null,
      summary: 'Landed',
      logPath: null,
      commitShas: ['abcdef0123456789'],
      detail: {
        route: 'copy',
        landedSha: 'abcdef0123456789',
        checkedSha: 'abcdef0123456789',
        matchesCheck: true,
        approvedSha: null,
        workTip: null,
        check: withCheck
          ? {
              head: null,
              baseTip: null,
              tree: null,
              durationMs: 1_200_000,
              queuedMs: null,
              timedOut: false,
              phases: null,
              flaky: [],
              quarantined: [],
            }
          : null,
        checkGreen: true,
        pr: null,
        verified: true,
        unverifiedWhy: null,
      },
    }),
  );
  return run;
}

const unprovenCards = () =>
  listInbox(state.db, { states: [InboxState.Open] }).filter(
    (c) => c.kind === InboxKind.Flag && c.detail?.['outOfMoves'] !== undefined,
  );

describe('the sweep of changes that landed', () => {
  it('files a fix task per landed attempt, then one out-of-moves card, and repeats nothing', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE, HANDS],
        areas: ['api'],
      }),
    ).value;
    const first = landRun(task.id, LANE, [HANDS]);

    // One checklist step for the hands-only criterion, one fix task at round 2; a repeat does nothing.
    expect(sweep(first)).toEqual({ steps: 1, followUps: 1, cards: 0 });
    expect(sweep(first)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    expect(listQaChecklist(state.db, { projectId: project.id, goalId: null })).toHaveLength(1);
    const chain = () => followUpChainOf(state.db, task.id);
    expect(chain()).toHaveLength(2);

    // The fix lands unproven too: the second and last fix task is filed, then the card, once.
    const fixAt = (index: number): TaskId => {
      const id = chain()[index];
      if (id === undefined) throw new Error(`no task at ${String(index)} of the chain`);
      return id;
    };
    const second = landRun(fixAt(1), LANE);
    expect(sweep(second)).toEqual({ steps: 0, followUps: 1, cards: 0 });
    const third = landRun(fixAt(2), LANE);
    expect(sweep(third)).toEqual({ steps: 0, followUps: 0, cards: 1 });
    expect(sweep(first, second, third)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    expect(chain()).toHaveLength(3);
    const [card, ...others] = unprovenCards();
    expect(others).toEqual([]);
    expect(card?.title).toMatch(/^1 check on merged work isn't met\. Fix it\?$/);
    // The card says what was found, not only the check's words.
    expect(card?.body).toContain(`- ${LANE}: not met`);
    // Three runs landed unproven: the original and both fix tasks.
    expect(card?.body).toContain('still not met after 3 attempts');
    expect(card?.detail?.['brief']).toMatchObject({
      happened: '1 check is still not met on merged work, across 1 change.',
      yours:
        'The change stays merged. Only you can say whether to start a fix task for these checks or stop checking them.',
      did: ["Started fix tasks. The checks still aren't met after 3 attempts."],
      ifLeft: 'The change stays merged and these checks stay unmet. Nothing waits on this card.',
    });

    // A run an older acceptance card already handled gets nothing.
    const old = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Old',
        acceptanceCriteria: [LANE],
        areas: ['api'],
      }),
    ).value;
    const oldRun = landRun(old.id, LANE);
    base.write((ctx) =>
      insertInboxItem(ctx, {
        projectId: project.id,
        kind: InboxKind.Acceptance,
        title: 'Old card',
        body: 'Did it work?',
        options: [],
        recommendation: null,
        category: 'product',
        urgency: 'normal',
        detail: {},
        foldKey: null,
        targets: [{ workstreamId: oldRun, sessionId: null }],
      }),
    );
    expect(sweep(oldRun)).toEqual({ steps: 0, followUps: 0, cards: 0 });

    // The builder spends one more attempt; the fix is cancelled, and the sweep raises one new card.
    if (card === undefined) throw new Error('no card');
    inbox.answer(card.id, { choice: OutOfMovesChoice.More }, Answerer.Builder);
    expect(chain()).toHaveLength(4);
    const fourth = fixAt(3);
    expect(sweep(third)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    state.write((ctx) => cancelNeverStartedTask(ctx, fourth));
    // The cancel itself settles the run the fix was filed for, and the in-place runs stay in the hourly sweep.
    expect(settleFixTaskSource({ state, log: { warn: noop } }, fourth)).toEqual({
      steps: 0,
      followUps: 0,
      cards: 1,
    });
    const landed = recentlyLandedRuns(state.db, Date.now());
    expect(landed).toEqual(expect.arrayContaining([first, second, third, oldRun]));
    // Two days on, only the runs a fix was filed for can still change; one with nothing open waits for the next start.
    const inTwoDays = Date.now() + 2 * 24 * 60 * 60_000;
    expect(landedRunsDueHourly(state.db, landed, Date.now())).toEqual(landed);
    expect(new Set(landedRunsDueHourly(state.db, landed, inTwoDays))).toEqual(
      new Set([first, second, third]),
    );
    expect(sweep(third)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    const [again, ...rest] = unprovenCards();
    expect(rest).toEqual([]);
    if (again === undefined) throw new Error('no new card');
    expect(again.detail?.['outOfMoves']).toMatchObject({ kind: OutOfMovesKind.Unproven });
    // A cancelled fix is told as cancelled, never as attempts that ran and failed.
    expect(again.body).toContain('The fix task for these checks was cancelled');
    expect(again.detail?.['brief']).toMatchObject({
      happened: '1 check is still not met on merged work, across 1 change.',
      did: ['Started a fix task. It was cancelled.'],
    });

    // An agent cannot drop the checks; the builder's drop takes them off every task of the chain.
    expect(() => inbox.answer(again.id, { choice: OutOfMovesChoice.Drop }, Answerer.Agent)).toThrow(
      /Only the builder/,
    );
    inbox.answer(again.id, { choice: OutOfMovesChoice.Drop }, Answerer.Builder);
    for (const id of chain().slice(0, 3))
      expect(getTask(state.db, id).acceptanceCriteria).not.toContain(LANE);
    expect(getTask(state.db, task.id).acceptanceCriteria).toEqual([HANDS]);
  });

  // Value: protects=a criterion no lane can prove (the builder's, or one whose proof is outside the checkout)
  // never files a task or card and reaches the checklist; fails_when=such a criterion files
  // an Attempt task or card, or the outside one loses the lane's drafted text; why_new=the landing sweep
  // decides what is retried (core); no_claim=the placement of every wording is right
  it('puts the builder and outside criteria on no task, no card: steps carry the drafted text', () => {
    const BROWSER = 'By hand in Chromium and WebKit, the pill shows';
    const SPEC = 'The brainstorm-chat spec gives the count caps';
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Show the pill',
        acceptanceCriteria: [BROWSER, SPEC],
        areas: ['api'],
      }),
    ).value;
    const notMet = (criterion: string): AcceptanceCriterionResult => ({
      criterion,
      verdict: AcceptanceVerdict.NotMet,
      note: 'not met',
    });
    const run = landRun(task.id, BROWSER, [], false, null, undefined, [
      notMet(BROWSER),
      {
        ...notMet(SPEC),
        class: CriterionClass.Outside,
        drafted: 'Open the brainstorm-chat spec and read the caps table against the code',
      },
    ]);
    expect(sweep(run)).toEqual({ steps: 2, followUps: 0, cards: 0 });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    const steps = listQaChecklist(state.db, { projectId: project.id, goalId: null }).map(
      (s) => s.step,
    );
    expect(steps).toHaveLength(2);
    expect(steps.some((s) => s.includes('Chromium'))).toBe(true);
    expect(steps.some((s) => s.includes('Open the brainstorm-chat spec'))).toBe(true);
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);
    expect(unprovenCards()).toEqual([]);
  });

  // Value: protects=one code criterion is retried even beside a measurement the lane could not take;
  // fails_when=the measurement blocks the fix task or rides in its criteria; why_new=the landing sweep decides
  // what is retried (core); no_claim=the measurement is ever taken
  it('files one fix task naming only the code criterion when a measurement sits beside it', () => {
    const MEASURE = 'the PR shows lsof and ps spawns per minute before and after';
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Cut spawns',
        acceptanceCriteria: [LANE, MEASURE],
        areas: ['api'],
      }),
    ).value;
    const run = landRun(task.id, LANE, [MEASURE]);
    expect(sweep(run)).toEqual({ steps: 1, followUps: 1, cards: 0 });
    const fixId = followUpChainOf(state.db, task.id)[1];
    if (fixId === undefined) throw new Error('no fix task');
    expect(getTask(state.db, fixId).acceptanceCriteria).toEqual([LANE]);
    expect(
      listQaChecklist(state.db, { projectId: project.id, goalId: null }).map((s) => s.step),
    ).toEqual([`Take the measurement yourself: ${MEASURE}`]);
    expect(unprovenCards()).toEqual([]);
  });

  // Value: protects=a fix task whose run changed nothing ends its chain; fails_when=an empty fix run files
  // round 3 or loses its criteria; why_new=the landing sweep decides what is retried (core); no_claim=a fix
  // that changed something is proven
  it('ends the chain when a fix task ran and changed nothing: no further round, a checklist step', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE],
        areas: ['api'],
      }),
    ).value;
    expect(sweep(landRun(task.id, LANE))).toEqual({ steps: 0, followUps: 1, cards: 0 });
    const fixId = followUpChainOf(state.db, task.id)[1];
    if (fixId === undefined) throw new Error('no fix task');
    const empty = landRun(fixId, LANE, [], false, null, []);
    expect(sweep(empty)).toEqual({ steps: 1, followUps: 0, cards: 0 });
    expect(followUpChainOf(state.db, task.id)).toHaveLength(2);
    expect(unprovenCards()).toEqual([]);
    expect(
      listQaChecklist(state.db, { projectId: project.id, goalId: null }).map((s) => s.step),
    ).toEqual([`Couldn't prove: ${LANE}`]);
  });

  // Value: protects=a measurement criterion is credited only by 10db's numbers at landing;
  // fails_when=an owned criterion over its bound reads met, or a measurement not met files a fix task
  // instead of one card; why_new=the landing sweep decides credit (core); no_claim=lane-measured numbers
  // are true
  it('reads an owned measurement at landing: over its bound writes one row and one card, no fix task', () => {
    const GATE = 'The full gate finishes in under 15 minutes';
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Speed up the gate',
        acceptanceCriteria: [GATE],
        areas: ['api'],
      }),
    ).value;
    const run = landTimed(task.id, GATE);
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0, cards: 1 });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    const rows = listEvidence(state.db, run).filter((e) => e.kind === EvidenceKind.Acceptance);
    const last = rows.at(-1);
    expect(rows).toHaveLength(3);
    expect(last?.kind === EvidenceKind.Acceptance ? last.detail : null).toMatchObject({
      atLanding: true,
      reviewFollows: false,
      criteria: [{ criterion: GATE, verdict: AcceptanceVerdict.NotMet }],
    });
    expect(unprovenCards()).toHaveLength(1);
    expect(unprovenCards()[0]?.title).toMatch(/^1 check on merged work isn't met\. Fix it\?$/);
    expect(unprovenCards()[0]?.body).toContain('the full check took 20m 0s, limit 15m 0s');
    expect(unprovenCards()[0]?.detail?.['brief']).toMatchObject({
      happened: '1 check is still not met on merged work, across 1 change.',
      did: ['Measured the change after it merged and started no fix task.'],
    });
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);

    // The builder spends more attempts, then the fix is cancelled: its own card is raised, not lost behind the
    // measurement's.
    const [first] = unprovenCards();
    if (first === undefined) throw new Error('no card');
    inbox.answer(first.id, { choice: OutOfMovesChoice.More }, Answerer.Builder);
    const fix = followUpChainOf(state.db, task.id)[1];
    if (fix === undefined) throw new Error('no fix task');
    state.write((ctx) => cancelNeverStartedTask(ctx, fix));
    expect(settleFixTaskSource({ state, log: { warn: noop } }, fix)).toEqual({
      steps: 0,
      followUps: 0,
      cards: 1,
    });
    expect(unprovenCards()).toHaveLength(1);

    // A criterion 10db could not time (no check on its landing) is not left with no one: one card says why.
    const other = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Speed up the gate again',
        acceptanceCriteria: [GATE],
        areas: ['api'],
      }),
    ).value;
    const untimed = landTimed(other.id, GATE, false);
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0, cards: 1 });
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    // The open card of the cancelled fix takes the run as a second row.
    expect(unprovenCards()).toHaveLength(1);
    const untimedCard = unprovenCards().find((c) =>
      c.body.includes("10db can't time the full check"),
    );
    if (untimedCard === undefined) throw new Error('no untimed card');
    expect(untimedCard.title).toBe("2 checks on merged work aren't met. Fix them?");

    // Drop on its row takes the untimed measurement off the task, so the run is not left unverified for good.
    // The other row is still open on the same card.
    const stays = inbox.answer(
      untimedCard.id,
      { choice: OutOfMovesChoice.Drop, picks: [untimed] },
      Answerer.Builder,
    );
    expect(getTask(state.db, other.id).acceptanceCriteria).toEqual([]);
    expect(stays.state).toBe(InboxState.Open);
    expect(stays.title).toMatch(/^1 check on merged work isn't met\. Fix it\?$/);
    expect(stays.body).not.toContain("10db can't time the full check");
  });

  // Value: protects=one card per project holds a row per landed run, each answered on its own, and a later
  // sweep's run joins the open card; fails_when=a sweep raises a card per run, an answer to one row closes the
  // others, or a later run opens a second card; why_new=the landing sweep and the builder's answers (core);
  // no_claim=how the Inbox draws the rows
  it('holds the landed runs found in one sweep as rows of one card, answered one at a time', () => {
    const GATE = 'The full gate finishes in under 15 minutes';
    const project = seedProject(base);
    const landTask = (title: string): WorkstreamId => {
      const task = base.write((ctx) =>
        insertTask(ctx, project.id, { title, acceptanceCriteria: [GATE], areas: ['api'] }),
      ).value;
      return landTimed(task.id, GATE);
    };
    const a = landTask('Speed up A');
    const b = landTask('Speed up B');
    const c = landTask('Speed up C');

    expect(sweep(a, b, c)).toEqual({ steps: 0, followUps: 0, cards: 3 });
    const rowsOf = (card: InboxItemDto | undefined) =>
      OutOfMovesDetail.parse(card?.detail?.['outOfMoves']).rows?.map((r) => r.workstreamId);
    const [card, ...others] = unprovenCards();
    expect(others).toEqual([]);
    expect(card?.title).toBe("3 checks on merged work aren't met. Fix them?");
    expect(rowsOf(card)).toEqual([a, b, c]);
    if (card === undefined) throw new Error('no card');

    // Answering one row leaves the others open on the same card, and a repeat sweep adds nothing.
    const left = inbox.answer(
      card.id,
      { choice: OutOfMovesChoice.Drop, picks: [b] },
      Answerer.Builder,
    );
    expect(left.state).toBe(InboxState.Open);
    expect(left.title).toBe("2 checks on merged work aren't met. Fix them?");
    expect(rowsOf(left)).toEqual([a, c]);
    expect(sweep(a, b, c)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    expect(unprovenCards()).toHaveLength(1);
    // A pick the card does not hold is refused, and the card stays as it was.
    expect(() =>
      inbox.answer(card.id, { choice: OutOfMovesChoice.Drop, picks: [b] }, Answerer.Builder),
    ).toThrow(/no longer on this card/);

    // A run a later sweep finds joins the open card.
    const d = landTask('Speed up D');
    expect(sweep(d)).toEqual({ steps: 0, followUps: 0, cards: 1 });
    const [joined, ...rest] = unprovenCards();
    expect(rest).toEqual([]);
    expect(joined?.id).toBe(card.id);
    expect(rowsOf(joined)).toEqual([a, c, d]);

    // An answer with no picks answers every row left and closes the card.
    inbox.answer(card.id, { choice: OutOfMovesChoice.Drop }, Answerer.Builder);
    expect(unprovenCards()).toEqual([]);
  });

  // Value: protects=a spent-budget card counts only the runs that landed; fails_when=a cancelled fix task is
  // counted as an attempt; why_new=escaped bug found in review; no_claim=other follow-up paths' counts
  it('counts a cancelled fix task as no attempt on the spent-budget card', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE],
        areas: ['api'],
      }),
    ).value;
    const first = landRun(task.id, LANE);
    expect(sweep(first)).toEqual({ steps: 0, followUps: 1, cards: 0 });
    const chain = () => followUpChainOf(state.db, task.id);
    const cancelled = chain()[1];
    if (cancelled === undefined) throw new Error('no fix task');
    state.write((ctx) => cancelNeverStartedTask(ctx, cancelled));
    expect(settleFixTaskSource({ state, log: { warn: noop } }, cancelled).cards).toBe(1);
    const [card] = unprovenCards();
    if (card === undefined) throw new Error('no card');
    inbox.answer(card.id, { choice: OutOfMovesChoice.More }, Answerer.Builder);
    const retry = chain()[2];
    if (retry === undefined) throw new Error('no second fix task');
    expect(sweep(landRun(retry, LANE))).toEqual({ steps: 0, followUps: 0, cards: 1 });
    // Two runs landed: the original and the second fix task. The cancelled one never ran.
    expect(unprovenCards()[0]?.body).toContain('still not met after 2 attempts');
  });

  it('still files a fix for a landed run whose last acceptance read was a send-back', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE],
        areas: ['api'],
      }),
    ).value;
    const run = landRun(task.id, LANE, [], true);
    expect(sweep(run)).toEqual({ steps: 0, followUps: 1, cards: 0 });
    expect(followUpChainOf(state.db, task.id)).toHaveLength(2);
  });

  it('does not settle a held member left out of a shipped batch: its commits were reverted', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE, HANDS],
        areas: ['api'],
      }),
    ).value;
    const batchId = base.write((ctx) => {
      const batch = insertBatch(ctx, { projectId: project.id, title: 'b', baseBranch: 'main' });
      transitionBatch(ctx, batch.id, { to: BatchState.Open });
      transitionBatch(ctx, batch.id, { to: BatchState.Shipping });
      return transitionBatch(ctx, batch.id, { to: BatchState.Shipped }).id;
    }).value;
    const held = landRun(task.id, LANE, [HANDS], false, { batchId, leftOut: true });

    expect(sweep(held)).toEqual({ steps: 0, followUps: 0, cards: 0 });
    expect(listQaChecklist(state.db, { projectId: project.id, goalId: null })).toHaveLength(0);
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);
    expect(unprovenCards()).toEqual([]);
  });

  it('counts fix tasks along the whole chain, so a follow-up another path filed gets no extra fix', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE],
        areas: ['api'],
      }),
    ).value;
    const chain = () => followUpChainOf(state.db, task.id);
    const at = (index: number): TaskId => {
      const id = chain()[index];
      if (id === undefined) throw new Error(`no task at ${String(index)} of the chain`);
      return id;
    };
    expect(sweep(landRun(task.id, LANE))).toMatchObject({ followUps: 1 });
    expect(sweep(landRun(at(1), LANE))).toMatchObject({ followUps: 1 });
    // The builder's Change It on the last fix files a follow-up the sweep did not; it starts no new fix budget.
    const changeIt = base.write((ctx) =>
      insertAcceptanceFollowUp(ctx, at(2), { criteria: [LANE], note: 'Change it.' }),
    ).value;
    expect(sweep(landRun(changeIt.id, LANE))).toEqual({ steps: 0, followUps: 0, cards: 1 });
    expect(chain()).toHaveLength(4);
  });
});
