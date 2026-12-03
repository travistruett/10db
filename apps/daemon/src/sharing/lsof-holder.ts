import { z } from 'zod';
import { LsofPid, lsofOne, lsofRecords, PartialOutput, runLsof } from '../lsof';

const LSOF_TIMEOUT_MS = 3_000;

/** One `-Fpc` process record: `p` is the pid, `c` the command name. Other field ids are dropped. */
const LsofProcess = z.object({
  p: lsofOne(LsofPid),
  c: lsofOne(z.string().min(1)),
});

/**
 * `"<command> (pid <n>)"` for the first process in `lsof -Fpc` output, or null when the output is empty (nothing
 * listens). Throws LsofUnreadableError for output that does not fit.
 */
export function holderFromLsof(stdout: string): string | null {
  const [first] = lsofRecords(stdout, LsofProcess);
  return first === undefined ? null : `${first.c} (pid ${String(first.p)})`;
}

/**
 * The process listening on a loopback port, as {@link holderFromLsof} reads it. Rejects with LsofUnreadableError when
 * lsof can't run, times out, or prints something unreadable.
 */
export async function lsofHolderOf(port: number): Promise<string | null> {
  const stdout = await runLsof(['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-Fpc'], {
    timeoutMs: LSOF_TIMEOUT_MS,
    partial: PartialOutput.Accept,
  });
  return holderFromLsof(stdout);
}
