import type { AreaDef } from './entities';
import { AreaRole } from './page-areas';
import { PageRoute, routeUrl } from './task-screens';
import type { AppUrl } from './app-url';

// The pure decisions about pages, shared by the daemon and the 10db-task CLI so that what an agent is
// told a route or a file does is what 10db does with it. Nothing here reads a file or a process.

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10 "Which pages": the
// browser loads a route an agent reports signed in as the builder's dev login, so it loads one only as
// a page area's route, never any path the agent names: each parameter segment (`[id]`, `[...slug]`,
// `:id`) filled with one plain value that no page area's route uses as a literal segment at that depth,
// the reported query dropped and the area route's own query kept.

/** An area route's segment that stands for a value: Next's `[id]` and `[...slug]`, or `:id`. */
const isParameter = (segment: string): boolean => segment.includes('[') || segment.startsWith(':');

/** A value a parameter may take: plain letters, digits, `_` and `-`, so it can never reach another path. */
const PARAMETER_VALUE = /^[A-Za-z0-9_-]{1,64}$/;

const pathOf = (route: string): string[] => (route.split('?')[0] ?? '').split('/').slice(1);

/**
 * The route the browser loads for `route`, and the page area route among `areaRoutes` it is one of;
 * null when it is none. Its query is dropped and the matching area route's own query kept.
 */
export function keptAreaRoute(
  areaRoutes: readonly string[],
  route: string,
): { readonly page: string; readonly areaRoute: string } | null {
  const got = pathOf(route);
  // A value equal to a literal segment of any page at the same depth may be that page, not a value.
  const literals = areaRoutes.flatMap((r) =>
    pathOf(r).flatMap((segment, depth) =>
      isParameter(segment) ? [] : [`${String(depth)}:${segment}`],
    ),
  );
  for (const areaRoute of areaRoutes) {
    const want = pathOf(areaRoute);
    if (want.length !== got.length) continue;
    const matches = want.every((segment, depth) => {
      const value = got[depth] ?? '';
      return isParameter(segment)
        ? PARAMETER_VALUE.test(value) && !literals.includes(`${String(depth)}:${value}`)
        : value === segment;
    });
    if (!matches) continue;
    const query = areaRoute.includes('?') ? areaRoute.slice(areaRoute.indexOf('?')) : '';
    return { page: `/${got.join('/')}${query}`, areaRoute };
  }
  return null;
}

/**
 * The route the browser loads for `route`, when it is one of the page area routes `areaRoutes`; null
 * otherwise. Its query is dropped and the matching area route's own query kept.
 */
export function keptRoute(areaRoutes: readonly string[], route: string): string | null {
  return keptAreaRoute(areaRoutes, route)?.page ?? null;
}

/** The routes of the project's page areas. */
export function pageAreaRoutes(areas: readonly Pick<AreaDef, 'role' | 'route'>[]): string[] {
  return areas.flatMap((a) => (a.role === AreaRole.Page && a.route !== undefined ? [a.route] : []));
}

/** A route the browser can load as it stands: a path with no parameter segment (`[id]`, `:id`). */
export const pageRouteLoads = (route: string): boolean =>
  PageRoute.safeParse(route).success &&
  !route
    .split('?')[0]
    ?.split('/')
    .some((segment) => segment.includes('[') || segment.startsWith(':'));

/**
 * What report_pages makes of one route on its own: the route the browser loads and the page area route
 * it is one of, or why it is refused. The cap on how many a turn or run keeps is the caller's.
 */
export function judgePageRoute(
  appUrl: AppUrl | null,
  areaRoutes: readonly string[],
  route: string,
): { readonly page: string; readonly areaRoute: string } | { readonly refusal: string } {
  if (appUrl === null)
    return { refusal: 'This project has no app address, so 10db takes no pictures of it.' };
  if (!PageRoute.safeParse(route).success || routeUrl(appUrl, route) === null)
    return {
      refusal:
        'Not a path on the app: a route starts with one /, such as /people/42 or /people?tab=all, with no host, #, \\ or space.',
    };
  if (!pageRouteLoads(route))
    return {
      refusal: 'Name the route with its parameter filled in, such as /people/42, not /people/[id].',
    };
  return (
    keptAreaRoute(areaRoutes, route) ?? {
      refusal: `This is not a page area's route, so 10db does not load it: name a page area's route, each parameter one plain value of letters, digits, _ or - (${areaRoutes.join(', ') || 'this project has none'}).`,
    }
  );
}

/**
 * The page areas some file of `files` falls in, as `covers` reads an area glob: the pages an after
 * follows a change to.
 */
export function pagesShowing<A extends Pick<AreaDef, 'role' | 'globs'>>(
  areas: readonly A[],
  files: readonly string[],
  covers: (file: string, glob: string) => boolean,
): A[] {
  return areas.filter(
    (a) =>
      a.role === AreaRole.Page && files.some((file) => a.globs.some((glob) => covers(file, glob))),
  );
}

/** A file no page shows: a test, a snapshot, an end-to-end spec, Markdown about the code, or CI configuration. */
const UNSHOWN = [
  /\.(test|spec)s?\.[^/]+$/,
  /_(test|spec)\.(go|rb|py|exs?|dart)$/,
  /(^|\/)(__tests__|__mocks__|__snapshots__|e2e)\//,
  // pytest's layout: anything in a tests folder, and a module it collects or loads by name anywhere.
  /(^|\/)tests?\/(?:[^/]+\/)*[^/]+\.py$/,
  /(^|\/)(test_[^/]*|tests|conftest)\.py$/,
  /\.md$/i,
  /(^|\/)(README|CHANGELOG)(\.(rst|adoc|txt))?$/i,
  /(^|\/)\.(github|circleci|buildkite)\//,
  /(^|\/)\.gitlab-ci\.ya?ml$/,
];

/** Whether a change to `path` can show on no page: it checks the app, explains it or builds it. */
export const isUnshownFile = (path: string): boolean => UNSHOWN.some((p) => p.test(path));

/** How a path's spelling is folded the way the file system folds it, so `.GIT` is `.git` where it is. */
type FoldPath = (text: string) => string;

/**
 * Whether a path has a `.git` part, in any letter case `fold` folds: a repository's git state (a
 * `.git` folder or a submodule's gitfile), at any depth.
 */
export function hasGitPartIn(path: string, fold: FoldPath): boolean {
  return path.split(/[\\/]/).some((part) => fold(part) === '.git');
}

/** Stands in for a dot while an area glob is matched, so `*`, `?` and `**` read a dot name like any other. */
const DOT = '';

/**
 * Whether an area glob covers `path`. Node's `matchesGlob` has no `dot` option and lets no `*` or
 * `**` match a name that starts with a dot, so both sides are matched with every dot swapped for a
 * private-use character: `**` then covers `.gitignore` and `.github/**` while `.github` stays literal.
 * A path with a `.git` part is in no area, so a claim never reaches git internals (hooks, config).
 * The matcher and the folding are the caller's: this module reads no node built-in.
 */
export function areaGlobCovers(
  path: string,
  glob: string,
  platform: {
    readonly matchesGlob: (path: string, glob: string) => boolean;
    readonly fold: FoldPath;
  },
): boolean {
  if (hasGitPartIn(path, platform.fold)) return false;
  if (path.includes(DOT) || glob.includes(DOT)) return platform.matchesGlob(path, glob);
  return platform.matchesGlob(path.replaceAll('.', DOT), glob.replaceAll('.', DOT));
}
