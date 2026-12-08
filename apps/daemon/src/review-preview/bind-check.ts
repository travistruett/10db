import { execFile } from 'node:child_process';
import { z } from 'zod';
import type { ProcessRow, ProcessTable } from '../sandbox';

// Review loop spec §3.5 (Promotion) and the bind check of `2026-11-27-10db-review-links-design.md` §5.4:
// the TCP listeners and UDP sockets of the guest server's processes, read with `lsof`. One on anything but
// loopback ends the run, and so does a reading that fails: the check fails closed. With Allow loopback the
// gate's Seatbelt profile allows binding and inbound on every address (only outbound is held to
// loopback), so the kernel doesn't keep a guest's listener off the network: this check does, for a
// server that isn't working to evade it. `sharing/lsof-holder.ts` reads one port's holder only, so this
// is a parser of its own.

export const BEYOND_LOOPBACK = 'The guest server listened beyond this Mac:';
export const NO_LISTENER =
  "The guest server doesn't listen on the port it was given: the address answering isn't its own.";
export const NO_HOLDER =
  "Nothing listens on the guest's port, so the address answering can't be read.";
export const UNREADABLE_SOCKETS = "The guest server's listening sockets could not be read.";

/** Said of a listener 10db didn't start in the server's own group, which stopping the server leaves. */
const STILL_LISTENING =
  "It may still be listening: 10db ends only the guest server's own processes.";

/** The addresses a guest server may listen on. `localhost` appears only if `lsof` ever resolves names. */
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** How long one reading may take: `lsof` can block on a mount nothing answers. */
const LSOF_TIMEOUT_MS = 10_000;

/** `ps` reads start times to the second, so a process started in the generation's first second counts as after it. */
const START_RESOLUTION_MS = 1_000;

/** A failure names the process that listened, when one did, so its program can be read for the reason. */
export type BindVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly why: string; readonly pid?: number };

class UnreadableSockets extends Error {
  override readonly name = 'UnreadableSockets';
}

class UnreadableBootTime extends Error {
  override readonly name = 'UnreadableBootTime';
}

/**
 * A socket's name: `<address>:<port>`, the address bare (IPv4, `*`, a name) or bracketed (IPv6), and
 * for a connected UDP socket `->` and its peer. An unbound UDP socket's port is `*`.
 */
const SOCKET_NAME = /^(\*|\[[0-9A-Za-z:.%]+\]|[A-Za-z0-9.-]+):(\d{1,5}|\*)(->\S+)?$/;

interface Socket {
  readonly pid: number;
  /** A TCP listener; otherwise a UDP socket. */
  readonly listener: boolean;
  readonly address: string;
  /** Null for an unbound UDP socket. */
  readonly port: number | null;
  /** A UDP socket with a peer, which takes datagrams from that peer alone. */
  readonly connected: boolean;
}

/**
 * The sockets in `lsof -F pPn` output: a `p<pid>` line opens a process, each `f<fd>` a socket of it,
 * `P<protocol>` says TCP or UDP, and `n<name>` names it. Anything else is unreadable.
 */
function socketsIn(output: string): Socket[] {
  const sockets: Socket[] = [];
  let pid: number | null = null;
  let protocol: string | null = null;
  for (const line of output.split('\n')) {
    if (line === '') continue;
    const field = line.slice(0, 1);
    const value = line.slice(1);
    if (field === 'p') {
      if (!/^[1-9]\d*$/.test(value)) throw new UnreadableSockets('a process id');
      pid = Number(value);
      protocol = null;
    } else if (field === 'f') {
      if (pid === null) throw new UnreadableSockets('a socket before its process');
      protocol = null;
    } else if (field === 'P') {
      if (value !== 'TCP' && value !== 'UDP') throw new UnreadableSockets('a protocol');
      protocol = value;
    } else if (field === 'n') {
      const [, address, port, peer] = SOCKET_NAME.exec(value) ?? [];
      if (pid === null || protocol === null || address === undefined || port === undefined)
        throw new UnreadableSockets('a socket name');
      sockets.push({
        pid,
        listener: protocol === 'TCP',
        address,
        port: port === '*' ? null : Number(port),
        connected: peer !== undefined,
      });
    } else {
      throw new UnreadableSockets('a field it did not ask for');
    }
  }
  return sockets;
}

