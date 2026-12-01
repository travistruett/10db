import { KnowledgeScope } from '@10db/contracts';
import type { TreeNodeData } from '@mantine/core';

// The Scope filter is a tree: All Projects (scope You) holds this project (scope Project), which holds
// one leaf per area. A node's value is `you`, `project` or `area:<name>`.

const AREA_PREFIX = 'area:';

const areaValue = (name: string): string => `${AREA_PREFIX}${name}`;

/** The tree: All Projects, then the project, then its areas. */
export function scopeTree(
  projectName: string,
  areas: readonly string[],
  allProjectsLabel: string,
): TreeNodeData[] {
  return [
    {
      value: KnowledgeScope.You,
      label: allProjectsLabel,
      children: [
        {
          value: KnowledgeScope.Project,
          label: projectName,
          children: areas.map((name) => ({ value: areaValue(name), label: name })),
        },
      ],
    },
  ];
}

/** The scopes and areas a ticked tree narrows a list to; empty lists are any scope. */
export interface ScopeNarrowing {
  readonly scopes: readonly KnowledgeScope[];
  readonly areas: readonly string[];
}

/**
 * What the ticked nodes mean. The tree reports the topmost fully ticked nodes, and a ticked node takes
 * everything below it: All Projects is every record, the project its own records and every area's, an
 * area its own. Some areas ticked under the project (so the project is not) is just those areas.
 */
export function scopeNarrowing(
  picked: readonly string[],
  areas: readonly string[],
): ScopeNarrowing {
  const scopes = new Set<KnowledgeScope>();
  const named = new Set<string>();
  for (const value of picked) {
    if (value === KnowledgeScope.You) scopes.add(KnowledgeScope.You);
    if (value === KnowledgeScope.You || value === KnowledgeScope.Project) {
      scopes.add(KnowledgeScope.Project);
      for (const name of areas) named.add(name);
    } else if (value.startsWith(AREA_PREFIX)) named.add(value.slice(AREA_PREFIX.length));
  }
  return { scopes: [...scopes], areas: [...named] };
}

/** Whether a record at this scope is among those the narrowing names; no narrowing names all. */
export function inScope(
  n: ScopeNarrowing,
  record: { readonly scope: KnowledgeScope; readonly area: string | null },
): boolean {
  if (n.scopes.length === 0 && n.areas.length === 0) return true;
  if (record.scope === KnowledgeScope.Area)
    return record.area !== null && n.areas.includes(record.area);
  return n.scopes.includes(record.scope);
}
