import { KnowledgeScope, type KnowledgeTarget, type ProjectViewDto } from '@10db/contracts';

/**
 * The target a form starts a stored record at, in the selected project. A record of an area the project no longer has
 * starts at the whole project, since a save can't name that area.
 */
export function recordTarget(
  record: { readonly scope: KnowledgeScope; readonly area: string | null },
  { id: projectId, areas }: Pick<ProjectViewDto, 'id' | 'areas'>,
): KnowledgeTarget {
  switch (record.scope) {
    case KnowledgeScope.You:
      return { scope: KnowledgeScope.You };
    case KnowledgeScope.Project:
      return { scope: KnowledgeScope.Project, projectId };
    case KnowledgeScope.Area:
      return areas.some(({ name }) => name === record.area) && record.area !== null
        ? { scope: KnowledgeScope.Area, projectId, area: record.area }
        : { scope: KnowledgeScope.Project, projectId };
  }
}

/** The place a write names: the routes take a scope and an area, and the project comes from the URL or the record. */
export function placeOf(target: KnowledgeTarget): {
  readonly scope: KnowledgeScope;
  readonly area?: string;
} {
  return target.scope === KnowledgeScope.Area
    ? { scope: target.scope, area: target.area }
    : { scope: target.scope };
}
