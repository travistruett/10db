import {
  InvalidError,
  KnowledgeItemKind,
  KnowledgeScope,
  partsOfArea,
  partsRelate,
  type AreaDef,
  type KnowledgeTags,
  type KnowledgeTarget,
  type ProjectId,
  type TaggedRecord,
} from '@10db/contracts';
import {
  getProject,
  listDecisions,
  listPrinciples,
  lostIds,
  untaggedIds,
  type DbReader,
} from '@10db/db';

/** Refuses parts on a record of no single project, or of an area, which says where already. */
export function checkTags(target: KnowledgeTarget, tags: KnowledgeTags | undefined): void {
  if (target.scope !== KnowledgeScope.Project && (tags?.parts.length ?? 0) > 0)
    throw new InvalidError('tags.parts: only a record with scope project names parts of it');
}

/** The areas whose files relate to one of `parts`: they hold it, or are in it. */
export function areasWithin(areas: readonly AreaDef[], parts: readonly string[]): string[] {
  return areas
    .filter((area) => partsOfArea(area).some((a) => parts.some((part) => partsRelate(a, part))))
    .map((area) => area.name);
}

/** The project's and the builder's current records, each with the parts it names. */
export function taggedRecords(db: DbReader, projectId: ProjectId): TaggedRecord[] {
  const areas = new Map(getProject(db, projectId).areas.map((a) => [a.name, partsOfArea(a)]));
  const untagged = new Set(
    Object.values(KnowledgeItemKind).flatMap((kind) => untaggedIds(db, projectId, kind)),
  );
  const lost = new Set(
    Object.values(KnowledgeItemKind).flatMap((kind) => lostIds(db, projectId, kind)),
  );
  const place = (r: {
    readonly id: string;
    readonly area: string | null;
    readonly tags: KnowledgeTags;
  }) => ({
    id: r.id,
    untagged: untagged.has(r.id),
    lost: lost.has(r.id),
    tags: r.tags,
    areaParts: r.area === null ? [] : (areas.get(r.area) ?? []),
  });
  return [
    ...listPrinciples(db, { projectId }).map((p) => ({
      kind: KnowledgeItemKind.Principle,
      ...place(p),
    })),
    ...listDecisions(db, { projectId }).map((d) => ({
      kind: KnowledgeItemKind.Decision,
      ...place(d),
    })),
  ];
}
