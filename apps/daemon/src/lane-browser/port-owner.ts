import { execFile } from 'node:child_process';
import { createConnection, type Socket } from 'node:net';
import { realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { pause, type Clock } from '../clock';
import { findDocker } from '../environment';
import {
  LsofListenAddress,
  LsofPid,
  lsofList,
  lsofOne,
  lsofRecords,
  PartialOutput,
  runLsof,
} from '../lsof';
import { dockerEnvNames, ledgerFileMemberKeys, type ProcessTable } from '../sandbox';
import {
  fixedPortRefusal,
  PORT_CACHE_MS,
  PORT_CHECKS_PER_MINUTE,
  PORT_REFUSAL_CACHE_MS,
  portVerdict,
  SIGNED_IN_APP_LOST,
  SIGNED_IN_PIN_REFUSAL,
  type PortJudgement,
  type PortReadings,
  type PortSession,
  type PortVerdict,
  type SignedInPin,
} from './lane-reach';
import { parseAcceptors } from './probe-holders';
import type { LaneBrowserSession } from './session';

const run = promisify(execFile);
const READ_DEADLINE_MS = 5_000;
const ACCEPT_WAIT_MS = 1_000;
const ACCEPT_POLL_MS = 50;
const CONNECT_DEADLINE_MS = 1_000;

export interface PortReaders {
  /** `lsof -nP -a -iTCP:<port> -sTCP:LISTEN`, each listener's pid and address; rejects on failure. */
  listeners(port: number): Promise<readonly { readonly pid: number; readonly address: string }[]>;
  /**
   * Connects to `address:port` without sending a byte, holds the connection, and names the processes
   * other than the daemon that hold its other end (`lsof -nP -iTCP:<the connection's local port>`): the
   * acceptor exists only once the server calls accept, so it waits up to about a second and answers
   * `'unaccepted'` after. Rejects when the connection fails.
   */
  acceptors(address: '127.0.0.1' | '::1', port: number): Promise<readonly number[] | 'unaccepted'>;
  /** The process table, for each listener's chain and start times. */
  readonly table: ProcessTable;
  /** `docker ps` for the port's publications: compose working dir and host address; null when no docker is found. */
  readonly compose:
    | ((
        port: number,
      ) => Promise<readonly { readonly workingDir: string | null; readonly hostIp: string }[]>)
    | null;
}

/** A process of `lsof -F pn -sTCP:LISTEN`: its pid and the `host:port` of each listening socket. */
const ListeningProcess = z.object({ p: lsofOne(LsofPid), n: lsofList(LsofListenAddress) });

/**
 * The mappings of a `docker ps` `.Ports` column that publish `port`: each one's host address. Docker folds
 * neighbouring ports into one range (`0.0.0.0:3000-3001->3000-3001/tcp`).
 */
function publishedOn(ports: string, port: number): string[] {
  const ips: string[] = [];
  for (const mapping of ports.split(',')) {
    const [, ip, first, last = first] = /^\s*(.*):(\d+)(?:-(\d+))?->/.exec(mapping) ?? [];
    if (ip === undefined || port < Number(first) || port > Number(last)) continue;
    ips.push(ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip);
  }
  return ips;
}

async function realOrNull(path: string): Promise<string | null> {
  if (path === '') return null;
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/** A connection to `address:port` that sends nothing; rejects when it cannot connect, null when it takes too long. */
function connect(address: string, port: number): Promise<Socket | null> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: address, port });
    socket.setTimeout(CONNECT_DEADLINE_MS, () => {
      socket.destroy();
      resolve(null);
    });
    socket.once('connect', () => {
      socket.setTimeout(0);
      socket.removeAllListeners('error');
      // A server that resets the held connection must not crash the daemon.
      socket.on('error', () => undefined);
      resolve(socket);
    });
    socket.once('error', (error) => {
      socket.destroy();
      reject(error);
    });
  });
}

/**
 * `lsof` for every process holding a TCP socket whose either end is `port`. Exit 1 with nothing printed is no holder
 * yet; output beside a failure is a partial view, which is unreadable.
 */
function lsofHolders(port: number): Promise<string> {
  return runLsof(['-nP', `-iTCP:${String(port)}`, '-F', 'pn'], {
    timeoutMs: READ_DEADLINE_MS,
    partial: PartialOutput.OnlyEmpty,
  });
}

