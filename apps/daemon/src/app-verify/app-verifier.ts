import {
  AppCommandIntent,
  CommandRunPlace,
  copySignInCommand,
  VerifyStep,
  VerifyThrough,
  type AppUrl,
  type AppVerdict,
  type ProjectId,
} from '@10db/contracts';
import type {
  CommandRecorder,
  Shot,
  SignInProject,
  SignInResult,
  StorageState,
  TaskCopy,
} from '../pictures';
import { shotStep, signInFailStep, appStartStep, type AppStart } from './verdict-rule';

// One check of an app, whoever asks: start it, sign the browser in, load its first page, and stop at the first
// step that fails. It retries nothing: a picture run's one new sign-in when a page lands elsewhere is that
// run's own.

/** How much of an error overlay's text a verdict keeps. */
const OVERLAY_SHOWN = 300;

export interface VerifyRequest {
  readonly projectId: ProjectId;
  /** The copy the app runs in; null for the project's own folder. */
  readonly copy: TaskCopy | null;
  /** Where the app's code is: its commit is the verdict's. */
  readonly folder: string;
  /** The first page to load. */
  readonly route: string;
  /**
   * How far the check goes: `app` stops once the browser is signed in, `picture` goes on to load `route` and
   * keep the shot.
   */
  readonly through: VerifyThrough;
  /** Brings the app up, or says why it did not. */
  readonly start: (signal: AbortSignal) => Promise<AppStart>;
  /** A dev login not saved yet, run in place of the project's; its run is not recorded. */
  readonly devLoginCommand?: string;
}

export interface VerifyOutcome {
  readonly verdict: AppVerdict;
  /** Where the app answers; null when it did not come up. */
  readonly appUrl: AppUrl | null;
  /** The first page's load; null when the check stopped before it, or went no further than the sign-in. */
  readonly shot: Shot | null;
  /**
   * The failing step's own words as they came, never masked: for this daemon's own records and for the closed
   * sentences a lane may read, not for anything that leaves. Null when nothing failed.
   */
  readonly raw: string | null;
  /** The failing command was one the sandbox refused Docker. */
  readonly dockerRefused?: true;
}

export interface AppVerifier {
  /** Throws `VerifyStoppedError` when the signal ends the check. */
  verify(request: VerifyRequest, signal: AbortSignal): Promise<VerifyOutcome>;
}

/** The check was stopped by its signal: it says nothing of the app. */
export class VerifyStoppedError extends Error {
  override readonly name = 'VerifyStoppedError';
  constructor() {
    super('The check was stopped');
  }
}

export interface AppVerifierDeps {
  readonly project: (projectId: ProjectId) => SignInProject;
  /** Runs the dev login and signs the browser in; null when it was stopped. It records nothing itself. */
  readonly signIn: (
    project: SignInProject,
    signal: AbortSignal,
    site: { readonly appUrl: AppUrl; readonly copy: TaskCopy | null },
  ) => Promise<SignInResult | null>;
  /** Loads `route` at `appUrl` as the browser the sign-in made, or unsigned when `storageState` is null. */
  readonly shoot: (input: {
    readonly appUrl: AppUrl;
    readonly route: string;
    readonly storageState: StorageState | null;
    readonly signal: AbortSignal;
  }) => Promise<Shot>;
  /** The commit of a folder. */
  readonly head: (folder: string) => Promise<string>;
  readonly now: () => Date;
  /** A command's last lines, with addresses, tokens and secrets masked. */
  readonly tail: (text: string) => string;
  /** A sentence with addresses, tokens and secrets masked. */
  readonly prose: (text: string) => string;
  readonly ran?: CommandRecorder;
}

