import type { LookupAddress, LookupOptions } from 'node:dns';
import { Agent } from 'undici';
import { hostOf, trackInFlight } from './in-flight';

// Node's fetch offers HTTP/2 by default, and an aborted HTTP/2 request can leave a stream that spins
// the main thread forever or throws from a socket timer. This agent offers HTTP/1.1 only, so the
// daemon never opens an HTTP/2 session.
// The cast: Node types `dispatcher` from its bundled undici's types, which differ from the npm
// package's in declarations only. The ALPN test proves the built-in fetch honours this agent.
type Dispatcher = NonNullable<RequestInit['dispatcher']>;
const dispatcher = new Agent({ allowH2: false }) as unknown as Dispatcher;

function fetchThrough(through: Dispatcher): typeof fetch {
  return async (input, init) => {
    const host = hostOf(input);
    const done = host === null ? null : trackInFlight(host);
    try {
      return await fetch(input, { ...init, dispatcher: through });
    } finally {
      done?.();
    }
  };
}

/** The daemon's `fetch` for every outbound call: HTTP/1.1 only, with the call's host counted as open. */
export const outboundFetch: typeof fetch = fetchThrough(dispatcher);

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** A `fetch` whose connections go to fixed addresses; `close` ends them. */
interface PinnedFetch {
  fetch: typeof fetch;
  close(): void;
}

/**
 * `outboundFetch` whose connections go only to `addresses`, each tried in turn, rather than to what the
 * URL's name resolves to when the call is made. The request keeps the name in its URL and `Host`.
 */
export function pinnedFetch(addresses: readonly string[]): PinnedFetch {
  const found: LookupAddress[] = addresses.map((address) => ({
    address,
    family: address.includes(':') ? 6 : 4,
  }));
  const lookup = (_host: string, options: LookupOptions, callback: LookupCallback): void => {
    const [first] = found;
    if (options.all === true) callback(null, found);
    else if (first === undefined) callback(new Error('no address to connect to'), '');
    else callback(null, first.address, first.family);
  };
  const agent = new Agent({ allowH2: false, connect: { lookup, autoSelectFamily: true } });
  // The cast is the first one's: Node's `dispatcher` type and the npm package's differ in declarations only.
  return {
    fetch: fetchThrough(agent as unknown as Dispatcher),
    close: () => void agent.destroy().catch(() => undefined),
  };
}
