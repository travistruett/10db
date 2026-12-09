import {
  LinearEventKind,
  LinearPostState,
  LinearStatusType,
  LinearTransition,
  ToolCallStatus,
  WorkstreamState,
  type LinearStatusStep,
  type LinearTeamStatus as TeamStatus,
  type ToolCallView,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  appliedLabels,
  appliedStatuses,
  canMove,
  doneStatus,
  lastStatusSet,
  loopLandedStep,
  moveText,
  pickStatusMove,
  transitionOf,
  withoutHeldLabel,
} from './reporter-status';

/** When the update under test happened, and when the update 10db last set a status for did: an hour before. */
const AT = '2026-11-26T21:00:00.000Z';
const SET_AT = '2026-11-26T20:00:00.000Z';
const setBefore = (name: string | null) => (name === null ? null : { name, updateAt: SET_AT });

const status = (name: string, type: LinearStatusType, position: number): TeamStatus => ({
  name,
  type,
  position,
});

const TEAM: readonly TeamStatus[] = [
  status('Triage', LinearStatusType.Triage, 0),
  status('Backlog', LinearStatusType.Backlog, 1),
  status('Todo', LinearStatusType.Unstarted, 2),
  status('In Progress', LinearStatusType.Started, 3),
  status('In Review', LinearStatusType.Started, 4),
  status('Ready for Release', LinearStatusType.Started, 5),
  status('Done', LinearStatusType.Completed, 6),
  status('Canceled', LinearStatusType.Canceled, 7),
];

const at = (name: string): TeamStatus => {
  const found = TEAM.find((s) => s.name === name);
  if (found === undefined) throw new Error(name);
  return found;
};

const move = (transition: LinearTransition, current: string, lastSet: string | null = null) =>
  pickStatusMove({
    transition,
    happenedAt: AT,
    current: at(current),
    statuses: TEAM,
    lastSet: setBefore(lastSet),
  })?.state ?? null;

describe('a loop issue', () => {
  it('names Done by position or name, owns its started statuses, and lands at Done only when verified', () => {
    const nameless = (name: string, type: LinearStatusType): TeamStatus => ({ name, type });
    expect(doneStatus(TEAM)?.name).toBe('Done');
    expect(
      doneStatus([status('Shipped', 'completed', 9), status('Done', 'completed', 6)])?.name,
    ).toBe('Done');
    expect(
      doneStatus([nameless('Shipped', 'completed'), nameless('DONE', 'completed')])?.name,
    ).toBe('DONE');
    expect(doneStatus([nameless('Shipped', 'completed')])?.name).toBe('Shipped');
    expect(
      doneStatus([nameless('Shipped', 'completed'), nameless('Released', 'completed')]),
    ).toBeNull();

    // The builder moved it from In Progress to In Review since 10db's last set: a loop issue is moved anyway,
    // a plain one is left alone, and a completed one is left alone either way.
    const owned = (current: string, ownsStarted: boolean) =>
      pickStatusMove({
        transition: LinearTransition.Landed,
        step: { state: 'Ready for Release', label: null },
        happenedAt: AT,
        current: at(current),
        statuses: TEAM,
        lastSet: setBefore('In Progress'),
        ownsStarted,
      })?.state ?? null;
    expect(owned('In Review', true)).toBe('Ready for Release');
    expect(owned('In Review', false)).toBeNull();
    expect(owned('Done', true)).toBeNull();

    const review = { state: 'In Review', label: null };
    expect(loopLandedStep({ verified: true, statuses: TEAM, review })).toEqual({
      state: 'Done',
      label: null,
    });
    expect(loopLandedStep({ verified: false, statuses: TEAM, review })).toBe(review);
    expect(loopLandedStep({ verified: false, statuses: TEAM, review: undefined })).toBeUndefined();
    expect(moveText(LinearTransition.Landed, undefined, true)).toContain('Done');
  });
});

