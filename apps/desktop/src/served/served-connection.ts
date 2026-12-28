import { createDaemonClient } from '../daemon/client';
import {
  resolveConnection,
  type ConnectionResolver,
  type DaemonConnection,
} from '../daemon/connection';
import { pinRemoteHost } from '../hosts/remote-host';
import { forgetDevice, isForgetting, readDevice } from './device-session';

/** How long the connect's `/events/head` lookup may take: with the health check's 5 s it fits the 8 s attempt. */
const HEAD_TIMEOUT_MS = 3_000;

export class NotPairedError extends Error {
  override readonly name = 'NotPairedError';
  constructor() {
    super('This device is not paired with a Mac');
  }
}

/**
 * Every call of the phone's connection goes through here. A 401 on a paired device means the Mac removed it
 * (a revoked token is the only way a stored one fails), so the token is dropped and the page loads again to
 * say so, rather than every view showing its own failure.
 */
const watchedFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const device = readDevice();
  if (response.status === 401 && device !== null && !isForgetting()) {
    forgetDevice(device.host);
    window.location.reload();
  }
  return response;
};

/**
 * The phone always shows another machine, as a window on a host does: a folder panel, a terminal or a loopback page
 * is the Mac's, so the views offer the host's own way.
 */
function onHost(connection: DaemonConnection, name: string): DaemonConnection {
  const host = { name, url: connection.url };
  pinRemoteHost(host);
  return { ...connection, host };
}

/**
 * The page's own origin with the stored device token. `/events/head` asks the daemon once whether the token still
 * stands, because `/health` answers a revoked token with the public form and would leave the page connecting for
 * good. A page run by Vite (`pnpm dev`) with no pairing falls back to the dev connection the window's browser
 * mode uses, so the phone's screens can be seen on a laptop against a dev daemon.
 */
export const resolveServedConnection: ConnectionResolver = async () => {
  const device = readDevice();
  if (device === null) {
    if (import.meta.env.DEV) return onHost(await resolveConnection(), 'your Mac');
    throw new NotPairedError();
  }
  const connection = onHost(
    { url: window.location.origin, token: device.token, fetch: watchedFetch },
    device.host,
  );
  // Bounded, so a lookup on a connection that hangs is given up rather than left in flight: each try leaving one
  // behind would fill the browser's few connections to the Mac until TCP gave up on them.
  await createDaemonClient(connection).events.head.$get(undefined, {
    init: { signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) },
  });
  return connection;
};
