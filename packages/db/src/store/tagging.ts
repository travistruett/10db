import {
  EventType,
  InvalidError,
  KnowledgeItemKind,
  KnowledgeScope,
  partsForArea,
  PrincipleStatus,
  tidyTags,
  type AreaDef,
  type KnowledgeTags,
  type ProjectId,
  type TagRecords,
} from '@10db/contracts';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import { currentDecisionSql } from './decisions';
import { StoredTags } from './knowledge-tags';
import { currentPrincipleSql, freeKey } from './principles';
import type { DbReader, WriteContext } from './store';

// Tags are changed in place, unlike a record's words: what it says is the same, so no version is replaced.

type TaggedRow = TagRecords['records'][number];

/** The current records of a kind, over its table's alias. */
const CURRENT = {
  [KnowledgeItemKind.Decision]: {
    from: sql`decisions d`,
    row: sql`d`,
    current: currentDecisionSql,
  },
  [KnowledgeItemKind.Principle]: {
    from: sql`principles p`,
    row: sql`p`,
    current: currentPrincipleSql,
  },
} as const;

const Ids = z.array(z.object({ id: z.string() }));

/** The names of the areas the project has now, as a subquery. */
const areaNamesSql = (projectId: ProjectId): SQL =>
  sql`SELECT json_extract(a.value, '$.name') FROM projects j, json_each(j.areas) a WHERE j.id = ${projectId}`;

/**
 * The project's and the builder's own current records that nobody has said the place of, newest first. An area's
 * record is not one: its area says where it applies.
 */
export function untaggedIds(db: DbReader, projectId: ProjectId, kind: KnowledgeItemKind): string[] {
  const { from, row, current } = CURRENT[kind];
  return Ids.parse(
    db.all(sql`SELECT ${row}.id AS id FROM ${from}
      WHERE (${row}.project_id = ${projectId} OR ${row}.project_id IS NULL) AND ${current}
        AND ${row}.scope <> ${KnowledgeScope.Area} AND ${row}.tags_checked_at IS NULL
        AND json_array_length(${row}.tags, '$.parts') = 0
        AND json_array_length(${row}.tags, '$.kinds') = 0
        AND json_array_length(${row}.tags, '$.stages') = 0
      ORDER BY ${row}.id DESC`),
  ).map(({ id }) => id);
}

/**
 * The project's current records of an area it no longer has, newest first: no session gets one. Worked out here,
 * never stored.
 */
export function lostIds(db: DbReader, projectId: ProjectId, kind: KnowledgeItemKind): string[] {
  const { from, row, current } = CURRENT[kind];
  return Ids.parse(
    db.all(sql`SELECT ${row}.id AS id FROM ${from}
      WHERE ${row}.project_id = ${projectId} AND ${current}
        AND ${row}.scope = ${KnowledgeScope.Area} AND ${row}.area NOT IN (${areaNamesSql(projectId)})
      ORDER BY ${row}.id DESC`),
  ).map(({ id }) => id);
}

/** A record an area held, and the area: what `knowledge.moved` says of it. */
interface Moved {
  readonly kind: KnowledgeItemKind;
  readonly id: string;
  readonly area: string;
}

function emitMoved(ctx: WriteContext, projectId: ProjectId, records: readonly Moved[]): void {
  if (records.length === 0) return;
  ctx.emit({
    type: EventType.KnowledgeMoved,
    entityType: 'knowledge',
    entityId: projectId,
    data: { records: records.map(({ kind, id, area }) => ({ kind, id, area })) },
  });
}

const Keyed = z.array(z.object({ topicKey: z.string() }));

/**
 * Files an area's record at its project with `tags`, and answers the key a principle holds there: `key`, or a free
 * one when none is asked for.
 */
function fileAtProject(
  ctx: WriteContext,
  projectId: ProjectId,
  record: { readonly kind: KnowledgeItemKind; readonly id: string },
  tags: KnowledgeTags,
  key?: string,
): string | undefined {
  const set = {
    scope: KnowledgeScope.Project,
    area: null,
    tags,
    tagsCheckedAt: ctx.now,
    updatedAt: ctx.now,
  };
  if (record.kind === KnowledgeItemKind.Decision) {
    ctx.tx
      .update(schema.decisions)
      .set(set)
      .where(sql`${schema.decisions.id} = ${record.id}`)
      .run();
    return undefined;
  }
  const own = Keyed.parse(
    ctx.tx.all(sql`SELECT topic_key AS topicKey FROM principles WHERE id = ${record.id}`),
  )[0]?.topicKey;
  if (own === undefined) return undefined;
  const topicKey = key ?? freeKey(ctx.tx, projectId, own);
  ctx.tx
    .update(schema.principles)
    .set({ ...set, topicKey })
    .where(sql`${schema.principles.id} = ${record.id}`)
    .run();
  return topicKey;
}

const Held = z.array(
  z.object({ id: z.string(), area: z.string(), tags: StoredTags, topicKey: z.string().nullable() }),
);

/**
 * Moves the current and proposed records of areas a save removes to those areas' folders, in that save's write, and
 * emits one `knowledge.moved` when there were any.
 */