/** `execFile` readers for lsof and docker: an argument list, a 5 s deadline and a fixed env, never a shell. */
export function systemPortReaders(
  home: string,
  env: Readonly<Record<string, string | undefined>>,
  table: ProcessTable,
  clock: Clock,
): PortReaders {
  const docker = findDocker(home);
  const dockerEnv: Record<string, string> = {};
  const defined = Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  for (const name of dockerEnvNames(defined)) {
    const value = defined[name];
    if (value !== undefined) dockerEnv[name] = value;
  }
  const readers: PortReaders = {
    async listeners(port) {
      // Exit 1 with nothing printed is no listener, an empty list; any other failure rejects.
      const stdout = await runLsof(
        ['-nP', '-a', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-F', 'pn'],
        { timeoutMs: READ_DEADLINE_MS, partial: PartialOutput.OnlyEmpty },
      );
      return lsofRecords(stdout, ListeningProcess).flatMap((process) =>
        process.n.map((listen) => ({ pid: process.p, address: listen.host })),
      );
    },
    async acceptors(address, port) {
      const probe = await connect(address, port);
      if (probe === null) return 'unaccepted';
      try {
        const local = probe.localPort;
        const localAddress = probe.localAddress;
        if (local === undefined || localAddress === undefined) {
          throw new Error('the probe has no local address');
        }
        const until = clock.now().getTime() + ACCEPT_WAIT_MS;
        for (;;) {
          const holders = parseAcceptors(await lsofHolders(local), {
            server: address,
            port,
            client: localAddress,
            clientPort: local,
          }).filter((pid) => pid !== process.pid);
          if (holders.length > 0) return holders;
          if (clock.now().getTime() >= until) return 'unaccepted';
          await pause(clock, ACCEPT_POLL_MS, undefined);
        }
      } finally {
        probe.destroy();
      }
    },
    table,
    compose:
      docker === null
        ? null
        : async (port) => {
            const { stdout } = await run(
              docker,
              [
                'ps',
                '--filter',
                `publish=${String(port)}`,
                '--format',
                '{{.Label "com.docker.compose.project.working_dir"}}\t{{.Ports}}',
              ],
              {
                env: {
                  HOME: home,
                  PATH: `${dirname(docker)}:/usr/bin:/bin`,
                  ...dockerEnv,
                },
                timeout: READ_DEADLINE_MS,
                killSignal: 'SIGKILL',
              },
            );
            const entries: { workingDir: string | null; hostIp: string }[] = [];
            for (const line of stdout.split('\n')) {
              const tab = line.indexOf('\t');
              if (tab === -1) continue;
              const workingDir = await realOrNull(line.slice(0, tab).trim());
              for (const hostIp of publishedOn(line.slice(tab + 1), port)) {
                entries.push({ workingDir, hostIp });
              }
            }
            return entries;
          },
  };
  return readers;
}

export interface PortOwner {
  /**
   * The verdict for a connection now: an owned one cached `PORT_CACHE_MS`, a refusal `PORT_REFUSAL_CACHE_MS`,
   * read again after. A port with no owned verdict in the last minute counts as a fresh check, at most
   * `PORT_CHECKS_PER_MINUTE` a minute (past it, refused).
   */
  /** `from` is the host a proxied request wrote and whether it asked for a tunnel; a pin judges both. */
  check(
    port: number,
    from?: { readonly host: string; readonly tunnel: boolean },
  ): Promise<PortVerdict>;
}

const MINUTE_MS = 60_000;

/**
 * How many times a pinned owner asks for a reading that failed, or for who accepts a connection nothing took in
 * time: a busy Mac's or a busy app's one late answer says nothing of who holds the port, and losing the pin ends
 * the browser's session. An unpinned refusal is only read again.
 */
const PINNED_LOOKS = 3;

/**
 * `pin`, when set, is the one origin the browser may reach: it holds a sign-in to the app there, which no
 * other server may see.
 * - Another port or host, and a plain request to an https app, are refused before any reading. A tunnel
 *   names no scheme, so it passes on host and port alone.
 * - The pinned port is owned only by the runtime app rule (`PortSession.signedIn`).
 * - A kept verdict holds only while the runtime's ledger names the same processes, so an app that stopped
 *   or was replaced is read again at the next connection.
 * - Once the pinned port is refused, every later check is refused too and `onLost` is called once: the
 *   browser's session must not outlive the app it was for.
 */
export function createPortOwner(
  deps: {
    readonly clock: Clock;
    readonly readers: PortReaders;
    readonly daemonPort: () => number | null;
    readonly proxyPorts: () => ReadonlySet<number>;
    readonly browserPids: () => ReadonlySet<number>;
    /** `${pid}:${startedAt}` of every process in any lane session's ledger, read at each judgement. */
    readonly laneMembers: () => ReadonlySet<string>;
  },
  session: LaneBrowserSession,
  pin: SignedInPin | null = null,
  onLost?: () => void,
): PortOwner {
  const cache = new Map<number, { verdict: PortVerdict; until: number; ledger: string | null }>();
  let lost = false;
  const publisher = pin === null ? undefined : session.runtimeApp?.holdsPublisher;
  const publisherPort = publisher === undefined ? null : (session.runtimeApp?.port ?? null);
  const publisherPinned = publisher !== undefined;
  /** The runtime ledger's members as one string, for a pinned owner to see them change; null unpinned. */
  const ledgerNow = (): string | null =>
    pin === null || session.runtimeApp?.ledgerPath == null
      ? null
      : [...ledgerFileMemberKeys(session.runtimeApp.ledgerPath)].sort().join(' ');
  const inFlight = new Map<number, Promise<PortVerdict>>();
  const looks = pin === null ? 1 : PINNED_LOOKS;
  const ownedAt = new Map<number, number>();
  let fresh: { port: number; at: number }[] = [];

  const read = async (port: number): Promise<PortVerdict> => {
    const portSession = (runtimePublisher: boolean): PortSession => ({
      members: new Set(session.members().map((m) => `${String(m.pid)}:${m.startedAt}`)),
      browserPids: deps.browserPids(),
      copy: session.copy,
      tempDir: session.tempDir,
      registeredCheckouts: session.registeredCheckouts,
      loopback: session.loopback,
      anyLoopback: session.anyLoopback === true,
      chat: session.owner.kind === 'chat',
      builderAppPort: session.builderApp?.port ?? null,
      laneMembers:
        runtimePublisher || port === session.builderApp?.port
          ? deps.laneMembers()
          : new Set<string>(),
      runtimeApp: session.runtimeApp,
      runtimeMembers:
        session.runtimeApp?.ledgerPath != null && port === session.runtimeApp.port
          ? ledgerFileMemberKeys(session.runtimeApp.ledgerPath)
          : new Set<string>(),
      runtimePublisher,
      signedIn: pin !== null,
    });
    const publisherNow = async (): Promise<boolean> => {
      if (!session.docker || publisher === undefined || port !== publisherPort) return false;
      try {
        return await publisher();
      } catch {
        return false;
      }
    };
    // A publisher-bound login never transfers to a process that later appears in the runtime ledger.
    const judge = (readings: PortReadings, runtimePublisher: boolean): PortJudgement =>
      publisherPinned && !runtimePublisher
        ? { kind: 'refused', why: SIGNED_IN_APP_LOST }
        : portVerdict({
            port,
            daemonPort: deps.daemonPort(),
            proxyPorts: deps.proxyPorts(),
            session: portSession(runtimePublisher),
            readings,
          });
    let rows: ReadonlyMap<number, { pid: number; ppid: number; startedAt: string }> | null = null;
    const chainOf = async (pid: number): Promise<{ pid: number; startedAt: string }[]> => {
      rows ??= new Map((await deps.readers.table()).map((row) => [row.pid, row]));
      const chain: { pid: number; startedAt: string }[] = [];
      const seen = new Set<number>();
      for (let at = rows.get(pid); at !== undefined && !seen.has(at.pid); at = rows.get(at.ppid)) {
        seen.add(at.pid);
        chain.push({ pid: at.pid, startedAt: at.startedAt });
        if (at.pid === 1) break;
      }
      return chain;
    };

    let listeners: PortReadings['listeners'] = 'unread';
    for (let look = 0; look < looks && listeners === 'unread'; look += 1) {
      try {
        const found = await deps.readers.listeners(port);
        listeners = await Promise.all(
          found.map(async ({ pid, address }) => ({ address, chain: await chainOf(pid) })),
        );
      } catch {
        listeners = 'unread';
      }
    }
    // Reads who accepts a connection to the address the judgement named, then judges again.
    const probed = async (
      judgement: PortJudgement,
      readings: PortReadings,
    ): Promise<PortVerdict> => {
      if (judgement.kind !== 'probe') return judgement;
      let acceptors: PortReadings['acceptors'] = 'unread';
      for (let look = 0; look < looks && typeof acceptors === 'string'; look += 1) {
        // The acceptor may have started after the last reading.
        rows = null;
        try {
          const pids = await deps.readers.acceptors(judgement.connectTo, port);
          acceptors =
            pids === 'unaccepted'
              ? pids
              : await Promise.all(pids.map(async (pid) => ({ chain: await chainOf(pid) })));
        } catch {
          acceptors = 'unread';
        }
      }
      // The acceptor wait may outlive the captured publication. No proof from before it crosses that wait.
      const final = judge({ ...readings, acceptors }, await publisherNow());
      // A probe answer is final: asking for it again would loop.
      return final.kind === 'probe'
        ? { kind: 'refused', why: 'the probe was not answered' }
        : final;
    };

    const base: PortReadings = { listeners, acceptors: 'pending', compose: null };
    // The listener read may outlive the captured publication. Read the publisher immediately before judging it.
    const first = judge(base, await publisherNow());
    const compose = deps.readers.compose;
    if (
      first.kind !== 'refused' ||
      publisherPinned ||
      !session.docker ||
      compose === null ||
      listeners === 'unread' ||
      listeners.length === 0
    ) {
      return probed(first, base);
    }
    let publications: PortReadings['compose'];
    try {
      publications = await compose(port);
    } catch {
      publications = 'unanswered';
    }
    const withCompose: PortReadings = { ...base, compose: publications };
    return probed(judge(withCompose, await publisherNow()), withCompose);
  };

  return {
    async check(port, from) {
      const fixed = fixedPortRefusal(port, deps.daemonPort(), deps.proxyPorts());
      if (fixed !== null) return { kind: 'refused', why: fixed };
      if (pin !== null) {
        const elsewhere =
          port !== pin.port ||
          (from !== undefined && (from.host !== pin.host || (pin.secure && !from.tunnel)));
        if (elsewhere) return { kind: 'refused', why: SIGNED_IN_PIN_REFUSAL };
        if (lost) return { kind: 'refused', why: SIGNED_IN_APP_LOST };
      }
      const now = deps.clock.now().getTime();
      // Read before the listeners are: a ledger that changes during the read fails the next comparison.
      const ledger = ledgerNow();
      const cached = cache.get(port);
      if (
        !publisherPinned &&
        cached !== undefined &&
        now < cached.until &&
        cached.ledger === ledger
      ) {
        return cached.verdict;
      }
      // Compose publisher proof belongs to one request. It is neither cached nor shared with an in-flight ask.
      const pending = publisherPinned ? undefined : inFlight.get(port);
      if (pending !== undefined) return pending;
      fresh = fresh.filter((entry) => now - entry.at < MINUTE_MS);
      // A port this lane owned in the last minute is its own server read again: it costs nothing.
      const lastOwned = ownedAt.get(port);
      const free = lastOwned !== undefined && now - lastOwned < MINUTE_MS;
      // The budget counts distinct ports: one a page keeps polling is one check, not a hundred.
      const counted = fresh.some((e) => e.port === port);
      if (!free && !counted && fresh.length >= PORT_CHECKS_PER_MINUTE) {
        return {
          kind: 'refused',
          why: `this ${session.owner.kind === 'chat' ? 'chat' : 'lane'} checked ${String(PORT_CHECKS_PER_MINUTE)} ports in a minute; wait before trying another`,
        };
      }
      const entry = { port, at: now };
      if (!free && !counted) fresh.push(entry);
      const reading = read(port).then((verdict) => {
        const done = deps.clock.now().getTime();
        // Another publisher read may have lost the pin while this one was in flight. Loss is permanent for this
        // browser, so no late positive answer can reopen it.
        const settled: PortVerdict =
          pin !== null && lost ? { kind: 'refused', why: SIGNED_IN_APP_LOST } : verdict;
        if (settled.kind === 'owned') {
          ownedAt.set(port, done);
          fresh = fresh.filter((e) => e.port !== port);
        }
        if (!publisherPinned)
          cache.set(port, {
            verdict: settled,
            until: done + (settled.kind === 'owned' ? PORT_CACHE_MS : PORT_REFUSAL_CACHE_MS),
            ledger,
          });
        if (pin !== null && settled.kind === 'refused' && !lost) {
          lost = true;
          onLost?.();
        }
        return settled;
      });
      if (!publisherPinned) inFlight.set(port, reading);
      try {
        return await reading;
      } finally {
        if (!publisherPinned) inFlight.delete(port);
      }
    },
  };
}