/** Whether a socket takes connections or datagrams from anyone: a TCP listener, or a bound, unconnected UDP socket. */
const receives = (socket: Socket): boolean =>
  socket.listener || (socket.port !== null && !socket.connected);

/** The reason a socket breaks the link: the program and pid that listened, and where. */
function beyond(socket: Socket, programs: ReadonlyMap<number, string>, left: boolean): string {
  const program = programs.get(socket.pid) ?? 'a process';
  const where = `${socket.address}:${socket.port === null ? '*' : String(socket.port)}`;
  return `${BEYOND_LOOPBACK} ${program} (pid ${String(socket.pid)}) listened on ${where}.${left ? ` ${STILL_LISTENING}` : ''}`;
}

/** What a reading is judged against. */
export interface BindScope {
  /** The server's process tree. */
  readonly tree: ReadonlySet<number>;
  /** The loopback port the server was given. */
  readonly port: number;
  /** With Docker on the port is a container's, held by Docker, so the tree need not hold it. */
  readonly docker: boolean;
  /** Each process's program, to name in a reason. */
  readonly programs?: ReadonlyMap<number, string>;
}

/**
 * Whether the sockets `lsof -F pPn` printed keep the guest on this Mac: no socket of the server's tree
 * that receives from anyone beyond loopback, no TCP listener there of a process that may have left the
 * tree, and the server's port held by a listener of its tree, so the address that answered is its own
 * (the sandbox's own proxy listens in the tree too, on other ports). A stray's UDP sockets are not
 * judged: apps the builder opens use them for their own traffic, and a sandboxed one can't answer off
 * the Mac. Nor is a UDP socket with no port or with a peer: neither takes a datagram from the network.
 */
export function bindVerdict(output: string, scope: BindScope): BindVerdict {
  let sockets: Socket[];
  try {
    sockets = socketsIn(output);
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
  const programs = scope.programs ?? new Map<number, string>();
  for (const socket of sockets) {
    const inTree = scope.tree.has(socket.pid);
    const judged = inTree ? receives(socket) : socket.listener;
    if (judged && !LOOPBACK.has(socket.address))
      return { ok: false, why: beyond(socket, programs, !inTree), pid: socket.pid };
  }
  if (
    !scope.docker &&
    !sockets.some(
      (socket) => scope.tree.has(socket.pid) && socket.listener && socket.port === scope.port,
    )
  )
    return { ok: false, why: NO_LISTENER };
  return { ok: true };
}

/**
 * With Docker on, whoever holds the guest's port on the Mac, from `lsof -nP -iTCP:<port> -sTCP:LISTEN
 * -F pPn`: a container's port is held by Docker's own process (Docker Desktop, Colima or OrbStack), so
 * every holder must listen on loopback alone. None at all fails closed.
 */
export function holdersVerdict(
  output: string,
  programs: ReadonlyMap<number, string> = new Map(),
): BindVerdict {
  let sockets: Socket[];
  try {
    sockets = socketsIn(output);
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
  const listeners = sockets.filter((socket) => socket.listener);
  if (listeners.length === 0) return { ok: false, why: NO_HOLDER };
  const wide = listeners.find((socket) => !LOOPBACK.has(socket.address));
  return wide === undefined
    ? { ok: true }
    : { ok: false, why: beyond(wide, programs, true), pid: wide.pid };
}

/** The processes the server's group leader started: its descendants and every process left in its group. */
function treeOf(table: readonly ProcessRow[], leader: number): Set<number> {
  const tree = new Set<number>([leader]);
  for (const row of table) if (row.pgid === leader) tree.add(row.pid);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of table) {
      if (!tree.has(row.pid) && tree.has(row.ppid)) {
        tree.add(row.pid);
        grew = true;
      }
    }
  }
  return tree;
}

