import { describe, expect, it } from 'vitest';
import { ShotOutcome } from './camera';
import { shotOutcome, type PageLoad } from './shot-outcome';

// Value: protects=a picture of a page whose own data requests fail on the server is never a clean shot;
// fails_when=the app's error card (its API answering 500) is paired and posted as the task's change;
// why_new=escaped bug (an Ampsio landing's Slack post showed "Accounts did not load" as its /accounts
// change while the shared backend failed); no_claim=the camera sees each response, or the post's words.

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
      { ...LOADED, dataError: { status: 500, path: '/api/accounts/' } },
      ShotOutcome.Failed,
      "the app's /api/accounts/ answered 500",
    ],
    [
      "a dev server's overlay over a page whose data failed",
      { ...LOADED, overlayText: 'Build error', dataError: { status: 500, path: '/api/accounts/' } },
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
