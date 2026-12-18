import {
  AppPhase,
  AppStartChoice,
  AppTargetKind,
  HoldFor,
  OnboardingRowState,
  OnboardingStep,
  VerifyStep,
  RunHostReason,
  VerifyThrough,
  type AppBudgetAsk,
  type AppTarget,
  type AppVerdict,
  type CopyProfile,
  type OnboardingFailure,
  type OnboardingProof,
  type OnboardingRow,
  type OnboardingRunDto,
  type ProjectDto,
  type ProjectFileActions,
  type RunHost,
  type StartVariant,
} from '@10db/contracts';
import { verdictSentence } from '../app-verify';
import type { AppRuntime, RetiredCopy } from '../app-runtime';
import type { Clock } from '../clock';
import { loginOutputTail, maskedProse, ShotOutcome } from '../pictures';
import { checkConcreteHost, familiesFor, PUBLIC_DOWNLOAD_FAMILIES } from '../permissions';
import type { RunHosts } from './run-hosts';
import type { TakeoverWatch } from './takeover';

// The proof of a draft 10db.json: the app starts in a throwaway copy the runtime cuts, signs in, loads its first
// page and is photographed; then the copy is torn down and removed, and what it left behind is looked for. It
// asks nothing and uses no model. A row's state is told as the hold passes through its phases.

/** What a row says as the proof moves: its step, its state, its start and its last line. */
export type RowUpdate = Pick<OnboardingRow, 'step' | 'state' | 'lastLine' | 'startedAt'>;

export interface ProveInput {
  readonly project: ProjectDto;
  readonly sha: string;
  readonly file: ProjectFileActions;
  /** The draft's compose profile, run in place of a start command. */
  readonly profile: CopyProfile | null;
  readonly variant: StartVariant | null;
  readonly fixedComposeName: string | null;
  readonly background: () => boolean;
  readonly onRow: (row: RowUpdate) => void;
  readonly onWait: (wait: OnboardingRunDto['wait']) => void;
  /** The live log of the setup action or the start, while one runs. */
  readonly onLog: (path: string) => void;
  /** The hosts the proof has allowed for itself so far, told whenever a round adds some and empty when it begins. */
  readonly onRunHosts: (hosts: RunHost[]) => void;
}

export type Proved =
  | { readonly ok: true; readonly proof: OnboardingProof; readonly picture: Uint8Array }
  | {
      readonly ok: false;
      readonly failure: OnboardingFailure;
      readonly verdict: AppVerdict | null;
      /** Set when the start took over a stack of the builder's, which no repair may try again as it was. */
      readonly tookOver: boolean;
      /** Set when the project's files can't fix it: the machine or 10db's own environment (no browser, no Docker). */
      readonly environment: boolean;
      /**
       * Set when the failed step's own command was refused a host and then failed: the refusal is the likely
       * cause, which no session can lift, so the failure goes to its Allow button instead of a repair. A
       * step refused a host that went on to exit 0 (telemetry) and failed some other way is not.
       */
      readonly refusalFailed: boolean;
    };

export interface Prover {
  prove(input: ProveInput, signal: AbortSignal): Promise<Proved>;
}

export interface ProverDeps {
  readonly runtime: Pick<AppRuntime, 'hold' | 'retire' | 'resources'>;
  readonly leftovers: (copy: RetiredCopy) => Promise<readonly string[]>;
  /** Watches the stacks started from the project's folder (`roots`) for a start that reaches them. */
  readonly stacks: (roots: readonly string[]) => TakeoverWatch;
  /** Whether this daemon's browser for pictures is refused, so no first page can be proved. */
  readonly browserRefused?: () => boolean;
  readonly clock: Clock;
  /** The hosts a proof allows for itself, which the daemon's gate for copies reads; shared with that gate. */
  readonly runHosts: RunHosts;
  /** Whether origin's base (the local one with no origin) holds a file: a name, or a `*suffix`. */
  readonly baseHas: (project: ProjectDto) => Promise<(name: string) => boolean>;
  /**
   * The hosts no public-download family covers that the judge lets through for this run. Doubt, and no
   * judge, answer none.
   */
  readonly decideUnlisted?: (
    hosts: readonly string[],
    context: UnlistedContext,
  ) => Promise<string[]>;
  /** The hosts the builder removed from the project: a round never allows one. */
  readonly removedHosts?: (projectId: ProjectDto['id']) => readonly string[];
}

