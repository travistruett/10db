import { expect } from 'vitest';
import type { GateResult } from '../src/verify';

/** A shell script that runs each probe and says whether it got through. */
export function probeScript(probes: Readonly<Record<string, string>>): string {
  return Object.entries(probes)
    .map(
      ([name, command]) =>
        `if ( ${command} ) >/dev/null 2>&1; then echo "probe ${name} ok"; else echo "probe ${name} denied"; fi`,
    )
    .join('\n');
}

/** What a gate that ran a `probeScript` reported of each probe. */
export function probeResults(result: GateResult): Record<string, 'ok' | 'denied'> {
  expect(result.exitCode, result.tail).toBe(0);
  return Object.fromEntries(
    [...result.tail.matchAll(/^probe (\S+) (ok|denied)$/gm)].map((m) => [m[1], m[2]]),
  ) as Record<string, 'ok' | 'denied'>;
}