export function createAppVerifier(deps: AppVerifierDeps): AppVerifier {
  async function verify(request: VerifyRequest, signal: AbortSignal): Promise<VerifyOutcome> {
    const began = deps.now().getTime();
    const sha = await deps.head(request.folder).catch(() => null);
    // Read as a call: the signal may end during any step.
    const gone = (): boolean => signal.aborted;
    const stopped = (): never => {
      throw new VerifyStoppedError();
    };
    const finish = (
      failed: VerifyStep | null,
      rest: Partial<Pick<AppVerdict, 'problem' | 'exitCode' | 'tail'>> = {},
      appUrl: AppUrl | null = null,
      shot: Shot | null = null,
      raw: string | null = null,
      dockerRefused = false,
    ): VerifyOutcome => {
      const at = deps.now();
      return {
        ...(dockerRefused ? { dockerRefused } : {}),
        verdict: {
          failed,
          problem: null,
          exitCode: null,
          tail: '',
          route: request.route,
          elapsedMs: Math.max(0, at.getTime() - began),
          sha,
          at: at.toISOString(),
          ...rest,
        },
        appUrl,
        shot,
        raw,
      };
    };
    if (gone()) return stopped();

    const start = await request.start(signal);
    if (gone()) return stopped();
    if (!start.up)
      return finish(
        appStartStep(start),
        { problem: deps.prose(start.problem), tail: deps.tail(start.tail) },
        null,
        null,
        start.problem,
        start.dockerRefused,
      );
    const { appUrl } = start;

    const saved = deps.project(request.projectId);
    const unsaved = request.devLoginCommand !== undefined;
    const project = unsaved
      ? { ...saved, devLoginCommand: request.devLoginCommand ?? null }
      : saved;
    // A copy signs in with what its profile builds; a candidate login being tried stands alone.
    const command =
      request.copy === null || unsaved ? project.devLoginCommand : copySignInCommand(project);
    const where = request.copy === null ? CommandRunPlace.Folder : CommandRunPlace.Copy;
    // A dev login that only runs in a copy has not run in the folder: that is no sign-in, so nothing is noted.
    let signInRan = command !== null;
    // An unsaved login never speaks for the saved command.
    const record = (
      ok: boolean,
      step: VerifyStep | null,
      problem: string | null,
      output: string,
    ) => {
      if (!unsaved && command !== null && signInRan)
        deps.ran?.(request.projectId, AppCommandIntent.SignIn, command, {
          ok,
          where,
          problem,
          output,
          step,
          sha,
          appUrl: project.appUrl,
        });
    };

    let storageState: StorageState | null = null;
    if (command !== null) {
      const result = await deps.signIn(project, signal, { appUrl, copy: request.copy });
      if (result === null || gone()) return stopped();
      if (result.ok) storageState = result.state;
      else {
        const step = signInFailStep(result.step);
        if (step !== null) {
          const problem = deps.prose(result.problem);
          record(false, step, problem, result.output);
          return finish(
            step,
            { problem, exitCode: result.exitCode, tail: result.output },
            appUrl,
            null,
            result.problem,
            result.dockerRefused,
          );
        }
        signInRan = false;
      }
    }
    if (request.through === VerifyThrough.App) {
      record(true, null, null, '');
      return finish(null, {}, appUrl);
    }

    const shot = await deps.shoot({ appUrl, route: request.route, storageState, signal });
    if (gone()) return stopped();
    const step = shotStep(shot);
    const said =
      step === VerifyStep.PageOverlay && shot.overlayText != null ? shot.overlayText : shot.reason;
    // Masked whole, then cut: a cut first could split a token the mask would have caught.
    const problem = said === null ? null : deps.prose(said).slice(0, OVERLAY_SHOWN);
    // A page that landed elsewhere is a sign-in that did not hold; any other page trouble leaves the
    // sign-in itself as it was.
    if (command !== null && signInRan && storageState !== null)
      if (step === VerifyStep.SignInRedirect)
        record(false, step, 'The browser was signed in, but the page landed on another page', '');
      else record(true, null, null, '');
    return finish(
      step,
      step === null ? {} : { problem },
      appUrl,
      shot,
      step === null ? null : shot.reason,
    );
  }
  return { verify };
}
