import type { HostRef } from '../daemon/connection';
import { forgetHostToken, isLeavingHost } from './host-store';

/** The selected host has no token on this Mac (never paired here, deleted, or the Keychain refused it). */
export class HostUnpairedError extends Error {
  override readonly name = 'HostUnpairedError';
  readonly host: HostRef;

  constructor(host: HostRef) {
    super(`This Mac holds no token for ${host.name}: pair it again.`);
    this.host = host;
  }
}

/** The one forget of this load: a Keychain that won't delete is asked once, not on every reconnect. */
let forgetting: Promise<void> | null = null;

/**
 * A 401 from a paired host means it removed this Mac: forget the token, then reload to Pair Again. Does nothing
 * while isLeavingHost(), so Remove Host's own `DELETE /devices/me` is never read as a revoke. The entry and its
 * name stay. A token the Keychain won't delete is left, and so is the window, rather than reloading onto it again.
 */
export function watchedHostFetch(host: HostRef): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 401 && !isLeavingHost()) {
      forgetting ??= forgetHostToken(host.url).then(
        () => {
          window.location.reload();
        },
        () => undefined,
      );
      await forgetting;
    }
    return response;
  };
}
