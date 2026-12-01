import { PassCopyState, type PassCopyDto } from '@10db/contracts';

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

/** The states a copy goes through to `ready`, in order, with what each says (`name` is the project's). */
export const COPY_STEPS: readonly {
  readonly state: PassCopyState;
  readonly words: (name: string) => string;
}[] = [
  { state: PassCopyState.Making, words: () => "Making the pass's copy…" },
  { state: PassCopyState.Starting, words: (name) => `Starting ${name}'s app…` },
  { state: PassCopyState.SettingUp, words: (name) => `Setting up copies for ${name}…` },
  { state: PassCopyState.PuttingBack, words: () => 'Putting back saved work…' },
];

/** The copy's index in `COPY_STEPS`; a copy waiting for Allow Localhost waits after the cut. */
export function stepIndexOf(state: PassCopyState): number {
  if (state === PassCopyState.NeedsLocalhost) return 0;
  return Math.max(
    0,
    COPY_STEPS.findIndex((step) => step.state === state),
  );
}

/** "5 s", "1 min 5 s": how long a step has run, said only once it has run past two seconds. */
export function elapsedWords(ms: number): string | null {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 2) return null;
  return seconds < 60
    ? `${String(seconds)} s`
    : `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
}
