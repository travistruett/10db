import type { AreaDef } from './entities';
import { REPORTED_ROUTES_MAX } from './mcp-tools';
import { AreaRole } from './page-areas';
import { isUnshownFile, keptRoute, pageRouteLoads, pagesShowing } from './page-routes';

// Which routes 10db pictures, shared by the daemon and the 10db-task CLI so that a preview names the
// routes the daemon would choose. Nothing here reads a file or a process.

/** The most named page areas an after falls back to when the change itself points at no page. */
export const NAMED_FALLBACK_MAX = 4;

/**
 * The most routes one after takes: a copy's app must answer for each before its teardown, which waits
 * six minutes at most, and a codemod can touch every page area.
 */
export const AFTER_ROUTES_MAX = 8;

/** The routes chosen for one picture, and what decided them. */
export interface PictureSelection {
  /** Each once: the page area routes, then the reported ones. */
  readonly routes: readonly string[];
  /** The routes of the pages a changed file falls in; none for a before. */
  readonly matched: readonly string[];
  /** The named routes an after took because the change points at no page. */
  readonly fallback: readonly string[];
  /** Named routes left out by the fallback's cap. */
  readonly overFallbackCap: readonly string[];
  /** Page routes left out by the cap on one after. */
  readonly overAfterCap: readonly string[];
}

/**
 * Page area routes that load, then the reported routes that load.
 *
 * With `changed` left out (a before, taken before anything changed), the page areas are the ones the
 * task names, in the order it names them. With `changed` given (an after), they follow the change:
 * every page area a changed file falls in, whether the task names it or not, the named ones first. A
 * change that points at no page that way but touches a file a page could show (not only tests, specs,
 * Markdown or CI files: `isUnshownFile`) takes the page areas the task names, at most
 * `NAMED_FALLBACK_MAX`, so the pages its before showed get their after. The reported routes are added
 * to either. An after takes at most `AFTER_ROUTES_MAX` routes, the reported ones kept first. A task
 * that changed nothing, or whose files could not be read (`null`), takes only the reported routes.
 */
export function selectPictureRoutes(input: {
  readonly areas: readonly Pick<AreaDef, 'name' | 'role' | 'route' | 'globs'>[];
  readonly taskAreas: readonly string[];
  readonly reported: readonly string[];
  readonly changed?: readonly string[] | null | undefined;
  readonly covers: (file: string, glob: string) => boolean;
}): PictureSelection {
  const { changed } = input;
  const pages = input.areas.filter((a) => a.role === AreaRole.Page);
  const routesOf = (areas: typeof pages): string[] =>
    areas.flatMap((a) => (a.route !== undefined && pageRouteLoads(a.route) ? [a.route] : []));
  const named = routesOf(
    input.taskAreas.flatMap((name) => pages.find((a) => a.name === name) ?? []),
  );
  const kept = [...new Set(input.reported.filter(pageRouteLoads))];
  let routes = named;
  let matched: string[] = [];
  let fallback: string[] = [];
  let overFallbackCap: string[] = [];
  let overAfterCap: string[] = [];
  if (changed !== undefined) {
    const files = changed ?? [];
    matched = routesOf(pagesShowing(pages, files, input.covers));
    const shown = files.some((file) => !isUnshownFile(file));
    if (matched.length === 0 && shown) {
      fallback = named.slice(0, NAMED_FALLBACK_MAX);
      overFallbackCap = named.slice(NAMED_FALLBACK_MAX);
    }
    const followed =
      matched.length > 0
        ? [
            ...named.filter((r) => matched.includes(r)),
            ...matched.filter((r) => !named.includes(r)),
          ]
        : fallback;
    const unreported = followed.filter((r) => !kept.includes(r));
    const room = Math.max(0, AFTER_ROUTES_MAX - kept.length);
    routes = unreported.slice(0, room);
    overAfterCap = unreported.slice(room);
  }
  const chosen = [...new Set([...routes, ...kept])];
  const leftOut = (dropped: readonly string[]) =>
    [...new Set(dropped)].filter((r) => !chosen.includes(r));
  return {
    routes: chosen,
    matched,
    fallback,
    overFallbackCap: leftOut(overFallbackCap),
    overAfterCap: leftOut(overAfterCap),
  };
}

/**
 * The reported routes a picture takes: each matched again against the page area routes, once, at most
 * `REPORTED_ROUTES_MAX` of them.
 */
export function keptReportedRoutes(
  areaRoutes: readonly string[],
  routes: readonly string[],
): string[] {
  const kept = routes.flatMap((route) => keptRoute(areaRoutes, route) ?? []);
  return [...new Set(kept)].slice(0, REPORTED_ROUTES_MAX);
}
