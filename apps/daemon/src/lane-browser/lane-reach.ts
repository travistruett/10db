/**
 * What a session's browser may reach: only loopback servers the session itself started, and in a Full
 * access chat any loopback server. Pure rules; the readings they judge come from `port-owner.ts`, and
 * `lane-proxy.ts` enforces the verdicts on every connection the browser makes.
 */

import { isEqualOrUnder } from '../sandbox';

/** A browser's request target, read before any reading: a loopback port, or why not. */
export type LaneTarget =
  | {
      readonly kind: 'port';
      readonly port: number;
      /** The host as written, lowercase: `localhost`, `127.0.0.1` or `[::1]`. */
      readonly host: string;
      /** An https address; a tunnel's target says false, since it names no scheme. */
      readonly secure: boolean;
    }
  | { readonly kind: 'refused'; readonly why: string };

/**
 * The one origin a browser holding a copy's sign-in may reach: the leased app's host as written, its port
 * and its scheme. No other server, and no other spelling of this one, may see the session.
 */
export interface SignedInPin {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
}

/** Why a browser signed in to a copy's app reaches nothing else. */
export const SIGNED_IN_PIN_REFUSAL =
  "this browser is signed in to the copy's app and reaches only it";

/** Why a signed-in browser reaches nothing once the app it signed in to is no longer the runtime's. */
export const SIGNED_IN_APP_LOST =
  "the copy's app is no longer the one 10db holds, so this signed-in browser reaches nothing";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
const NAMED_SCHEMES = ['file', 'view-source', 'chrome', 'filesystem', 'javascript', 'data', 'blob'];
const AUTHORITY = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i;

function refused(why: string): LaneTarget {
  return { kind: 'refused', why };
}

/**
 * The host exactly as written. A `URL` rewrites `2130706433` and `0x7f.1` to `127.0.0.1`, so the
 * spelling is read from the text, where only the three loopback names pass.
 */
function writtenHost(raw: string): string | null {
  const authority = AUTHORITY.exec(raw)?.[1];
  if (authority === undefined) return null;
  const at = authority.lastIndexOf('@');
  const hostPort = at === -1 ? authority : authority.slice(at + 1);
  if (hostPort.startsWith('[')) {
    const close = hostPort.indexOf(']');
    return close === -1 ? null : hostPort.slice(0, close + 1).toLowerCase();
  }
  const colon = hostPort.lastIndexOf(':');
  return (colon === -1 ? hostPort : hostPort.slice(0, colon)).toLowerCase();
}

/** A URL a tool loads or a navigation goes to: http or https, host exactly localhost, 127.0.0.1 or [::1]. */
export function laneUrlTarget(raw: string): LaneTarget {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return refused('that is not an address the browser can open');
  }
  const scheme = url.protocol.slice(0, -1);
  if (NAMED_SCHEMES.includes(scheme)) return refused(`${scheme}: addresses are not reachable`);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return refused(`${scheme}: addresses are not reachable; use http or https`);
  }
  if (url.username !== '' || url.password !== '') {
    return refused('an address with a user name or password is not reachable');
  }
  const host = writtenHost(raw);
  if (host === null || !LOOPBACK_HOSTS.has(host) || host !== url.hostname) {
    return refused(
      `${host ?? url.hostname} is not reachable; only localhost, 127.0.0.1 and [::1] are`,
    );
  }
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (port < 1) return refused('port 0 is not reachable');
  return { kind: 'port', port, host, secure: url.protocol === 'https:' };
}

/** The pin for a leased app address; null when it is not an address the browser accepts. */
export function signedInPin(appUrl: string): SignedInPin | null {
  const target = laneUrlTarget(appUrl);
  return target.kind === 'port'
    ? { host: target.host, port: target.port, secure: target.secure }
    : null;
}

