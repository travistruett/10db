import { describe, expect, it } from 'vitest';
import { landingVerdict, UnverifiedWhy } from './landing-record';

const sound = {
  route: 'lane',
  checkGreen: true,
  matchesCheck: true,
  workChecked: true,
  requiredGreen: null,
  approvedSha: 'a',
  workTip: 'a',
} as const;

describe('landingVerdict', () => {
  it.each([
    [{}, true, null],
    [{ noCheck: true }, false, UnverifiedWhy.NoCheck],
    [{ checkGreen: false }, false, UnverifiedWhy.CheckRed],
    [{ checkGreen: null }, false, UnverifiedWhy.CheckUnknown],
    [{ matchesCheck: null }, false, UnverifiedWhy.CheckUnknown],
    [{ workChecked: null }, false, UnverifiedWhy.CheckUnknown],
    [{ unreadable: true }, false, UnverifiedWhy.CheckUnknown],
    [{ matchesCheck: false }, false, UnverifiedWhy.BaseMoved],
    [{ workChecked: false }, false, UnverifiedWhy.ChangedAfterCheck],
    [{ approvedSha: 'a', workTip: 'b' }, false, UnverifiedWhy.ChangedAfterApproval],
    [{ reviewRejected: true }, false, UnverifiedWhy.ReviewRejected],
    [{ route: 'copy', workChecked: false }, false, UnverifiedWhy.ChangedAfterCheck],
    [{ route: 'copy', matchesCheck: null }, false, UnverifiedWhy.CheckUnknown],
    [{ route: 'pull_request', checkGreen: null, requiredGreen: true }, true, null],
    [
      { route: 'pull_request', checkGreen: null, requiredGreen: false },
      false,
      UnverifiedWhy.RequiredNotGreen,
    ],
    [{ route: 'pull_request', checkGreen: null }, false, UnverifiedWhy.CheckUnknown],
  ] as const)('reads %j as verified %s (%s)', (change, verified, why) => {
    expect(landingVerdict({ ...sound, ...change })).toEqual({ verified, why });
  });
});
