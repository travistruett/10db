import { describe, expect, it } from 'vitest';
import {
  failedCallTracker,
  isAppNotReady,
  pageNotReady,
  SettleReason,
  type PageEvidence,
} from './page-ready';

// The rule that says whether a page may be shot yet: busy markers, animations that never end, the app's own
// error or loading state and calls that failed block it, and a project's ready selector, once set, is the
// only thing that counts.

const idle: PageEvidence = {
  busyMarkers: 0,
  infiniteAnimations: 0,
  alerts: 0,
  loadingText: 0,
  failedCalls: 0,
  readySelector: null,
};

// Value: protects=an app's own error or loading state is never a ready page; fails_when=an error box or
// a failed call passes as clean; why_new=readiness rule table, escaped bug (the 'Accounts did not load' After);
// no_claim=a real browser reads the DOM the way the script says.
describe('whether a page is ready to be shot', () => {
  it.each<[string, PageEvidence, SettleReason | null]>([
    ['nothing busy, nothing animating', idle, null],
    ['a busy marker showing', { ...idle, busyMarkers: 1 }, SettleReason.BusyMarker],
    [
      'an animation that never ends in view',
      { ...idle, infiniteAnimations: 2 },
      SettleReason.Animation,
    ],
    ['a visible alert is the app showing an error', { ...idle, alerts: 1 }, SettleReason.AppError],
    ['a call that failed during the load', { ...idle, failedCalls: 1 }, SettleReason.FailedCall],
    ['loading text in view', { ...idle, loadingText: 1 }, SettleReason.LoadingText],
    [
      'an alert outranks a busy marker',
      { ...idle, alerts: 1, busyMarkers: 1 },
      SettleReason.AppError,
    ],
    [
      'a busy marker outranks an animation',
      { ...idle, busyMarkers: 1, infiniteAnimations: 1 },
      SettleReason.BusyMarker,
    ],
    [
      'a ready selector showing replaces every other check',
      {
        ...idle,
        busyMarkers: 3,
        infiniteAnimations: 3,
        alerts: 2,
        failedCalls: 1,
        readySelector: true,
      },
      null,
    ],
    [
      'a ready selector not showing blocks an idle page',
      { ...idle, readySelector: false },
      SettleReason.ReadySelectorMissing,
    ],
  ])('%s', (_name, evidence, reason) => {
    expect(pageNotReady(evidence)).toBe(reason);
  });

  it('says which reasons are the app not being ready', () => {
    expect(isAppNotReady(SettleReason.AppError)).toBe(true);
    expect(isAppNotReady(SettleReason.FailedCall)).toBe(true);
    expect(isAppNotReady(SettleReason.LoadingText)).toBe(true);
    expect(isAppNotReady(SettleReason.BusyMarker)).toBe(false);
    expect(isAppNotReady(null)).toBe(false);
  });
});

describe('the calls that failed while a page loaded', () => {
  it('counts a failed answer or request, and forgets a call that later succeeded', () => {
    const tracker = failedCallTracker();
    tracker.answered('GET', 'https://app.test/api/accounts?page=1', 500);
    tracker.failed('POST', 'https://app.test/api/save', false);
    expect(tracker.count()).toBe(2);
    tracker.answered('GET', 'https://app.test/api/accounts?page=2', 200);
    expect(tracker.count()).toBe(1);
    tracker.answered('POST', 'https://app.test/api/save', 201);
    expect(tracker.count()).toBe(0);
  });

  it('ignores a request the page itself cancelled', () => {
    const tracker = failedCallTracker();
    tracker.failed('GET', 'https://app.test/api/poll', true);
    expect(tracker.count()).toBe(0);
  });
});
