import { SignInCheckState, VerifyStep, type AppUrl, type AppVerdict } from '@10db/contracts';
import type { Shot, SignInStep } from '../pictures';

// The rule behind every answer to "does this copy's app work?": which step a failure belongs to, whether it
// stops a pass at its start, what Check Sign-in calls it and what the builder reads. Pure. It reads the
// camera's outcomes and a sign-in's steps by their values, as types, so it makes no import cycle with
// `pictures/`.

/** Why an app's start did not end with the app answering. */
export const AppStartWhy = { Exited: 'exited', Silent: 'silent', Error: 'error' } as const;
export type AppStartWhy = (typeof AppStartWhy)[keyof typeof AppStartWhy];

/** What starting an app came to: it answers at an address, or why it does not. */
export type AppStart =
  | { readonly up: true; readonly appUrl: AppUrl }
  | {
      readonly up: false;
      readonly why: AppStartWhy;
      readonly problem: string;
      readonly tail: string;
    };

/** The step an app that did not come up fails at: one that never answered in time is a timeout. */
export function appStartStep(start: Extract<AppStart, { up: false }>): VerifyStep {
  switch (start.why) {
    case AppStartWhy.Silent:
      return VerifyStep.AppTimeout;
    case AppStartWhy.Exited:
    case AppStartWhy.Error:
      return VerifyStep.AppStart;
  }
}

/** The step a sign-in that failed belongs to; null for one that stopped before it ran, which is no failure. */
export function signInFailStep(step: SignInStep): VerifyStep | null {
  switch (step) {
    case 'setup':
      return null;
    case 'command':
      return VerifyStep.SignInCommand;
    case 'origin':
      return VerifyStep.SignInOrigin;
    case 'browser':
      return VerifyStep.SignInRedirect;
  }
}

/**
 * The step a signed-in load of the first page fails at; null for one that loaded clean with its picture.
 * A load the browser itself failed says nothing of the page, so it is a picture that could not be taken.
 */
export function shotStep(shot: Pick<Shot, 'outcome' | 'png' | 'cameraFailed'>): VerifyStep | null {
  if (shot.cameraFailed) return VerifyStep.Picture;
  switch (shot.outcome) {
    case 'clean':
      return shot.png === null ? VerifyStep.Picture : null;
    case 'overlay':
      return VerifyStep.PageOverlay;
    case 'failed':
      return VerifyStep.PageFailed;
    case 'not_found':
      return VerifyStep.PageNotFound;
    case 'elsewhere':
      return VerifyStep.SignInRedirect;
    case 'no_answer':
      return VerifyStep.AppAnswer;
  }
}

/**
 * Whether a failure at this step keeps a pass from starting: only the app itself failing does. A sign-in or a
 * page that fails still leaves an app the builder can edit pages in.
 */
export function blocksStart(step: VerifyStep): boolean {
  switch (step) {
    case VerifyStep.AppStart:
    case VerifyStep.AppTimeout:
    case VerifyStep.AppAnswer:
      return true;
    case VerifyStep.SignInCommand:
    case VerifyStep.SignInOrigin:
    case VerifyStep.SignInRedirect:
    case VerifyStep.PageNotFound:
    case VerifyStep.PageOverlay:
    case VerifyStep.PageFailed:
    case VerifyStep.Picture:
      return false;
  }
}

/**
 * What Check Sign-in calls a check that stopped at this step: signed in, failed when the dev login or the first
 * page it leads to is wrong, unchecked when the app or the browser kept it from telling.
 */
export function signInCheckStateOf(step: VerifyStep | null): SignInCheckState {
  if (step === null) return SignInCheckState.SignedIn;
  switch (step) {
    case VerifyStep.SignInCommand:
    case VerifyStep.SignInOrigin:
    case VerifyStep.SignInRedirect:
    case VerifyStep.PageNotFound:
      return SignInCheckState.Failed;
    case VerifyStep.AppStart:
    case VerifyStep.AppTimeout:
    case VerifyStep.AppAnswer:
    case VerifyStep.PageOverlay:
    case VerifyStep.PageFailed:
    case VerifyStep.Picture:
      return SignInCheckState.Unchecked;
  }
}

/**
 * Whether a failure at this step is the dev login's: only those are counted against the sign-in, announced
 * and repaired. A page that fails after a sign-in that worked is the page's trouble, so it never starts a repair
 * of a working login.
 */
export function failsSignIn(step: VerifyStep): boolean {
  switch (step) {
    case VerifyStep.SignInCommand:
    case VerifyStep.SignInOrigin:
    case VerifyStep.SignInRedirect:
      return true;
    case VerifyStep.AppStart:
    case VerifyStep.AppTimeout:
    case VerifyStep.AppAnswer:
    case VerifyStep.PageNotFound:
    case VerifyStep.PageOverlay:
    case VerifyStep.PageFailed:
    case VerifyStep.Picture:
      return false;
  }
}

/** A verdict in a sentence for the builder. It names no command, address or token: the verdict holds none. */
export function verdictSentence(verdict: AppVerdict): string {
  const page = verdict.route ?? 'the first page';
  const because = (lead: string): string =>
    verdict.problem === null ? `${lead}.` : `${lead}: ${verdict.problem}`;
  if (verdict.failed === null) return `The app starts, signs in and loads ${page}.`;
  switch (verdict.failed) {
    case VerifyStep.AppStart:
      return because('The app did not start');
    case VerifyStep.AppTimeout:
      return because('The app started but did not answer in time');
    case VerifyStep.AppAnswer:
      return because('The app stopped answering');
    case VerifyStep.SignInCommand:
      return verdict.problem ?? 'The dev login failed.';
    case VerifyStep.SignInOrigin:
      return verdict.problem ?? 'The dev login signs in to another app than this one.';
    case VerifyStep.SignInRedirect:
      return verdict.problem ?? `The browser signed in, but ${page} sent it to another page.`;
    case VerifyStep.PageNotFound:
      return `${page} was not found (the app answered 404).`;
    case VerifyStep.PageOverlay:
      return because(`${page} shows the app's error overlay`);
    case VerifyStep.PageFailed:
      return because(`${page} could not be loaded`);
    case VerifyStep.Picture:
      return because('The picture could not be taken');
  }
}
