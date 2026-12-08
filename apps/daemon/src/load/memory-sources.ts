import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { EngineMemory } from './memory';
import { ContainerEngineError, distinctSockets, engineCall } from '../sandbox';

const run = promisify(execFile);

/** Each read of the engine, and the sysctl, gives up after this long. */
export const READ_LIMIT_MS = 5000;

/** The levels `kern.memorystatus_vm_pressure_level` takes: normal, warning, critical. */
const PressureLevel = z
  .string()
  .trim()
  .pipe(z.coerce.number())
  .pipe(z.union([z.literal(1), z.literal(2), z.literal(4)]));

/** macOS memory pressure now; null on any failure or a level that is not 1, 2 or 4. */
export async function systemMemoryPressure(): Promise<number | null> {
  try {
    const { stdout } = await run(
      '/usr/sbin/sysctl',
      ['-n', 'kern.memorystatus_vm_pressure_level'],
      {
        timeout: READ_LIMIT_MS,
      },
    );
    const parsed = PressureLevel.safeParse(stdout);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const EngineInfo = z.object({ MemTotal: z.number().nonnegative() });
const ContainerList = z.array(z.object({ Id: z.string().min(1) }));
const ContainerStats = z.object({
  memory_stats: z.object({
    usage: z.number().nonnegative().optional(),
    stats: z
      .object({
        // cgroup v2 names it inactive_file, v1 total_inactive_file.
        inactive_file: z.number().nonnegative().optional(),
        total_inactive_file: z.number().nonnegative().optional(),
      })
      .optional(),
  }),
});

async function getJson(socket: string, path: string): Promise<unknown> {
  const { status, bytes } = await engineCall(socket, 'GET', path, READ_LIMIT_MS);
  if (status !== 200) throw new ContainerEngineError(`${path} answered ${String(status)}`);
  return JSON.parse(bytes.toString('utf8'));
}

/** What a running container uses, its page cache left out. */
async function workingSet(socket: string, id: string): Promise<number> {
  const { memory_stats: memory } = ContainerStats.parse(
    await getJson(socket, `/containers/${id}/stats?stream=false&one-shot=true`),
  );
  const cache = memory.stats?.inactive_file ?? memory.stats?.total_inactive_file ?? 0;
  return Math.max(0, (memory.usage ?? 0) - cache);
}

/** The engine's memory limit and that less what its running containers use (page cache left out); null with no engine. */
async function memoryOnSocket(socket: string): Promise<EngineMemory | null> {
  try {
    const { MemTotal } = EngineInfo.parse(await getJson(socket, '/info'));
    const containers = ContainerList.parse(await getJson(socket, '/containers/json'));
    const used = await Promise.all(containers.map(({ Id }) => workingSet(socket, Id)));
    return {
      freeBytes: Math.max(0, MemTotal - used.reduce((sum, bytes) => sum + bytes, 0)),
      totalBytes: MemTotal,
    };
  } catch {
    // No engine behind the socket, a slow one and one that answers wrongly are all no reading.
    return null;
  }
}

/**
 * The container engine's memory: the socket with the least free over those that answer, or null when
 * none does or when `wanted()` says no project uses Docker. OrbStack reports its ceiling as
 * `MemTotal`, so the figure reads high there.
 */
export function engineMemory(opts: {
  sockets(): readonly string[];
  wanted(): boolean;
}): () => Promise<EngineMemory | null> {
  return async () => {
    if (!opts.wanted()) return null;
    const read = await Promise.all(distinctSockets(opts.sockets()).map(memoryOnSocket));
    let lowest: EngineMemory | null = null;
    for (const memory of read)
      if (memory !== null && (lowest === null || memory.freeBytes < lowest.freeBytes))
        lowest = memory;
    return lowest;
  };
}

/**
 * What the given containers use together; one the engine cannot read, such as a stopped one, counts as nothing.
 */
export function containerMemory(): (
  containers: readonly { readonly socket: string; readonly id: string }[],
) => Promise<number> {
  return async (containers) => {
    const used = await Promise.all(
      containers.map((one) => workingSet(one.socket, one.id).catch(() => 0)),
    );
    return used.reduce((sum, bytes) => sum + bytes, 0);
  };
}
