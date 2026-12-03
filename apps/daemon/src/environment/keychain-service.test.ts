import { describe, expect, it } from 'vitest';
import { KeychainService, keychainServiceFor, serviceHasOneOwner } from './keychain-service';

const HOME_DATA = '/Users/builder/Library/Application Support/10db';
// The builder's real items live under this service; the test names it literally so only the module names it.
const RELEASE = '10db';

describe('keychainServiceFor', () => {
  it.each([
    ['a run from source on the default data dir', false, HOME_DATA, KeychainService.Dev],
    ['a run from source on another data dir', false, '/tmp/e2e-data', KeychainService.Dev],
    ['a bundle on another data dir', true, '/tmp/e2e-data', KeychainService.Dev],
    ['a bundle on the default data dir', true, HOME_DATA, RELEASE],
    ['a bundle on the default data dir with a trailing slash', true, `${HOME_DATA}/`, RELEASE],
  ])('%s', (_name, bundled, dataDir, expected) => {
    expect(keychainServiceFor({ bundled, dataDir, defaultDataDir: HOME_DATA })).toBe(expected);
  });
});

describe('serviceHasOneOwner', () => {
  it('holds for the installed app’s service and not for the one dev runs share', () => {
    expect(serviceHasOneOwner(RELEASE)).toBe(true);
    expect(serviceHasOneOwner(KeychainService.Dev)).toBe(false);
  });
});
