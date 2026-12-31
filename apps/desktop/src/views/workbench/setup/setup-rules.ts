import {
  AreaRole,
  globsOverlap,
  splitsOf,
  withoutPages,
  withSplits,
  type AreaDef,
  type PageRow,
  type ProjectDto,
  type ProjectPatch,
  type WorkbenchSetupDto,
} from '@10db/contracts';
import { renamesOf } from './setup-groups';

/** Two areas the same in every field, globs in any order. */
const sameArea = (one: AreaDef, other: AreaDef): boolean =>
  one.name === other.name &&
  one.globs.length === other.globs.length &&
  one.globs.every((g) => other.globs.includes(g)) &&
  (one.role ?? null) === (other.role ?? null) &&
  (one.route ?? null) === (other.route ?? null) &&
  (one.label ?? null) === (other.label ?? null) &&
  (one.catchAll ?? false) === (other.catchAll ?? false);

/** Whether `next` is another list than `current`, the order of either aside. */
export function areasChanged(next: readonly AreaDef[], current: readonly AreaDef[]): boolean {
  return next.length !== current.length || next.some((a) => !current.some((b) => sameArea(a, b)));
}

/** The pages the repository has that the project lacks, less those the builder left out before. */
export function newPagesOf(setup: WorkbenchSetupDto, leftOut: readonly string[]): PageRow[] {
  return setup.areas.pages.filter((page) => !leftOut.includes(page.name));
}

/**
 * The project's areas with the setup's page labels and nothing else changed, when a rename is all
 * the rebuild offers: no page it counts as new, and past the pages left out before, no other
 * difference from `current`. Null when it offers more, or no page reads by another name.
 */
export function relabelOf(
  setup: WorkbenchSetupDto,
  current: readonly AreaDef[],
  leftOut: readonly string[],
): AreaDef[] | null {
  if (newPagesOf(setup, leftOut).length > 0) return null;
  // A page unticked in setup was saved folded into a plain area, which stays; one dismissed was not.
  const folded = setup.areas.pages
    .filter((page) => page.was === undefined)
    .map((page) => page.name)
    .filter((name) => current.some((area) => area.name === name && area.role !== AreaRole.Page));
  const rest = withoutPages(setup.areas.proposed, folded, setup.areas.pages).flatMap(
    (area): AreaDef[] => {
      if (folded.includes(area.name)) return [area];
      const row = setup.areas.pages.find((page) => page.name === area.name);
      if (row === undefined) return [area];
      return row.was === undefined ? [] : [row.was];
    },
  );
  const renamed = current.map((area) => {
    const label = rest.find((a) => a.name === area.name)?.label;
    return label === undefined ? area : { ...area, label };
  });
  return areasChanged(renamed, rest) || renamesOf(current, renamed).length === 0 ? null : renamed;
}

/**
 * The setup as it stands once `saved` is the project: a new page that is now one of its page areas, or
 * that it leaves out, is no longer new (the daemon's rule in `folders/rebuild-areas.ts`).
 */
export function settledSetup(
  setup: WorkbenchSetupDto,
  saved: Pick<ProjectDto, 'areas' | 'leftOutPages'>,
): WorkbenchSetupDto {
  const settled = (name: string) =>
    saved.leftOutPages.includes(name) ||
    saved.areas.some((area) => area.role === AreaRole.Page && area.name === name);
  return {
    ...setup,
    areas: { ...setup.areas, pages: setup.areas.pages.filter((page) => !settled(page.name)) },
  };
}

/**
 * What the picker's Set Up badge counts once the project has pages: the new pages not left out, and
 * the settings.
 */
export function setUpCount(setup: WorkbenchSetupDto, leftOut: readonly string[]): number {
  const splits = setup.areas.splits.filter((row) => !leftOut.includes(row.from));
  return newPagesOf(setup, leftOut).length + splits.length + setup.settings.length;
}

/**
 * The pages left out after Apply: those left out before, less each new page ticked, plus each new
 * page unticked. A name the setup no longer finds stays as it was.
 */
export function leftOutAfter(
  setup: WorkbenchSetupDto,
  leftOut: readonly string[],
  untickedPages: readonly string[],
): string[] {
  const offered = [
    ...setup.areas.pages.map((page) => page.name),
    ...setup.areas.splits.map((row) => row.from),
  ];
  const ticked = offered.filter((name) => !untickedPages.includes(name));
  return [
    ...leftOut.filter((name) => !ticked.includes(name)),
    ...untickedPages.filter((name) => offered.includes(name) && !leftOut.includes(name)),
  ];
}

/** The list Apply saves: the rebuilt areas when `rebuildAreas` changes them, else the project's own, with each ticked split applied. */
export function areasAfter(
  setup: WorkbenchSetupDto,
  current: readonly AreaDef[],
  unticked: readonly string[],
  rebuildAreas: boolean,
): AreaDef[] {
  const rebuilt = withoutPages(setup.areas.proposed, unticked, setup.areas.pages);
  const base = rebuildAreas && areasChanged(rebuilt, current) ? rebuilt : current;
  return withSplits(base, setup.areas.splits, unticked);
}

