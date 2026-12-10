import {
  AreaRole,
  globsOverlap,
  pageLabel,
  titleCase,
  type AreaDef,
  type PageRow,
} from '@10db/contracts';

// Workbench setup: how the new pages are grouped and described in words. Pure, so the modal only draws.

export interface PageGroup {
  readonly key: string;
  /** "App", "Internal", "Site". */
  readonly title: string;
  /** Where its pages live: "/app/…", none for the rest. */
  readonly prefix: string | null;
  readonly pages: readonly PageRow[];
}

/** The built-in groups are keyed apart from a route segment that is named alike. */
const SITE = ':site';
const OTHER = ':other';

const segmentsOf = (route: string): string[] =>
  route.split('/').filter((s) => s !== '' && !s.startsWith('[') && !s.startsWith('('));

/**
 * The pages gathered by where they live: the first segment of their route when two or more pages sit
 * below it ("App" for `/app/…`), the rest as the site's own pages, those with no route as Other.
 */
export function groupPages(pages: readonly PageRow[]): PageGroup[] {
  const below = new Map<string, number>();
  for (const page of pages) {
    const [first, second] = segmentsOf(page.route ?? '');
    if (first !== undefined && second !== undefined) below.set(first, (below.get(first) ?? 0) + 1);
  }
  const groups = new Map<string, { title: string; prefix: string | null; pages: PageRow[] }>();
  for (const page of pages) {
    const [first, second] = segmentsOf(page.route ?? '');
    const own =
      page.route === undefined
        ? { key: OTHER, title: 'Other', prefix: null }
        : first !== undefined && second !== undefined && (below.get(first) ?? 0) > 1
          ? { key: first, title: titleCase(first), prefix: `/${first}/…` }
          : { key: SITE, title: 'Site', prefix: null };
    const group = groups.get(own.key) ?? { title: own.title, prefix: own.prefix, pages: [] };
    group.pages.push(page);
    groups.set(own.key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, ...group }))
    .sort((a, b) => Number(a.key === OTHER) - Number(b.key === OTHER));
}

/** The page's own folder and how many more files and folders its code holds. */
export function filesOf(page: PageRow): { folder: string; more: number } {
  return { folder: page.folders[0] ?? '', more: Math.max(0, page.folders.length - 1) };
}

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/**
 * The primary button: "Add 22 Pages" for the pages ticked, "Rename 3 Pages" when a rename is what is
 * offered, "Apply" when only splits or settings change.
 */
export function applyLabel(added: number, renamed = 0): string {
  if (added > 0) return `Add ${plural(added, 'Page', 'Pages')}`;
  return renamed > 0 ? `Rename ${plural(renamed, 'Page', 'Pages')}` : 'Apply';
}

/** A page the project has whose name the rebuild changes. */
export interface Rename {
  readonly from: string;
  readonly to: string;
}

/** The pages the project has that the list `next` reads by another name. */
export function renamesOf(current: readonly AreaDef[], next: readonly AreaDef[]): Rename[] {
  return next.flatMap((area) => {
    const was = current.find((a) => a.role === AreaRole.Page && a.name === area.name);
    if (was === undefined || area.role !== AreaRole.Page) return [];
    const [from, to] = [pageLabel(was), pageLabel(area)];
    return from === to ? [] : [{ from, to }];
  });
}

const SHOWN_REPLACED = 3;

/**
 * What the rebuild will change, in words: "Adds 22 pages. App becomes its 14 pages. Renames 5 pages."
 * An area the new list no longer has is said to become the new pages that sit over its files.
 */
export function changeSentence(
  current: readonly AreaDef[],
  next: readonly AreaDef[],
  added: readonly string[],
): string {
  const parts: string[] = [];
  if (added.length > 0) parts.push(`Adds ${plural(added.length, 'page', 'pages')}.`);
  const fresh = next.filter((a) => added.includes(a.name));
  const replaced = current
    .filter(
      (a) =>
        a.role !== AreaRole.Page && a.catchAll !== true && !next.some((n) => n.name === a.name),
    )
    .flatMap((area) => {
      const into = fresh.filter((p) =>
        p.globs.some((g) => area.globs.some((other) => globsOverlap(g, other))),
      );
      return into.length === 0
        ? []
        : [`${titleCase(area.name)} becomes its ${plural(into.length, 'page', 'pages')}.`];
    });
  parts.push(...replaced.slice(0, SHOWN_REPLACED));
  if (replaced.length > SHOWN_REPLACED)
    parts.push(`${String(replaced.length - SHOWN_REPLACED)} more areas are replaced the same way.`);
  const renamed = renamesOf(current, next).length;
  if (renamed > 0) parts.push(`Renames ${plural(renamed, 'page', 'pages')}.`);
  const shape = (a: AreaDef) =>
    JSON.stringify([[...a.globs].sort(), a.role, a.route, a.label, a.catchAll]);
  const updated = next.filter((a) => {
    const was = current.find((c) => c.name === a.name);
    return was !== undefined && shape(was) !== shape(a);
  }).length;
  if (parts.length === 0 && updated > 0) parts.push(`Updates ${plural(updated, 'area', 'areas')}.`);
  return parts.join(' ');
}
