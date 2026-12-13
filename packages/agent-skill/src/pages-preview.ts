import {
  AreaRole,
  isUnshownFile,
  judgePageRoute,
  keptReportedRoutes,
  pageAreaRoutes,
  pageRouteLoads,
  pagesShowing,
  selectPictureRoutes,
  type AppUrl,
  type AreaDef,
} from '@10db/contracts';

// The routes of a before and an after that 10db would choose for one task, chosen with the daemon's
// own selector, and why an input gives none. A route is not a picture: nothing here says one is taken.

/** Why a route is in the after. */
const From = {
  ChangedFiles: 'changed_files',
  NamedFallback: 'named_fallback',
  Reported: 'reported',
} as const;

const ASSUMPTIONS = [
  'An ordinary task that needs pictures, outside a pass, run in Your folder or a pictured copy.',
  'The before is taken before the task writes anything.',
  'The --file paths are its whole change, deleted files and both names of a rename included, and 10db can read them.',
  "Its run's report_pages accepts the --route routes.",
  'Nothing here checks that the app is ready, that sign-in works, that anything is captured, that a story replays or that the task is dispatched.',
] as const;

const NO_APP = 'The project has no app address, so 10db chooses no before and no after.';
const RUN_CAP = 'A run keeps at most four reported pages, so this one is not kept.';
const FALLBACK_CAP =
  'The named fallback takes at most four pages, so the after leaves this one out.';
const AFTER_CAP =
  'One after takes at most eight routes, reported ones kept first, so this one is left out.';

interface Absent {
  readonly input: string;
  readonly reason: string;
}

/** Whether a page area's route loads as it stands. */
export const loads = (area: AreaDef): boolean =>
  area.route !== undefined && pageRouteLoads(area.route);

/**
 * The preview for a task naming `taskAreas`, in order, that changes `files` and reports `routes`.
 * `covers` is how an area glob reads a file.
 */
export function previewOf(input: {
  readonly appUrl: AppUrl | null;
  readonly areas: readonly AreaDef[];
  readonly taskAreas: readonly string[];
  readonly files: readonly string[];
  readonly routes: readonly string[];
  readonly covers: (file: string, glob: string) => boolean;
}) {
  const { appUrl, areas, taskAreas, covers } = input;
  const files = [...new Set(input.files)];
  const areaRoutes = pageAreaRoutes(areas);
  const reports = [...new Set(input.routes)].map((route) => ({
    route,
    judged: judgePageRoute(appUrl, areaRoutes, route),
  }));
  const accepted = reports.flatMap(({ judged }) => ('page' in judged ? [judged] : []));
  const reported = keptReportedRoutes(
    areaRoutes,
    accepted.map((a) => a.page),
  );
  const refused: Absent[] = reports.flatMap(({ route, judged }) => {
    if ('refusal' in judged) return [{ input: route, reason: judged.refusal }];
    return reported.includes(judged.page) ? [] : [{ input: route, reason: RUN_CAP }];
  });
  if (appUrl === null)
    return {
      assumptions: ASSUMPTIONS,
      before: [],
      after: [],
      afterOnly: [],
      beforeOnly: [],
      absent: [{ input: 'appUrl', reason: NO_APP }, ...refused],
    };

  const task = { areas, taskAreas, covers };
  const before = selectPictureRoutes({ ...task, reported: [] });
  const after = selectPictureRoutes({ ...task, reported, changed: files });
  const areaRouteOf = new Map(accepted.map((a) => [a.page, a.areaRoute]));
  const pageOf = (route: string): string => {
    const areaRoute = areaRouteOf.get(route) ?? route;
    return areas.find((a) => a.role === AreaRole.Page && a.route === areaRoute)?.name ?? '';
  };
  const overCap = [...after.overFallbackCap, ...after.overAfterCap];
  const onlyUnshown = files.every(isUnshownFile);

  /** Why a named area has no route in the after; null when it has one, or a cap's entry says why. */
  const areaReason = (name: string): string | null => {
    const area = areas.find((a) => a.name === name);
    if (area?.role !== AreaRole.Page) return 'It is not a page area, so it gives no route.';
    if (area.route === undefined) return 'It has no route, so it gives no before or after.';
    if (!loads(area))
      return 'Its route alone gives no before or after: report it with the parameter filled in (--route).';
    if (after.routes.includes(area.route) || overCap.includes(area.route)) return null;
    if (files.length === 0) return 'No changed file was given, so the after does not take it.';
    if (after.matched.length > 0)
      return 'The changed files fall in other pages, which the after follows instead.';
    return 'It is in the before only: only tests, specs, Markdown or CI files changed.';
  };

  /** Why a file that falls in no page whose route loads gives the after what it does. */
  const fileReason = (): string => {
    if (after.matched.length > 0)
      return 'It falls in no page whose route loads. Another file does, and the after follows that one.';
    if (onlyUnshown)
      return 'It falls in no page whose route loads, and only tests, specs, Markdown or CI files changed, so the after takes no named page either.';
    if (after.fallback.length > 0)
      return 'It falls in no page whose route loads, so the after falls back to the pages the task names.';
    return 'It falls in no page whose route loads, and the task names no page whose route loads to fall back to.';
  };

  return {
    assumptions: ASSUMPTIONS,
    before: before.routes.map((route) => ({ route, page: pageOf(route) })),
    after: after.routes.map((route) => ({
      route,
      page: pageOf(route),
      from: [
        ...(after.matched.includes(route) ? [From.ChangedFiles] : []),
        ...(after.fallback.includes(route) ? [From.NamedFallback] : []),
        ...(reported.includes(route) ? [From.Reported] : []),
      ],
      paired: before.routes.includes(route),
    })),
    afterOnly: after.routes.filter((r) => !before.routes.includes(r)),
    beforeOnly: before.routes.filter((r) => !after.routes.includes(r)),
    absent: [
      ...refused,
      ...after.overFallbackCap.map((route) => ({ input: route, reason: FALLBACK_CAP })),
      ...after.overAfterCap.map((route) => ({ input: route, reason: AFTER_CAP })),
      ...taskAreas.flatMap((name): Absent[] => {
        const reason = areaReason(name);
        return reason === null ? [] : [{ input: name, reason }];
      }),
      ...(files.length === 0
        ? [
            {
              input: '--file',
              reason: 'No changed file was given, so the after takes only reported routes.',
            },
          ]
        : files
            .filter((file) => !pagesShowing(areas, [file], covers).some(loads))
            .map((file) => ({ input: file, reason: fileReason() }))),
    ],
  };
}
