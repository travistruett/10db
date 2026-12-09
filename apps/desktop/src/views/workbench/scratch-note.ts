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
import { livePassOf, livePassesOptions } from '../../daemon/pass-queries';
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
  | { readonly placed: false; readonly reason: string };

const livePasses = async (deps: ScratchNoteDeps): Promise<PassViewDto | null> => {
  const views = await deps.queryClient.query({
    ...livePassesOptions(deps.client),
    staleTime: 0,
  });
  return livePassOf(views, deps.project.id);
};

/** The task holding the page in the project's open pass, opening the pass or adding the page when need be. */
async function taskOfPage(deps: ScratchNoteDeps, area: string): Promise<TaskId> {
  const { client, project } = deps;
  const label = pageLabel(project.areas.find((a) => a.name === area) ?? { name: area });
  let view = await livePasses(deps);
  const holds = (v: PassViewDto | null) => v?.pages.find((page) => page.area === area)?.taskId;
  if (view !== null && passHoldsTasks(view.pass.state) && view.pass.state !== PassState.Open)
    throw new Error(`The project's pass is closing: ${label} can't join it until it is done`);
  let waiting: TaskId | undefined;
  if (view !== null && view.pass.state === PassState.Open) {
    if (holds(view) === undefined)
      await readJson(
        await client.passes[':passId'].pages.$post({
          param: { passId: view.pass.id },
          json: { pages: [area], taskIds: [], firstMessage: null },
        }),
        PassViewDto,
      );
  } else {
    const opened = await readJson(
      await client.projects[':projectId'].passes.$post({
        param: { projectId: project.id },
        json: { name: `${label} notes`, taskIds: [], pages: [area] },
      }),
      PassOpenedDto,
    );
    waiting = opened.waiting.find((wait) => wait.area === area)?.taskId;
  }
  view = await livePasses(deps);
  const taskId = holds(view) ?? waiting;
  if (taskId === undefined) throw new Error(`${label} did not join the pass`);
  return taskId;
}

async function place(
  deps: ScratchNoteDeps,
  arrived: PickArrived,
  area: string | null,
): Promise<ScratchNoteResult> {
  const named = area ?? pageAreaOfRoute(arrived.pick.route, deps.project.areas);
  if (named === null)
    return { placed: false, reason: `${arrived.pick.route} matches none of the project's pages` };
  const taskId = await taskOfPage(deps, named);
  const key = draftKey.task(taskId);
  const { draft, refused } = withArrivedPick(sessionDrafts.get(key), arrived);
  if (refused !== null) return { placed: false, reason: refused };
  sessionDrafts.set(key, draft);
  scratchApps.placed(arrived.pick.id, taskId);
  return { placed: true, taskId };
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
    try {
      return await place(deps, arrived, area);
    } catch (failure) {
      return {
        placed: false,
        reason: failure instanceof Error ? failure.message : String(failure),
      };
    }
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}
