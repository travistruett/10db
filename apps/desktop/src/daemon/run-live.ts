import {
  EventType,
  isTerminal,
  SessionActivityData,
  WorkstreamId,
  WorkstreamSummaryDto,
  type DaemonEvent,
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

/** Whether `a` lists after `b`: the store lists runs oldest first, by creation time and then ID. */
function newer(a: WorkstreamSummaryDto, b: WorkstreamSummaryDto): boolean {
  return a.createdAt === b.createdAt ? a.id > b.id : a.createdAt > b.createdAt;
}

/**
 * The list with `run` in it as the daemon would list it now. A run the list holds is replaced. A run that has
 * not finished joins the end, where a newer run lists. A finished run the list lacks joins only when it is newer
 * than every run the list holds: it was made after the list was read, so it is its task's latest run, which the
 * window keeps (a run made and finished inside one patch window). Any other finished run is outside the window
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
  const joins = !isTerminal(run.state) || runs.every((r) => newer(run, r));
  return joins ? [...runs, run] : [...runs];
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

/** The fields of a run's row an event says outright, so they are written in place with no read. */
export type RunFields = Partial<
  Pick<WorkstreamSummaryDto, 'contextPct' | 'lastActivityAt' | 'taskTitle'>
>;

/** Writes `fields` into every cached run list's rows that `match`. */
export function patchRuns(
  queryClient: QueryClient,
  match: (run: WorkstreamSummaryDto) => boolean,
  fields: RunFields,
): void {
  queryClient.setQueriesData<WorkstreamSummaryDto[]>({ queryKey: RUN_LISTS_KEY }, (runs) =>
    Array.isArray(runs) ? runs.map((run) => (match(run) ? { ...run, ...fields } : run)) : runs,
  );
}

const TaskTitled = z.object({ title: z.string() });

/**
 * Writes what an event says about a run's row in place: a session's activity is the run's last activity (the
 * daemon writes the event's time into the run in the same write), and a task's new title is its runs' title.
 */
export function patchRunsFrom(queryClient: QueryClient, event: DaemonEvent): void {
  if (event.type === EventType.SessionActivity) {
    const activity = SessionActivityData.safeParse(event.data);
    if (activity.success)
      patchRuns(queryClient, (run) => run.id === activity.data.workstreamId, {
        lastActivityAt: event.at,
      });
    return;
  }
  if (event.type === EventType.TaskChanged) {
    const titled = TaskTitled.safeParse(event.data);
    if (titled.success)
      patchRuns(queryClient, (run) => run.taskId === event.entityId, {
        taskTitle: titled.data.title,
      });
  }
}

const RunNamed = z.object({ workstreamId: WorkstreamId });
const RunsNamed = z.object({ workstreamIds: z.array(WorkstreamId) });

/**
 * The runs an event changes the rows of, so each is read and patched into the run lists: a run's own events,
 * the claims, handoffs, evidence and sessions that name one in their data, and a card's or a send's events,
 * which name the runs the card targets (`workstreamIds`): a run's `waitingOn` and state follow its open cards.
 * Events that name no run change none.
 */
export function runsOf(event: DaemonEvent): WorkstreamId[] {
  switch (event.entityType) {
    case 'workstream': {
      const id = WorkstreamId.safeParse(event.entityId);
      return id.success ? [id.data] : [];
    }
    case 'session': {
      // Only the once-per-session events: a lane's activity and context updates arrive once per tool call, and
      // a read of the run for each would keep the daemon too busy; they are written in place instead.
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
    case 'inbox':
    case 'stakeholder_send': {
      const named = RunsNamed.safeParse(event.data);
      return named.success ? named.data.workstreamIds : [];
    }
    default:
      return [];
  }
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
