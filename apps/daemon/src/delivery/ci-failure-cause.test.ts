import { describe, expect, it } from 'vitest';
import { ciFailureCause } from './ci-failure-cause';
import { causesByCheck } from './shared-ci-fix';

/**
 * A job's log as `gh run view --log-failed` prints it: the job, the step and the time before each
 * line, and a byte order mark before the first time.
 */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const logged = (at: string, lines: readonly string[]): string =>
  lines
    .map((line, i) => `rust\tUNKNOWN STEP\t${i === 0 ? BYTE_ORDER_MARK : ''}${at} ${line}`)
    .join('\n');

const deny = (at: string, id: string, took: string): string =>
  logged(at, [
    'error[vulnerability]: Denial of service in serde_json',
    `   ID: ${id}`,
    `advisories FAILED in ${took}`,
    'make: *** [Makefile:12: deny] Error 1',
    '##[error]Process completed with exit code 2.',
  ]);

describe('the cause of a failing job', () => {
  it('is the same for one failure at two times, and differs for another', () => {
    const one = ciFailureCause([deny('2026-12-07T09:16:00.1Z', 'RUSTSEC-2026-0649', '3.2s')]);
    expect(one).not.toBeNull();
    expect(ciFailureCause([deny('2026-12-07T09:34:10.9Z', 'RUSTSEC-2026-0649', '41ms')])).toBe(one);
    expect(ciFailureCause([deny('2026-12-07T09:16:00.1Z', 'RUSTSEC-2026-0001', '3.2s')])).not.toBe(
      one,
    );
  });

  it('is unknown when the log says only that a command failed', () => {
    const log = [
      'building',
      ' ELIFECYCLE  Command failed with exit code 1.',
      'make: *** [Makefile:12: lint] Error 1',
      '##[error]Process completed with exit code 2.',
    ].join('\n');
    expect(ciFailureCause([log])).toBeNull();
  });

  it('tells two unformatted files apart', () => {
    const prettier = (file: string): string =>
      `[warn] ${file}\n[warn] Code style issues found in the above file.`;
    expect(ciFailureCause([prettier('apps/a.ts')])).not.toBe(
      ciFailureCause([prettier('apps/b.ts')]),
    );
  });

  it('ignores what every run prints: step echoes, warnings, progress and passing summaries', () => {
    const run = (...output: string[]): string =>
      logged('2026-12-07T09:16:00.0000000Z', [
        '##[group]Run actions/cache@v4',
        'with:',
        '  fail-on-cache-miss: false',
        '##[endgroup]',
        '##[warning]Failed to save: Unable to reserve cache',
        '##[group]Run cargo fmt --check || echo "fmt failed"',
        '\u001b[36;1mcargo fmt --check || echo "fmt failed"\u001b[0m',
        'shell: /usr/bin/bash -e {0}',
        '##[endgroup]',
        '   Compiling thiserror v2.0.12',
        'test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; finished in 0.05s',
        'Found 0 errors.',
        '▶ src/delivery/ci-failure-cause.test.ts started',
        ...output,
        '##[error]Process completed with exit code 1.',
      ]);
    const diff = (file: string): string => `Diff in /home/runner/work/w/w/src/${file}:12:`;

    expect(ciFailureCause([run()])).toBeNull();
    expect(ciFailureCause([run(diff('a.rs'))])).not.toBeNull();
    expect(ciFailureCause([run(diff('a.rs'))])).not.toBe(ciFailureCause([run(diff('b.rs'))]));
  });

  it('of a required check counts its own log with those of the jobs behind it', () => {
    const causeWith = (own: string): string | undefined =>
      causesByCheck([
        { name: 'test', log: own },
        { name: 'optional', reportedBy: 'test', log: 'error: no network' },
      ]).get('test');
    expect(causeWith('assertion failed: left')).not.toBe(causeWith('assertion failed: right'));
  });
});
