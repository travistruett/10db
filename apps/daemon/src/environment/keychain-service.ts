import { resolve } from 'node:path';

/**
 * The Keychain services 10db keeps its items under. `Release` holds the builder's real secrets and belongs to
 * the installed app alone; every other daemon (a run from source, e2e, a live test, a bundle on another data
 * dir) uses `Dev`, so it can never read or overwrite them. This is the only file that names `Release`.
 */
export const KeychainService = {
  Release: '10db',
  Dev: '10db-dev',
} as const;
export type KeychainService = (typeof KeychainService)[keyof typeof KeychainService];

/**
 * The service a daemon keeps its items under: `Release` only for a bundle (one with build-info.json) on the
 * app's own data dir. No environment variable selects it, so a script cannot reach the real items by mistake.
 */
export function keychainServiceFor(opts: {
  readonly bundled: boolean;
  readonly dataDir: string;
  readonly defaultDataDir: string;
}): KeychainService {
  return opts.bundled && resolve(opts.dataDir) === resolve(opts.defaultDataDir)
    ? KeychainService.Release
    : KeychainService.Dev;
}

/**
 * Whether one daemon alone owns every item under `service`, so it may list them and judge which are leftovers.
 * Many dev daemons share `Dev`, each with its own accounts, so none of them may.
 */
export function serviceHasOneOwner(service: string): boolean {
  return service === KeychainService.Release;
}
