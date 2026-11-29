import { dirname } from 'node:path';
import { SYSTEM_READS } from '../sandbox';

/** A path the profile can't hold: Seatbelt would read a `"`, a `\` or a control character as syntax. */
export class TunnelProfileError extends Error {
  override readonly name = 'TunnelProfileError';
}

/** A path as a Seatbelt string, refused when it is not absolute or holds what would end or escape it. */
function quoted(field: string, path: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  if (!path.startsWith('/') || /["\\\u0000-\u001f\u007f]/.test(path))
    throw new TunnelProfileError(
      `cloudflared's ${field} path can't go in its sandbox profile: ${JSON.stringify(path)}`,
    );
  return `"${path}"`;
}

/**
 * The Seatbelt profile's text. `cloudflared` reads the system's files, its own folder, the door's
 * socket and its token file, and nothing else under the home folder; it writes only `/dev/null`,
 * runs nothing but itself and looks up no Mach service: it verifies the edge with the roots it
 * carries. Its network is the edge on port 7844, the door's one socket and its metrics listener on
 * loopback. Outbound 7844 is open to any host, so other hosts on the home network stay reachable on
 * 7844 (`docs/security.md` says so): Seatbelt names no host but `localhost` or `*`, and refuses a
 * deny written as an address or a range ("192.168.0.0/16:*", "10.0.0.0/8:7844": "host must be * or
 * localhost in network address"). Loopback and the Mac's own addresses are denied on every port, 7844
 * included: that deny comes after every allow, since the later rule wins. Seatbelt matches the path a
 * link resolves to, so the caller passes real paths.
 */
export function cloudflaredProfile(input: {
  doorSocket: string;
  executable: string;
  tokenFile?: string;
}): string {
  const executable = quoted('executable', input.executable);
  const folder = quoted('folder', dirname(input.executable));
  const socket = quoted('door socket', input.doorSocket);
  const reads = [
    ...SYSTEM_READS.map((path) => `(subpath ${quoted('system', path)})`),
    `(subpath ${folder})`,
    `(literal ${socket})`,
    ...(input.tokenFile === undefined ? [] : [`(literal ${quoted('token', input.tokenFile)})`]),
  ];
  return [
    '(version 1)',
    '(deny default)',
    `(allow process-exec (literal ${executable}))`,
    '(allow signal (target self))',
    `(allow file-read* (literal "/") ${reads.join(' ')})`,
    '(allow file-write-data (literal "/dev/null"))',
    '(allow sysctl-read)',
    '; the metrics listener, on loopback, inbound only',
    '(allow network-bind (local tcp "localhost:*"))',
    '(allow network-inbound (local tcp "localhost:*"))',
    '; the door: its one socket',
    `(allow network-outbound (remote unix-socket (literal ${socket})))`,
    "; Cloudflare's edge: any host on 7844, other hosts on the home network included",
    '(allow network-outbound (remote ip "*:7844"))',
    "; loopback and the Mac's own addresses, on every port: after the allows, so it wins",
    '(deny network-outbound (remote ip "localhost:*"))',
    '',
  ].join('\n');
}
