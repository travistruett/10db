import { describe, expect, it } from 'vitest';
import { phasesOf } from './gate-check';

describe('phasesOf', () => {
  it('reads the phases of the gate summary line', () => {
    expect(phasesOf('noise\nGATE PASS lint 3s · test 9s · rust skipped (12s)\n')).toEqual([
      { name: 'lint', seconds: 3, status: 'passed' },
      { name: 'test', seconds: 9, status: 'passed' },
      { name: 'rust', seconds: 0, status: 'skipped' },
    ]);
    expect(
      phasesOf(
        'FAILED test: pnpm test (log .gate/test.log)\n' +
          'GATE FAIL: test — logs in .gate/; lint 3s · test 9s · e2e skipped (sandboxed) (12s)',
      ),
    ).toEqual([
      { name: 'lint', seconds: 3, status: 'passed' },
      { name: 'test', seconds: 9, status: 'failed' },
      { name: 'e2e', seconds: 0, status: 'skipped' },
    ]);
  });

  it('reads nothing from output without a line or with a malformed name', () => {
    expect(phasesOf('all fine')).toBeNull();
    expect(phasesOf('GATE PASS lint 3s · bad/name 2s (5s)')).toBeNull();
  });

  it('reads nothing from a long malformed fail line, without stalling', () => {
    expect(phasesOf(`GATE FAIL: ${' — logs in '.repeat(50_000)}x`)).toBeNull();
  });
});
