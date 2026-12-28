import { failureKey, type GateStepFailure } from './gate-failures';

/** How a failure key starts, which says what it names. */
export const GateKeyPrefix = { Test: 'test:', Step: 'step:', Exit: 'exit:' } as const;

/**
 * The keys of a gate failure, from the steps `readGateFailures` read after `rerunFlaky`, so a test that
 * passed on its rerun is never one: `test:<file>\0<name>` for each failing test, `step:<name>` for a failed
 * step whose log names no test, and with no step parsed the one key `exit:<code>`, the output being opaque.
 * Sorted and unique.
 */
export function gateFailureKeys(steps: readonly GateStepFailure[], exitCode: number): string[] {
  const keys =
    steps.length === 0
      ? [`${GateKeyPrefix.Exit}${String(exitCode)}`]
      : steps.flatMap((step) =>
          step.tests.length === 0
            ? [`${GateKeyPrefix.Step}${step.name}`]
            : step.tests.map((test) => `${GateKeyPrefix.Test}${failureKey(test)}`),
        );
  return [...new Set(keys)].sort();
}

/** The test file a `test:` key names, as the runner printed it; null for any other key. */
export function keyTestFile(key: string): string | null {
  if (!key.startsWith(GateKeyPrefix.Test)) return null;
  const rest = key.slice(GateKeyPrefix.Test.length);
  const nul = rest.indexOf('\0');
  return nul < 0 ? rest : rest.slice(0, nul);
}

/** A key as a card says it: `<file> > <name>` for a test, else the step's or exit's own word. */
export function keyWords(key: string): string {
  const prefix = Object.values(GateKeyPrefix).find((p) => key.startsWith(p)) ?? '';
  const named = key.slice(prefix.length).replace('\0', ' > ').replace(/ > $/, '');
  return prefix === GateKeyPrefix.Exit ? `the checks (exit ${named})` : named;
}
