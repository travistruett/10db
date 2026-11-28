import { describe, expect, it } from 'vitest';
import { parseAutoRestart, parseFileVault } from './power-facts';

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
    [`${PMSET_HEAD} autorestart          1\n${PMSET_TAIL}`, true],
    [`${PMSET_HEAD} autorestart          0\n${PMSET_TAIL}`, false],
    [`${PMSET_HEAD}${PMSET_TAIL}`, null],
  ])('reads pmset -g %j as %s', (stdout, expected) => {
    expect(parseAutoRestart(stdout)).toBe(expected);
  });
});