/**
 * The one `PATCH /projects/:id` Apply sends: the areas (`areasAfter`) with the ticked splits, whose
 * open tasks the daemon retags in the same write; the pages and splits left out from now on
 * (`leftOutAfter`, sent on its own too, only when it changes); and the ticked settings as edited
 * (`settingsPatch`); null when it changes nothing. `untickedPages` holds unticked pages and splits.
 */
export function setupPatch(
  setup: WorkbenchSetupDto,
  current: readonly AreaDef[],
  untickedPages: readonly string[],
  settings: ProjectPatch,
  rebuildAreas = true,
  leftOut: readonly string[] = [],
): ProjectPatch | null {
  const patch: ProjectPatch = { ...settings };
  const areas = areasAfter(setup, current, untickedPages, rebuildAreas);
  if (areasChanged(areas, current)) {
    patch.areas = areas;
    const splits = splitsOf(setup.areas.splits, untickedPages).filter((split) =>
      current.some((a) => a.name === split.from),
    );
    if (splits.length > 0) patch.areaSplits = splits;
  }
  // A page comes off the list only by being made, which takes the rebuild.
  const held = rebuildAreas
    ? []
    : setup.areas.pages.map((page) => page.name).filter((name) => leftOut.includes(name));
  const next = leftOutAfter(setup, leftOut, [...untickedPages, ...held]);
  if (next.length !== leftOut.length || next.some((name) => !leftOut.includes(name)))
    patch.leftOutPages = next;
  return Object.keys(patch).length === 0 ? null : { ...patch, workbenchRevision: setup.revision };
}

/** What adding found pages straight from the start page does. */
export interface AddedPages {
  /** The one `PATCH` to send; null when the areas would not change. */
  readonly patch: ProjectPatch | null;
  /** The project's pages that only held folders of screens and are shared code now. */
  readonly folded: readonly AreaDef[];
  /** The named pages left out, each with the project's page that holds part of its screen. */
  readonly refused: readonly { readonly page: AreaDef; readonly holder: AreaDef }[];
}

const isPage = (area: AreaDef): boolean => area.role === AreaRole.Page;

/** Whether one of `area`'s globs is a folder above what `glob` names. */
const holdsAbove = (area: AreaDef, glob: string): boolean =>
  area.globs.some((g) => g.endsWith('/**') && g !== glob && glob.startsWith(g.slice(0, -2)));

/**
 * Adds the named new pages to the project's own areas and changes no other area, but one: a page that holds the whole
 * screen of an added one below it is a folder of screens, so it becomes shared code with the same globs, as the full
 * rebuild makes it (`rebuildAreas`). Any other page keeps its files: an added page gives up code outside its screen
 * that one holds, and is refused when one holds part of its screen, which is a page's first glob. The left-out list
 * is kept as it is; the full rebuild stays in the setup dialog.
 */
export function addPages(
  setup: WorkbenchSetupDto,
  current: readonly AreaDef[],
  names: readonly string[],
): AddedPages {
  const wanted = setup.areas.proposed.filter((area) => isPage(area) && names.includes(area.name));
  const others = current.filter((area) => !wanted.some((page) => page.name === area.name));
  const folded = others.filter(
    (area) =>
      isPage(area) &&
      wanted.some(({ globs: [screen] }) => screen !== undefined && holdsAbove(area, screen)),
  );
  const holders = others.filter((area) => isPage(area) && !folded.includes(area));
  const added: AreaDef[] = [];
  const refused: { page: AreaDef; holder: AreaDef }[] = [];
  for (const page of wanted) {
    const holderOf = (glob: string) =>
      holders.find((area) => area.globs.some((g) => globsOverlap(glob, g)));
    const [screen] = page.globs;
    const holder = screen === undefined ? undefined : holderOf(screen);
    if (holder === undefined)
      added.push({ ...page, globs: page.globs.filter((g) => holderOf(g) === undefined) });
    else refused.push({ page, holder });
  }
  const areas = [
    ...others.map((area): AreaDef => {
      if (!folded.includes(area)) return area;
      const { name, globs, catchAll } = area;
      return {
        name,
        globs,
        role: AreaRole.Shared,
        ...(catchAll === undefined ? {} : { catchAll }),
      };
    }),
    ...current.filter((area) => refused.some(({ page }) => page.name === area.name)),
    ...added,
  ];
  return {
    patch: areasChanged(areas, current) ? { areas, workbenchRevision: setup.revision } : null,
    folded,
    refused,
  };
}

/** The `PATCH` that leaves a new page out, so the start page and the setup stop offering it. */
export function dismissPagePatch(setup: WorkbenchSetupDto, name: string): ProjectPatch {
  const leftOut = setup.current.leftOutPages;
  return {
    workbenchRevision: setup.revision,
    leftOutPages: leftOut.includes(name) ? [...leftOut] : [...leftOut, name],
  };
}
