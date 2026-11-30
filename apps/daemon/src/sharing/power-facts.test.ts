import { describe, expect, it } from 'vitest';
import { parseFileVault, readAutoRestart } from './power-facts';

const PMSET_HEAD = 'System-wide power settings:\nCurrently in use:\n standby              1\n';
const PMSET_TAIL =
  ' powernap             1\n sleep                1 (sleep prevented by caffeinate)\n';

describe('power facts', () => {
  it.each([
    ['FileVault is On.\n', true],
    ['FileVault is Off.\n', false],
    ["FileVault is Off.\nDeferred enablement appears to be active for user 'builder'.\n", true],
    ['', null],
  ])('reads fdesetup status %j as %s', (stdout, expected) => {
    expect(parseFileVault(stdout)).toBe(expected);
  });

  it.each([
    [`${PMSET_HEAD} autorestart          1\n${PMSET_TAIL}`, true, false],
    [`${PMSET_HEAD} autorestart          0\n${PMSET_TAIL}`, false, false],
    [`${PMSET_HEAD}${PMSET_TAIL}`, null, false],
    [`${PMSET_HEAD} autorestart          2\n${PMSET_TAIL}`, null, true],
    [null, null, true],
  ])('reads pmset -g %j as %s, unreadable %s', (stdout, restarts, unreadable) => {
    expect(readAutoRestart(stdout)).toEqual({
      restartsAfterPowerFailure: restarts,
      restartUnreadable: unreadable,
    });
  });
});
