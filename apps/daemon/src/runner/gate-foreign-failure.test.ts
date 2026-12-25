import { describe, expect, it } from 'vitest';
import { namedGateFiles } from './gate-foreign-failure';

const FOREIGN = ['apps/review/transitions.py', 'apps/ingest/services/overview.py'];
const OWN = ['apps/plans/profile_a.py', 'web/src/cite.ts'];

describe('namedGateFiles', () => {
  it.each<[string, string, string[], { foreign: string[]; ownNamed: boolean }]>([
    [
      'foreign-only lint lines, as the project and as its package print them',
      'review/transitions.py:12:89: E501 line too long\n./apps/ingest/services/overview.py:3:1: E501 line too long\n',
      [],
      {
        foreign: ['apps/ingest/services/overview.py', 'apps/review/transitions.py'],
        ownNamed: false,
      },
    ],
    [
      'lint lines a gate printed in colour',
      '\u001b[1mapps/review/transitions.py\u001b[0m\u001b[36m:\u001b[0m12:89: E501\n',
      [],
      { foreign: ['apps/review/transitions.py'], ownNamed: false },
    ],
    [
      "the run's own file named",
      'apps/review/transitions.py:1:1: E501\napps/plans/profile_a.py:2:1: E501\n',
      [],
      { foreign: ['apps/review/transitions.py'], ownNamed: true },
    ],
    [
      'a failure naming no file',
      'make: *** [check] Error 1\n',
      [],
      { foreign: [], ownNamed: false },
    ],
    [
      'a failing test file that is not foreign',
      'apps/review/transitions.py:1:1: E501\n',
      ['web/src/cite.test.ts'],
      { foreign: ['apps/review/transitions.py'], ownNamed: true },
    ],
    [
      'a failing test file that is foreign',
      'FAIL apps/review/transitions.py\n',
      ['apps/review/transitions.py'],
      { foreign: ['apps/review/transitions.py'], ownNamed: false },
    ],
    [
      'a tsc line, with the position in brackets',
      'apps/review/transitions.py(3,1): error TS2322: no\n',
      [],
      { foreign: ['apps/review/transitions.py'], ownNamed: false },
    ],
    [
      'absolute paths under the checkout',
      '/work/copy/apps/review/transitions.py\n  3:1  error\n',
      [],
      { foreign: ['apps/review/transitions.py'], ownNamed: false },
    ],
    [
      'a bracketed folder, whose last segment is also the name of a file of the run',
      'web/[slug]/cite.ts:3:1 error\n',
      [],
      { foreign: [], ownNamed: false },
    ],
    [
      'a path that only ends like a foreign one',
      'xapps/review/transitions.py:1:1: E501\n',
      [],
      { foreign: [], ownNamed: false },
    ],
  ])('%s', (_name, output, failingTestFiles, expected) => {
    expect(
      namedGateFiles({
        output,
        failingTestFiles,
        foreign: FOREIGN,
        own: OWN,
        roots: ['/work/copy'],
      }),
    ).toEqual(expected);
  });
});
