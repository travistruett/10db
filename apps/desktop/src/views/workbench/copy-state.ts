import {
  PassCopyDependencies,
  PassCopyState,
  type PassCopyDto,
  type QueueWait,
} from '@10db/contracts';

// Spec §8: a pass whose copy has not reached `ready` is the start page's progress card, not the workspace.
// A copy that was ready stays the workspace whatever its app does, and a pass opened before copies reads
// `gone`, so only these states hold the workspace back.
const BEFORE_READY: ReadonlySet<PassCopyState> = new Set([
  PassCopyState.Making,
  PassCopyState.Starting,
  PassCopyState.SettingUp,
  PassCopyState.PuttingBack,
  PassCopyState.NeedsLocalhost,
  PassCopyState.Failed,
]);

export function copyBeforeReady(copy: Pick<PassCopyDto, 'state'>): boolean {
  return BEFORE_READY.has(copy.state);
}

/** What the copy step is doing, by how its dependencies come (`PassCopyDto.dependencies`). */
function makingWords(name: string, dependencies: PassCopyDependencies | null): string {
  switch (dependencies) {
    case PassCopyDependencies.Copying:
      return `Copying ${name}'s dependencies from the last install.`;
    case PassCopyDependencies.Installing:
      return `Installing ${name}'s dependencies. Only the first pass after they change waits for this.`;
    case null:
      return `Making the pass's own copy of ${name}.`;
  }
}

/**
 * The states a copy goes through to `ready`, in order: each step's short label for the steps bar, and
 * what it is doing in a sentence (`name` is the project's).
 */
export const COPY_STEPS: readonly {
  readonly state: PassCopyState;
  readonly label: string;
  readonly words: (name: string, dependencies: PassCopyDependencies | null) => string;
}[] = [
  {
    state: PassCopyState.Making,
    label: 'Copy',
    words: makingWords,
  },
  {
    state: PassCopyState.Starting,
    label: 'Start app',
    words: (name) =>
      `Starting ${name}'s app in the copy and loading its first page. A dev server builds a page the first time it loads, so this can take a minute.`,
  },
  {
    state: PassCopyState.SettingUp,
    label: 'Setup',
    words: (name) =>
      `A one-time setup session is working out how to start ${name}'s stack in a copy. It can take several minutes, once; later passes start without it.`,
  },
  {
    state: PassCopyState.PuttingBack,
    label: 'Saved work',
    words: () => 'Putting back the work saved from earlier passes.',
  },
];

/**
 * The stage of the setup action the repository's 10db.json names: it runs after the cut and before the
 * app, while the copy reads `starting`, so it is a stage of its own in the steps bar and not a state.
 */
export const SETUP_ACTION_STEP = {
  key: 'setup_action',
  label: 'Setup',
  words: (action: string) =>
    `Running the setup action "${action}" from 10db.json in the copy, before its app starts.`,
} as const;

/** The copy's index in `COPY_STEPS`; a copy waiting for Allow Localhost waits after the cut. */
export function stepIndexOf(state: PassCopyState): number {
  if (state === PassCopyState.NeedsLocalhost) return 0;
  return Math.max(
    0,
    COPY_STEPS.findIndex((step) => step.state === state),
  );
}

/**
 * What the copy waits for while the queue holds its setup session, in the scheduler's own words:
 * "Setup for orgtools's copy is waiting for the Mac to be less busy."
 */
export function copyWaitWords(wait: Pick<QueueWait, 'line'>, name: string): string {
  // A sentence never starts with a project's name, which is often lowercase.
  return `Setup for ${name}'s copy is waiting ${wait.line}.`;
}

/** "5 s", "1 min 5 s": how long a step has run, said only once it has run past two seconds. */
export function elapsedWords(ms: number): string | null {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 2) return null;
  return seconds < 60
    ? `${String(seconds)} s`
    : `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
}

/** "about 40 s", "about 2 min": a usual time, rounded as a person would say it. */
function aboutWords(ms: number): string {
  if (ms < 55_000) return `about ${String(Math.max(5, Math.round(ms / 5_000) * 5))} s`;
  return `about ${String(Math.max(1, Math.round(ms / 60_000)))} min`;
}

/** A start running past twice its usual time, and at least this much past it, says so. */
const LONGER_BY_MS = 30_000;

/**
 * How long the project's copies usually take to be ready, from its recent starts, and whether this one is
 * running well past it; null when the project has no usual time yet or the copy's start isn't known.
 */
export function usualWords(
  copy: Pick<PassCopyDto, 'startedAt' | 'usualReadyMs'>,
  name: string,
  now: number,
): string | null {
  if (copy.usualReadyMs === null || copy.startedAt === null) return null;
  const usual = aboutWords(copy.usualReadyMs);
  const ran = now - Date.parse(copy.startedAt);
  const longer = ran > Math.max(2 * copy.usualReadyMs, copy.usualReadyMs + LONGER_BY_MS);
  return longer
    ? `Taking longer than usual: ${name} is usually ready in ${usual}.`
    : // A sentence never starts with a project's name, which is often lowercase.
      `This project is usually ready in ${usual}.`;
}
