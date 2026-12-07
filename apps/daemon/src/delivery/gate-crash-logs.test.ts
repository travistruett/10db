import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withLoggedCrash } from './gate-crash-logs';
import { infraLineOf } from './gate-infra-lines';

const TAIL = 'FAILED test: pytest (log .gate/test.log)';
const DROP = 'E   psycopg.OperationalError: server closed the connection unexpectedly';
const ASSERTION = 'E   assert 1 == 2';

let checkout: string;
beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), '10db-crash-logs-'));
  mkdirSync(join(checkout, '.gate'));
});
afterEach(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('withLoggedCrash', () => {
  it.each([
    [
      'every pytest block died of the drop, across ERRORS and FAILURES',
      true,
      [
        '=== ERRORS ===',
        '___ ERROR at setup of test_a ___',
        DROP,
        '=== FAILURES ===',
        '___ test_b ___',
        DROP,
        '_ _ _ _ _ _',
        DROP,
      ],
    ],
    [
      'one block failed an assertion, its long name leaving a single underscore',
      false,
      ['=== FAILURES ===', '___ test_a ___', DROP, '_ test_with_a_very_long_name _', ASSERTION],
    ],
    [
      'the drop is only in a failing test’s captured log',
      false,
      [
        '=== FAILURES ===',
        '___ test_a ___',
        ASSERTION,
        'WARNING server closed the connection unexpectedly',
      ],
    ],
    [
      'only a short summary, one reason not the drop',
      false,
      [
        'FAILED tests/test_a.py::test_a - OperationalError: server closed the connection unexpectedly',
        'FAILED tests/test_a.py::test_b - assert 1 == 2',
      ],
    ],
    [
      'every vitest test died of the drop',
      true,
      [
        ' FAIL  src/a.test.ts > reads',
        ' FAIL  src/a.test.ts > writes',
        'error: terminating connection due to administrator command',
      ],
    ],
    ['a log that names no failing test', false, ['server closed the connection unexpectedly']],
  ])('%s', async (_name, crashed, log) => {
    writeFileSync(join(checkout, '.gate', 'test.log'), log.join('\n'));
    expect(infraLineOf(await withLoggedCrash(checkout, TAIL)) !== null).toBe(crashed);
  });
});
