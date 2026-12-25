import {
  areaLabel,
  isWithin,
  KnowledgeScope,
  partsOfArea,
  partsOfRecord,
  partsRelate,
  type AreaDef,
  type KnowledgeTags,
  type ProjectPart,
  type ProjectPartsDto,
  type RepoPath,
  type RepoPathsDto,
  type TaggedRecord,
} from '@10db/contracts';
import type { TreeNodeData } from '@mantine/core';

// Where in a project Knowledge is looked at: all of it, what is for the whole project rather than a part of
// it, or one part of the repository. A place is a node of the tree beside the lists: a part is its path, and
// the two others start with a slash, which no path does.

export const ALL_RECORDS = '/all';
export const EVERYWHERE = '/everywhere';
/** The heading over the parts records name that are no longer in the repository. */
export const GONE = '/gone';
/** The heading over the folders and files a search found that the tree doesn't show. */
export const FOUND = '/found';
/** The line that says a folder holds more than it lists. */
const MORE = '/more:';

/** Whether a node of the tree only says something, and is no place to choose. */
export const isHeading = (value: string): boolean =>
  value === GONE || value === FOUND || value.startsWith(MORE);

/** The part a place is, or null for the places that are none. */
export const partAt = (place: string): string | null => (place.startsWith('/') ? null : place);

/** What the tree shows below its parts, down to a file: the folders opened so far, and what a search found. */
export interface BelowParts {
  readonly opened: ReadonlyMap<string, RepoPathsDto>;
  readonly found: readonly RepoPath[];
}
export const NOTHING_BELOW: BelowParts = { opened: new Map(), found: [] };

const lastName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

type Listed = Pick<ProjectPart, 'path' | 'name' | 'parent' | 'file'>;

/** The parts, then what the opened folders hold, then the chosen paths that neither shows, under what holds them. */
function listed(
  parts: readonly ProjectPart[],
  { opened, found }: BelowParts,
  chosen: readonly string[],
): ReadonlyMap<string, Listed> {
  const all = new Map<string, Listed>(parts.map((p) => [p.path, p]));
  for (const [parent, { paths }] of opened)
    for (const { path, file } of paths)
      if (!all.has(path)) all.set(path, { path, name: lastName(path), parent, file });
  for (const path of chosen) {
    if (all.has(path)) continue;
    const holder = [...all.values()]
      .filter((p) => !p.file && isWithin(path, p.path))
      .reduce<Listed | null>(
        (best, p) => (best === null || p.path.length > best.path.length ? p : best),
        null,
      );
    const parent = holder?.path ?? null;
    // Until its folder or a search says which it is, a name with an ending is a file's.
    const file = found.find((p) => p.path === path)?.file ?? /[^/]\.[^/]+$/.test(path);
    all.set(path, { path, name: parent === null ? path : lastName(path), parent, file });
  }
  return all;
}

/**
 * The repository's parts as nodes, each holding its own and, once opened, the folders and files in it that are no
 * part. What a search found and nothing else shows comes last, under its own heading.
 */
export function partNodes(
  parts: readonly ProjectPart[],
  below: BelowParts = NOTHING_BELOW,
  chosen: readonly string[] = [],
): TreeNodeData[] {
  const all = listed(parts, below, chosen);
  const held = Map.groupBy(all.values(), (p) => p.parent);
  const under = (parent: string | null): TreeNodeData[] =>
    (held.get(parent) ?? []).map((p) => {
      if (p.file) return { value: p.path, label: p.name };
      const more = below.opened.get(p.path)?.more ?? 0;
      const children = [
        ...under(p.path),
        ...(more === 0
          ? []
          : [{ value: `${MORE}${p.path}`, label: `${String(more)} more, by name` }]),
      ];
      return {
        value: p.path,
        label: p.name,
        ...(children.length > 0 ? { children } : { hasChildren: !below.opened.has(p.path) }),
      };
    });
  const found = below.found.filter((p) => !all.has(p.path));
  return [
    ...under(null),
    ...(found.length === 0
      ? []
      : [
          {
            value: FOUND,
            label: 'Files and Folders',
            children: found.map(({ path }) => ({
              value: path,
              label: folderOf(path) === '' ? path : `${lastName(path)} · ${folderOf(path)}`,
            })),
          },
        ]),
  ];
}

/** Whether any record names a part; until one does, the whole project's records are all of them. */
export const anyNamesPart = (records: readonly TaggedRecord[]): boolean =>
  records.some((r) => partsOfRecord(r).length > 0);

/**
 * The places a list can be narrowed to: the whole project's own records, the repository's parts and the parts
 * that are gone. The whole project is left out while it would hold the same records as no narrowing at all.
 */
