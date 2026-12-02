import { describe, expect, it } from 'vitest';
import { foreignGateFailure } from './gate-foreign-failure';

const FOREIGN = ['apps/review/transitions.py', 'apps/ingest/services/overview.py'];
const OWN = ['apps/plans/profile_a.py', 'web/src/cite.ts'];

describe('foreignGateFailure', () => {
  it.each([
    [
      'foreign-only lint lines, as the project and as its package print them',
      'review/transitions.py:12:89: E501 line too long\n./apps/ingest/services/overview.py:3:1: E501 line too long\n',
      [],
      ['apps/ingest/services/overview.py', 'apps/review/transitions.py'],
    ],
    [
      "the run's own file named",
      'apps/review/transitions.py:1:1: E501\napps/plans/profile_a.py:2:1: E501\n',
      [],
      null,
    ],
    ['a failure naming no file', 'make: *** [check] Error 1\n', [], null],
    [
      'a failing test file that is not foreign',
      'apps/review/transitions.py:1:1: E501\n',
      ['web/src/cite.test.ts'],
      null,
    ],
    [
      'a failing test file that is foreign',
      'FAIL apps/review/transitions.py\n',
      ['apps/review/transitions.py'],
      ['apps/review/transitions.py'],
    ],
    [
      'a path that only ends like a foreign one',
      'xapps/review/transitions.py:1:1: E501\n',
      [],
      null,
    ],
  ])('%s', (_name, output, failingTestFiles, expected) => {
    expect(foreignGateFailure({ output, failingTestFiles, foreign: FOREIGN, own: OWN })).toEqual(
      expected,
    );
  });
});
