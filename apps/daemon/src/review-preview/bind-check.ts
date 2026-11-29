import { execFile } from 'node:child_process';
import type { ProcessRow, ProcessTable } from '../sandbox';

// Review loop spec §3.5 (Promotion) and the old spec's §5.4 (the bind check): the listening sockets of
// the guest server's process tree, read with `lsof`. A listener on anything but loopback ends the run,
// and so does a reading that fails: the check fails closed. `sharing/lsof-holder.ts` reads one port's
// holder only, so this is a parser of its own.

export const BEYOND_LOOPBACK = 'The guest server listened beyond this Mac.';
export const NO_LISTENER =
  "Nothing the guest server started listens: the address answering isn't its own.";
export const UNREADABLE_SOCKETS = "The guest server's listening sockets could not be read.";

/** The addresses a guest server may listen on. `localhost` appears only if `lsof` ever resolves names. */
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** How long one reading may take: `lsof` can block on a mount nothing answers. */
const LSOF_TIMEOUT_MS = 10_000;

export type BindVerdict = { readonly ok: true } | { readonly ok: false; readonly why: string };

class UnreadableSockets extends Error {
  override readonly name = 'UnreadableSockets';
}

/** `<address>:<port>`, the address bare (IPv4, `*`, a name) or bracketed (IPv6). */
const LISTEN_NAME = /^(\*|\[[0-9A-Za-z:.%]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/;

/**
 * The addresses listened on, from `lsof -F pn` output: a `p<pid>` line opens a process, each `f<fd>`
 * a socket of it, and `n<address>:<port>` names the socket. Anything else is unreadable.
 */
function listenAddresses(output: string): string[] {
  const addresses: string[] = [];
  let inProcess = false;
  for (const line of output.split('\n')) {
    if (line === '') continue;
    const field = line.slice(0, 1);
    const value = line.slice(1);
    if (field === 'p') {
      if (!/^[1-9]\d*$/.test(value)) throw new UnreadableSockets('a process id');
      inProcess = true;
    } else if (field === 'f') {
      if (!inProcess) throw new UnreadableSockets('a socket before its process');
    } else if (field === 'n') {
      const match = LISTEN_NAME.exec(value);
      if (!inProcess || match?.[1] === undefined) throw new UnreadableSockets('a socket name');
      addresses.push(match[1]);
    } else {
      throw new UnreadableSockets('a field it did not ask for');
    }
  }
  return addresses;
}

/**
 * Whether the listeners `lsof -F pn` printed keep the guest on this Mac. None at all fails too, unless
 * Docker is on: there the listener is a container's, which the check doesn't cover.
 */
export function bindVerdict(output: string, docker: boolean): BindVerdict {
  let addresses: string[];
  try {
    addresses = listenAddresses(output);
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
  if (addresses.some((address) => !LOOPBACK.has(address)))
    return { ok: false, why: BEYOND_LOOPBACK };
  if (addresses.length === 0 && !docker) return { ok: false, why: NO_LISTENER };
  return { ok: true };
}

/** The processes of the tree the leader started: its descendants and every process left in its group. */
export function processTree(table: readonly ProcessRow[], leader: number): number[] {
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
  return [...tree].sort((a, b) => a - b);
}

/** `lsof`'s listening TCP sockets of these processes, as `-F pn` prints them. Rejects when it can't run. */
export type ListeningSockets = (pids: readonly number[]) => Promise<string>;

export const systemListeningSockets: ListeningSockets = (pids) =>
  new Promise((resolve, reject) => {
    execFile(
      'lsof',
      ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', pids.join(','), '-F', 'pn'],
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

/** The bind check of the server whose process group the leader leads. Fails closed. */
export async function bindCheck(
  deps: BindCheckDeps,
  leader: number,
  docker: boolean,
): Promise<BindVerdict> {
  try {
    const pids = processTree(await deps.table(), leader);
    return bindVerdict(await deps.sockets(pids), docker);
  } catch {
    return { ok: false, why: UNREADABLE_SOCKETS };
  }
}
