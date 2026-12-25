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

/** The part a place is, or null for the places that are none. */
export const partAt = (place: string): string | null => (place.startsWith('/') ? null : place);

/** The nodes of the parts under `parent`, each holding its own. */
export function partNodes(
  parts: readonly ProjectPart[],
  parent: string | null = null,
): TreeNodeData[] {
  return parts
    .filter((p) => p.parent === parent)
    .map((p) => {
      const children = partNodes(parts, p.path);
      return { value: p.path, label: p.name, ...(children.length > 0 ? { children } : {}) };
    });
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
): TreeNodeData[] {
  return [
    ...(anyNamesPart(records) || place === EVERYWHERE
      ? [{ value: EVERYWHERE, label: 'Whole Project' }]
      : []),
    ...partNodes(tree.parts),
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

/** Finds a part by its name or by its path. */
export const partMatches = (query: string, node: TreeNodeData): boolean => {
  const q = query.trim().toLowerCase();
  return `${typeof node.label === 'string' ? node.label : ''} ${node.value}`
    .toLowerCase()
    .includes(q);
};

/** What a part is called: its name in the tree, else the end of its path. */
export function partName(path: string, parts: readonly ProjectPart[]): string {
  return parts.find((p) => p.path === path)?.name ?? path.slice(path.lastIndexOf('/') + 1);
}

/** What several parts are called side by side: two of one name also say what holds them, "Desktop › Evals". */
export function partNames(paths: readonly string[], parts: readonly ProjectPart[]): string[] {
  const names = paths.map((path) => partName(path, parts));
  return paths.map((path, i) => {
    const name = names[i] ?? path;
    const holder = parts.find((p) => p.path === path)?.parent ?? null;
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

/** How many of `records` are at a place. */
export const countAt = (place: string, records: readonly TaggedRecord[]): number =>
  records.filter((r) => isAt(place, partsOfRecord(r))).length;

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
