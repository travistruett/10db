import { describe, expect, it } from 'vitest';
import { readStartCheck, START_CHECK_FIRST_LINE } from './start-check';

const SEEN = ['{"identifier":"AMP-110","relations":[{"type":"blocked_by","issue":"AMP-12"}]}'];

describe('readStartCheck', () => {
  it('holds a task whose issue says to plan first or whose open blockers Linear showed', () => {
    expect(
      readStartCheck(
        [
          'Here is what I found.',
          START_CHECK_FIRST_LINE,
          'Plan first: yes',
          'Blocked by: AMP-12 started',
          'Blocked by: AMP-13 completed',
          'Blocked by: AMP-14 canceled',
        ].join('\n'),
        [...SEEN, 'AMP-13', 'AMP-14'],
      ),
    ).toEqual({ planFirst: true, blockedBy: ['AMP-12'] });
    // The brief shows the lines as a list, and an answer may copy that.
    expect(
      readStartCheck(
        `${START_CHECK_FIRST_LINE}\n- Plan first: yes\n* Blocked by: AMP-12 started`,
        SEEN,
      ),
    ).toEqual({ planFirst: true, blockedBy: ['AMP-12'] });
  });

  it('holds nothing for a clear issue, an unparsable answer or a blocker Linear never showed', () => {
    expect(
      readStartCheck(`${START_CHECK_FIRST_LINE}\nPlan first: no\nBlocked by: AMP-12 done`, SEEN),
    ).toBeNull();
    expect(readStartCheck('Plan first: yes\nBlocked by: AMP-12 started', SEEN)).toBeNull();
    expect(
      readStartCheck(`${START_CHECK_FIRST_LINE}\nPlan first: no\nBlocked by: AMP-99 started`, SEEN),
    ).toBeNull();
  });
});