describe('pickStatusMove', () => {
  it('moves an issue not yet started to the first started status when the run starts', () => {
    expect(move(LinearTransition.Started, 'Triage')).toBe('In Progress');
    expect(move(LinearTransition.Started, 'Backlog')).toBe('In Progress');
    expect(move(LinearTransition.Started, 'Todo')).toBe('In Progress');
    // Linear's MCP server lists no positions, in no fixed order: the names place the two started statuses.
    const unordered: TeamStatus[] = [
      { name: 'In Review', type: LinearStatusType.Started },
      { name: 'In Progress', type: LinearStatusType.Started },
      { name: 'Backlog', type: LinearStatusType.Backlog },
      { name: 'Duplicate', type: 'duplicate' },
    ];
    const pick = (transition: LinearTransition, name: string) => {
      const current = unordered.find((s) => s.name === name);
      if (current === undefined) throw new Error(name);
      return (
        pickStatusMove({
          transition,
          happenedAt: AT,
          current,
          statuses: unordered,
          lastSet: null,
        })?.state ?? null
      );
    };
    expect(pick(LinearTransition.Started, 'Backlog')).toBe('In Progress');
    expect(pick(LinearTransition.Landed, 'Backlog')).toBe('In Review');
    expect(pick(LinearTransition.Landed, 'In Progress')).toBe('In Review');
    expect(pick(LinearTransition.Landed, 'In Review')).toBeNull();
    expect(pick(LinearTransition.Landed, 'Duplicate')).toBeNull();
    // Two started statuses whose names say neither progress nor review: either would be a guess.
    const unnamed: TeamStatus[] = [
      { name: 'Building', type: LinearStatusType.Started },
      { name: 'Checking', type: LinearStatusType.Started },
      { name: 'Backlog', type: LinearStatusType.Backlog },
    ];
    const backlog = unnamed[2];
    if (backlog === undefined) throw new Error('team');
    for (const transition of [LinearTransition.Started, LinearTransition.Landed])
      expect(
        pickStatusMove({
          transition,
          happenedAt: AT,
          current: backlog,
          statuses: unnamed,
          lastSet: null,
        }),
      ).toBeNull();
  });

  it('leaves a started, completed or canceled issue alone when the run starts', () => {
    for (const name of ['In Progress', 'In Review', 'Done', 'Canceled'])
      expect(move(LinearTransition.Started, name)).toBeNull();
  });

  it('moves to the review-like started status when work lands, never backwards or to completed', () => {
    for (const transition of [LinearTransition.Review, LinearTransition.Landed]) {
      expect(move(transition, 'Backlog')).toBe('In Review');
      expect(move(transition, 'In Progress')).toBe('In Review');
      expect(move(transition, 'In Review')).toBeNull();
      expect(move(transition, 'Ready for Release')).toBeNull();
      expect(move(transition, 'Done')).toBeNull();
    }
  });

  it("moves on every state change by the project's convention, with its label, and never a closed or builder-moved issue", () => {
    const step = (state: string | null, label: string | null): LinearStatusStep => ({
      state,
      label,
    });
    const by = (
      transition: LinearTransition,
      current: string,
      s: LinearStatusStep | undefined,
      lastSet: string | null = null,
      happenedAt = AT,
    ) =>
      pickStatusMove({
        transition,
        step: s,
        happenedAt,
        current: at(current),
        statuses: TEAM,
        lastSet: setBefore(lastSet),
      });
    const landing = step('in review', 'Ready for Release');
    // The convention's state, by name in any case, and its label.
    expect(by(LinearTransition.Landed, 'In Progress', landing)).toEqual({
      state: 'In Review',
      label: 'Ready for Release',
    });
    // Already there: only the label, so a retry moves nothing twice.
    expect(by(LinearTransition.Landed, 'In Review', landing)).toEqual({
      state: null,
      label: 'Ready for Release',
    });
    expect(by(LinearTransition.Landed, 'In Review', step('In Review', null))).toBeNull();
    // A label alone, a step that moves nothing, a state the team does not have.
    expect(by(LinearTransition.Waiting, 'In Progress', step(null, 'Needs Decision'))).toEqual({
      state: null,
      label: 'Needs Decision',
    });
    expect(by(LinearTransition.Started, 'Todo', step(null, null))).toBeNull();
    expect(by(LinearTransition.Started, 'Todo', step('Doing', null))).toBeNull();
    // A convention may name a completed status.
    expect(by(LinearTransition.Landed, 'In Review', step('Done', 'Live'))?.state).toBe('Done');
    // A closed issue never moves, nor one the builder moved since 10db's last set.
    for (const closed of ['Done', 'Canceled'])
      expect(by(LinearTransition.Started, closed, step('In Progress', 'Building'))).toBeNull();
    expect(by(LinearTransition.Landed, 'Todo', landing, 'In Progress')).toBeNull();
    // With no step: failed or cancelled goes back to the first unstarted status, only from a started status
    // 10db set; waiting moves nothing.
    for (const transition of [LinearTransition.Failed, LinearTransition.Cancelled]) {
      expect(by(transition, 'In Progress', undefined, 'In Progress')?.state).toBe('Todo');
      expect(by(transition, 'In Progress', undefined)).toBeNull();
      expect(by(transition, 'Backlog', undefined, 'Backlog')).toBeNull();
    }
    expect(by(LinearTransition.Waiting, 'In Progress', undefined)).toBeNull();
    // An update that happened before the newest one 10db set a status for is behind the issue. A failed run's
    // end retried after the task started again, or a start retried after the landing, moves nothing: neither
    // the status nor the label.
    const STALE = '2026-11-26T19:00:00.000Z';
    for (const transition of [LinearTransition.Failed, LinearTransition.Cancelled])
      expect(by(transition, 'In Progress', undefined, 'In Progress', STALE)).toBeNull();
    const starting = step('In Progress', 'Building');
    expect(by(LinearTransition.Started, 'In Review', starting, 'In Review', STALE)).toBeNull();
    expect(by(LinearTransition.Started, 'In Review', starting, 'In Review')?.state).toBe(
      'In Progress',
    );
    // A newer recorded update that can move the issue puts an older one behind it, whatever it set. The
    // retry's start found the issue in progress already and set nothing; the failed run's end, reported after
    // it, must not send the issue back to Todo while the task runs.
    const recorded = (event: LinearEventKind, createdAt: string, statusSet: string | null) => ({
      event,
      detail: {},
      state: LinearPostState.Recorded,
      statusSet,
      recordedAt: createdAt,
      createdAt,
    });
    const firstStart = recorded(LinearEventKind.RunStarted, SET_AT, 'In Progress');
    const BETWEEN = '2026-11-26T20:30:00.000Z';
    const later = (
      transition: LinearTransition,
      current: string,
      rows: Parameters<typeof lastStatusSet>[0],
    ) =>
      pickStatusMove({
        transition,
        happenedAt: BETWEEN,
        current: at(current),
        statuses: TEAM,
        lastSet: lastStatusSet(rows, undefined),
      });
    expect(later(LinearTransition.Failed, 'In Progress', [firstStart])?.state).toBe('Todo');
    expect(
      later(LinearTransition.Failed, 'In Progress', [
        firstStart,
        recorded(LinearEventKind.RunStarted, AT, null),
      ]),
    ).toBeNull();
    // A wait the convention names no step for can move nothing, so nothing is behind it: a start reported
    // after it still reaches In Progress.
    expect(
      later(LinearTransition.Started, 'Todo', [recorded(LinearEventKind.Waiting, AT, null)])?.state,
    ).toBe('In Progress');
    // What can move nothing needs no read of the issue's statuses: waiting with no step, and a step naming
    // neither a status nor a label.
    expect(canMove(LinearTransition.Waiting, undefined)).toBe(false);
    expect(canMove(LinearTransition.Started, step(null, null))).toBe(false);
    expect(canMove(LinearTransition.Waiting, step(null, 'Needs Decision'))).toBe(true);
    expect(canMove(LinearTransition.Failed, undefined)).toBe(true);
  });

  it('reads the transition each update is', () => {
    const post = (event: LinearEventKind, detail: Record<string, string> = {}) =>
      transitionOf({ event, detail });
    expect(post(LinearEventKind.RunStarted)).toBe(LinearTransition.Started);
    expect(post(LinearEventKind.Waiting)).toBe(LinearTransition.Waiting);
    expect(post(LinearEventKind.PrOpened)).toBe(LinearTransition.Review);
    expect(post(LinearEventKind.PrMerged)).toBe(LinearTransition.Landed);
    expect(post(LinearEventKind.Landed)).toBe(LinearTransition.Landed);
    expect(post(LinearEventKind.Ended, { to: WorkstreamState.Failed })).toBe(
      LinearTransition.Failed,
    );
    expect(post(LinearEventKind.Ended, { to: WorkstreamState.Cancelled })).toBe(
      LinearTransition.Cancelled,
    );
    expect(post(LinearEventKind.Ended, { to: WorkstreamState.Done })).toBeNull();
    expect(post(LinearEventKind.Verdict)).toBeNull();
    // A daily check carries the transition its task's state gives; one that names none moves nothing.
    expect(post(LinearEventKind.Reconcile, { transition: LinearTransition.Landed })).toBe(
      LinearTransition.Landed,
    );
    expect(post(LinearEventKind.Reconcile, { transition: 'shipped' })).toBeNull();
    expect(post(LinearEventKind.Reconcile)).toBeNull();
  });

  it("brings a drifted issue to its task's step on a daily check, and leaves a hand move alone", () => {
    const landed: LinearStatusStep = { state: 'In Review', label: 'Ready for Release' };
    const waiting: LinearStatusStep = { state: 'Backlog', label: 'Waiting for Input' };
    const check = (
      transition: LinearTransition,
      by: LinearStatusStep,
      current: string,
      lastSet: string | null,
    ) =>
      pickStatusMove({
        transition,
        step: by,
        happenedAt: AT,
        current: at(current),
        statuses: TEAM,
        lastSet: setBefore(lastSet),
      });
    // The landing's own update never reached Linear: the issue is still where 10db left it.
    expect(check(LinearTransition.Landed, landed, 'In Progress', 'In Progress')).toEqual({
      state: 'In Review',
      label: 'Ready for Release',
    });
    // The builder moved it back to Backlog by hand after 10db's last move: the check leaves it.
    expect(check(LinearTransition.Landed, landed, 'Backlog', 'In Progress')).toBeNull();
    // The builder moved it to the step's status by hand: the check adds no label either.
    expect(check(LinearTransition.Landed, landed, 'In Review', 'In Progress')).toBeNull();
    // The builder moved it on to review by hand: the waiting step leaves it too.
    expect(check(LinearTransition.Waiting, waiting, 'In Review', 'In Progress')).toBeNull();
  });

  it('drops a label the issue already has from a daily check, so an issue in step is not changed', () => {
    const inStep = { state: null, label: 'Ready for Release' };
    expect(withoutHeldLabel(inStep, ['Bug', 'ready for release'])).toBeNull();
    expect(withoutHeldLabel(inStep, ['Bug'])).toEqual(inStep);
    expect(withoutHeldLabel({ state: 'In Review', label: 'Bug' }, ['Bug'])).toEqual({
      state: 'In Review',
      label: null,
    });
  });

  it('picks by type and position when the names say nothing', () => {
    const team = [
      status('Next', LinearStatusType.Unstarted, 10),
      status('Doing', LinearStatusType.Started, 20),
      status('Checking', LinearStatusType.Started, 30),
      status('Shipped', LinearStatusType.Completed, 40),
    ];
    const current = team[1];
    if (current === undefined) throw new Error('team');
    expect(
      pickStatusMove({
        transition: LinearTransition.Review,
        happenedAt: AT,
        current,
        statuses: team,
        lastSet: null,
      })?.state,
    ).toBe('Checking');
  });

  it('finds no review-like status in a team with one started status', () => {
    const team = [
      status('Todo', LinearStatusType.Unstarted, 1),
      status('Doing', LinearStatusType.Started, 2),
      status('Done', LinearStatusType.Completed, 3),
    ];
    const current = team[1];
    if (current === undefined) throw new Error('team');
    expect(
      pickStatusMove({
        transition: LinearTransition.Landed,
        happenedAt: AT,
        current,
        statuses: team,
        lastSet: null,
      }),
    ).toBeNull();
  });

  it('uses the name only to break a tie between started statuses after the current one', () => {
    const team = [
      status('Todo', LinearStatusType.Unstarted, 1),
      status('In Progress', LinearStatusType.Started, 2),
      status('QA Hold', LinearStatusType.Started, 3),
      status('Code Review', LinearStatusType.Started, 4),
    ];
    const current = team[1];
    if (current === undefined) throw new Error('team');
    expect(
      pickStatusMove({
        transition: LinearTransition.Review,
        happenedAt: AT,
        current,
        statuses: team,
        lastSet: null,
      })?.state,
    ).toBe('Code Review');
  });

  it('leaves a status the builder set since 10db last set one', () => {
    expect(move(LinearTransition.Review, 'In Progress', 'In Progress')).toBe('In Review');
    expect(move(LinearTransition.Review, 'Backlog', 'In Progress')).toBeNull();
    expect(move(LinearTransition.Started, 'Todo', 'In Review')).toBeNull();
  });

  it("measures a run's later update from the status the run already picked, not from the status it read", () => {
    const inRun = (transition: LinearTransition, runPick: string, lastSet: string | null = null) =>
      pickStatusMove({
        transition,
        happenedAt: AT,
        current: at('Backlog'),
        statuses: TEAM,
        lastSet: setBefore(lastSet),
        runPick,
      })?.state ?? null;
    // A start then a landing, both carrying the one read of Backlog: the landing goes on from In Progress.
    expect(inRun(LinearTransition.Landed, 'In Progress')).toBe('In Review');
    // The landing reported first: the start never takes the issue back.
    expect(inRun(LinearTransition.Started, 'In Review')).toBeNull();
    expect(inRun(LinearTransition.Landed, 'In Review')).toBeNull();
    // The run's first pick already found the issue where 10db left it.
    expect(inRun(LinearTransition.Landed, 'In Progress', 'Backlog')).toBe('In Review');
  });

  it('counts a status as set only when its save_issue came back done', () => {
    const saveIssue = (status: ToolCallStatus, state: string, server = 'linear'): ToolCallView => ({
      id: `${server}-${state}-${status}`,
      harnessTool: `${server}.save_issue`,
      status,
      title: 'save_issue',
      startedAt: '2026-11-26T20:46:00.000Z',
      durationMs: 10,
      parentId: null,
      refusal: null,
      deniedBy: null,
      limit: null,
      soft: null,
      failure: null,
      kind: 'mcp',
      server,
      tool: 'save_issue',
      argumentsPreview: JSON.stringify({
        id: 'issue-uuid-1',
        state,
        addLabels: [`Label of ${state}`],
      }),
      resultTail: null,
      error: status === ToolCallStatus.Failed ? 'Linear answered 500' : null,
    });
    // A label counts the same way: only the one a done call carried.
    expect([
      ...appliedLabels(
        [saveIssue(ToolCallStatus.Denied, 'Done'), saveIssue(ToolCallStatus.Done, 'In Review')],
        ['mcp__linear__'],
      ),
    ]).toEqual(['Label of In Review']);
    const applied = appliedStatuses(
      [
        saveIssue(ToolCallStatus.Failed, 'In Progress'),
        saveIssue(ToolCallStatus.Running, 'Todo'),
        saveIssue(ToolCallStatus.Denied, 'Done'),
        saveIssue(ToolCallStatus.Done, 'In Review'),
        // Another server's tool of the same name is not Linear's.
        saveIssue(ToolCallStatus.Done, 'Canceled', 'tracker'),
      ],
      ['mcp__linear__'],
    );
    expect([...applied]).toEqual(['In Review']);
  });
});
