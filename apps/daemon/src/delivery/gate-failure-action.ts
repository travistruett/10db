import type { GateFix } from './gate-fix';
import { firstWorryingLine, type GateStepFailure } from './gate-failures';

/**
 * What a failed ship gate failed on: the sorted, de-duplicated `<step>\0<file>\0<test name>` lines of its
 * failing tests (a failing step that names none adds `<step>` alone) when any step names a test, else the
 * first worrying line of its output. The error line is left out, so the same tests failing another way are
 * the same failure. Null when neither a step with tests nor a worrying tail line could be read; null equals
 * nothing.
 */
export function failureSignature(steps: readonly GateStepFailure[], tail: string): string | null {
  if (!steps.some((step) => step.tests.length > 0)) return firstWorryingLine(tail);
  const lines = new Set<string>();
  for (const step of steps) {
    if (step.tests.length === 0) lines.add(step.name);
    for (const test of step.tests) lines.add(`${step.name}\0${test.file}\0${test.name ?? ''}`);
  }
  return [...lines].sort().join('\n');
}

export const OutOfMovesReason = {
  Budget: 'budget',
  SameFailure: 'same_failure',
  OutsideTwice: 'outside_twice',
} as const;
export type OutOfMovesReason = (typeof OutOfMovesReason)[keyof typeof OutOfMovesReason];

export type GateFailureAction =
  /** The base's failure: the gate runs once more by itself. */
  | { readonly kind: 'rerun' }
  /** Another task's files hold the ship until none of them has an owner. */
  | { readonly kind: 'hold' }
  /** A crashed gate runs again, with no fix task and no card. */
  | { readonly kind: 'infra_rerun' }
  | { readonly kind: 'fix' }
  | { readonly kind: 'out_of_moves'; readonly reason: OutOfMovesReason };

/** Whom a failed ship gate is charged to, as `gateBlame` reads it. */
export type ShipBlame = 'own' | 'foreign' | 'unowned' | 'base' | 'infra';

/**
 * What 10db does about a batch's failed ship gate. Another task's files and a crash never run out of
 * moves: they hold or run again. Files nobody owns are fixed inside the batch, like the batch's own
 * failure: a ship gate reads them only in pull-request delivery, where a run outside a batch never
 * launches and a shipping batch takes no new run, so nothing else could fix them. Only the base's
 * failure, once it has failed a second run, is out of moves for being outside twice.
 */
export function gateFailureAction(input: {
  readonly blame: ShipBlame;
  /** This ship attempt already ran the gate a second time. */
  readonly reran: boolean;
  readonly signature: string | null;
  readonly fix: GateFix;
}): GateFailureAction {
  // The order is the rule: the first case that matches wins.
  if (input.blame === 'foreign') return { kind: 'hold' };
  if (input.blame === 'infra') return { kind: 'infra_rerun' };
  if (input.blame === 'base' && !input.reran) return { kind: 'rerun' };
  if (input.blame === 'base' && !input.fix.forceInside) {
    return { kind: 'out_of_moves', reason: OutOfMovesReason.OutsideTwice };
  }
  if (input.fix.signature !== null && input.fix.signature === input.signature) {
    return { kind: 'out_of_moves', reason: OutOfMovesReason.SameFailure };
  }
  if (input.fix.count >= input.fix.allowed) {
    return { kind: 'out_of_moves', reason: OutOfMovesReason.Budget };
  }
  return { kind: 'fix' };
}
