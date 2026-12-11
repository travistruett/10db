import {
  AppCommandIntent,
  AppPhase,
  AppTargetKind,
  CommandRunPlace,
  CommandTestStep,
  HoldFor,
  VerifyStep,
  VerifyThrough,
  type AppAnswer,
  type AppBudgetAsk,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { getProject } from '@10db/db';
import type { AppHeld, AppRuntime } from '../app-runtime';
import { verdictSentence } from '../app-verify';
import { ShotOutcome, writeProofShot, type SignInDeps } from '../pictures';
import { refreshProjectFile } from '../project-file';
import type { DeliveryContext } from './context';

// Runs a project's app commands for real in a copy made for the purpose: the app runtime cuts the copy, starts
// the app, signs in and takes the signed-in page's picture; this tears down and removes the copy once the check
// is over. What the teardown and the removal need is journalled by the runtime before the worktree is made, so a
// daemon that dies part way leaves nothing behind.

export type TryCopyDeps = Pick<DeliveryContext, 'state' | 'git' | 'logger'> & {
  readonly runtime: Pick<AppRuntime, 'hold' | 'retire'>;
  readonly signIn: Pick<SignInDeps, 'dataDir' | 'ran'>;
};

export type TryCopyResult =
  /** `route` is the signed-in page pictured; null for a project with no dev login. */
  | { readonly ok: true; readonly route: string | null }
  | {
      readonly ok: false;
      readonly step: CommandTestStep;
      readonly problem: string;
      readonly output: string;
      /** What the builder is asked when the copy's app did not fit in memory. */
      readonly ask: AppBudgetAsk | null;
    };

export interface TryCopyOptions {
  /** The commit the copy is cut at; the project folder's HEAD when not given. */
  readonly sha?: string;
  /** A dev login not saved yet, tried in place of the project's. */
  readonly devLoginCommand?: string;
  /** The builder's answer to the ask the last test ended with. */
  readonly answer?: AppAnswer;
  /** Whose work the test is; the builder's own press by default, which may be asked. */
  readonly holdFor?: HoldFor;
  /** The run the test is for, not counted against the lane reserve. */
  readonly forRun?: WorkstreamId;
}

export interface TryCopies {
  run(projectId: ProjectId, options?: TryCopyOptions): Promise<TryCopyResult>;
  /** The step the project's test is at; null when none runs. */
  stepOf(projectId: ProjectId): CommandTestStep | null;
  /** Why the project's last test could not be given a copy; null otherwise. */
  problemOf(projectId: ProjectId): string | null;
  /** What the project's last test asks the builder, when its app did not fit in memory; null otherwise. */
  askOf(projectId: ProjectId): AppBudgetAsk | null;
  /** Stops every test; what it had not torn down is left for the next start. */
  stop(): Promise<void>;
}

const BUSY = 'A test of these commands is already running';
const NO_LOGIN = 'The dev login could not run in the copy';

const failed = (
  step: CommandTestStep,
  problem: string,
  output = '',
  ask: AppBudgetAsk | null = null,
): TryCopyResult => ({
  ok: false,
  step,
  problem,
  output,
  ask,
});

const phaseStep = {
  [AppPhase.Cut]: CommandTestStep.Copy,
  [AppPhase.Setup]: CommandTestStep.Start,
  [AppPhase.Start]: CommandTestStep.Start,
  [AppPhase.SignIn]: CommandTestStep.SignIn,
  [AppPhase.Wait]: CommandTestStep.Wait,
} as const;

const APP_STEPS: readonly VerifyStep[] = [
  VerifyStep.AppStart,
  VerifyStep.AppTimeout,
  VerifyStep.AppAnswer,
];

export function createTryCopies(deps: TryCopyDeps): TryCopies {
  const stopping = new AbortController();
  /** What runs for each project: one test at a time. */
  const busy = new Map<ProjectId, Promise<unknown>>();
  const steps = new Map<ProjectId, CommandTestStep>();
  const problems = new Map<ProjectId, string>();
  const asks = new Map<ProjectId, AppBudgetAsk>();

  const holding = <T>(projectId: ProjectId, work: () => Promise<T>): Promise<T> => {
    const running = work().finally(() => {
      busy.delete(projectId);
      steps.delete(projectId);
    });
    busy.set(
      projectId,
      running.catch(() => undefined),
    );
    return running;
  };

  /** What a hold that did not come to a lease says, as the step the builder reads it at. */
  function refused(held: Extract<AppHeld, { ok: false }>): TryCopyResult {
    if (held.copyProblem) return failed(CommandTestStep.Copy, held.problem, held.output);
    return failed(CommandTestStep.Start, held.problem, held.output, held.ask);
  }

  async function test(projectId: ProjectId, options: TryCopyOptions): Promise<TryCopyResult> {
    await refreshProjectFile(deps, projectId);
    const saved = getProject(deps.state.db, projectId);
    const devLogin = options.devLoginCommand ?? saved.devLoginCommand;
    const unsaved =
      options.devLoginCommand !== undefined && options.devLoginCommand !== saved.devLoginCommand;
    const draft = unsaved ? options.devLoginCommand : undefined;
    steps.set(projectId, CommandTestStep.Copy);
    const target = {
      kind: AppTargetKind.Onboarding,
      projectId,
      ...(options.sha === undefined ? {} : { sha: options.sha }),
      ...(draft === undefined ? {} : { commands: { signIn: draft } }),
    } as const;
    const progress = { started: false };
    try {
      const held = await deps.runtime.hold(
        target,
        {
          // A project with no dev login has no signed-in page to picture.
          through: devLogin === null ? VerifyThrough.App : VerifyThrough.Picture,
          holdFor: options.holdFor ?? HoldFor.Builder,
          forRun: options.forRun ?? null,
          ...(options.answer === undefined ? {} : { answer: options.answer }),
          onPhase: (phase) => {
            steps.set(projectId, phaseStep[phase]);
            if (phase !== AppPhase.Cut && phase !== AppPhase.Wait) progress.started = true;
          },
        },
        stopping.signal,
      );
      if (!held.ok) {
        if (held.verdict !== null && held.verdict.failed !== null)
          return failed(CommandTestStep.Start, verdictSentence(held.verdict), held.verdict.tail);
        return refused(held);
      }
      const { lease } = held;
      try {
        const { verdict } = lease;
        if (verdict.failed !== null)
          return failed(
            APP_STEPS.includes(verdict.failed) ? CommandTestStep.Start : CommandTestStep.SignIn,
            verdictSentence(verdict),
            verdict.tail,
          );
        if (devLogin === null) return { ok: true, route: null };
        // A dev login that did not run is no sign-in, whatever the page showed.
        if (!lease.signedIn) return failed(CommandTestStep.SignIn, NO_LOGIN);
        const { shot } = lease;
        if (shot?.outcome === ShotOutcome.Clean && shot.png !== null)
          writeProofShot(deps.signIn.dataDir, projectId, shot.png);
        // A dev login not saved yet notes only its proof: a failed run of it would hide how the saved one last went.
        if (unsaved)
          deps.signIn.ran?.(projectId, AppCommandIntent.SignIn, devLogin, {
            ok: true,
            where: CommandRunPlace.Copy,
            problem: null,
            output: '',
            sha: verdict.sha,
            appUrl: saved.appUrl,
          });
        return { ok: true, route: verdict.route };
      } finally {
        lease.release();
      }
    } catch (error) {
      return failed(
        steps.get(projectId) ?? CommandTestStep.Copy,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      try {
        // A stopping daemon leaves the journal, and the next start tears down and removes.
        if (!stopping.signal.aborted) {
          if (progress.started) steps.set(projectId, CommandTestStep.Teardown);
          await deps.runtime.retire(target);
        }
      } catch (error) {
        deps.logger.warn(
          { projectId, err: error instanceof Error ? error.message : String(error) },
          'a test copy not removed',
        );
      }
    }
  }

  return {
    run(projectId, options = {}) {
      if (busy.has(projectId)) return Promise.resolve(failed(CommandTestStep.Copy, BUSY));
      problems.delete(projectId);
      asks.delete(projectId);
      return holding(projectId, async () => {
        const result = await test(projectId, options);
        if (!result.ok && result.step === CommandTestStep.Copy)
          problems.set(projectId, result.problem);
        if (!result.ok && result.ask !== null) asks.set(projectId, result.ask);
        return result;
      });
    },
    stepOf: (projectId) => steps.get(projectId) ?? null,
    problemOf: (projectId) => problems.get(projectId) ?? null,
    askOf: (projectId) => asks.get(projectId) ?? null,
    async stop() {
      stopping.abort();
      await Promise.all(busy.values());
    },
  };
}
