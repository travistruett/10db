import type { HostRef } from '../daemon/connection';
import { isLeavingHost, rejectHostToken } from './host-store';

/** The selected host has no usable token on this Mac (never paired here, refused, or the Keychain refused it). */
export class HostUnpairedError extends Error {
  override readonly name = 'HostUnpairedError';
  readonly host: HostRef;

  constructor(host: HostRef) {
    super(
      `This Mac is no longer paired with ${host.name}. To pair it again, open Settings › Devices on ${host.name}, press Pair a Device, and type the code it shows into Pair Again here.`,
    );
    this.host = host;
  }
}

/** The one rejection of this load, so concurrent 401s reload once. */
let rejecting: Promise<void> | null = null;

/**
 * A 401 at a paired host's url: the shell marks the token rejected for its launch, then the window reloads to Pair
 * Again, which offers Retry, a code and Remove. Nothing is deleted: the answer may come from another 10db on the
 * same address rather than the host revoking this Mac. Does nothing while isLeavingHost(), so Remove Host's own
 * `DELETE /devices/me` is never read as a revoke. A shell that won't mark it leaves the window as it is.
 */
export function watchedHostFetch(host: HostRef): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 401 && !isLeavingHost()) {
      rejecting ??= rejectHostToken(host.url).then(
        () => {
          window.location.reload();
        },
        () => undefined,
      );
      await rejecting;
    }
    return response;
  };
}