/**
 * Processes that may have left the tree: a process that starts a session of its own and forks again is
 * handed to launchd, so its line no longer leads to the leader. Every process whose line up to launchd
 * started no earlier than `since` (`strayLine`) is one, whatever its program: a process names itself in
 * `ps`, and Apple's folders hold interpreters. A start time `ps` printed unreadably counts as after it.
 * This takes in an app the builder opens meanwhile too: what it costs is a link ended for a listener
 * that wasn't the guest's, named in the reason, never a guest's listener let by.
 */
function straysOf(
  table: readonly ProcessRow[],
  tree: ReadonlySet<number>,
  since: number,
): number[] {
  const byPid = new Map(table.map((row) => [row.pid, row]));
  const after = (row: ProcessRow): boolean => {
    const at = Date.parse(row.startedAt);
    return Number.isNaN(at) || at >= since - START_RESOLUTION_MS;
  };
  const known = new Map<number, boolean>();
  const bornSince = (pid: number, seen: Set<number>): boolean => {
    const cached = known.get(pid);
    if (cached !== undefined) return cached;
    const row = byPid.get(pid);
    // launchd, the kernel, and a parent gone from the table end the line.
    if (row === undefined || pid <= 1 || seen.has(pid)) return false;
    seen.add(pid);
    const result = after(row) && (row.ppid <= 1 || bornSince(row.ppid, seen));
    known.set(pid, result);
    return result;
  };
  return table
    .filter((row) => !tree.has(row.pid) && bornSince(row.pid, new Set()))
    .map((row) => row.pid);
}

/**
 * The line a generation's strays are judged from, epoch ms: when its row was made. Nothing a guest ran
 * survives a reboot, so for a row made before this boot the line is instead this boot's first launch of
 * its server (`kept`, when a daemon of this boot set one) or this launch: what launchd starts at login
 * (`rapportd`, AirPlay Receiver) predates it, and a guest's escapee can't.
 */
export function strayLine(input: {
  readonly madeAt: number;
  readonly bootedAt: number;
  readonly kept: number | null;
  readonly launchedAt: number;
}): number {
  if (input.madeAt >= input.bootedAt) return input.madeAt;
  return input.kept !== null && input.kept >= input.bootedAt ? input.kept : input.launchedAt;
}

/** When this Mac booted, epoch ms. Rejects when it can't be read. */
export type BootedAt = () => Promise<number>;

/** `sysctl -n kern.boottime`: `{ sec = 1795206441, usec = 901458 } Fri Nov 20 12:27:21 2026`. */
const BOOT_TIME = /^\{ sec = (\d+), usec = (\d+) \}/;
const BootTime = z.object({
  sec: z.coerce.number().int().positive(),
  usec: z.coerce.number().int().min(0).max(999_999),
});

export const systemBootedAt: BootedAt = () =>
  new Promise((resolve, reject) => {
    execFile(
      '/usr/sbin/sysctl',
      ['-n', 'kern.boottime'],
      { timeout: LSOF_TIMEOUT_MS, env: {} },
      (error, stdout) => {
        const [, sec, usec] = BOOT_TIME.exec(stdout) ?? [];
        const parsed = BootTime.safeParse({ sec, usec });
        if (error !== null || !parsed.success) {
          reject(new UnreadableBootTime('sysctl kern.boottime'));
          return;
        }
        resolve(parsed.data.sec * 1_000 + Math.floor(parsed.data.usec / 1_000));
      },
    );
  });

