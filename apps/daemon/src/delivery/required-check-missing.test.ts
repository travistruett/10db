import { describe, expect, it } from 'vitest';
import { PrMergeable, PrState, type PullRequestStatus, type RequiredChecks } from '../github';
import { missingContexts, unreportedCheckState } from './required-check-missing';

const held: PullRequestStatus = {
  url: 'https://github.com/acme/widgets/pull/7',
  state: PrState.Open,
  headSha: 'a'.repeat(40),
  mergeable: PrMergeable.Mergeable,
  checks: 'passing',
  failingChecks: [],
  counts: { passed: 2, total: 2, failing: 0 },
  reported: ['lint', 'build'],
  mergeBlocked: null,
  blockedOnChecks: true,
  reviewPending: false,
  mergeClean: false,
  autoMergeOn: true,
  checksFinishedAt: 0,
  isDraft: false,
  baseRef: 'main',
  mergedAt: null,
  mergeSha: null,
};
const listed = (state: RequiredChecks['state']): RequiredChecks => ({
  state,
  failing: [],
  pending: [],
  cancelled: [],
});

// Value: protects=the watch telling a pull request held for a required check no workflow reports
// from one whose checks still run or that can merge; fails_when=the stuck case reads as over (silent
// forever-wait) or a running or clean one reads as stuck (a false notice); why_new=pure rule table
// and escaped bug (a renamed required job left a pull request BLOCKED with nothing raised);
// no_claim=the rules read or the notice's wiring.
describe('a pull request held for a required check that never reports', () => {
  it('is stuck only while every check has finished and GitHub still blocks it on one', () => {
    const rows: [
      string,
      Partial<PullRequestStatus>,
      RequiredChecks | null,
      boolean | null,
      string,
    ][] = [
      ['nothing required reported, blocked', {}, listed('none'), false, 'stuck'],
      ['required ones passed, one missing', {}, listed('passing'), false, 'stuck'],
      [
        'a check that is not required failed',
        { checks: 'failing' },
        listed('none'),
        false,
        'stuck',
      ],
      ['a required check still runs', {}, listed('pending'), false, 'over'],
      ['a required check failed: a fix follows', {}, listed('failing'), false, 'over'],
      ['a check still runs', { checks: 'pending' }, listed('none'), false, 'over'],
      ['no check at all', { checks: 'none' }, listed('none'), false, 'over'],
      ['clean', { mergeClean: true, blockedOnChecks: false }, listed('passing'), false, 'over'],
      ['merged', { state: PrState.Merged }, listed('passing'), false, 'over'],
      ['in the merge queue', {}, listed('none'), true, 'over'],
      ['GitHub still working it out', { blockedOnChecks: false }, listed('none'), false, 'unclear'],
      ['queue unread', {}, listed('none'), null, 'unclear'],
      ['required checks unread', {}, null, false, 'unclear'],
    ];
    for (const [name, read, required, queue, want] of rows)
      expect
        .soft(
          unreportedCheckState({
            batch: { ciFixOf: null },
            read: { ...held, ...read },
            required,
            queue,
          }),
          name,
        )
        .toBe(want);
    expect(missingContexts(new Set(['ci-ok', 'lint', 'pr-title']), held.reported)).toEqual([
      'ci-ok',
      'pr-title',
    ]);
  });
});
