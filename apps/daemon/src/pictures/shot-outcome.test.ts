import { describe, expect, it } from 'vitest';
import { ShotOutcome } from './camera';
import { shotOutcome, type PageLoad } from './shot-outcome';

// A landing once posted "Accounts did not load" as its change while the shared backend failed.

const APP = 'http://127.0.0.1:8800';
const LOADED: PageLoad = {
  error: null,
  landedUrl: `${APP}/accounts`,
  status: 200,
  overlayText: null,
  unanswered: false,
  dataError: null,
};

describe('shotOutcome', () => {
  it.each([
    ['a page that loaded', LOADED, ShotOutcome.Clean, null],
    [
      'a page whose own data request answered 500',
      { ...LOADED, dataError: { status: 500 } },
      ShotOutcome.Failed,
      "the app's data request answered 500",
    ],
    [
      "a dev server's overlay over a page whose data failed",
      { ...LOADED, overlayText: 'Build error', dataError: { status: 500 } },
      ShotOutcome.Overlay,
      null,
    ],
    [
      'a page that answered 404',
      { ...LOADED, status: 404 },
      ShotOutcome.NotFound,
      'the page answered 404',
    ],
    [
      'a page that answered 410',
      { ...LOADED, status: 410 },
      ShotOutcome.NotFound,
      'the page answered 410',
    ],
    [
      'a 404 after a redirect to another page of the app',
      { ...LOADED, status: 404, landedUrl: `${APP}/login` },
      ShotOutcome.Elsewhere,
      null,
    ],
  ] as const)('%s', (_name, load, outcome, reason) => {
    expect(shotOutcome(APP, '/accounts', load)).toEqual({ outcome, reason });
  });
});
