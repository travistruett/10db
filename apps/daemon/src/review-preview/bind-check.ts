import { execFile } from 'node:child_process';
import type { ProcessRow, ProcessTable } from '../sandbox';

// Review loop spec §3.5 (Promotion) and the old spec's §5.4 (the bind check): the TCP listeners and UDP
// sockets of the guest server's processes, read with `lsof`. One on anything but loopback ends the run,
// and so does a reading that fails: the check fails closed. With Allow loopback the gate's Seatbelt
// profile allows binding and inbound on every address (only outbound is held to loopback), so this
// check, not the kernel, keeps a guest server's listener off the network. `sharing/lsof-holder.ts`
// reads one port's holder only, so this is a parser of its own.

export const BEYOND_LOOPBACK = 'The guest server listened beyond this Mac.';
export const NO_LISTENER =
  "The guest server doesn't listen on the port it was given: the address answering isn't its own.";
export const UNREADABLE_SOCKETS = "The guest server's listening sockets could not be read.";

/** The addresses a guest server may listen on. `localhost` appears only if `lsof` ever resolves names. */
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** How long one reading may take: `lsof` can block on a mount nothing answers. */
const LSOF_TIMEOUT_MS = 10_000;

/** `ps` reads start times to the second, so a process started in the server's first second counts as after it. */
const START_RESOLUTION_MS = 1_000;

export type BindVerdict = { readonly ok: true } | { readonly ok: false; readonly why: string };

class UnreadableSockets extends Error {
  override readonly name = 'UnreadableSockets';
}

/**
 * A socket's name: `<address>:<port>`, the address bare (IPv4, `*`, a name) or bracketed (IPv6), and
 * for a connected UDP socket `->` and its peer. An unbound UDP socket's port is `*`.
 */
const SOCKET_NAME = /^(\*|\[[0-9A-Za-z:.%]+\]|[A-Za-z0-9.-]+):(\d{1,5}|\*)(?:->\S+)?$/;

interface Socket {
  readonly pid: number;
  /** A TCP listener; otherwise a UDP socket. */
  readonly listener: boolean;
  readonly address: string;
  /** Null for an unbound UDP socket. */
  readonly port: number | null;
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
      const [, address, port] = SOCKET_NAME.exec(value) ?? [];
      if (pid === null || protocol === null || address === undefined || port === undefined)
        throw new UnreadableSockets('a socket name');
      sockets.push({
        pid,
        listener: protocol === 'TCP',
        address,
        port: port === '*' ? null : Number(port),
      });
    } else {
      throw new UnreadableSockets('a field it did not ask for');
    }
  }
  return sockets;
}

/** What a reading is judged against. */
export interface BindScope {
  /** The server's process tree. */
  readonly tree: ReadonlySet<number>;
  /** The loopback port the server was given. */
  readonly port: number;
  /** With Docker on the port is a container's, held by Docker, so the tree need not hold it. */
  readonly docker: boolean;
}

/**
 * Whether the sockets `lsof -F pPn` printed keep the guest on this Mac: no socket of the server's tree
 * beyond loopback, no TCP listener there of a process that may have left the tree, and the server's
 * port held by a listener of its tree, so the address that answered is its own (the sandbox's own
 * proxy listens in the tree too, on other ports). A stray's UDP sockets are not judged: apps the
 * builder opens use them for their own traffic, and a sandboxed one can't answer off the Mac.
 */
export function bindVerdict(output: string, scope: BindScope): BindVerdict {
  let sockets: Socket[];
  try {
    sockets = socketsIn(output);
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
  const judged = sockets.filter((socket) => scope.tree.has(socket.pid) || socket.listener);
  if (judged.some((socket) => !LOOPBACK.has(socket.address)))
    return { ok: false, why: BEYOND_LOOPBACK };
  if (
    !scope.docker &&
    !sockets.some(
      (socket) => scope.tree.has(socket.pid) && socket.listener && socket.port === scope.port,
    )
  )
    return { ok: false, why: NO_LISTENER };
  return { ok: true };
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
 * started no earlier than the server is one. A start time `ps` printed unreadably counts as after it.
 * This takes in an app the builder opens meanwhile too: what it costs is a link ended for a listener
 * that wasn't the guest's, never a guest's listener let by.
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

/** `lsof`'s listening TCP and its UDP sockets of these processes, as `-F pPn` prints them. Rejects when it can't run. */
export type ListeningSockets = (pids: readonly number[]) => Promise<string>;

export const systemListeningSockets: ListeningSockets = (pids) =>
  new Promise((resolve, reject) => {
    execFile(
      'lsof',
      ['-nP', '-iTCP', '-sTCP:LISTEN', '-iUDP', '-a', '-p', pids.join(','), '-F', 'pPn'],
      { timeout: LSOF_TIMEOUT_MS, env: { PATH: process.env['PATH'] ?? '' } },
      (error, stdout) => {
        // lsof exits 1 when a process it was named has no match, printing the others: a numeric
        // code means it ran. A kill (the timeout) or a spawn failure means it did not.
        if (error !== null && (error.killed || typeof error.code !== 'number')) {
          reject(new UnreadableSockets(error.killed ? 'lsof timed out' : 'lsof could not run'));
          return;
        }
        resolve(stdout);
      },
    );
  });

export interface BindCheckDeps {
  readonly table: ProcessTable;
  readonly sockets: ListeningSockets;
}

export interface BindCheckInput {
  /** The server's process-group leader: the gate's spawned process. */
  readonly leader: number;
  /** The loopback port the server was given. */
  readonly port: number;
  /** When the server was started, epoch ms. */
  readonly since: number;
  /** With Docker on only the server's own tree is read: a container's listener is Docker's. */
  readonly docker: boolean;
}

/** The bind check of one guest server. Fails closed. */
export async function bindCheck(deps: BindCheckDeps, input: BindCheckInput): Promise<BindVerdict> {
  try {
    const table = await deps.table();
    const tree = treeOf(table, input.leader);
    const strays = input.docker ? [] : straysOf(table, tree, input.since);
    return bindVerdict(await deps.sockets([...tree, ...strays]), {
      tree,
      port: input.port,
      docker: input.docker,
    });
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
}
