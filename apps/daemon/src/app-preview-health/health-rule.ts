import {
  AppCommandIntent,
  AppPreviewHealthState,
  AppPreviewStep,
  type AppPreviewHealthDto,
  type CommandRunDto,
  type ProjectCommandsDto,
} from '@10db/contracts';
import { loginOutputTail, maskedProse, signInFailsSentence } from '../pictures';

// One project's App Preview health, decided from what 10db already keeps: each command's last run (kept by the
// command's text, so an edited command has none), the failed picture sign-in and the 10db.json's problem.

export interface AppPreviewHealthInputs {
  readonly appUrl: string | null;
  /** The commands as saved now; null where there is none. */
  readonly commands: Readonly<Record<AppCommandIntent, string | null>>;
  /** Each command's last run of its saved text, as `lastCommandRuns` gives it. */
  readonly runs: ProjectCommandsDto['runs'];
  /** Why the committed 10db.json is not used; null when it is, or there is none. */
  readonly projectFileProblem: string | null;
  /** The latest failed picture sign-in; null when the last one passed. */
  readonly signInFailure: {
    readonly problem: string;
    readonly command: string | null;
    readonly tail: string;
    readonly at: string;
  } | null;
}

/** The steps in the order the pipeline runs them. */
const PIPELINE: readonly AppCommandIntent[] = [
  AppCommandIntent.Setup,
  AppCommandIntent.Start,
  AppCommandIntent.SignIn,
  AppCommandIntent.Teardown,
];

const STEP_NAME: Readonly<Record<AppPreviewStep, string>> = {
  [AppPreviewStep.ProjectFile]: '10db.json',
  [AppPreviewStep.Setup]: 'Setup',
  [AppPreviewStep.Start]: 'App start',
  [AppPreviewStep.SignIn]: 'Sign-in',
  [AppPreviewStep.Teardown]: 'Teardown',
};

/** The words for a step that passed or has not run, lower case, to join into a sentence. */
const STEP_NOUN: Readonly<Record<AppCommandIntent, string>> = {
  [AppCommandIntent.Setup]: 'setup',
  [AppCommandIntent.Start]: 'app start',
  [AppCommandIntent.SignIn]: 'sign-in',
  [AppCommandIntent.Teardown]: 'teardown',
};

const OFF_SENTENCE =
  'App Preview is off: set an app address and an app start command in Settings to turn it on.';

const done = (text: string): string => text.trim().replace(/\.+$/, '');

function join(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;
}

const sentenceCase = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** "The app start hasn't been tried yet. Run Test in a Copy to try it.", or "them" for several. */
function untriedSentence(intents: readonly AppCommandIntent[]): string {
  const many = intents.length > 1;
  return `The ${join(intents.map((i) => STEP_NOUN[i]))} ${many ? "haven't" : "hasn't"} been tried yet. Run Test in a Copy to try ${many ? 'them' : 'it'}.`;
}

function failing(
  step: AppPreviewStep,
  problem: string | null,
  tail: string,
  at: string | null,
): AppPreviewHealthDto {
  const why = problem === null || problem.trim() === '' ? 'no reason given' : problem;
  const lead =
    step === AppPreviewStep.ProjectFile ? '10db.json is not used: ' : `${STEP_NAME[step]} fails: `;
  return {
    state: AppPreviewHealthState.Failing,
    step,
    sentence:
      step === AppPreviewStep.SignIn
        ? signInFailsSentence(why)
        : `${lead}${done(maskedProse(why))}.`,
    tail: loginOutputTail(tail),
    at,
  };
}

/** The picture sign-in failure when it speaks for the sign-in command as saved now and is newer than its run. */
function currentSignInFailure(
  inputs: AppPreviewHealthInputs,
): NonNullable<AppPreviewHealthInputs['signInFailure']> | null {
  const failure = inputs.signInFailure;
  if (failure === null || inputs.commands.signIn === null) return null;
  if (failure.command !== null && failure.command !== inputs.commands.signIn) return null;
  const run = inputs.runs.signIn;
  return run === null || run.at <= failure.at ? failure : null;
}

/**
 * The project's health. `failing` names the first failing step in pipeline order; `unchecked` is a saved
 * setup, start or sign-in command with no run of its current text; `working` is every such command's last
 * run passing. A teardown runs only when a copy is retired, so it never holds a line at unchecked.
 */
export function appPreviewHealth(inputs: AppPreviewHealthInputs): AppPreviewHealthDto {
  if (inputs.projectFileProblem !== null)
    return failing(AppPreviewStep.ProjectFile, inputs.projectFileProblem, '', null);
  for (const intent of PIPELINE) {
    const run: CommandRunDto | null = inputs.runs[intent];
    if (run !== null && !run.ok) return failing(intent, run.problem, run.output, run.at);
    const failure = intent === AppCommandIntent.SignIn ? currentSignInFailure(inputs) : null;
    if (failure !== null) return failing(intent, failure.problem, failure.tail, failure.at);
  }
  const saved = PIPELINE.filter((intent) => inputs.commands[intent] !== null);
  if (saved.length === 0 && inputs.appUrl === null)
    return {
      state: AppPreviewHealthState.Off,
      step: null,
      sentence: OFF_SENTENCE,
      tail: '',
      at: null,
    };
  if (saved.length === 0)
    return {
      state: AppPreviewHealthState.Unchecked,
      step: null,
      sentence:
        'No command starts or signs in to the app: pictures use whatever answers at its address.',
      tail: '',
      at: null,
    };
  const checked = (intent: AppCommandIntent): boolean => inputs.runs[intent] !== null;
  const waiting = saved.filter(
    (intent) => intent !== AppCommandIntent.Teardown && !checked(intent),
  );
  const passed = saved.filter(checked);
  if (waiting.length > 0 || passed.length === 0)
    return {
      state: AppPreviewHealthState.Unchecked,
      step: null,
      sentence: untriedSentence(waiting.length > 0 ? waiting : saved),
      tail: '',
      at: null,
    };
  const latest = passed
    .map((intent) => inputs.runs[intent]?.at ?? '')
    .reduce((a, b) => (a > b ? a : b), '');
  return {
    state: AppPreviewHealthState.Working,
    step: null,
    sentence: `${sentenceCase(join(passed.map((i) => STEP_NOUN[i])))} passed.`,
    tail: '',
    at: latest === '' ? null : latest,
  };
}