/** `lsof`'s listening TCP and its UDP sockets of these processes, as `-F pPn` prints them. Rejects when it can't run. */
export type ListeningSockets = (pids: readonly number[]) => Promise<string>;

/** `lsof`'s listeners on one TCP port, across the Mac, as `-F pPn` prints them. Rejects when it can't run. */
export type PortHolders = (port: number) => Promise<string>;

/** The program a process runs, from its open text file (`lsof`'s `txt`), not the name it gives itself; null when unread. */
export type ProgramOf = (pid: number) => Promise<string | null>;

function lsof(args: readonly string[], fields = 'pPn'): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'lsof',
      [...args, '-F', fields],
      { timeout: LSOF_TIMEOUT_MS, env: { PATH: process.env['PATH'] ?? '' } },
      (error, stdout) => {
        // lsof exits 1 when a process it was named has no match, printing the others, and when
        // nothing matches at all: a numeric code means it ran. A kill (the timeout) or a spawn
        // failure means it did not.
        if (error !== null && (error.killed || typeof error.code !== 'number')) {
          reject(new UnreadableSockets(error.killed ? 'lsof timed out' : 'lsof could not run'));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export const systemListeningSockets: ListeningSockets = (pids) =>
  lsof(['-nP', '-iTCP', '-sTCP:LISTEN', '-iUDP', '-a', '-p', pids.join(',')]);

export const systemPortHolders: PortHolders = (port) =>
  lsof(['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN']);

export const systemProgramOf: ProgramOf = async (pid) => {
  const output = await lsof(['-nP', '-a', '-p', String(pid), '-d', 'txt'], 'n');
  const first = output.split('\n').find((line) => line.startsWith('n'));
  return first === undefined ? null : first.slice(1);
};

export interface BindCheckDeps {
  readonly table: ProcessTable;
  readonly sockets: ListeningSockets;
  /** Read with Docker on; the Mac's by default. */
  readonly portHolders?: PortHolders;
  /** Read for the process a failure names; the Mac's by default. */
  readonly programOf?: ProgramOf;
  /** Read when a generation's server starts again at the daemon's start; the Mac's by default. */
  readonly bootedAt?: BootedAt;
}

export interface BindCheckInput {
  /** The server's process-group leader: the gate's spawned process. */
  readonly leader: number;
  /** The loopback port the server was given. */
  readonly port: number;
  /**
   * The generation's line for strays (`strayLine`), epoch ms, kept across its restarts: a process born
   * since may be one that left the tree, during the build as much as the server's run.
   */
  readonly since: number;
  /** With Docker on the port's holders across the Mac are read too, and the tree need not hold it. */
  readonly docker: boolean;
}

/** The program of the process a failure names, for its reason; none when it can't be read. */
async function programsOf(
  deps: BindCheckDeps,
  verdict: BindVerdict,
): Promise<ReadonlyMap<number, string>> {
  if (verdict.ok || verdict.pid === undefined) return new Map();
  const program = await (deps.programOf ?? systemProgramOf)(verdict.pid).catch(() => null);
  return program === null ? new Map() : new Map([[verdict.pid, program]]);
}

/** The bind check of one guest server. Fails closed. */
export async function bindCheck(deps: BindCheckDeps, input: BindCheckInput): Promise<BindVerdict> {
  try {
    const table = await deps.table();
    const tree = treeOf(table, input.leader);
    const strays = straysOf(table, tree, input.since);
    const scope = { tree, port: input.port, docker: input.docker };
    const sockets = await deps.sockets([...tree, ...strays]);
    const verdict = bindVerdict(sockets, scope);
    if (!verdict.ok)
      return bindVerdict(sockets, { ...scope, programs: await programsOf(deps, verdict) });
    if (!input.docker) return verdict;
    const holders = await (deps.portHolders ?? systemPortHolders)(input.port);
    const held = holdersVerdict(holders);
    return held.ok ? held : holdersVerdict(holders, await programsOf(deps, held));
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
}