/** `laneUrlTarget`, and under a pin only the pinned origin: its scheme, written host and port. */
export function pinnedUrlTarget(raw: string, pin: SignedInPin | null): LaneTarget {
  const target = laneUrlTarget(raw);
  if (pin === null || target.kind === 'refused') return target;
  return target.host === pin.host && target.port === pin.port && target.secure === pin.secure
    ? target
    : refused(SIGNED_IN_PIN_REFUSAL);
}

const AUTHORITY_FORM = /^(\[[0-9a-f:.]+\]|[^\s:/@[\]]+):(\d{1,5})$/i;

/** What the proxy is asked: absolute-form `http://` only, or `CONNECT host:port`; userinfo and origin-form refused. */
export function laneProxyTarget(request: {
  readonly method: string;
  readonly target: string;
}): LaneTarget {
  if (request.method.toUpperCase() === 'CONNECT') {
    const match = AUTHORITY_FORM.exec(request.target);
    if (match === null) return refused('a tunnel must name host:port');
    // The port as written, so 80 and 443 are not defaults here.
    return laneUrlTarget(`http://${match[1] ?? ''}:${match[2] ?? ''}/`);
  }
  if (/^http:\/\//i.test(request.target)) return laneUrlTarget(request.target);
  if (/^https:\/\//i.test(request.target)) {
    return refused('https goes through a tunnel, not a plain request');
  }
  return refused('the proxy takes an absolute http:// address or a tunnel only');
}

export interface PortReadings {
  /** `lsof`'s listeners on the port: each one's address and its process chain, itself first, up to launchd. */
  readonly listeners:
    | readonly {
        readonly address: string;
        readonly chain: readonly { readonly pid: number; readonly startedAt: string }[];
      }[]
    | 'unread';
  /**
   * Who answered a byteless connection to the address `portVerdict` asked to probe: every process but
   * the daemon that holds the connection's other end, each with its chain. `'pending'` before the probe,
   * `'unaccepted'` when nothing accepted it in time (a server `lsof` cannot see, another user's, answers
   * this way too), `'unread'` when the probe failed.
   */
  readonly acceptors:
    | readonly { readonly chain: readonly { readonly pid: number; readonly startedAt: string }[] }[]
    | 'pending'
    | 'unaccepted'
    | 'unread';
  /**
   * Each publication of the port by a running container: its compose working dir (null without the label)
   * and the host address Docker bound (`127.0.0.1`, `0.0.0.0`, `::`, or another); null when Docker is off for
   * the project, 'unanswered' when `docker ps` failed or passed 5 s.
   */
  readonly compose:
    | readonly { readonly workingDir: string | null; readonly hostIp: string }[]
    | null
    | 'unanswered';
}

export interface PortSession {
  /** `${pid}:${startedAt}` of every process the session's ledger holds. */
  readonly members: ReadonlySet<string>;
  /**
   * Every lane browser's pids (`BrowserLedger.pids`): never an owner. Pictures' browser and every proxy run
   * as the daemon or its children, whose chains reach no session's member.
   */
  readonly browserPids: ReadonlySet<number>;
  /** Real paths. */
  readonly copy: string;
  readonly tempDir: string;
  readonly registeredCheckouts: readonly string[];
  /** The project lets lane commands bind localhost (`sandboxLoopback`). */
  readonly loopback: boolean;
  /** A Full access chat: the builder allows every loopback server, whoever started it. */
  readonly anyLoopback?: boolean;
  /** A chat's browser, so a refusal says "chat" where a lane's says "lane". */
  readonly chat?: boolean;
  /** The builder's app port a QA step in their folder may reach, whoever listens; null otherwise. */
  readonly builderAppPort: number | null;
  /** `${pid}:${startedAt}` of every process in any lane session's ledger, this one's and the others'. */
  readonly laneMembers: ReadonlySet<string>;
  /** A QA step in a copy: the app 10db's runtime holds for it, fixed at session start; null otherwise. */
  readonly runtimeApp: { readonly port: number; readonly ledgerPath: string | null } | null;
  /** `${pid}:${startedAt}` of every process the runtime app's ledger names now; empty off its port. */
  readonly runtimeMembers: ReadonlySet<string>;
  /** Fresh proof of the exact Compose publisher captured by this runtime launch. */
  readonly runtimePublisher: boolean;
  /**
   * The browser holds, or is about to be given, a sign-in to the runtime app: only the runtime app rule
   * owns a port. A server the lane, the builder or a compose stack runs on that port is not the app the
   * sign-in is for.
   */
  readonly signedIn: boolean;
}

export type PortVerdict =
  | { readonly kind: 'owned'; readonly connectTo: '127.0.0.1' | '::1' }
  | { readonly kind: 'refused'; readonly why: string };

/** A verdict, or, while `acceptors` is `'pending'`, the address whose acceptor must be identified first. */
export type PortJudgement =
  | PortVerdict
  | { readonly kind: 'probe'; readonly connectTo: '127.0.0.1' | '::1' };

/** How long an owned verdict and a refusal are kept, and how many fresh checks a session gets a minute. */
export const PORT_CACHE_MS = 5_000;
export const PORT_REFUSAL_CACHE_MS = 1_000;
export const PORT_CHECKS_PER_MINUTE = 20;

/** The ports no lane may reach, answered before anything is read. */
export function fixedPortRefusal(
  port: number,
  daemonPort: number | null,
  proxyPorts: ReadonlySet<number>,
): string | null {
  if (port === daemonPort) return `${String(port)} is 10db's own port`;
  if (proxyPorts.has(port)) return `${String(port)} is a lane browser's proxy`;
  return null;
}

/** A listener's or acceptor's process and its ancestors, nearest first. */
type Chain = readonly { readonly pid: number; readonly startedAt: string }[];

function bare(address: string): string {
  return address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
}

/**
 * The ownership rule. The daemon's and every lane proxy's port are refused before any reading. A port the
 * rules would own is answered `probe` until `acceptors` says who answers a connection to it: the listeners
 * `lsof` shows are the lane's, and the process that accepts must be one of them (a root-owned
 * `127.0.0.1:P` beside the lane's wildcard socket accepts first, and `lsof` cannot see it).
 */
export function portVerdict(input: {
  readonly port: number;
  readonly daemonPort: number | null;
  readonly proxyPorts: ReadonlySet<number>;
  readonly session: PortSession;
  readonly readings: PortReadings;
}): PortJudgement {
  const { port, session, readings } = input;
  const fixed = fixedPortRefusal(port, input.daemonPort, input.proxyPorts);
  if (fixed !== null) return { kind: 'refused', why: fixed };
  const { listeners, compose, acceptors } = readings;
  if (listeners === 'unread') {
    return { kind: 'refused', why: `the listeners on ${String(port)} could not be read` };
  }
  // A contained chat with the switch off: its server cannot bind, so the switch is why, listening or not.
  const chatLoopbackOff =
    session.chat === true && !session.loopback && session.anyLoopback !== true;
  if (listeners.length === 0) {
    return chatLoopbackOff
      ? loopbackOffRefusal(port)
      : { kind: 'refused', why: `nothing listens on ${String(port)}` };
  }

  if (session.anyLoopback === true) {
    const connectTo = addressCovered(listeners.map((l) => bare(l.address)));
    return connectTo === null
      ? { kind: 'refused', why: `${String(port)} is not bound to loopback` }
      : { kind: 'owned', connectTo };
  }
  const whose = session.chat === true ? 'chat' : 'lane';

  const ownedByLedger = (chain: Chain): boolean =>
    chain.some((p) => session.members.has(`${String(p.pid)}:${p.startedAt}`)) &&
    !chain.some((p) => session.browserPids.has(p.pid));
  // A lane's own server may accept through a child of its listener (a node cluster, pm2): the ledger's
  // chain says it is the lane's. A compose stack's, or the builder's, acceptor must itself be an lsof listener.
  const listenerPids = new Set(
    listeners.flatMap((l) => (l.chain[0]?.pid === undefined ? [] : [l.chain[0].pid])),
  );
  const isListener = (chain: Chain): boolean => listenerPids.has(chain[0]?.pid ?? -1);
  const ownedByRuntime = (chain: Chain): boolean =>
    chain.some((p) => session.runtimeMembers.has(`${String(p.pid)}:${p.startedAt}`)) &&
    !chain.some((p) => session.browserPids.has(p.pid));
  const accepted = (
    connectTo: '127.0.0.1' | '::1',
    owns: (chain: Chain) => boolean,
  ): PortJudgement => {
    if (acceptors === 'pending') return { kind: 'probe', connectTo };
    if (acceptors === 'unread') {
      return { kind: 'refused', why: `the process answering on ${String(port)} could not be read` };
    }
    if (acceptors === 'unaccepted') {
      return { kind: 'refused', why: `${String(port)} did not accept in time` };
    }
    const answers = acceptors.every((a) => owns(a.chain));
    if (acceptors.length === 0 || !answers) {
      return { kind: 'refused', why: `another process answers on port ${String(port)}` };
    }
    return { kind: 'owned', connectTo };
  };

  // The app the runtime holds for this QA step's copy: every listener belongs to a process its ledger names,
  // whatever the project's localhost switch says, since the lane starts nothing.
  const runtimeOwned = (): PortJudgement | null => {
    if (session.runtimeApp === null || port !== session.runtimeApp.port) return null;
    if (session.runtimePublisher) {
      // A publication does not authorize a lane or browser that acquired its port.
      const independent = (chain: Chain): boolean =>
        !chain.some((p) => {
          const key = `${String(p.pid)}:${p.startedAt}`;
          return (
            session.members.has(key) ||
            session.laneMembers.has(key) ||
            session.browserPids.has(p.pid)
          );
        });
      const listener = listeners[0];
      const process = listener?.chain[0];
      if (
        listeners.length !== 1 ||
        listener === undefined ||
        process === undefined ||
        bare(listener.address) !== '127.0.0.1' ||
        !independent(listener.chain)
      ) {
        return {
          kind: 'refused',
          why: `${String(port)} is not one independent IPv4 loopback listener`,
        };
      }
      return accepted(
        '127.0.0.1',
        (chain) =>
          chain[0]?.pid === process.pid &&
          chain[0].startedAt === process.startedAt &&
          independent(chain),
      );
    }
    if (!listeners.every((l) => ownedByRuntime(l.chain))) return null;
    const connectTo = addressCovered(listeners.map((l) => bare(l.address)));
    if (connectTo === null) {
      return { kind: 'refused', why: `${String(port)} is not bound to loopback` };
    }
    return accepted(connectTo, ownedByRuntime);
  };
  if (session.signedIn) {
    return (
      runtimeOwned() ?? {
        kind: 'refused',
        why: `${String(port)} is not served by the app 10db holds for this copy`,
      }
    );
  }

  const ledgerOwners = session.loopback ? listeners.filter((l) => ownedByLedger(l.chain)) : [];
  if (session.loopback && ledgerOwners.length === listeners.length) {
    const connectTo = addressCovered(listeners.map((l) => bare(l.address)));
    if (connectTo === null) {
      return { kind: 'refused', why: `${String(port)} is not bound to loopback` };
    }
    return accepted(connectTo, ownedByLedger);
  }

  const byRuntime = runtimeOwned();
  if (byRuntime !== null) return byRuntime;

  // The builder's own app: whoever started it, but it must bind loopback and the process that accepts
  // must be one of the listeners `lsof` shows. One process holds every listener, and none is a lane's
  // (any session's): a lane that binds the port while the app is down, or beside it, is not the app.
  if (port === session.builderAppPort) {
    const inALane = listeners.some((l) =>
      l.chain.some((p) => session.laneMembers.has(`${String(p.pid)}:${p.startedAt}`)),
    );
    // One listener is the server and the rest its workers: its pid is in every listener's chain. A
    // chain shared only above the listeners (launchd) proves nothing.
    const oneServer = listeners.some((head) => {
      const pid = head.chain[0]?.pid;
      return pid !== undefined && listeners.every((l) => l.chain.some((p) => p.pid === pid));
    });
    if (inALane || !oneServer) return sharedRefusal(port, whose);
    const connectTo = addressCovered(listeners.map((l) => bare(l.address)));
    if (connectTo === null) {
      return { kind: 'refused', why: `${String(port)} is not bound to loopback` };
    }
    return accepted(connectTo, isListener);
  }

  const pubs: NonNullable<Exclude<PortReadings['compose'], 'unanswered'>> =
    compose === null || compose === 'unanswered' ? [] : compose;
  const ipv4Loopback = listeners.some((l) => bare(l.address) === '127.0.0.1');
  if (pubs.length > 0) {
    const ips = pubs.map((c) => bare(c.hostIp));
    const known = ips.every((ip) => ip === '127.0.0.1' || ip === '0.0.0.0' || ip === '::');
    const wildcard = ips.some((ip) => ip === '0.0.0.0' || ip === '::');
    const v6Alone = ips.includes('::') && !ips.includes('0.0.0.0') && !ips.includes('127.0.0.1');
    if (pubs.every((c) => isInsideCopy(c.workingDir, session)) && known) {
      if (wildcard && ipv4Loopback) return sharedRefusal(port, whose);
      if (v6Alone) {
        return {
          kind: 'refused',
          why: `${String(port)} is published on :: only; 127.0.0.1:${String(port)} may be another server's`,
        };
      }
      return accepted('127.0.0.1', isListener);
    }
  }

  if (compose === 'unanswered') return { kind: 'refused', why: 'Docker did not answer in 5 s' };
  if (pubs.some((c) => c.workingDir === null)) {
    return {
      kind: 'refused',
      why: `${String(port)} is published by a container not started with Compose; start it with \`docker compose\` from your copy`,
    };
  }
  if (pubs.some((c) => !isInsideCopy(c.workingDir, session))) {
    return {
      kind: 'refused',
      why: `${String(port)}'s stack was started outside this ${whose}'s copy`,
    };
  }
  if (ledgerOwners.length > 0) return sharedRefusal(port, whose);
  {
    const other = pubs.find((c) => {
      const ip = bare(c.hostIp);
      return ip !== '127.0.0.1' && ip !== '0.0.0.0' && ip !== '::';
    });
    if (other !== undefined) {
      return {
        kind: 'refused',
        why: `${String(port)} is published on ${other.hostIp}, not loopback`,
      };
    }
  }
  if (chatLoopbackOff) return loopbackOffRefusal(port);
  return { kind: 'refused', why: `${String(port)} is not a server this ${whose} started` };
}

/**
 * The loopback address a connection to a lane's listener goes to, IPv4 first; null when none of the
 * addresses `lsof` printed (`*` for all of them) is loopback.
 */
function addressCovered(addresses: readonly string[]): '127.0.0.1' | '::1' | null {
  if (addresses.some((a) => ['127.0.0.1', '*', '0.0.0.0'].includes(a))) return '127.0.0.1';
  if (addresses.some((a) => ['::1', '::'].includes(a))) return '::1';
  return null;
}

function isInsideCopy(dir: string | null, session: PortSession): boolean {
  return (
    dir !== null &&
    (isEqualOrUnder(dir, session.copy) || isEqualOrUnder(dir, session.tempDir)) &&
    !session.registeredCheckouts.some((checkout) => isEqualOrUnder(dir, checkout))
  );
}

function loopbackOffRefusal(port: number): PortVerdict {
  return {
    kind: 'refused',
    why: `${String(port)} is out of reach while this project's Allow localhost is off (Settings › Sandbox)`,
  };
}

function sharedRefusal(port: number, whose: 'chat' | 'lane'): PortVerdict {
  return {
    kind: 'refused',
    why: `${String(port)} is shared with a server that isn't this ${whose}'s`,
  };
}
