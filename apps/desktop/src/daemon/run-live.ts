import { isTerminal, WorkstreamId, WorkstreamSummaryDto, type DaemonEvent } from '@10db/contracts';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson, type DaemonClient } from './client';
import { INVALIDATION_WINDOW_MS } from './invalidation-batch';

/** Every run list's key starts here; `queryKeys.workstreams` adds what the list holds. */
export const RUN_LISTS_KEY: QueryKey = ['workstreams'];

/** What a run list's key says about it: whether it holds the runs that are not finished only. */
const RunListKey = z
  .tuple([z.literal('workstreams'), z.looseObject({ active: z.boolean() })])
  .rest(z.unknown());

/**
 * The list with `run` in it as the daemon would list it now. A run the list holds is replaced. A run that has
 * not finished joins the end, where a newer run lists; a finished one that the list lacks is outside its window
 * and stays out. The list of unfinished runs also drops a run that finished.
 */
export function mergeRun(
  runs: readonly WorkstreamSummaryDto[],
  run: WorkstreamSummaryDto,
  unfinishedOnly: boolean,
): WorkstreamSummaryDto[] {
  const held = runs.some((r) => r.id === run.id);
  if (unfinishedOnly && isTerminal(run.state))
    return held ? runs.filter((r) => r.id !== run.id) : [...runs];
  if (held) return runs.map((r) => (r.id === run.id ? run : r));
  return isTerminal(run.state) ? [...runs] : [...runs, run];
}

/**
 * Writes a run into every cached run list. A list being read right now may have read before the change, so it
 * is read again instead of patched.
 */
export function writeRun(queryClient: QueryClient, run: WorkstreamSummaryDto): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: RUN_LISTS_KEY })) {
    const key = RunListKey.safeParse(query.queryKey);
    if (!key.success) continue;
    if (query.state.fetchStatus !== 'idle') {
      void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
      continue;
    }
    queryClient.setQueryData<WorkstreamSummaryDto[]>(query.queryKey, (runs) =>
      Array.isArray(runs) ? mergeRun(runs, run, key.data[1].active) : runs,
    );
  }
}

const RunNamed = z.object({ workstreamId: WorkstreamId });

/**
 * The run an event is about, when it says so itself: a run's own events, and the claims, handoffs and
 * evidence recorded for one. Those change the run's row, so the row is read and patched; any other event
 * leaves the run lists to the invalidations of its type.
 */
export function runOf(event: DaemonEvent): WorkstreamId | null {
  if (event.entityType === 'workstream') {
    const id = WorkstreamId.safeParse(event.entityId);
    return id.success ? id.data : null;
  }
  if (
    event.entityType === 'claim' ||
    event.entityType === 'handoff' ||
    event.entityType === 'evidence'
  ) {
    const named = RunNamed.safeParse(event.data);
    return named.success ? named.data.workstreamId : null;
  }
  return null;
}

export interface RunPatcher {
  /** Holds this run until the window ends; the first held run starts the window and later ones join it. */
  readonly add: (id: WorkstreamId) => void;
  /** Drops what is held and stops the window. */
  readonly cancel: () => void;
}

/**
 * Reads each run an event named once when the window since the first one ends, and writes it into the cached run
 * lists, so a run's change patches its row and no list is read whole. A run that cannot be read (removed, or
 * the daemon unreachable) leaves the lists to be read again.
 */
export function createRunPatcher(
  queryClient: QueryClient,
  client: DaemonClient,
  windowMs: number = INVALIDATION_WINDOW_MS,
): RunPatcher {
  const held = new Set<WorkstreamId>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function patch(id: WorkstreamId): Promise<void> {
    try {
      const run = await readJson(
        await client.workstreams[':id'].$get({ param: { id } }),
        WorkstreamSummaryDto,
      );
      writeRun(queryClient, run);
    } catch {
      void queryClient.invalidateQueries({ queryKey: RUN_LISTS_KEY });
    }
  }

  function flush(): void {
    timer = undefined;
    const ids = [...held];
    held.clear();
    for (const id of ids) void patch(id);
  }

  return {
    add(id) {
      held.add(id);
      timer ??= setTimeout(flush, windowMs);
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
      held.clear();
    },
  };
}
