import {
  AreaRole,
  PageRoute,
  WorkspaceMode,
  type AreaDef,
  type PassSharedChangeDto,
  type PassTurnDto,
  type ProjectDto,
  type ScreenTheme,
  type ScreenViewport,
  type TaskDto,
} from '@10db/contracts';
import { areaMatches } from '../guard';
import { isUnshownFile } from './unshown-file';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10 "Which pages", "When"
// and "How": which tasks take pictures, of which routes, and which turns are worth one.

/** One picture to take: a route in one viewport and theme. */
export interface PictureTarget {
  readonly route: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
}

type RoutedProject = Pick<ProjectDto, 'appUrl' | 'screens'> & {
  readonly areas: readonly Pick<AreaDef, 'name' | 'role' | 'route' | 'globs'>[];
};

/** A route the browser can load as it stands: a path with no parameter segment (`[id]`, `:id`). */
export const pageRouteLoads = (route: string): boolean =>
  PageRoute.safeParse(route).success &&
  !route
    .split('?')[0]
    ?.split('/')
    .some((segment) => segment.includes('[') || segment.startsWith(':'));

/** A page area the task names, with the route a picture of it loads. */
export interface RoutedPage {
  readonly area: string;
  readonly route: string;
}

/**
 * The page areas the task names whose route loads, in the order it names them; none for a project with no
 * app address, which takes no pictures.
 */
export function routedPages(
  project: RoutedProject,
  task: Pick<TaskDto, 'areas'>,
): readonly RoutedPage[] {
  if (project.appUrl === null) return [];
  return task.areas.flatMap((name) => {
    const area = project.areas.find((a) => a.name === name && a.role === AreaRole.Page);
    return area?.route !== undefined && pageRouteLoads(area.route)
      ? [{ area: name, route: area.route }]
      : [];
  });
}

/**
 * The files a task changed: the paths it touched, or null when they could not be read. An after follows
 * them to its pages (`pictureRoutes`).
 */
export type ChangedFiles = readonly string[] | null;

/** The most named page areas an after falls back to when the change itself points at no page. */
const NAMED_FALLBACK_MAX = 4;

/**
 * The most routes one after takes: a copy's app must answer for each before its teardown, which waits
 * six minutes at most, and a codemod can touch every page area.
 */
export const AFTER_ROUTES_MAX = 8;

/**
 * The routes to picture, each once, in every viewport and theme: page area routes that load, then the
 * routes the task's agent reported (`report_pages`).
 *
 * With `changed` left out (a before, taken before anything changed), the page areas are the ones the
 * task names, in the order it names them. With `changed` given (an after), they follow the change:
 * every page area of the project a changed file falls in, whether the task names it or not, the named
 * ones first. A change that points at no page that way but touches a file a page could show (not only
 * tests, specs, Markdown or CI files: `isUnshownFile`) is pictured on the page areas the task names, at
 * most `NAMED_FALLBACK_MAX`, so the pages its before showed get their after. The reported routes are
 * added to either. An after takes at most `AFTER_ROUTES_MAX` routes, the reported ones kept first. A
 * task that changed nothing, or whose files could not be read (`null`), takes only the reported routes.
 */
export function pictureRoutes(
  project: RoutedProject,
  task: Pick<TaskDto, 'areas'>,
  reported: readonly string[] = [],
  changed?: ChangedFiles,
): PictureTarget[] {
  if (project.appUrl === null) return [];
  const pages = project.areas.filter((a) => a.role === AreaRole.Page);
  const routesOf = (areas: typeof pages): string[] =>
    areas.flatMap((a) => (a.route !== undefined && pageRouteLoads(a.route) ? [a.route] : []));
  const named = routesOf(task.areas.flatMap((name) => pages.find((a) => a.name === name) ?? []));
  const kept = [...new Set(reported.filter(pageRouteLoads))];
  let routes = named;
  if (changed !== undefined) {
    const files = changed ?? [];
    const matched = routesOf(
      pages.filter((a) => files.some((file) => a.globs.some((glob) => areaMatches(file, glob)))),
    );
    const shown = files.some((file) => !isUnshownFile(file));
    const followed =
      matched.length > 0
        ? [
            ...named.filter((r) => matched.includes(r)),
            ...matched.filter((r) => !named.includes(r)),
          ]
        : shown
          ? named.slice(0, NAMED_FALLBACK_MAX)
          : [];
    routes = followed
      .filter((r) => !kept.includes(r))
      .slice(0, Math.max(0, AFTER_ROUTES_MAX - kept.length));
  }
  return [...new Set([...routes, ...kept])].flatMap((route) =>
    project.screens.viewports.flatMap((viewport) =>
      project.screens.themes.map((theme) => ({ route, viewport, theme })),
    ),
  );
}

/**
 * Whether an after of the task may follow its change to a page: a task outside a pass, in Your folder
 * or a pictured copy, of a project with an app address and a page area whose route loads. Which pages,
 * if any, is known only once its changed files are read (`pictureRoutes` with `changed`).
 */
export function afterMayFollowChange(
  project: RoutedProject,
  task: Pick<TaskDto, 'passId' | 'workspaceMode'>,
  inPicturedCopy: boolean,
): boolean {
  return (
    task.passId == null &&
    project.appUrl !== null &&
    (task.workspaceMode === WorkspaceMode.Shared || inPicturedCopy) &&
    project.areas.some(
      (a) => a.role === AreaRole.Page && a.route !== undefined && pageRouteLoads(a.route),
    )
  );
}

/**
 * The route whose loads judge the preview for the task (spec §8.2): its first page area's, when that
 * route loads; null otherwise.
 */
export function pageRoute(
  project: Pick<RoutedProject, 'areas'>,
  task: Pick<TaskDto, 'areas'>,
): string | null {
  const page = task.areas
    .map((name) => project.areas.find((a) => a.name === name))
    .find((a) => a?.role === AreaRole.Page);
  return page?.route !== undefined && pageRouteLoads(page.route) ? page.route : null;
}

/**
 * Whether pictures are taken of the task: a page of a pass, or a Your-folder task or a task of a
 * pictured copy (`taskInPicturedCopy`) naming a routed page or reporting a route.
 */
export function takesPictures(
  project: RoutedProject,
  task: Pick<TaskDto, 'areas' | 'passId' | 'workspaceMode'>,
  reported: readonly string[] = [],
  inPicturedCopy = false,
  changed?: ChangedFiles,
): boolean {
  if (task.passId != null) return true;
  return (
    (task.workspaceMode === WorkspaceMode.Shared || inPicturedCopy) &&
    pictureRoutes(project, task, reported, changed).length > 0
  );
}

/**
 * Whether a turn changed something the page shows: a new kept commit, or a shared change the task kept
 * from a hold granted during the turn.
 */
export function turnChangedSomething(
  turn: Pick<PassTurnDto, 'taskId' | 'keptSha' | 'sharedSeq'>,
  previous: Pick<PassTurnDto, 'keptSha' | 'sharedSeq'> | undefined,
  sharedChanges: readonly Pick<PassSharedChangeDto, 'taskId' | 'seq' | 'dropOf'>[],
): boolean {
  if (turn.keptSha !== null && turn.keptSha !== (previous?.keptSha ?? null)) return true;
  const after = previous?.sharedSeq ?? Number.NEGATIVE_INFINITY;
  const upTo = turn.sharedSeq ?? Number.NEGATIVE_INFINITY;
  return sharedChanges.some(
    (c) => c.taskId === turn.taskId && c.dropOf === null && c.seq > after && c.seq <= upTo,
  );
}
