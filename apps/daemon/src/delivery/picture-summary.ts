import {
  OUTLOOK_CAUSE_PROJECT_WIDE,
  PICTURE_SUMMARY_LIMITATIONS,
  PictureSummaryVerdictState,
  PictureVerdict,
  RouteStoryState,
  ScreenKind,
  TaskPictureSummary,
  type PictureSummaryRoute,
  type PictureSummaryVerdict,
  type RoutePictureVerdict,
  type TaskDto,
} from '@10db/contracts';
import { listPairedScreenRows, listTaskPageReports, type DbReader } from '@10db/db';
import type { PicturesOutlook } from '../pictures';
import { pageScreensOf } from './pr-pictures';

// The 10db-task skill's `pictures` read of one task. Its verdict follows the delivery rule (`pageScreensOf`): a
// verdict counts only when it was made for the task's newest after, so a newer after never inherits an older
// one. Only counts, categories, IDs and times are projected; a route, reason or note never leaves.

/** A route's verdict and replay facts, without its route, look, pictures or reason. */
function routeOf(route: RoutePictureVerdict): PictureSummaryRoute {
  const { verdict, steps } = route;
  if (steps === undefined)
    return { verdict, story: RouteStoryState.NotRecorded, failure: null, failedStep: null };
  if (steps === null)
    return { verdict, story: RouteStoryState.None, failure: null, failedStep: null };
  return steps.shown
    ? { verdict, story: RouteStoryState.Shown, failure: null, failedStep: null }
    : { verdict, story: RouteStoryState.Failed, failure: steps.why, failedStep: steps.failedStep };
}

/** What a task's pictures, its stored verdict and its after's outlook now come to, read and nothing else. */
export function pictureSummaryOf(
  db: DbReader,
  task: Pick<TaskDto, 'id' | 'projectId' | 'title' | 'workstreamId'>,
  outlook: PicturesOutlook,
  now: Date,
): TaskPictureSummary {
  const rows = listPairedScreenRows(db, task.id);
  const afters = rows.filter((r) => r.kind === ScreenKind.After).length;
  const page = pageScreensOf(db, task);
  const reportedRoutes =
    task.workstreamId === null
      ? null
      : new Set(
          listTaskPageReports(db, { taskId: task.id, workstreamId: task.workstreamId }).map(
            (r) => r.route,
          ),
        ).size;
  let verdict: PictureSummaryVerdict;
  if (page.verdict !== null) {
    const routes = page.verdict.routes;
    const count = (v: PictureVerdict): number => routes.filter((r) => r.verdict === v).length;
    verdict = {
      state: PictureSummaryVerdictState.Current,
      computedAt: page.verdict.computedAt,
      counts: {
        same: count(PictureVerdict.Same),
        changed: count(PictureVerdict.Changed),
        after_only: count(PictureVerdict.AfterOnly),
        unsettled: count(PictureVerdict.Unsettled),
      },
      routes: routes.map(routeOf),
    };
  } else if (page.pending) verdict = { state: PictureSummaryVerdictState.Pending };
  else if (afters > 0) verdict = { state: PictureSummaryVerdictState.LegacyUnjudged };
  else verdict = { state: PictureSummaryVerdictState.None };
  return TaskPictureSummary.parse({
    format: 1,
    taskId: task.id,
    projectId: task.projectId,
    readAt: now.toISOString(),
    recorded: {
      befores: rows.filter((r) => r.kind === ScreenKind.Before).length,
      afters,
      reportedRoutes,
      qaAnswer: page.answer,
    },
    verdict,
    outlook: {
      state: outlook.kind,
      cause: outlook.cause,
      projectWide: OUTLOOK_CAUSE_PROJECT_WIDE.includes(outlook.cause),
    },
    limitations: PICTURE_SUMMARY_LIMITATIONS,
  });
}
