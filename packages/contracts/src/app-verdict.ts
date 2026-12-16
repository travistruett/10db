import { z } from 'zod';

// One answer to "does this copy's app work?": the step of the start, the sign-in and the first page that
// failed first, and what it said. An app's verifier writes it; a pass, Settings and a task's preview read it.

type ValueOf<T> = T[keyof T];

/** Where an app's check stopped. The order is the order the verifier runs them in. */
export const VerifyStep = {
  AppStart: 'app_start',
  AppTimeout: 'app_timeout',
  AppAnswer: 'app_answer',
  SignInCommand: 'sign_in_command',
  SignInOrigin: 'sign_in_origin',
  SignInRedirect: 'sign_in_redirect',
  PageNotFound: 'page_not_found',
  PageOverlay: 'page_overlay',
  PageFailed: 'page_failed',
  Picture: 'picture',
} as const;
export type VerifyStep = ValueOf<typeof VerifyStep>;

/** How far a check goes: `app` stops once the app answers and signs in, `picture` goes on to the picture. */
export const VerifyThrough = { App: 'app', Picture: 'picture' } as const;
export type VerifyThrough = ValueOf<typeof VerifyThrough>;

/** What a check found: nothing failed (`failed` null), or the first step that did. */
export const AppVerdict = z.object({
  failed: z.enum(VerifyStep).nullable(),
  /** In a plain sentence, with no command, address or token; null when nothing failed. */
  problem: z.string().nullable(),
  /** The failing command's exit code; null when none ran to an end. */
  exitCode: z.int().nullable(),
  /** The last lines the failing step printed, masked; empty when it printed none. */
  tail: z.string(),
  /** The page the check loaded or tried to; null before one was. */
  route: z.string().nullable(),
  elapsedMs: z.int().nonnegative(),
  /** The commit of the folder the check ran in; null when it could not be read. */
  sha: z.string().nullable(),
  at: z.iso.datetime(),
});
export type AppVerdict = z.infer<typeof AppVerdict>;

/** A pass checks the first route. Only shared app and sign-in failures prevent checking sibling pages. */
export function passVerdictBlocksEveryRoute(verdict: AppVerdict | null): boolean {
  const failed = verdict?.failed;
  return (
    failed === VerifyStep.AppStart ||
    failed === VerifyStep.AppTimeout ||
    failed === VerifyStep.AppAnswer ||
    failed === VerifyStep.SignInCommand ||
    failed === VerifyStep.SignInOrigin ||
    failed === VerifyStep.SignInRedirect
  );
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