/** What the judge is told of a refused host: the project and the step that asked for it. */
export interface UnlistedContext {
  readonly project: ProjectDto;
  readonly step: OnboardingStep;
  readonly sentence: string;
  /** The command of the step that was refused; empty when the step has none (the copy's cut, the page). */
  readonly command: string;
}

/** The steps that run a command of the draft under the sandbox. */
const COMMAND_STEPS: ReadonlySet<OnboardingStep> = new Set([
  OnboardingStep.Setup,
  OnboardingStep.Start,
  OnboardingStep.SignIn,
]);

/** Whether the project could be given `host`: one concrete name, never this machine or a bare name. */
function concrete(host: string): boolean {
  try {
    checkConcreteHost(host);
    return true;
  } catch {
    return false;
  }
}

/** Every host a public-download family lists: one of them refused is the family's to judge, never the judge's. */
const FAMILY_HOSTS: ReadonlySet<string> = new Set(
  PUBLIC_DOWNLOAD_FAMILIES.flatMap((family) => family.hosts),
);

/** The command a step runs, as the draft names it. */
function commandOf(file: ProjectFileActions, step: OnboardingStep): string {
  switch (step) {
    case OnboardingStep.Setup:
      return file.setup?.command ?? '';
    case OnboardingStep.Start:
      return file.app?.command ?? '';
    case OnboardingStep.SignIn:
      return file.signIn?.command ?? '';
    case OnboardingStep.Read:
    case OnboardingStep.Copy:
    case OnboardingStep.Page:
    case OnboardingStep.CleanUp:
      return '';
  }
}

/** The automatic retries of a proof whose copy was refused hosts. */
const MAX_ROUNDS = 3;

/** Routes that mean the page is asking to sign in. */
const LOGIN_ROUTE = /(^|\/)(login|signin|sign-in|auth|session)(\/|$)|\/accounts\/login(\/|$)/i;

const NO_LOGIN_SENTENCE = 'The first page asks to sign in, and the project has no dev login';
const DEV_LOGIN_DID_NOT_RUN = 'The dev login could not run, so the first page is not signed in';
const STOPPED_AFTER_ANSWER = 'The app stopped after it answered';

const fixedNameSentence = (name: string): string =>
  `The compose file names its stack ${name}, so a copy would take over your own; the start command or 10db.json's copy profile must name the copy's`;
const tookOverSentence = (name: string): string =>
  `The copy's start took over your ${name} stack, so its teardown was not run; start it again from your folder`;

const STEPS: readonly OnboardingStep[] = Object.values(OnboardingStep);

const phaseStep = (phase: AppPhase): OnboardingStep => {
  switch (phase) {
    case AppPhase.Cut:
    case AppPhase.Wait:
      return OnboardingStep.Copy;
    case AppPhase.Setup:
      return OnboardingStep.Setup;
    case AppPhase.Start:
      return OnboardingStep.Start;
    case AppPhase.SignIn:
      return OnboardingStep.SignIn;
  }
};

/** The step a failed check belongs to. */
function verdictStep(failed: VerifyStep): OnboardingStep {
  switch (failed) {
    case VerifyStep.AppStart:
    case VerifyStep.AppTimeout:
      return OnboardingStep.Start;
    case VerifyStep.AppAnswer:
    case VerifyStep.PageNotFound:
    case VerifyStep.PageOverlay:
    case VerifyStep.PageFailed:
    case VerifyStep.Picture:
      return OnboardingStep.Page;
    case VerifyStep.SignInCommand:
    case VerifyStep.SignInOrigin:
    case VerifyStep.SignInRedirect:
      return OnboardingStep.SignIn;
  }
}

const loginPath = (landedUrl: string | null): boolean => {
  if (landedUrl === null) return false;
  try {
    return LOGIN_ROUTE.test(new URL(landedUrl).pathname);
  } catch {
    return false;
  }
};

