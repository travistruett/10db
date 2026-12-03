/** A run held on a red base branch, as the resume rule reads it. */
export interface HeldRun {
  readonly id: string;
  /** When the run's gate last ran; the oldest goes first. */
  readonly lastGateAt: string;
  /** The base failures the run was held for. */
  readonly keys: readonly string[];
}

/** What a held run does when the base's tip is read: wait, move its `heldAt` without a gate, or be due. */
export type ResumeDecision = 'waits' | 'move' | 'due';

/**
 * A run whose `heldAt` is the tip waits on. A red record at the tip that holds every one of the run's
 * keys moves `heldAt` there with no gate; any other record, none, or a run with no readable key makes it
 * due.
 */
export function resumeDecision(input: {
  readonly heldAt: string;
  readonly tip: string;
  readonly keys: readonly string[];
  /** The failure keys of the red record at the tip; null when there is none. */
  readonly redAtTip: readonly string[] | null;
}): ResumeDecision {
  if (input.heldAt === input.tip) return 'waits';
  if (input.keys.length === 0 || input.redAtTip === null) return 'due';
  const red = new Set(input.redAtTip);
  return input.keys.every((key) => red.has(key)) ? 'move' : 'due';
}

/** The due run that gates next: the one whose last gate is oldest; null when none is due. */
export function pickTurn<T extends HeldRun>(due: readonly T[]): T | null {
  let oldest: T | null = null;
  for (const run of due) if (oldest === null || run.lastGateAt < oldest.lastGateAt) oldest = run;
  return oldest;
}

/** The runs a passing turn releases to gate: all the others on the card. */
export function onTurnPassed<T extends HeldRun>(others: readonly T[]): T[] {
  return [...others];
}

/** The runs a turn held again moves on without a gate: those whose keys are all among the new ones. */
export function onTurnHeldAgain<T extends HeldRun>(
  others: readonly T[],
  keys: readonly string[],
): T[] {
  const held = new Set(keys);
  return others.filter((run) => run.keys.length > 0 && run.keys.every((key) => held.has(key)));
}
