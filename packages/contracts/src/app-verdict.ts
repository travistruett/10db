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