const fence = (text: string): string => `\`${text}\``;
const masked = (text: string): string => maskedProse(text);

/** What the proof ran. A copy profile starts the copies itself, so the file's app command is not named. */
function worked(file: ProjectFileActions, profile: CopyProfile | null, route: string | null) {
  const signIn = profile?.signIn ?? file.signIn;
  const teardown = profile?.teardown ?? file.teardown;
  const started =
    file.app === undefined
      ? 'its start command'
      : `${fence(masked(file.app.command))}, its own port per copy`;
  return {
    app:
      profile === null
        ? started
        : `Docker Compose from the copy profile, served by ${fence(profile.compose.web.service)}, its own stack per copy`,
    signIn: signIn === undefined ? 'no sign-in needed' : fence(masked(signIn.command)),
    copies:
      teardown === undefined
        ? 'each copy has its own folder and port'
        : `each copy has its own folder and port; removed by ${fence(masked(teardown.command))}`,
    pages: route === null ? 'the first page loaded' : `${route} loaded`,
    cleanUp: 'nothing left after teardown',
  };
}

const leftoverSentence = (names: readonly string[]): string =>
  `Left running after teardown: ${names.join(', ')}`;

export function createProver(deps: ProverDeps): Prover {
  const at = (): string => deps.clock.now().toISOString();

  /** How the memory wait reads, with the apps the builder could stop to speed it up. */
  function waitOf(): OnboardingRunDto['wait'] {
    const resources = deps.runtime.resources();
    const free = resources.apps
      .filter((app) => app.refusesStop === null)
      .sort((a, b) => b.idleMs - a.idleMs);
    const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);
    const sentence = `Waiting for room: the apps running now use ${gb(resources.inUseBytes)} of the ${gb(resources.budgetBytes)} GB 10db allows for copies.`;
    const ask: AppBudgetAsk = {
      needBytes: 0,
      inUseBytes: resources.inUseBytes,
      budgetBytes: resources.budgetBytes,
      sentence,
      options: [
        { choice: AppStartChoice.Wait, stops: null, label: 'Keep waiting' },
        ...free.map((app) => ({
          choice: AppStartChoice.StopApp,
          stops: app.target,
          label: `Stop ${app.label}`,
        })),
      ],
    };
    return { sentence, ask };
  }

  async function attempt(
    input: ProveInput,
    signal: AbortSignal,
    allowed: readonly string[],
  ): Promise<Proved> {
    const began = deps.clock.now().getTime();
    const target: AppTarget = {
      kind: AppTargetKind.Onboarding,
      projectId: input.project.id,
      sha: input.sha,
      file: input.file,
      ...(input.profile === null ? {} : { profile: input.profile }),
    };
    const states = new Map<OnboardingStep, OnboardingRowState>();
    const say = (step: OnboardingStep, state: OnboardingRowState, lastLine = ''): void => {
      states.set(step, state);
      input.onRow({
        step,
        state,
        lastLine,
        startedAt: state === OnboardingRowState.Running ? at() : null,
      });
    };
    /** Moves the proof to `step`: those before it that did not run are skipped, the one running passes. */
    let current: OnboardingStep = OnboardingStep.Copy;
    const enter = (step: OnboardingStep): void => {
      const from = STEPS.indexOf(current);
      const to = STEPS.indexOf(step);
      if (to <= from && states.get(step) === OnboardingRowState.Running) return;
      if (states.get(current) === OnboardingRowState.Running)
        say(current, OnboardingRowState.Passed);
      for (const between of STEPS.slice(from + 1, to))
        if (states.get(between) === undefined || states.get(between) === OnboardingRowState.Waiting)
          say(between, OnboardingRowState.Skipped);
      current = step;
      say(step, OnboardingRowState.Running);
    };
    const failAt = (step: OnboardingStep): void => {
      if (step !== current) enter(step);
      say(step, OnboardingRowState.Failed);
    };
    const failure = (step: OnboardingStep, sentence: string, tail = ''): OnboardingFailure => ({
      step,
      sentence: maskedProse(sentence),
      tail: loginOutputTail(tail),
      repairBlocked: null,
      blockedHosts: [],
      headline: null,
      decide: null,
    });
    const variantNote = (text: string, step: OnboardingStep): string => {
      const { variant } = input;
      if (variant === null) return '';
      const lower = text.toLowerCase();
      const named = variant.adds.some((name) => lower.includes(name.toLowerCase()));
      if (step !== OnboardingStep.Page && !named) return '';
      return ` This page may need ${variant.adds.join(' and ')}: ${fence(variant.command)} starts them.`;
    };
    /** The sandbox refused Docker to a command of the hold's. */
    let dockerRefused = false;
    const failed = (
      step: OnboardingStep,
      sentence: string,
      tail: string,
      verdict: AppVerdict | null,
      tookOver = false,
    ): Proved => ({
      ok: false,
      failure: failure(
        step,
        `${sentence}${tookOver ? '' : variantNote(`${sentence}\n${tail}`, step)}`,
        tail,
      ),
      verdict,
      tookOver,
      environment: dockerRefused || deps.browserRefused?.() === true,
      refusalFailed: false,
    });

    say(OnboardingStep.Copy, OnboardingRowState.Running);
    if (input.fixedComposeName !== null) {
      say(OnboardingStep.Copy, OnboardingRowState.Failed);
      for (const step of STEPS.slice(STEPS.indexOf(OnboardingStep.Setup)))
        say(step, OnboardingRowState.Skipped);
      return failed(OnboardingStep.Copy, fixedNameSentence(input.fixedComposeName), '', null);
    }

    // No copy of an earlier try stands in for this one.
    await deps.runtime.retire(target);
    // The builder's own stacks are read when the copy is cut, so what they did before it is not the start's.
    const watch = deps.stacks([input.project.repoPath]);
    let watching: Promise<void> = Promise.resolve();

    const placed: { copy: RetiredCopy | null } = { copy: null };
    const phases: { last: AppPhase } = { last: AppPhase.Cut };
    let result: Proved | null = null;
    let shotPng: Uint8Array | null = null;
    let route: string | null = null;
    let lease: { release(): void } | null = null;
    try {
      const held = await deps.runtime.hold(
        target,
        {
          through: VerifyThrough.Picture,
          holdFor: HoldFor.Builder,
          forRun: null,
          answer: { choice: AppStartChoice.Wait, stops: null },
          onPhase: (phase) => {
            phases.last = phase;
            if (phase === AppPhase.Cut) watching = watch.before();
            // The runs from here on are this step's: a step that fails before its command runs has none.
            if (placed.copy !== null) deps.runHosts.step(placed.copy.copyId, phaseStep(phase));
            if (phase === AppPhase.Wait) {
              input.onWait(waitOf());
              return;
            }
            input.onWait(null);
            enter(phaseStep(phase));
          },
          onLog: input.onLog,
          onPlaced: (copy) => {
            placed.copy = copy;
            deps.runHosts.allowForCopy(copy.copyId, allowed);
            deps.runHosts.step(copy.copyId, phaseStep(phases.last));
          },
        },
        signal,
      );
      dockerRefused = (held.ok ? held.lease.dockerRefused : held.dockerRefused) === true;
      signal.throwIfAborted();
      await watching;
      const took = placed.copy === null ? null : await watch.after(placed.copy.folder);
      if (held.ok) lease = held.lease;
      if (took !== null) {
        failAt(OnboardingStep.Copy);
        result = failed(
          OnboardingStep.Copy,
          tookOverSentence(took),
          '',
          held.ok ? held.lease.verdict : held.verdict,
          true,
        );
      } else if (!held.ok) {
        // A setup that fails fails the start's check; it belongs to the Setup row, with the setup's own words.
        const setupFailed =
          held.verdict?.failed === VerifyStep.AppStart && phases.last === AppPhase.Setup;
        const step = setupFailed
          ? OnboardingStep.Setup
          : held.verdict !== null && held.verdict.failed !== null
            ? verdictStep(held.verdict.failed)
            : held.copyProblem
              ? OnboardingStep.Copy
              : phaseStep(phases.last);
        failAt(step);
        result = failed(
          step,
          setupFailed
            ? (held.verdict.problem ?? held.problem)
            : held.verdict?.failed === VerifyStep.AppAnswer
              ? STOPPED_AFTER_ANSWER
              : held.verdict === null
                ? held.problem
                : verdictSentence(held.verdict),
          held.verdict?.tail ?? held.output,
          held.verdict,
        );
      } else {
        const { verdict, shot, signedIn } = held.lease;
        route = verdict.route;
        const noLogin =
          input.file.signIn === undefined &&
          input.profile?.signIn === undefined &&
          input.project.devLoginCommand === null;
        // A page that sends an unsigned browser to sign in, or lands on a login route, needs a dev login.
        const asksToSignIn =
          verdict.failed === VerifyStep.SignInRedirect ||
          (verdict.failed === null && loginPath(shot?.landedUrl ?? null));
        if (asksToSignIn && noLogin) {
          failAt(OnboardingStep.SignIn);
          result = failed(OnboardingStep.SignIn, NO_LOGIN_SENTENCE, '', verdict);
        } else if (verdict.failed !== null) {
          const step = verdictStep(verdict.failed);
          failAt(step);
          result = failed(
            step,
            verdict.failed === VerifyStep.AppAnswer
              ? STOPPED_AFTER_ANSWER
              : verdictSentence(verdict),
            verdict.tail,
            verdict,
          );
        } else if (
          !signedIn &&
          (input.file.signIn !== undefined ||
            input.profile?.signIn !== undefined ||
            input.project.devLoginCommand !== null)
        ) {
          failAt(OnboardingStep.SignIn);
          result = failed(OnboardingStep.SignIn, DEV_LOGIN_DID_NOT_RUN, '', verdict);
        } else if (shot === null || shot.outcome !== ShotOutcome.Clean || shot.png === null) {
          failAt(OnboardingStep.Page);
          result = failed(OnboardingStep.Page, 'The picture could not be taken', '', verdict);
        } else {
          shotPng = shot.png;
          enter(OnboardingStep.Page);
          say(OnboardingStep.Page, OnboardingRowState.Passed);
          current = OnboardingStep.CleanUp;
        }
      }
    } catch (error) {
      if (signal.aborted) {
        if (placed.copy !== null) deps.runHosts.release(placed.copy.copyId);
        lease?.release();
        await deps.runtime.retire(target);
        throw error;
      }
      failAt(current);
      result = failed(current, error instanceof Error ? error.message : String(error), '', null);
    }

    const refused = placed.copy === null ? null : deps.runHosts.release(placed.copy.copyId);
    // Only the failed step's own commands were refused its hosts, and only hosts the project could be given
    // are offered.
    if (result !== null && !result.ok) {
      const own = COMMAND_STEPS.has(result.failure.step)
        ? refused?.get(result.failure.step)
        : undefined;
      const blockedHosts = (own?.hosts ?? []).filter((host) => concrete(host));
      result = {
        ...result,
        failure: { ...result.failure, blockedHosts },
        refusalFailed: blockedHosts.length > 0 && own?.failed === true,
      };
    }
    lease?.release();
    // The copy exists even when its hold failed, so it is retired either way.
    if (states.get(OnboardingStep.CleanUp) !== OnboardingRowState.Running)
      for (const step of STEPS.slice(STEPS.indexOf(current) + 1))
        if (
          step !== OnboardingStep.CleanUp &&
          (states.get(step) ?? OnboardingRowState.Waiting) === OnboardingRowState.Waiting
        )
          say(step, OnboardingRowState.Skipped);
    say(OnboardingStep.CleanUp, OnboardingRowState.Running);
    // A start that took over the builder's stack is not torn down: its teardown would resolve to that stack too.
    const tookOver = result !== null && !result.ok && result.tookOver;
    const retired = await deps.runtime.retire(target, tookOver ? { teardown: false } : undefined);
    signal.throwIfAborted();
    // A removal cut short, or an entry already gone, still leaves the copy that was placed to look for.
    const gone = retired ?? placed.copy;
    const left = gone === null ? [] : await deps.leftovers(gone);
    if (left.length > 0) {
      say(OnboardingStep.CleanUp, OnboardingRowState.Failed, leftoverSentence(left));
      return result?.ok === false
        ? result
        : failed(OnboardingStep.CleanUp, leftoverSentence(left), '', null);
    }
    say(OnboardingStep.CleanUp, OnboardingRowState.Passed, 'nothing left after teardown');
    if (result !== null && !result.ok) return result;
    if (shotPng === null)
      return failed(OnboardingStep.Page, 'The picture could not be taken', '', null);
    const copyName = placed.copy?.copyName ?? '';
    return {
      ok: true,
      picture: shotPng,
      proof: {
        at: at(),
        sha: input.sha,
        copyName,
        route,
        elapsedMs: Math.max(0, deps.clock.now().getTime() - began),
        worked: worked(input.file, input.profile, route),
      },
    };
  }

  const named = (names: readonly string[]): string =>
    names.length < 2
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

  const allowable = (host: string, removed: ReadonlySet<string>): boolean =>
    !removed.has(host) && concrete(host);

  /**
   * Proves, and while a failed proof's copy was refused hosts, allows the ones a public-download family
   * covers (and the ones the judge lets through) for this proof only and proves again: at most three
   * rounds, and only while a round adds a host. Nothing is stored; every proof starts with no hosts.
   */
  async function prove(input: ProveInput, signal: AbortSignal): Promise<Proved> {
    const allowed: string[] = [];
    const runHosts: RunHost[] = [];
    input.onRunHosts([]);
    for (let round = 0; ; round += 1) {
      const proved = await attempt(input, signal, allowed);
      const { failure } = proved.ok ? { failure: null } : proved;
      if (failure === null || failure.blockedHosts.length === 0 || round === MAX_ROUNDS)
        return proved;
      const removed = new Set(
        (deps.removedHosts?.(input.project.id) ?? []).map((h) => h.toLowerCase()),
      );
      const refused = failure.blockedHosts.filter((host) => !allowed.includes(host));
      const baseHas = await deps.baseHas(input.project);
      const families = familiesFor(refused, baseHas);
      const added: RunHost[] = [];
      for (const family of families)
        for (const host of family.hosts)
          if (!allowed.includes(host) && allowable(host, removed))
            added.push({ host, reason: RunHostReason.PublicDownload, family: family.name });
      // A family host whose ecosystem the base doesn't use stays refused: the judge never overrides that rule.
      const unlisted = refused.filter(
        (host) => !FAMILY_HOSTS.has(host) && allowable(host, removed),
      );
      const judged =
        unlisted.length === 0
          ? []
          : ((await deps.decideUnlisted?.(unlisted, {
              project: input.project,
              step: failure.step,
              sentence: failure.sentence,
              command: commandOf(input.file, failure.step),
            })) ?? []);
      signal.throwIfAborted();
      for (const host of judged)
        if (unlisted.includes(host) && !allowed.includes(host))
          added.push({ host, reason: RunHostReason.Judge, family: null });
      if (added.length === 0) return proved;
      for (const entry of added) {
        allowed.push(entry.host);
        runHosts.push(entry);
      }
      input.onRunHosts([...runHosts]);
      const places = [
        ...new Set(
          added.flatMap((entry) =>
            entry.reason === RunHostReason.PublicDownload && entry.family !== null
              ? [entry.family]
              : [],
          ),
        ),
      ];
      const judgedHosts = added
        .filter((entry) => entry.reason === RunHostReason.Judge)
        .map((entry) => entry.host);
      input.onRow({
        step: failure.step,
        state: OnboardingRowState.Running,
        lastLine: `Allowing ${[
          ...(places.length > 0 ? [`downloads from ${named(places)}`] : []),
          ...(judgedHosts.length > 0 ? [named(judgedHosts)] : []),
        ].join(' and ')} and trying again`,
        startedAt: at(),
      });
    }
  }

  return { prove };
}