export function moveAreaRecords(
  ctx: WriteContext,
  projectId: ProjectId,
  removed: readonly AreaDef[],
): void {
  if (removed.length === 0) return;
  const folders = new Map(removed.map((area) => [area.name, partsForArea(area)]));
  const names = sql.join(
    removed.map((area) => sql`${area.name}`),
    sql`, `,
  );
  const held = (row: SQL, from: SQL, key: SQL, live: SQL) =>
    Held.parse(
      ctx.tx
        .all(sql`SELECT ${row}.id AS id, ${row}.area AS area, ${row}.tags AS tags, ${key} AS topicKey
        FROM ${from}
        WHERE ${row}.project_id = ${projectId} AND ${row}.scope = ${KnowledgeScope.Area}
          AND ${row}.area IN (${names}) AND ${live}
        ORDER BY ${row}.id`),
    );
  const moved: Moved[] = [];
  /** The key each area's current principle ended up with, by its area and the key it had. */
  const keys = new Map<string, string>();
  const move = (kind: KnowledgeItemKind, record: z.infer<typeof Held>[number], key?: string) => {
    const tags = tidyTags({ ...record.tags, parts: folders.get(record.area) ?? [] });
    moved.push({ kind, id: record.id, area: record.area });
    return fileAtProject(ctx, projectId, { kind, id: record.id }, tags, key);
  };
  const decision = CURRENT[KnowledgeItemKind.Decision];
  for (const record of held(decision.row, decision.from, sql`NULL`, decision.current))
    move(KnowledgeItemKind.Decision, record);
  const { row, from, current } = CURRENT[KnowledgeItemKind.Principle];
  for (const record of held(row, from, sql`p.topic_key`, current)) {
    const key = move(KnowledgeItemKind.Principle, record);
    if (key !== undefined) keys.set(JSON.stringify([record.area, record.topicKey]), key);
  }
  // A proposal replaces its area's rule when it is accepted, so it takes the key that rule now has. One with no rule
  // there gets a free key, or accepting it would replace a project rule it was never proposed against.
  const proposed = sql`p.status = ${PrincipleStatus.Proposed} AND p.withdrawn_at IS NULL`;
  for (const record of held(row, from, sql`p.topic_key`, proposed))
    move(
      KnowledgeItemKind.Principle,
      record,
      keys.get(JSON.stringify([record.area, record.topicKey])),
    );
  emitMoved(ctx, projectId, moved);
}

const Place = z.array(
  z.object({
    scope: z.enum(KnowledgeScope),
    area: z.string().nullable(),
    /** 1 when the project has no area of that name. */
    gone: z.number(),
  }),
);

/**
 * Tags one record, and answers whether it did and the area it left. It doesn't when the record is no longer current,
 * is not this project's or the builder's own, or was to be given parts and its area is one the project has. A record
 * of an area the project lacks is filed at the project.
 */
function tagRecord(
  ctx: WriteContext,
  projectId: ProjectId,
  record: TaggedRow,
): { readonly left: string | null } | null {
  const { from, row, current } = CURRENT[record.kind];
  const place = Place.parse(
    ctx.tx.all(sql`SELECT ${row}.scope AS scope, ${row}.area AS area,
        COALESCE(${row}.area NOT IN (${areaNamesSql(projectId)}), 0) AS gone
      FROM ${from}
      WHERE ${row}.id = ${record.id} AND ${current}
        AND (${row}.project_id = ${projectId} OR ${row}.project_id IS NULL)`),
  )[0];
  if (place === undefined) return null;
  const tags = tidyTags(record.tags);
  if (place.scope === KnowledgeScope.Area && place.area !== null && place.gone === 1) {
    fileAtProject(ctx, projectId, record, tags);
    return { left: place.area };
  }
  if (place.scope !== KnowledgeScope.Project && tags.parts.length > 0) {
    // An area of this name is back since the list was drawn, and says where the record applies.
    if (place.scope === KnowledgeScope.Area) return null;
    throw new InvalidError(`tags.parts: ${record.id} is not of one project, so it names no part`);
  }
  const set = { tags, tagsCheckedAt: ctx.now, updatedAt: ctx.now };
  if (record.kind === KnowledgeItemKind.Decision)
    ctx.tx.update(schema.decisions).set(set).where(eq(schema.decisions.id, record.id)).run();
  else ctx.tx.update(schema.principles).set(set).where(eq(schema.principles.id, record.id)).run();
  return { left: null };
}

/** Tags several records in one write, and answers how many: one replaced or withdrawn meanwhile is passed over. */
export function tagRecords(
  ctx: WriteContext,
  projectId: ProjectId,
  { records, suggested }: TagRecords,
): number {
  let tagged = 0;
  const moved: Moved[] = [];
  for (const record of records) {
    const done = tagRecord(ctx, projectId, record);
    if (done === null) continue;
    tagged += 1;
    if (done.left !== null) moved.push({ ...record, area: done.left });
  }
  emitMoved(ctx, projectId, moved);
  ctx.emit({
    type: EventType.KnowledgeTagged,
    entityType: 'knowledge',
    entityId: projectId,
    data: { records: tagged, ...suggested },
  });
  return tagged;
}

const Suggested = z.object({ sure: z.number(), kept: z.number() });

/** How many sure suggestions the project's last `saves` saves were shown, and how many they kept as they were. */
export function suggestionsKept(
  db: DbReader,
  projectId: ProjectId,
  saves: number,
): z.infer<typeof Suggested> {
  return db
    .select({ data: schema.events.data })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.type, EventType.KnowledgeTagged),
        eq(schema.events.entityType, 'knowledge'),
        eq(schema.events.entityId, projectId),
      ),
    )
    .orderBy(desc(schema.events.seq))
    .limit(saves)
    .all()
    .map(({ data }) => Suggested.parse(data))
    .reduce((a, b) => ({ sure: a.sure + b.sure, kept: a.kept + b.kept }), { sure: 0, kept: 0 });
}
