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
  StepRole,
  StepStatus,
  ToolAccess,
  WorkstreamFailure,
  WorkstreamState,
  WorkstreamStep,
  type AcceptanceCriterionResult,
  type AcceptanceDetail,
  type BatchId,
  type ProjectId,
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
  patchTask,
  patchWorkstream,
  seedProject,
  setQaChecklistItemDone,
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
  settleBuilderChecks,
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

function seedTask(projectId: ProjectId, title: string, criteria: string[]) {
  return base.write((ctx) =>
    insertTask(ctx, projectId, { title, acceptanceCriteria: criteria, areas: ['api'] }),
  ).value;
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
  /** Why the run failed instead of finishing. */
  failureKind: WorkstreamFailure | null = null,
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
      member?.leftOut
        ? WorkstreamState.Held
        : failureKind === null
          ? WorkstreamState.Done
          : WorkstreamState.Failed,
    ] as const)
      transitionWorkstream(ctx, run.id, { to, fence: null });
    if (failureKind !== null) patchWorkstream(ctx, run.id, null, { failureKind });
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
  // The run's own read, before it landed: 10db times this criterion at landing.
  const run = landRun(
    taskId,
    criterion,
    [],
    false,
    null,
    [],
    [{ criterion, verdict: AcceptanceVerdict.Unread, note: OWNED_MEASURE_NOTE }],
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

/** Leaves `words` as the run's build report, as its agent's final message would. */
function report(run: WorkstreamId, words: string): void {
  const step = WorkstreamStep.parse({
    role: StepRole.Implement,
    personaId: null,
    personaName: 'Implementer',
    tools: ToolAccess.Edit,
    profileId: null,
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    need: 0,
    reason: '',
    overBudget: false,
    pinned: false,
    status: StepStatus.Done,
    attempts: 0,
    startedAt: null,
    sessionFloor: 0,
    result: null,
    report: { summary: words, sessionId: mintId('Session'), at: new Date().toISOString() },
  });
  state.write((ctx) => {
    patchWorkstream(ctx, run, null, { steps: [step] });
  });
}

const cards = () => listInbox(state.db, {});
/** The project's checklist, each step with why it is the builder's. */
const checklist = (projectId: ProjectId) =>
  listQaChecklist(state.db, { projectId, goalId: null }).map((s) => [s.step, s.note]);
/** The checks the task's drawer says are not met, in order. */
const openLines = (id: TaskId) => openChecksOf(state.db, id).map((c) => c.criterion);

describe('the sweep of changes that landed', () => {
  // A cleanup that cancelled fix tasks once put 23 merged checks in the Inbox.
  it('files a fix task per landed attempt, two at most, then leaves the checks on the task and asks nothing', () => {
    const project = seedProject(base);
    const task = seedTask(project.id, 'Answer 404', [LANE, HANDS]);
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
    const other = seedTask(project.id, 'Again', [LANE]);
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
    const proven = seedTask(project.id, 'Proven', [LANE]);
    sweep(landRun(proven.id, LANE));
    const good = followUpChainOf(state.db, proven.id)[1];
    if (good === undefined) throw new Error('no fix task');
    expect(openLines(proven.id)).toEqual([LANE]);
    landRun(good, LANE, [], false, null, undefined, [
      { criterion: LANE, verdict: AcceptanceVerdict.Met, note: 'met' },
    ]);
    expect(openLines(proven.id)).toEqual([]);

    // A run an older acceptance card already handled gets nothing.
    const old = seedTask(project.id, 'Old', [LANE]);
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

  it('puts the builder and outside criteria on no task, no card: steps carry the drafted text', () => {
    const BROWSER = 'By hand in Chromium and WebKit, the pill shows';
    const SPEC = 'The brainstorm-chat spec gives the count caps';
    const project = seedProject(base);
    const task = seedTask(project.id, 'Show the pill', [BROWSER, SPEC]);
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

  it('files one fix task naming only the code criterion when a measurement sits beside it', () => {
    const MEASURE = 'the PR shows lsof and ps spawns per minute before and after';
    const project = seedProject(base);
    const task = seedTask(project.id, 'Cut spawns', [LANE, MEASURE]);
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

  it('asks one more agent to check what a fix found nothing to change in, then lists it once with why', () => {
    const project = seedProject(base);
    const chainOf = (id: TaskId) => followUpChainOf(state.db, id);
    const at = (id: TaskId, index: number): TaskId => {
      const found = chainOf(id)[index];
      if (found === undefined) throw new Error(`no task at ${String(index)} of the chain`);
      return found;
    };
    const task = seedTask(project.id, 'Answer 404', [LANE]);
    const first = landRun(task.id, LANE);
    expect(sweep(first)).toEqual({ steps: 0, followUps: 1 });
    const fix = landRun(at(task.id, 1), LANE, [], false, null, []);
    expect(sweep(fix)).toEqual({ steps: 0, followUps: 1 });
    expect(getTask(state.db, at(task.id, 2)).description).toContain('this is a check, not a build');
    expect(sweep(first, fix)).toEqual({ steps: 0, followUps: 0 });

    // The check could not show it either: one step, on the task the builder knows, with the agent's own reason.
    const check = landRun(at(task.id, 2), LANE, [], false, null, []);
    report(check, `Checklist: ${LANE} :: The sandbox has no database; open /api/things/none`);
    expect(sweep(check)).toEqual({ steps: 1, followUps: 0 });
    expect(sweep(first, fix, check)).toEqual({ steps: 0, followUps: 0 });
    expect(chainOf(task.id)).toHaveLength(3);
    expect(checklist(project.id)).toEqual([
      [`Couldn't prove: ${LANE}`, 'The sandbox has no database; open /api/things/none'],
    ]);
    expect(cards()).toEqual([]);

    // A check that saw it hold settles it: nothing on the list, and nothing left open on the task.
    const other = seedTask(project.id, 'Answer 404 again', [LANE]);
    sweep(landRun(other.id, LANE));
    sweep(landRun(at(other.id, 1), LANE, [], false, null, []));
    expect(openLines(other.id)).toEqual([LANE]);
    const seen = landRun(at(other.id, 2), LANE, [], false, null, []);
    report(seen, `Checked: ${LANE} :: Asked for an unknown id and got a 404`);
    expect(sweep(seen)).toEqual({ steps: 0, followUps: 0 });
    expect(checklist(project.id)).toHaveLength(1);
    expect(openLines(other.id)).toEqual([]);

    // A fix that failed with nothing built never lands: the check after it still settles the first task, at once.
    const deps = { state, log: { warn: noop } };
    const failing = seedTask(project.id, 'Answer 404 once more', [LANE]);
    sweep(landRun(failing.id, LANE));
    const nothing = WorkstreamFailure.NothingBuilt;
    landRun(at(failing.id, 1), LANE, [], false, null, [], null, nothing);
    expect(settleFixTaskSource(deps, at(failing.id, 1))).toEqual({ steps: 0, followUps: 1 });
    landRun(at(failing.id, 2), LANE, [], false, null, []);
    expect(settleFixTaskSource(deps, at(failing.id, 2))).toEqual({ steps: 1, followUps: 0 });
  });

  it('gives the builder only what no agent checked, and always what needs them', () => {
    const BY_HAND = 'By hand, the pill shows on the empty page';
    const AS_ADMIN = 'Signed in as an admin, the menu has Export';
    const PAID = 'By hand, a paid run finishes';
    const project = seedProject(base);
    const task = seedTask(project.id, 'Show the pill', [BY_HAND, AS_ADMIN, HANDS, PAID]);
    const run = landRun(task.id, BY_HAND, [AS_ADMIN]);
    report(
      run,
      [
        `Checked: ${BY_HAND} :: Opened the empty page and saw the pill`,
        `Checklist: ${AS_ADMIN} :: The test user is no admin; sign in as one and open the menu`,
        `Checked: ${HANDS} :: Read the code`,
        `Checked: ${PAID} :: Read the code`,
      ].join('\n'),
    );
    expect(sweep(run)).toEqual({ steps: 3, followUps: 0 });
    expect(checklist(project.id).map(([, note]) => note)).toEqual([
      'The test user is no admin; sign in as one and open the menu',
      'Needs a real device.',
      'A live or paid run is yours to start.',
    ]);
    expect(openLines(task.id)).toEqual([AS_ADMIN, HANDS, PAID]);
  });

  it('lists what the builder asked to check, whenever they ask, and takes back only what is unticked', () => {
    const project = seedProject(base);
    const met = (criterion: string): AcceptanceCriterionResult => ({
      criterion,
      verdict: AcceptanceVerdict.Met,
      note: 'met',
    });
    const OTHER = 'The list has a heading';
    const task = seedTask(project.id, 'Answer 404', [LANE, OTHER]);
    const ask = (builderChecks: boolean): void => {
      base.write((ctx) => patchTask(ctx, task.id, { builderChecks }));
      settleBuilderChecks({ state, log: { warn: noop } }, task.id);
    };
    ask(true);
    expect(checklist(project.id)).toEqual([]);
    const run = landRun(task.id, LANE, [], false, null, undefined, [met(LANE), met(OTHER)]);
    report(run, `Checked: ${LANE} :: Got a 404`);
    expect(sweep(run)).toEqual({ steps: 2, followUps: 0 });
    expect(checklist(project.id)).toEqual([
      [LANE, 'You asked to check this. An agent saw: Got a 404'],
      [OTHER, 'You asked to check this.'],
    ]);
    const [first] = listQaChecklist(state.db, { projectId: project.id, goalId: null });
    if (first === undefined) throw new Error('no step');
    base.write((ctx) => setQaChecklistItemDone(ctx, first.id, true));
    ask(false);
    expect(checklist(project.id)).toHaveLength(1);
    ask(true);
    expect(checklist(project.id)).toHaveLength(2);

    // One they asked for that agents then can't prove is on the list once, in its own words.
    const open = seedTask(project.id, 'Answer 404 later', [LANE]);
    base.write((ctx) => patchTask(ctx, open.id, { builderChecks: true }));
    expect(sweep(landRun(open.id, LANE))).toEqual({ steps: 1, followUps: 1 });
    for (const index of [1, 2]) {
      const fix = followUpChainOf(state.db, open.id)[index];
      if (fix === undefined) throw new Error('no fix task');
      expect(sweep(landRun(fix, LANE, [], false, null, [])).steps).toBe(0);
    }
    expect(checklist(project.id)).toHaveLength(3);
  });

  it('reads an owned measurement at landing: over its bound writes one row, no fix task and no card', () => {
    const GATE = 'The full gate finishes in under 15 minutes';
    const project = seedProject(base);
    const task = seedTask(project.id, 'Speed up the gate', [GATE]);
    const run = landTimed(task.id, GATE);
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    expect(sweep(run)).toEqual({ steps: 0, followUps: 0 });
    const rows = listEvidence(state.db, run).filter((e) => e.kind === EvidenceKind.Acceptance);
    const last = rows.at(-1);
    expect(rows).toHaveLength(2);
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
    const other = seedTask(project.id, 'Speed up the gate again', [GATE]);
    const untimed = landTimed(other.id, GATE, false);
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0 });
    expect(sweep(untimed)).toEqual({ steps: 0, followUps: 0 });
    expect(openLines(other.id)).toEqual([GATE]);
    expect(openChecksOf(state.db, other.id)[0]?.found).toContain("10db can't time the full check");
    expect(cards()).toEqual([]);
  });

  it('still files a fix for a landed run whose last acceptance read was a send-back', () => {
    const project = seedProject(base);
    const task = seedTask(project.id, 'Answer 404', [LANE]);
    const run = landRun(task.id, LANE, [], true);
    expect(sweep(run)).toEqual({ steps: 0, followUps: 1 });
    expect(followUpChainOf(state.db, task.id)).toHaveLength(2);
  });

  it('does not settle a held member left out of a shipped batch: its commits were reverted', () => {
    const project = seedProject(base);
    const task = seedTask(project.id, 'Answer 404', [LANE, HANDS]);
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
    const task = seedTask(project.id, 'Answer 404', [LANE]);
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
