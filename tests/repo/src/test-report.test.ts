import { describe, expect, it } from 'vitest';
import {
  mergeSpecSeconds,
  parseRetriedTests,
  parseSpecSeconds,
  renderRetriedTests,
  renderSpecSeconds,
} from './test-report';

/** The part of Playwright's json report the builder reads: a spec's tests, each with its attempts. */
function spec(file: string, ...attempts: number[][]) {
  return {
    file,
    title: 'a test',
    tests: attempts.map((durations) => ({ results: durations.map((duration) => ({ duration })) })),
  };
}

/** A spec whose test failed with `message`, then passed on its retry: the report marks it `flaky`. */
function flakySpec(file: string, title: string, message: string) {
  return {
    file,
    title,
    tests: [
      {
        status: 'flaky',
        results: [{ duration: 1000, error: { message } }, { duration: 500 }],
      },
    ],
  };
}

/** A report in Playwright's shape: a file's suite holds a describe's suite, which holds the specs. */
function report(...specs: ReturnType<typeof spec>[]) {
  return {
    suites: specs.map((one) => ({
      file: one.file,
      specs: [],
      suites: [{ specs: [one], suites: [] }],
    })),
  };
}

describe('e2e seconds per spec', () => {
  it('sums every attempt of a spec, across shards, and totals the rows', () => {
    // a.spec.ts retried once: both attempts were runner time.
    const shardOne = report(spec('a.spec.ts', [1500, 2500]), spec('c.spec.ts', [2000]));
    const shardTwo = report(spec('b.spec.ts', [1000], [2000]));
    const current = mergeSpecSeconds([parseSpecSeconds(shardOne), parseSpecSeconds(shardTwo)]);
    expect(Object.fromEntries(current)).toEqual({ 'a.spec.ts': 4, 'b.spec.ts': 3, 'c.spec.ts': 2 });

    const baseline = mergeSpecSeconds([
      parseSpecSeconds(report(spec('a.spec.ts', [3000]), spec('d.spec.ts', [1000]))),
      parseSpecSeconds(report(spec('b.spec.ts', [3000]))),
    ]);
    const rows = renderSpecSeconds(current, baseline).split('\n');
    expect(rows).toContain('| Spec | main | This pull request | Change |');
    expect(rows).toContain('| `a.spec.ts` | 3.0 s | 4.0 s | +1.0 s |');
    expect(rows).toContain('| `b.spec.ts` | 3.0 s | 3.0 s | 0.0 s |');
    expect(rows).toContain('| `c.spec.ts` | — | 2.0 s | — |');
    expect(rows).toContain('| `d.spec.ts` | 1.0 s | — | — |');
    expect(rows).toContain('| **Total** | 7.0 s | 9.0 s | +2.0 s |');
    // Largest on this pull request first, a spec only on main after the others, then the total.
    const order = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts', 'Total'].map((name) =>
      rows.findIndex((row) => row.includes(name)),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((index) => index >= 0)).toBe(true);

    expect(renderSpecSeconds(current, null)).toContain('| **Total** | — | 9.0 s | — |');
    expect(renderSpecSeconds(new Map(), baseline)).toBe('');
  });

  it('lists a test that failed and then passed under Passed only on retry, and says none otherwise', () => {
    const withFlake = report(
      spec('a.spec.ts', [1000]),
      flakySpec(
        'b.spec.ts',
        'opens the card',
        '\u001b[31mError: expect(locator).toBeVisible()\u001b[0m\n\nCall log:',
      ),
    );
    const retried = parseRetriedTests(withFlake);
    expect(retried).toEqual([
      {
        file: 'b.spec.ts',
        title: 'opens the card',
        error: 'Error: expect(locator).toBeVisible()',
      },
    ]);
    expect(renderRetriedTests(retried)).toContain(
      '- `b.spec.ts` › opens the card: `Error: expect(locator).toBeVisible()`',
    );

    const none = renderRetriedTests(parseRetriedTests(report(spec('a.spec.ts', [1000]))));
    expect(none).toContain('### Passed only on retry');
    expect(none).toContain('None.');
    expect(none).not.toContain('b.spec.ts');
  });
});
