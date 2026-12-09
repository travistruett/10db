import {
  pageAreaOfRoute,
  pageLabel,
  PassState,
  PassViewDto,
  type PickArrived,
  type ProjectViewDto,
  type TaskId,
} from '@10db/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { readJson, type DaemonClient } from '../../daemon/client';
import { livePassOf, livePassesOptions } from '../../daemon/pass-queries';
import { openPreview } from '../../desktop/preview';
import { draftKey, sessionDrafts } from '../sessions/session-drafts';
import { withArrivedPick } from './pick-message';
import { scratchApps } from './scratch-app';

// A note made in Open the App's Preview names no task. Its route says which page it is on; that page's task
// takes the note as a chip: in a new pass, in the open pass (Add Page), or already there. The Preview is then
// opened again on that task, so the next notes go to it.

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
  const open = view !== null && view.pass.state === PassState.Open;
  if (open && holds(view) === undefined && view !== null) {
    await readJson(
      await client.passes[':passId'].pages.$post({
        param: { passId: view.pass.id },
        json: { pages: [area], taskIds: [], firstMessage: null },
      }),
      PassViewDto,
    );
  } else if (!open) {
    await client.projects[':projectId'].passes.$post({
      param: { projectId: project.id },
      json: { name: `${label} notes`, taskIds: [], pages: [area] },
    });
  }
  view = await livePasses(deps);
  const taskId = holds(view);
  if (taskId === undefined) throw new Error(`${label} did not join the pass`);
  return taskId;
}

/** Puts a note made with no task on its page's task, and opens the Preview again on that task. */
export async function placeScratchNote(
  deps: ScratchNoteDeps,
  arrived: PickArrived,
  area: string | null = null,
): Promise<ScratchNoteResult> {
  const named = area ?? pageAreaOfRoute(arrived.pick.route, deps.project.areas);
  if (named === null)
    return { placed: false, reason: `${arrived.pick.route} matches none of the project's pages` };
  const taskId = await taskOfPage(deps, named);
  const key = draftKey.task(taskId);
  const { draft, refused } = withArrivedPick(sessionDrafts.get(key), arrived);
  if (refused !== null) return { placed: false, reason: refused };
  sessionDrafts.set(key, draft);
  const app = scratchApps.get(deps.project.id);
  if (app !== undefined)
    await openPreview({
      projectId: deps.project.id,
      appUrl: app.appUrl,
      route: arrived.pick.route,
      taskId,
      pageLabel: pageLabel(deps.project.areas.find((a) => a.name === named) ?? { name: named }),
      repoPath: app.repoPath,
      copyId: app.copyId,
    });
  return { placed: true, taskId };
}
