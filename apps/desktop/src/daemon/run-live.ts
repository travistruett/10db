import {
  EventType,
  InboxItemId,
  isTerminal,
  WorkstreamId,
  WorkstreamSummaryDto,
  type DaemonEvent,
  type InboxItemDto,
} from '@10db/contracts';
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
const SendNamed = z.object({ inboxItemId: InboxItemId });

/**
 * The runs an event changes the rows of, so each is read and patched into the run lists: a run's own events,
 * the claims, handoffs, evidence and sessions that name one in their data, and a send, which changes the
 * `waitingOn` of the runs its card targets (`cards` are the open cards the app holds). A send whose card is not
 * held names the runs that show a wait, the ones it could end. Events that name no run change none.
 */
export function runsOf(
  queryClient: QueryClient,
  event: DaemonEvent,
  cards: readonly InboxItemDto[],
): WorkstreamId[] {
  switch (event.entityType) {
    case 'workstream': {
      const id = WorkstreamId.safeParse(event.entityId);
      return id.success ? [id.data] : [];
    }
    case 'session': {
      // Only the once-per-session events: a lane's activity and context updates arrive once per tool call, and
      // a read of the run for each would keep the daemon too busy.
      if (event.type !== EventType.SessionStarted && event.type !== EventType.SessionEnded)
        return [];
      const named = RunNamed.safeParse(event.data);
      return named.success ? [named.data.workstreamId] : [];
    }
    case 'claim':
    case 'handoff':
    case 'evidence': {
      const named = RunNamed.safeParse(event.data);
      return named.success ? [named.data.workstreamId] : [];
    }
    case 'stakeholder_send': {
      const named = SendNamed.safeParse(event.data);
      if (!named.success) return [];
      const card = cards.find((c) => c.id === named.data.inboxItemId);
      return card === undefined
        ? runsWaitingOnSomeone(queryClient)
        : card.targets.map((target) => target.workstreamId);
    }
    default:
      return [];
  }
}

/** The runs a cached run list shows waiting on someone outside the app. */
function runsWaitingOnSomeone(queryClient: QueryClient): WorkstreamId[] {
  const waiting = new Set<WorkstreamId>();
  for (const [, runs] of queryClient.getQueriesData<WorkstreamSummaryDto[]>({
    queryKey: RUN_LISTS_KEY,
  })) {
    for (const run of Array.isArray(runs) ? runs : [])
      if (run.waitingOn !== null) waiting.add(run.id);
  }
  return [...waiting];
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
