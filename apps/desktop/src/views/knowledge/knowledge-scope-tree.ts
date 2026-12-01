import { KnowledgeScope } from '@10db/contracts';
import type { TreeNodeData } from '@mantine/core';

// The Scope filter is a tree whose every level has a leaf of its own, so each scope can be picked alone:
//
//   All Projects
//     Every Project        (`you`: the records of every project)
//     <the project>
//       Project-Wide       (`project`: the project's own records)
//       one leaf per area  (`area:<name>`)
//
// The two parents have values of their own, which the tree reports when everything under them is ticked.

const ALL_PROJECTS_NODE = 'tree:all';
const PROJECT_NODE = 'tree:project';
const AREA_PREFIX = 'area:';

const areaValue = (name: string): string => `${AREA_PREFIX}${name}`;

/** The tree for a project and the areas a record can be scoped to. */
export function scopeTree(projectName: string, areas: readonly string[]): TreeNodeData[] {
  return [
    {
      value: ALL_PROJECTS_NODE,
      label: 'All Projects',
      children: [
        { value: KnowledgeScope.You, label: 'Every Project' },
        {
          value: PROJECT_NODE,
          label: projectName,
          children: [
            { value: KnowledgeScope.Project, label: 'Project-Wide' },
            ...areas.map((name) => ({ value: areaValue(name), label: name })),
          ],
        },
      ],
    },
  ];
}

/** Whether a node is a parent in the tree, which a pill draws as a folder. */
export const isParentNode = (value: string): boolean =>
  value === ALL_PROJECTS_NODE || value === PROJECT_NODE;

/** The scopes and areas a ticked tree narrows a list to; both empty is any scope. */
export interface ScopeNarrowing {
  readonly scopes: readonly KnowledgeScope[];
  readonly areas: readonly string[];
}

/**
 * What the ticked nodes mean. The tree reports the topmost fully ticked nodes. All Projects is every
 * record, so no narrowing; the project is its Project-Wide records and every area's, whatever areas it
 * has (`area` with no names is every area); a leaf is itself. Values the tree does not hold (an area
 * removed since) are dropped.
 */
export function scopeNarrowing(
  picked: readonly string[],
  areas: readonly string[],
): ScopeNarrowing {
  const known = new Set<string>([
    ALL_PROJECTS_NODE,
    PROJECT_NODE,
    KnowledgeScope.You,
    KnowledgeScope.Project,
    ...areas.map(areaValue),
  ]);
  const held = picked.filter((value) => known.has(value));
  if (held.includes(ALL_PROJECTS_NODE)) return { scopes: [], areas: [] };
  const scopes = new Set<KnowledgeScope>();
  const named = new Set<string>();
  for (const value of held) {
    if (value === KnowledgeScope.You) scopes.add(KnowledgeScope.You);
    else if (value === KnowledgeScope.Project) scopes.add(KnowledgeScope.Project);
    else if (value === PROJECT_NODE) {
      scopes.add(KnowledgeScope.Project);
      scopes.add(KnowledgeScope.Area);
    } else named.add(value.slice(AREA_PREFIX.length));
  }
  return { scopes: [...scopes], areas: [...named] };
}

/** Whether a narrowing names anything. */
export const isNarrowing = (n: ScopeNarrowing): boolean =>
  n.scopes.length > 0 || n.areas.length > 0;

/**
 * Whether a record is among those the narrowing names, by the daemon's rule: named areas take their
 * records, and `area` among the scopes with none named takes every area's. No narrowing names all.
 */
export function inScope(
  n: ScopeNarrowing,
  record: { readonly scope: KnowledgeScope; readonly area: string | null },
): boolean {
  if (!isNarrowing(n)) return true;
  if (record.scope === KnowledgeScope.Area)
    return n.areas.length > 0
      ? record.area !== null && n.areas.includes(record.area)
      : n.scopes.includes(KnowledgeScope.Area);
  return n.scopes.includes(record.scope);
}
