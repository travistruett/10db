import { mintId, PictureVerdict, ScreenKind } from '@10db/contracts';
import type { TaskScreenRow } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { lookPair, taskVerdicts } from './verdict';

// A before only judges a change when it was checked for readiness (it has the page time of its shot) and was
// taken for this run of the task. A stale or unchecked before leaves the route with its after alone.

const taskId = mintId('Task');
const look = { viewport: { width: 1440, height: 900 }, theme: 'default' } as const;

function row(
  kind: ScreenKind,
  createdAt: string,
  over: Partial<TaskScreenRow> = {},
): TaskScreenRow {
  return {
    id: mintId('TaskScreen'),
    taskId,
    turnId: null,
    kind,
    route: '/accounts',
    ...look,
    sha256: kind === ScreenKind.Before ? 'aaa' : 'bbb',
    size: 1,
    width: 1440,
    height: 900,
    storedPath: '/nowhere',
    keptSha: null,
    settled: true,
    settleReason: null,
    pageTime: '2026-12-01T00:00:00.000Z',
    motionCells: [],
    fullSha256: null,
    ariaText: null,
    liveBoxes: [],
    url: null,
    title: null,
    note: null,
    sentSessionId: null,
    createdAt,
    prunedAt: null,
    ...over,
  };
}

const unread = (): Uint8Array => {
  throw new Error('no file');
};

// Value: protects=a before that was never readiness-checked, or that predates the run, never judges a
// change; fails_when=a spinner before against an after reads as Changed; why_new=escaped bug (the 2026-11-30
// loading-spinner Before behind a Changed verdict); no_claim=the pixel compare itself.
describe('which before may judge a change', () => {
  const after = row(ScreenKind.After, '2026-12-02T10:00:00.000Z');

  it('uses a settled before that has a page time and was taken during the run', () => {
    const before = row(ScreenKind.Before, '2026-12-02T09:00:00.000Z', { sha256: after.sha256 });
    const verdicts = taskVerdicts([before, after], unread, '', '2026-12-02T08:00:00.000Z');
    expect(verdicts?.routes[0]?.verdict).toBe(PictureVerdict.Same);
    expect(
      lookPair([before, after], '/accounts', look, '', '2026-12-02T08:00:00.000Z'),
    ).not.toBeNull();
  });

  it('sets aside a before that was never checked for readiness', () => {
    const before = row(ScreenKind.Before, '2026-12-02T09:00:00.000Z', { pageTime: null });
    const verdicts = taskVerdicts([before, after], unread, '', '2026-12-02T08:00:00.000Z');
    expect(verdicts?.routes[0]).toMatchObject({
      verdict: PictureVerdict.AfterOnly,
      beforeId: null,
      reason: 'its before was never checked for readiness',
    });
    expect(lookPair([before, after], '/accounts', look, '', '2026-12-02T08:00:00.000Z')).toBeNull();
  });

  it('sets aside a before taken before the task ran', () => {
    const before = row(ScreenKind.Before, '2026-11-30T09:00:00.000Z');
    const verdicts = taskVerdicts([before, after], unread, '', '2026-12-02T08:00:00.000Z');
    expect(verdicts?.routes[0]).toMatchObject({
      verdict: PictureVerdict.AfterOnly,
      reason: "its before was taken before the task's run",
    });
    expect(lookPair([before, after], '/accounts', look, '', '2026-12-02T08:00:00.000Z')).toBeNull();
  });

  it('takes any checked before when the task has no run to date it by', () => {
    const before = row(ScreenKind.Before, '2026-11-30T09:00:00.000Z', { sha256: after.sha256 });
    expect(taskVerdicts([before, after], unread)?.routes[0]?.verdict).toBe(PictureVerdict.Same);
  });
});

// Value: protects=a current replay and current after look survive evidence selection;
// fails_when=a saved GIF or a route disappears after an unsettled shot or matrix change;
// why_new=escaped bug #1796; no_claim=the browser captured the right private app.
describe('which look judges the current capture', () => {
  it('uses a current after look when the route’s original look was not captured again', () => {
    const original = row(ScreenKind.Before, '2026-12-02T09:00:00.000Z');
    const current = row(ScreenKind.After, '2026-12-02T10:00:00.000Z', {
      viewport: { width: 390, height: 844 },
      theme: 'dark',
    });

    const verdicts = taskVerdicts(
      [original, current],
      unread,
      '2026-12-02T09:30:00.000Z',
      '2026-12-02T08:00:00.000Z',
    );

    expect(verdicts?.routes).toEqual([
      expect.objectContaining({
        viewport: current.viewport,
        theme: current.theme,
        verdict: PictureVerdict.AfterOnly,
        beforeId: null,
        afterId: current.id,
        reason: 'no before was taken',
      }),
    ]);
  });
});
