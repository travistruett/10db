import { SignInCheckState, VerifyStep, type AppVerdict } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import type { ShotOutcome } from '../pictures';
import {
  AppStartWhy,
  appStartStep,
  blocksStart,
  failsSignIn,
  shotStep,
  signInCheckStateOf,
  signInFailStep,
  verdictSentence,
} from './verdict-rule';

// Value: protects=which step of an app's check failed, whether it blocks a pass's start, and how
// Check Sign-in reads it; fails_when=a 404 first page reads as signed in, or a sign-in failure blocks a
// pass's start; why_new=core area (the one rule table behind a pass's Ready, Check Sign-in and the
// copy tests); no_claim=the verifier runs the steps in order or the camera classifies a load.

const shot = (
  outcome: ShotOutcome,
  extra: Partial<Parameters<typeof shotStep>[0]> = {},
): Parameters<typeof shotStep>[0] => ({ outcome, png: null, cameraFailed: false, ...extra });
const PNG = new Uint8Array([1]);

describe('the verdict rule', () => {
  it.each([
    [AppStartWhy.Exited, VerifyStep.AppStart],
    [AppStartWhy.Error, VerifyStep.AppStart],
    [AppStartWhy.Silent, VerifyStep.AppTimeout],
  ])('an app that is %s fails at %s', (why, step) => {
    expect(appStartStep({ up: false, why, problem: 'p', tail: '' })).toBe(step);
  });

  it.each([
    ['setup', null],
    ['command', VerifyStep.SignInCommand],
    ['origin', VerifyStep.SignInOrigin],
    ['browser', VerifyStep.SignInRedirect],
  ] as const)('a sign-in that stopped at %s', (step, failed) => {
    expect(signInFailStep(step)).toBe(failed);
  });

  it.each([
    ['clean with a picture', shot('clean', { png: PNG }), null],
    ['clean with no picture', shot('clean'), VerifyStep.Picture],
    ['not found', shot('not_found'), VerifyStep.PageNotFound],
    ['overlay', shot('overlay', { png: PNG }), VerifyStep.PageOverlay],
    ['failed', shot('failed'), VerifyStep.PageFailed],
    ['sent elsewhere', shot('elsewhere'), VerifyStep.SignInRedirect],
    ['no answer', shot('no_answer'), VerifyStep.AppAnswer],
    ['the browser failed', shot('failed', { cameraFailed: true }), VerifyStep.Picture],
  ] as const)('a shot that is %s', (_name, s, step) => {
    expect(shotStep(s)).toBe(step);
  });

  it('only a failure of the app itself blocks a start', () => {
    const blocking = Object.values(VerifyStep).filter(blocksStart);
    expect(blocking).toEqual([VerifyStep.AppStart, VerifyStep.AppTimeout, VerifyStep.AppAnswer]);
  });

  it.each([
    [null, SignInCheckState.SignedIn],
    [VerifyStep.SignInCommand, SignInCheckState.Failed],
    [VerifyStep.SignInOrigin, SignInCheckState.Failed],
    [VerifyStep.SignInRedirect, SignInCheckState.Failed],
    [VerifyStep.PageNotFound, SignInCheckState.Failed],
    [VerifyStep.AppStart, SignInCheckState.Unchecked],
    [VerifyStep.PageOverlay, SignInCheckState.Unchecked],
    [VerifyStep.Picture, SignInCheckState.Unchecked],
  ] as const)('Check Sign-in reads %s as %s', (step, state) => {
    expect(signInCheckStateOf(step)).toBe(state);
  });

  it('counts only the dev login against the sign-in', () => {
    const counted = Object.values(VerifyStep).filter(failsSignIn);
    expect(counted).toEqual([
      VerifyStep.SignInCommand,
      VerifyStep.SignInOrigin,
      VerifyStep.SignInRedirect,
    ]);
  });

  it('says what failed and on which page, with the problem when it has one', () => {
    const verdict = (failed: AppVerdict['failed'], problem: string | null): AppVerdict => ({
      failed,
      problem,
      exitCode: null,
      tail: '',
      route: '/people',
      elapsedMs: 1,
      sha: null,
      at: '2026-12-08T00:00:00.000Z',
    });
    expect(verdictSentence(verdict(null, null))).toBe(
      'The app starts, signs in and loads /people.',
    );
    expect(verdictSentence(verdict(VerifyStep.PageNotFound, null))).toBe(
      '/people was not found (the app answered 404).',
    );
    expect(
      verdictSentence(verdict(VerifyStep.SignInRedirect, 'The browser could not sign in')),
    ).toBe('The browser could not sign in');
    expect(verdictSentence(verdict(VerifyStep.AppStart, 'The app exited (exit 1)'))).toBe(
      'The app did not start: The app exited (exit 1)',
    );
  });
});