export function placeNodes(
  tree: ProjectPartsDto,
  records: readonly TaggedRecord[],
  place: string,
  below: BelowParts = NOTHING_BELOW,
): TreeNodeData[] {
  const part = partAt(place);
  return [
    ...(anyNamesPart(records) || place === EVERYWHERE
      ? [{ value: EVERYWHERE, label: 'Whole Project' }]
      : []),
    ...partNodes(tree.parts, below, part === null || tree.gone.includes(part) ? [] : [part]),
    ...(tree.gone.length > 0
      ? [
          {
            value: GONE,
            label: 'No Longer There',
            children: tree.gone.map((path) => ({ value: path, label: path })),
          },
        ]
      : []),
  ];
}

/** A path as it is pasted from an editor or a terminal, as the repository spells it: no checkout, no line number. */
export function typedPath(text: string, repoPath: string): string {
  const typed = text.trim();
  return (typed.startsWith(`${repoPath}/`) ? typed.slice(repoPath.length + 1) : typed)
    .replace(/^\.\//, '')
    .replace(/(:\d+){1,2}$/, '')
    .replace(/\/+$/, '');
}

/** Finds a part, a folder or a file by its name or by its path. */
export const partFinder =
  (repoPath: string) =>
  (query: string, node: TreeNodeData): boolean =>
    `${typeof node.label === 'string' ? node.label : ''} ${node.value}`
      .toLowerCase()
      .includes(typedPath(query, repoPath).toLowerCase());

/** What a part is called: its name in the tree, else the end of its path. */
export function partName(path: string, parts: readonly ProjectPart[]): string {
  return parts.find((p) => p.path === path)?.name ?? lastName(path);
}

/** What several parts are called side by side: two of one name also say what holds them, "Desktop › Evals". */
export function partNames(paths: readonly string[], parts: readonly ProjectPart[]): string[] {
  const names = paths.map((path) => partName(path, parts));
  return paths.map((path, i) => {
    const name = names[i] ?? path;
    const part = parts.find((p) => p.path === path);
    const holder = part === undefined ? folderOf(path) || null : part.parent;
    return holder === null || names.indexOf(name) === names.lastIndexOf(name)
      ? name
      : `${partName(holder, parts)} › ${name}`;
  });
}

/** The parts that hold `path`, broadest first, ending with itself. */
export function trailTo(path: string, parts: readonly ProjectPart[]): ProjectPart[] {
  return parts
    .filter((p) => isWithin(path, p.path))
    .toSorted((a, b) => a.path.length - b.path.length);
}

/** Whether a record that names `named` (none is everywhere) is at a place: in it, or around it. */
function isAt(place: string, named: readonly string[]): boolean {
  if (place === ALL_RECORDS) return true;
  if (place === EVERYWHERE) return named.length === 0;
  return named.some((part) => partsRelate(part, place));
}

/** How many of `records` are at a place. A lost one, of an area that is gone, is only among all of them. */
export const countAt = (place: string, records: readonly TaggedRecord[]): number =>
  records.filter((r) => (r.lost ? place === ALL_RECORDS : isAt(place, partsOfRecord(r)))).length;

/** The daemon's rule for a list at a place, for the proposals the browser narrows itself. */
export function recordIsAt(
  place: string,
  record: {
    readonly scope: KnowledgeScope;
    readonly area: string | null;
    readonly tags: KnowledgeTags;
  },
  areas: readonly AreaDef[],
): boolean {
  const area =
    record.scope === KnowledgeScope.Area ? areas.find((a) => a.name === record.area) : undefined;
  return isAt(
    place,
    partsOfRecord({ tags: record.tags, areaParts: area === undefined ? [] : partsOfArea(area) }),
  );
}

/** How many of the recent changes touched any of `paths`. */
export function changesIn(paths: readonly string[], tree: ProjectPartsDto): number {
  return new Set(tree.parts.filter((p) => paths.includes(p.path)).flatMap((p) => p.changes)).size;
}

/** Below this many changes the history is too short to say which parts are busy. */
const ENOUGH_CHANGES = 20;
/** A part this share of the recent changes touched is busy. */
const BUSY_SHARE = 0.1;

/** Whether so much of the recent work was in a part that having no record about it is worth a mark. */
export const isBusy = (part: ProjectPart, recentChanges: number): boolean =>
  recentChanges >= ENOUGH_CHANGES && part.changes.length >= recentChanges * BUSY_SHARE;

/** What a record's places are called, by the path or area each is: its parts, or an area's record's area. */
export function placesOf(
  record: {
    readonly scope: KnowledgeScope;
    readonly area: string | null;
    readonly tags: KnowledgeTags;
  },
  parts: readonly ProjectPart[],
  areas: readonly AreaDef[],
): { readonly id: string; readonly name: string }[] {
  if (record.scope === KnowledgeScope.Area && record.area !== null)
    return [{ id: record.area, name: areaLabel(record.area, areas) }];
  const names = partNames(record.tags.parts, parts);
  return record.tags.parts.map((path, i) => ({ id: path, name: names[i] ?? path }));
}
