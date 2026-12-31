import {
  AppStartChoice,
  AppTargetKind,
  HoldFor,
  StopRefusal,
  type AppCost,
  type TaskId,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  AdmissionKind,
  admitStart,
  copyBudgetBytes,
  expectedBytes,
  type StoppableApp,
} from './budget-rule';

const GB = 1_000_000_000;
const MIN = 60_000;

const app = (name: string, over: Partial<StoppableApp> = {}): StoppableApp => ({
  target: { kind: AppTargetKind.Task, taskId: name as TaskId },
  copyId: name.padEnd(12, '0') as StoppableApp['copyId'],
  projectId: 'prj' as StoppableApp['projectId'],
  label: name,
  bytes: 2 * GB,
  idleMs: 10 * MIN,
  openedIn: null,
  refusesStop: null,
  engineBytes: 0,
  ...over,
});

const base = {
  needBytes: 2 * GB,
  needContainerBytes: 0,
  inUseBytes: 0,
  budgetBytes: 8 * GB,
  pressure: 1,
  engineFreeBytes: null,
  engineTotalBytes: null,
  floorBytes: 0,
  running: [],
  holdFor: HoldFor.Builder,
} as const;

describe('the copy budget', () => {
  it('is half the Mac less 1 GB for each other lane, and nothing below zero', () => {
    expect(copyBudgetBytes({ totalBytes: 16 * GB, otherBusyLanes: 0 })).toBe(8 * GB);
    expect(copyBudgetBytes({ totalBytes: 16 * GB, otherBusyLanes: 3 })).toBe(5 * GB);
    expect(copyBudgetBytes({ totalBytes: 64 * GB, otherBusyLanes: 2 })).toBe(30 * GB);
    expect(copyBudgetBytes({ totalBytes: 16 * GB, otherBusyLanes: 12 })).toBe(0);
  });

  it('expects a measured peak, the warm one for a warm start, else a default', () => {
    const cost: AppCost = {
      coldBytes: 2 * GB,
      warmBytes: GB,
      coldContainerBytes: GB,
      warmContainerBytes: null,
      coldMs: null,
      warmMs: null,
    };
    expect(expectedBytes(cost, false, true)).toEqual({
      bytes: 3 * GB,
      containerBytes: GB,
      measured: true,
    });
    // No warm container figure: the cold one stands in.
    expect(expectedBytes(cost, true, true)).toEqual({
      bytes: 2 * GB,
      containerBytes: GB,
      measured: true,
    });
    expect(expectedBytes(null, false, false)).toEqual({
      bytes: GB,
      containerBytes: 0,
      measured: false,
    });
    expect(expectedBytes(null, false, true).bytes).toBe(2.5 * GB);
  });
});

describe('admitting a start', () => {
  it('starts when it fits, saying a warning', () => {
    expect(admitStart(base)).toMatchObject({ kind: AdmissionKind.Start, sentence: null });
    expect(admitStart({ ...base, pressure: 2 })).toMatchObject({
      kind: AdmissionKind.Start,
      sentence: expect.stringContaining('short of memory') as string,
    });
  });

  it('refuses on critical pressure however much fits, and offers no start anyway', () => {
    const answer = admitStart({ ...base, pressure: 4 });
    expect(answer.kind).toBe(AdmissionKind.Ask);
    expect(answer.ask?.options.map((o) => o.choice)).toEqual([
      AppStartChoice.Wait,
      AppStartChoice.Cancel,
    ]);
    expect(admitStart({ ...base, pressure: 4, holdFor: HoldFor.Work }).kind).toBe(
      AdmissionKind.Skip,
    );
  });

  it('keeps the engine floor, and ignores an engine whose whole memory is at or under it', () => {
    const engine = { floorBytes: 4 * GB, engineTotalBytes: 12 * GB, needContainerBytes: 2 * GB };
    expect(admitStart({ ...base, ...engine, engineFreeBytes: 6 * GB }).kind).toBe(
      AdmissionKind.Start,
    );
    expect(admitStart({ ...base, ...engine, engineFreeBytes: 5 * GB }).kind).toBe(
      AdmissionKind.Ask,
    );
    expect(
      admitStart({ ...base, ...engine, engineTotalBytes: 4 * GB, engineFreeBytes: 0 }).kind,
    ).toBe(AdmissionKind.Start);
  });

  it('asks a builder, with the idlest first, and never offers an app that refuses a stop', () => {
    const running = [
      app('fresh', { idleMs: MIN }),
      app('idle', { idleMs: 40 * MIN }),
      app('pass', { idleMs: 90 * MIN, refusesStop: StopRefusal.Pass }),
      app('shown', { idleMs: 90 * MIN, refusesStop: StopRefusal.Preview }),
      app('live', { idleMs: 90 * MIN, refusesStop: StopRefusal.LiveRun }),
      app('held', { idleMs: 90 * MIN, refusesStop: StopRefusal.Leased }),
    ];
    const answer = admitStart({ ...base, inUseBytes: 7 * GB, running });
    expect(answer.kind).toBe(AdmissionKind.Ask);
    const stopped = (answer.ask?.options ?? []).flatMap((o) => (o.stops === null ? [] : [o]));
    expect(stopped.map((o) => [o.choice, o.stops])).toEqual([
      [AppStartChoice.StopIdlest, running[1]?.target],
      [AppStartChoice.StopApp, running[0]?.target],
    ]);
    expect(answer.ask?.sentence).toBe(
      'Starting this needs about 2.0 GB; 7.0 GB are in use by 6 copies. Stop the idlest (idle, idle 40 min)?',
    );
  });

  it('stops idle apps for work when that is enough, and else skips with the sentence', () => {
    const running = [app('a', { idleMs: 5 * MIN }), app('b', { idleMs: 30 * MIN })];
    const enough = admitStart({
      ...base,
      holdFor: HoldFor.Work,
      inUseBytes: 7 * GB,
      running,
    });
    expect(enough.kind).toBe(AdmissionKind.StopThenStart);
    expect(enough.stops).toEqual([running[1]?.target]);
    const refusing = running.map((one) => ({ ...one, refusesStop: StopRefusal.LiveRun }));
    const skipped = admitStart({
      ...base,
      holdFor: HoldFor.Work,
      inUseBytes: 7 * GB,
      running: refusing,
    });
    expect(skipped).toMatchObject({ kind: AdmissionKind.Skip, stops: [] });
    expect(skipped.sentence).toContain('Not started: Starting this needs about 2.0 GB');
  });

  it('stops nothing for an engine shortage that no stop would ease', () => {
    const engine = { floorBytes: 4 * GB, engineTotalBytes: 12 * GB, engineFreeBytes: 3 * GB };
    const holds = app('holds', { engineBytes: 2 * GB });
    const work = { ...base, ...engine, holdFor: HoldFor.Work };
    expect(admitStart({ ...work, running: [app('none')] })).toMatchObject({
      kind: AdmissionKind.Skip,
      stops: [],
    });
    expect(admitStart({ ...work, running: [app('none'), holds] }).stops).toEqual([holds.target]);
  });
});
