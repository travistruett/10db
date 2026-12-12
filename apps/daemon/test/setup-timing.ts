import { TestRunner } from 'vitest';
import { SetupPhase } from '../../../tests/repo/src/test-report';

export { SetupPhase };

// Marks the parts of a test that only arrange it, so the pull request's test report can set a file's
// setup against the behaviour it tests.

declare module 'vitest' {
  interface TaskMeta {
    setupMs?: Partial<Record<SetupPhase, number>>;
  }
}

/**
 * Runs `run` and charges its time to the running test's `phase`. Outside a test it only runs it.
 * Never nest one call in another, which would charge the same time twice.
 */
export function timedSetup<T>(phase: SetupPhase, run: () => Promise<T>): Promise<T>;
export function timedSetup<T>(phase: SetupPhase, run: () => T): T;
export function timedSetup(phase: SetupPhase, run: () => unknown): unknown {
  const test = TestRunner.getCurrentTest();
  if (test === undefined) return run();
  const started = performance.now();
  const charge = (): void => {
    const spent = (test.meta.setupMs ??= {});
    spent[phase] = (spent[phase] ?? 0) + performance.now() - started;
  };
  const result = run();
  if (result instanceof Promise) return result.finally(charge);
  charge();
  return result;
}
