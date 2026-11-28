import type { HostRef } from '../daemon/connection';

/** The selected host has no token on this Mac (never paired here, deleted, or the Keychain refused it). */
export class HostUnpairedError extends Error {
  override readonly name = 'HostUnpairedError';
  readonly host: HostRef;

  constructor(host: HostRef) {
    super(`This Mac holds no token for ${host.name}: pair it again.`);
    this.host = host;
  }
}
