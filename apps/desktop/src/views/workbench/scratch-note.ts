import {
  pageAreaOfRoute,
  pageLabel,
  passHoldsTasks,
  PassOpenedDto,
  PassState,
  PassViewDto,
  type PickArrived,
  type ProjectViewDto,
  type TaskId,
} from '@10db/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { readJson, type DaemonClient } from '../../daemon/client';
import { livePassOf, livePassesOptions, passKeys } from '../../daemon/pass-queries';
import { draftKey, sessionDrafts } from '../sessions/session-drafts';
import { withArrivedPick } from './pick-message';
import { scratchApps } from './scratch-app';

// A note made in Preview the App's Preview names no task. Its route says which page it is on; that page's task
// takes the note as a chip: in a new pass, in the open pass (Add Page), or already there. The Preview stays
// as it is (no task, no reload), so each later note is routed by its own page.

export interface ScratchNoteDeps {
  readonly client: DaemonClient;
  readonly queryClient: QueryClient;
  readonly project: ProjectViewDto;
}

export type ScratchNoteResult =
  | { readonly placed: true; readonly taskId: TaskId }
  /** The builder took the pick back in the Preview: there is nothing to place, hold or say. */
  | { readonly placed: false; readonly removed: true }
  | { readonly placed: false; readonly removed: false; readonly reason: string };

const REMOVED = { placed: false, removed: true } as const;

const notPlaced = (reason: string): ScratchNoteResult => ({
  placed: false,
  removed: false,
  reason,
});

const livePasses = async (deps: ScratchNoteDeps): Promise<PassViewDto | null> => {
  const views = await deps.queryClient.query({
    ...livePassesOptions(deps.client),
    staleTime: 0,
  });
  return livePassOf(views, deps.project.id);
};

/** The task holding the page in the project's open pass, opening the pass or adding the page when need be. */
async function taskOfPage(
  deps: ScratchNoteDeps,
  area: string,
  signal: AbortSignal,
): Promise<TaskId> {
  const { client, project } = deps;
  const label = pageLabel(project.areas.find((a) => a.name === area) ?? { name: area });
  let view = await livePasses(deps);
  signal.throwIfAborted();
  const holds = (v: PassViewDto | null) => v?.pages.find((page) => page.area === area)?.taskId;
  if (view !== null && passHoldsTasks(view.pass.state) && view.pass.state !== PassState.Open) {
    const ending = view.pass.state === PassState.Abandoning ? 'being discarded' : 'closing';
    throw new Error(`The project's pass is ${ending}: ${label} can't join it until it is done`);
  }
  let waiting: TaskId | undefined;
  if (view !== null && view.pass.state === PassState.Open) {
    if (holds(view) === undefined)
      await readJson(
        await client.passes[':passId'].pages.$post(
          {
            param: { passId: view.pass.id },
            json: { pages: [area], taskIds: [], firstMessage: null },
          },
          { init: { signal } },
        ),
        PassViewDto,
      );
  } else {
    const opened = await readJson(
      await client.projects[':projectId'].passes.$post(
        {
          param: { projectId: project.id },
          json: { name: `${label} notes`, taskIds: [], pages: [area] },
        },
        { init: { signal } },
      ),
      PassOpenedDto,
    );
    waiting = opened.waiting.find((wait) => wait.area === area)?.taskId;
  }
  signal.throwIfAborted();
  view = await livePasses(deps);
  signal.throwIfAborted();
  const taskId = holds(view) ?? waiting;
  if (taskId === undefined) throw new Error(`${label} did not join the pass`);
  return taskId;
}

async function place(
  deps: ScratchNoteDeps,
  arrived: PickArrived,
  area: string | null,
  signal: AbortSignal,
): Promise<ScratchNoteResult> {
  if (scratchApps.wasRemoved(arrived.pick.id)) return REMOVED;
  const named = area ?? pageAreaOfRoute(arrived.pick.route, deps.project.areas);
  if (named === null) return notPlaced(`${arrived.pick.route} matches none of the project's pages`);
  const taskId = await taskOfPage(deps, named, signal);
  signal.throwIfAborted();
  if (scratchApps.wasRemoved(arrived.pick.id)) return REMOVED;
  const key = draftKey.task(taskId);
  const { draft, refused } = withArrivedPick(sessionDrafts.get(key), arrived);
  if (refused !== null) return notPlaced(refused);
  sessionDrafts.set(key, draft);
  scratchApps.placed(arrived.pick.id, taskId);
  return { placed: true, taskId };
}

// A placement the daemon never answers would hold every note queued behind it.
const PLACEMENT_DEADLINE_MS = 30_000;
const NO_ANSWER = "10db didn't answer, so the note wasn't placed";

/** `place`, given up after the deadline; an abandoned placement writes nothing later. */
async function placeInTime(
  deps: ScratchNoteDeps,
  arrived: PickArrived,
  area: string | null,
): Promise<ScratchNoteResult> {
  const deadline = new AbortController();
  const expired = new Promise<ScratchNoteResult>((resolve) => {
    deadline.signal.addEventListener('abort', () => {
      resolve(notPlaced(NO_ANSWER));
    });
  });
  const timer = setTimeout(() => {
    deadline.abort();
    // The next note's read would otherwise join the one that never answers.
    void deps.queryClient.cancelQueries({ queryKey: passKeys.live, exact: true });
  }, PLACEMENT_DEADLINE_MS);
  try {
    return await Promise.race([place(deps, arrived, area, deadline.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

// Notes are placed one at a time: two quick first notes on different pages would each find no pass and each
// open one, and the pass index refuses the second.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Puts a note made with no task on its page's task. A refusal (the daemon's words) comes back as a note not
 * placed, so the caller can hold it instead of losing it.
 */
export function placeScratchNote(
  deps: ScratchNoteDeps,
  arrived: PickArrived,
  area: string | null = null,
): Promise<ScratchNoteResult> {
  const run = async (): Promise<ScratchNoteResult> => {
    let result: ScratchNoteResult;
    try {
      result = await placeInTime(deps, arrived, area);
    } catch (failure) {
      result = notPlaced(failure instanceof Error ? failure.message : String(failure));
    }
    // A pick taken back while its placement was failing must not be held.
    return !result.placed && scratchApps.wasRemoved(arrived.pick.id) ? REMOVED : result;
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}
