import { z } from 'zod';
import { LsofPid, lsofList, lsofOne, lsofRecords } from '../lsof';

/** A process of `lsof -F pn`: its pid and the name of each socket it holds. */
const Sockets = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

function plainHost(host: string): string {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  return bare.toLowerCase().replace(/^::ffff:/, '');
}

/**
 * The pids of an `lsof -F pn` listing that hold the server end of the probe's connection: a socket named
 * exactly `<server address>:<port>-><probe address>:<probe port>`. A socket that only mentions the probe's
 * port (an outbound connection to some host's port, the daemon's own client end) is not one. Throws
 * LsofUnreadableError for output that is not `-F pn` records.
 */
export function parseAcceptors(
  output: string,
  probe: {
    readonly server: string;
    readonly port: number;
    readonly client: string;
    readonly clientPort: number;
  },
): number[] {
  const pids = new Set<number>();
  for (const record of lsofRecords(output, Sockets)) {
    for (const name of record.n) {
      // A name not shaped `a:p->b:q` (a listener, say) is a valid socket that is no connection.
      const match = /^(.+):(\d+)->(.+):(\d+)$/.exec(name);
      if (match === null) continue;
      if (
        Number(match[2]) === probe.port &&
        Number(match[4]) === probe.clientPort &&
        plainHost(match[1] ?? '') === plainHost(probe.server) &&
        plainHost(match[3] ?? '') === plainHost(probe.client)
      ) {
        pids.add(record.p);
      }
    }
  }
  return [...pids];
}
