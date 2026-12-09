import { z } from 'zod';
import { LsofListenAddress, LsofPid, lsofList, lsofOne, lsofRecords, type runLsof } from '../lsof';
import type { RetiredCopy } from '../app-runtime';
import { copyContainers, isEqualOrUnder, realOrSelf, type ParkEngine } from '../sandbox';

// What a copy left running after its teardown and removal, found without asking the runtime: a listener on its
// port, a process whose working directory is under its folder, and a container of a compose stack started
// from it. Each is one phrase for the builder, naming what is still there.

/** How long one lsof call may take, and the most it may print. */
const LSOF_MS = 5_000;
const LSOF_MAX_BUFFER = 32 * 1024 * 1024;

const Listening = z.object({
  p: lsofOne(LsofPid),
  c: lsofOne(z.string()).optional(),
  n: lsofList(LsofListenAddress),
});
const Working = z.object({
  p: lsofOne(LsofPid),
  c: lsofOne(z.string()).optional(),
  n: lsofList(z.string()),
});

export interface LeftoversDeps {
  readonly lsof: typeof runLsof;
  /** The engines' running containers; absent where there is no engine to ask. */
  readonly engine?: Pick<ParkEngine, 'list'> | undefined;
}

const OPTIONS = { timeoutMs: LSOF_MS, maxBuffer: LSOF_MAX_BUFFER, partial: 'accept' } as const;

/** The names of what still runs of `copy`, empty when nothing does. Never throws: what cannot be read is not named. */
export async function leftoversOf(
  deps: LeftoversDeps,
  copy: Pick<RetiredCopy, 'folder' | 'port'>,
): Promise<readonly string[]> {
  const roots = [copy.folder, realOrSelf(copy.folder)];
  const found: string[] = [];
  try {
    const listening = lsofRecords(
      await deps.lsof(['-w', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], OPTIONS),
      Listening,
    );
    for (const process of listening)
      if (process.n.some((address) => address.port === copy.port))
        found.push(`${process.c ?? 'a process'} listening on ${String(copy.port)}`);
    const working = lsofRecords(
      await deps.lsof(['-w', '-a', '-d', 'cwd', '-Fpcn'], OPTIONS),
      Working,
    );
    for (const process of working)
      if (process.n.some((dir) => roots.some((root) => isEqualOrUnder(dir, root))))
        found.push(`${process.c ?? 'a process'} (pid ${String(process.p)}) in the copy's folder`);
  } catch {
    // A Mac whose processes cannot be listed has nothing to say about them.
  }
  if (deps.engine !== undefined) {
    try {
      const { containers } = await deps.engine.list();
      for (const container of copyContainers(containers, roots, []))
        found.push(
          `container ${container.names[0]?.replace(/^\//, '') ?? container.id.slice(0, 12)}`,
        );
    } catch {
      // No engine, or one that does not answer, holds no container to name.
    }
  }
  return [...new Set(found)];
}
