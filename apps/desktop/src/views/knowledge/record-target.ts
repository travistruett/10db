import { KnowledgeScope, type KnowledgeTarget, type ProjectId } from '@10db/contracts';

/** The target a stored record has, in the selected project. */
export function recordTarget(
  record: { readonly scope: KnowledgeScope; readonly area: string | null },
  projectId: ProjectId,
): KnowledgeTarget {
  switch (record.scope) {
    case KnowledgeScope.You:
      return { scope: KnowledgeScope.You };
    case KnowledgeScope.Project:
      return { scope: KnowledgeScope.Project, projectId };
    case KnowledgeScope.Area:
      return record.area === null
        ? { scope: KnowledgeScope.Project, projectId }
        : { scope: KnowledgeScope.Area, projectId, area: record.area };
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
