import {
  EventType,
  InvalidError,
  KnowledgeItemKind,
  KnowledgeScope,
  tidyTags,
  type ProjectId,
  type TagRecords,
} from '@10db/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import { currentDecisionSql } from './decisions';
import { currentPrincipleSql } from './principles';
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

const Place = z.array(z.object({ scope: z.enum(KnowledgeScope) }));

/** Tags one record; false when it is no longer current, or is not this project's or the builder's own. */
function tagRecord(ctx: WriteContext, projectId: ProjectId, record: TaggedRow): boolean {
  const { from, row, current } = CURRENT[record.kind];
  const place = Place.parse(
    ctx.tx.all(sql`SELECT ${row}.scope AS scope FROM ${from}
      WHERE ${row}.id = ${record.id} AND ${current}
        AND (${row}.project_id = ${projectId} OR ${row}.project_id IS NULL)`),
  )[0];
  if (place === undefined) return false;
  const tags = tidyTags(record.tags);
  if (place.scope !== KnowledgeScope.Project && tags.parts.length > 0)
    throw new InvalidError(`tags.parts: ${record.id} is not of one project, so it names no part`);
  const set = { tags, tagsCheckedAt: ctx.now, updatedAt: ctx.now };
  if (record.kind === KnowledgeItemKind.Decision)
    ctx.tx.update(schema.decisions).set(set).where(eq(schema.decisions.id, record.id)).run();
  else ctx.tx.update(schema.principles).set(set).where(eq(schema.principles.id, record.id)).run();
  return true;
}

/** Tags several records in one write, and answers how many: one replaced or withdrawn meanwhile is passed over. */
export function tagRecords(
  ctx: WriteContext,
  projectId: ProjectId,
  { records, suggested }: TagRecords,
): number {
  const tagged = records.filter((record) => tagRecord(ctx, projectId, record)).length;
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
