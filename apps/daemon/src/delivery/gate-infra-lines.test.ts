import { describe, expect, it } from 'vitest';
import { infraLineOf, infraSignature, TIMEOUT_LINE } from './gate-infra-lines';

describe('infraLineOf', () => {
  it.each<[string, string, string | null]>([
    [
      'a dropped Postgres connection',
      'psycopg.OperationalError: consuming input failed: server closed the connection unexpectedly\n\tThis probably means the server terminated abnormally',
      'database-connection',
    ],
    ['a pooler that lost its server', 'FATAL: server conn crashed?', 'database-connection'],
    [
      'a mypy crash',
      'amps/review/transitions.py: error: INTERNAL ERROR -- Please try using mypy master on GitHub',
      'type-checker-crash',
    ],
    ['a process the kernel killed', 'make: *** [check] Error 137', 'process-killed'],
    ['a bare Killed line', 'running tests\nKilled\n', 'process-killed'],
    [
      'an exhausted Node heap',
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
      'out-of-memory',
    ],
    ['a lint error', 'src/ui/x.py:12:80: E501 line too long (101 > 100 characters)', null],
    ['a failing test', 'FAILED tests/test_a.py::test_adds - assert 1 == 2', null],
    ['the word killed inside a sentence', 'the test killed the worker pool on purpose', null],
  ])('%s', (_case, tail, id) => {
    expect(infraLineOf(tail)?.id ?? null).toBe(id);
  });

  it('keys a timeout by its command and everything else by its line', () => {
    expect(infraSignature(TIMEOUT_LINE, 'make check')).toBe('timeout:make check');
    expect(infraSignature({ id: 'process-killed', label: 'x' }, 'make check')).toBe(
      'process-killed',
    );
  });
});
