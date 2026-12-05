import { describe, expect, it } from 'vitest';
import { outOfTries } from './tools';

describe('the app command tries', () => {
  it('counts a command run again as one try, so checking it twice never spends the budget', () => {
    const app = 'set -eu\n: "${PORT:?}"\nnode start-copy.js';
    const teardown = 'set -eu\n: "${PORT:?}"\nnode stop-copy.js';
    const ran = Array.from({ length: 6 }, () => [app, teardown])
      .flat()
      .map((command) => ({ command, exitCode: 0 }));
    expect(outOfTries(ran)).toBe(false);
    const variants = Array.from({ length: 9 }, (_, i) => ({
      command: `PORT=$PORT node start-${String(i)}.js`,
      exitCode: 1,
    }));
    expect(outOfTries(variants)).toBe(true);
  });
});
