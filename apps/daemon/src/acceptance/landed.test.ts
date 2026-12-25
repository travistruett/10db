import {
  AcceptanceVerdict,
  EvidenceKind,
  InboxKind,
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
  landedRunsDueHourly,
  openChecksOf,
  recentlyLandedRuns,
  settleFixTaskSource,
  settleLandedRuns,
} from './landed';

const LANE = 'The API answers 404 for an unknown id';
const HANDS = 'The phone app says Tailscale is off on your phone instead of loading forever';

let close: () => void;
let base: Store;
let state: StateStore;

beforeEach(() => {
  const test = createTestStore();
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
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

const cards = () => listInbox(state.db, {});
/** The checks the task's drawer says are not met, in order. */
const openLines = (id: TaskId) => openChecksOf(state.db, id).map((c) => c.criterion);

describe('the sweep of changes that landed', () => {
  // Value: protects=checks a merged change left open are retried twice, then stay on the task, and are never a card;
  // fails_when=a spent or cancelled fix raises a card, the task stops saying which check is open, or it still says so
  // after a fix proved it; why_new=escaped: a cleanup that cancelled fix tasks put 23 merged checks in the Inbox;
  // no_claim=how the drawer draws them
  it('files a fix task per landed attempt, two at most, then leaves the checks on the task and asks nothing', () => {
    const project = seedProject(base);
    const task = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Answer 404',
        acceptanceCriteria: [LANE, HANDS],
        areas: ['api'],
      }),
    ).value;
    expect(openLines(task.id)).toEqual([]);
    const first = landRun(task.id, LANE, [HANDS]);

    // One checklist step for the hands-only criterion, one fix task at round 2; a repeat does nothing.
    expect(sweep(first)).toEqual({ steps: 1, followUps: 1 });
    expect(sweep(first)).toEqual({ steps: 0, followUps: 0 });
    expect(listQaChecklist(state.db, { projectId: project.id, goalId: null })).toHaveLength(1);
    const chain = () => followUpChainOf(state.db, task.id);
    expect(chain()).toHaveLength(2);

    // The fix lands unproven too: the second and last fix task is filed, and then nothing.
    const fixAt = (index: number): TaskId => {
      const id = chain()[index];
      if (id === undefined) throw new Error(`no task at ${String(index)} of the chain`);
      return id;
    };
    const second = landRun(fixAt(1), LANE);
    expect(sweep(second)).toEqual({ steps: 0, followUps: 1 });
    const third = landRun(fixAt(2), LANE);
    expect(sweep(first, second, third)).toEqual({ steps: 0, followUps: 0 });
    expect(chain()).toHaveLength(3);
    expect(cards()).toEqual([]);
    expect(openChecksOf(state.db, task.id)[0]).toEqual({
      criterion: LANE,
      verdict: AcceptanceVerdict.NotMet,
      found: 'not met',
    });
    const landed = recentlyLandedRuns(state.db, Date.now());
    expect(landed).toEqual(expect.arrayContaining([first, second, third]));
    // Two days on, only the runs a fix was filed for can still change; one with nothing open waits for the next start.
    const inTwoDays = Date.now() + 2 * 24 * 60 * 60_000;
    expect(landedRunsDueHourly(state.db, landed, Date.now())).toEqual(landed);
    expect(new Set(landedRunsDueHourly(state.db, landed, inTwoDays))).toEqual(
      new Set([first, second]),
    );

    // A cancelled fix settles its checks: nothing else is filed or asked, and the task still says what is open.
    const other = base.write((ctx) =>
      insertTask(ctx, project.id, { title: 'Again', acceptanceCriteria: [LANE], areas: ['api'] }),
    ).value;
    const run = landRun(other.id, LANE);
    expect(sweep(run)).toEqual({ steps: 0, followUps: 1 });
    const fix = followUpChainOf(state.db, other.id)[1];
    if (fix === undefined) throw new Error('no fix task');
    state.write((ctx) => cancelNeverStartedTask(ctx, fix));
    expect(settleFixTaskSource({ state, log: { warn: noop } }, fix)).toEqual({
      steps: 0,
      followUps: 0,
    });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    expect(cards()).toEqual([]);
    expect(openLines(other.id)).toEqual([LANE]);

    // A fix that landed and met the check takes it off the task it was filed for.
    const proven = base.write((ctx) =>
      insertTask(ctx, project.id, { title: 'Proven', acceptanceCriteria: [LANE], areas: ['api'] }),
    ).value;
    sweep(landRun(proven.id, LANE));
    const good = followUpChainOf(state.db, proven.id)[1];
    if (good === undefined) throw new Error('no fix task');
    expect(openLines(proven.id)).toEqual([LANE]);
    landRun(good, LANE, [], false, null, undefined, [
      { criterion: LANE, verdict: AcceptanceVerdict.Met, note: 'met' },
    ]);
    expect(openLines(proven.id)).toEqual([]);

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
    expect(sweep(oldRun)).toEqual({ steps: 0, followUps: 0 });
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
    expect(sweep(run)).toEqual({ steps: 2, followUps: 0 });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    const steps = listQaChecklist(state.db, { projectId: project.id, goalId: null }).map(
      (s) => s.step,
    );
    expect(steps).toHaveLength(2);
    expect(steps.some((s) => s.includes('Chromium'))).toBe(true);
    expect(steps.some((s) => s.includes('Open the brainstorm-chat spec'))).toBe(true);
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);
    expect(cards()).toEqual([]);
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
    expect(sweep(run)).toEqual({ steps: 1, followUps: 1 });
    const fixId = followUpChainOf(state.db, task.id)[1];
    if (fixId === undefined) throw new Error('no fix task');
    expect(getTask(state.db, fixId).acceptanceCriteria).toEqual([LANE]);
    expect(
      listQaChecklist(state.db, { projectId: project.id, goalId: null }).map((s) => s.step),
    ).toEqual([`Take the measurement yourself: ${MEASURE}`]);
    expect(cards()).toEqual([]);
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
    expect(sweep(landRun(task.id, LANE))).toEqual({ steps: 0, followUps: 1 });
    const fixId = followUpChainOf(state.db, task.id)[1];
    if (fixId === undefined) throw new Error('no fix task');
    const empty = landRun(fixId, LANE, [], false, null, []);
    expect(sweep(empty)).toEqual({ steps: 1, followUps: 0 });
    expect(followUpChainOf(state.db, task.id)).toHaveLength(2);
    expect(cards()).toEqual([]);
    expect(
      listQaChecklist(state.db, { projectId: project.id, goalId: null }).map((s) => s.step),
    ).toEqual([`Couldn't prove: ${LANE}`]);
  });

  // Value: protects=a measurement criterion is credited only by 10db's numbers at landing;
  // fails_when=an owned criterion over its bound reads met, files a fix task or a card, or the task doesn't say so;
  // why_new=the landing sweep decides credit (core); no_claim=lane-measured numbers are true
  it('reads an owned measurement at landing: over its bound writes one row, no fix task and no card', () => {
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
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    const rows = listEvidence(state.db, run).filter((e) => e.kind === EvidenceKind.Acceptance);
    const last = rows.at(-1);
    expect(rows).toHaveLength(3);
    expect(last?.kind === EvidenceKind.Acceptance ? last.detail : null).toMatchObject({
      atLanding: true,
      reviewFollows: false,
      criteria: [{ criterion: GATE, verdict: AcceptanceVerdict.NotMet }],
    });
    expect(openLines(task.id)).toEqual([GATE]);
    expect(openChecksOf(state.db, task.id)[0]?.found).toContain(
      'the full check took 20m 0s, limit 15m 0s',
    );
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);

    // A criterion 10db could not time (no check on its landing) stays on its task too, with why.
    const other = base.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Speed up the gate again',
        acceptanceCriteria: [GATE],
        areas: ['api'],
      }),
    ).value;
    const untimed = landTimed(other.id, GATE, false);
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0 });
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0 });
    expect(openLines(other.id)).toEqual([GATE]);
    expect(openChecksOf(state.db, other.id)[0]?.found).toContain("10db can't time the full check");
    expect(cards()).toEqual([]);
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
    expect(sweep(run)).toEqual({ steps: 0, followUps: 1 });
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

    expect(sweep(held)).toEqual({ steps: 0, followUps: 0 });
    expect(listQaChecklist(state.db, { projectId: project.id, goalId: null })).toHaveLength(0);
    expect(followUpChainOf(state.db, task.id)).toHaveLength(1);
    expect(cards()).toEqual([]);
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
    expect(sweep(landRun(changeIt.id, LANE))).toEqual({ steps: 0, followUps: 0 });
    expect(chain()).toHaveLength(4);
  });
});
