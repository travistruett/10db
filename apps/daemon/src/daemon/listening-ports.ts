import { z } from 'zod';
import {
  LsofListenAddress,
  LsofPid,
  lsofList,
  lsofOne,
  lsofRecords,
  PartialOutput,
  runLsof,
} from '../lsof';
import type { Listener } from '../folders';

/** Reads the TCP ports processes of this Mac listen on, each with its process's working directory. */
export type ListenerReader = (signal?: AbortSignal) => Promise<readonly Listener[]>;

/** How long one lsof call may take before it is stopped. */
const LSOF_MS = 3_000;
const LSOF_MAX_BUFFER = 16 * 1024 * 1024;

/** A process of `lsof -Fpcn -iTCP -sTCP:LISTEN`: its pid, command and the address of each listening socket. */
const ListeningProcess = z.object({
  p: lsofOne(LsofPid),
  c: lsofOne(z.string()).optional(),
  n: lsofList(LsofListenAddress),
});

/** A process of `lsof -a -d cwd -Fn`: its pid and working directory (absent when lsof could not read it). */
const CwdProcess = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

function withCwds(
  listening: readonly z.output<typeof ListeningProcess>[],
  cwds: string,
): Listener[] {
  const dirs = new Map(lsofRecords(cwds, CwdProcess).map((r) => [r.p, r.n[0] ?? null]));
  return listening.flatMap((process) =>
    process.n.map((address) => ({
      pid: process.p,
      port: address.port,
      host: address.host,
      cwd: dirs.get(process.p) ?? null,
      command: process.c ?? '',
    })),
  );
}

/**
 * The listeners in `lsof -nP -iTCP -sTCP:LISTEN -Fpcn` output, each given the working directory
 * `lsof -a -d cwd -Fn` printed for its process (`cwds`), or null when none was. Pure. Throws
 * LsofUnreadableError for output that does not fit, a listener name that is not `host:port` included.
 */
export function listenersFrom(listening: string, cwds: string): Listener[] {
  return withCwds(lsofRecords(listening, ListeningProcess), cwds);
}

function lsof(args: readonly string[], signal: AbortSignal | undefined): Promise<string> {
  return runLsof(args, {
    timeoutMs: LSOF_MS,
    maxBuffer: LSOF_MAX_BUFFER,
    signal,
    partial: PartialOutput.Accept,
  });
}

/**
 * Every TCP listener of this Mac, read with `lsof` (read-only, the daemon's own user): one call for
 * the listening sockets, one for their processes' working directories, each stopped after a few seconds
 * or when `signal` is aborted. Throws when lsof cannot run, is stopped, or prints what cannot be read.
 */
export const systemListeners: ListenerReader = async (signal) => {
  const listening = lsofRecords(
    await lsof(['-w', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], signal),
    ListeningProcess,
  );
  const pids = [...new Set(listening.map((process) => process.p))];
  if (pids.length === 0) return [];
  const cwds = await lsof(['-w', '-a', '-d', 'cwd', '-p', pids.join(','), '-Fn'], signal);
  return withCwds(listening, cwds);
};
