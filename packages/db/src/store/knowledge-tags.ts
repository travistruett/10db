import { KnowledgeScope, KnowledgeTags, tidyTags } from '@10db/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { WriteContext } from './store';

/** The `tags` column as a raw query returns it: the JSON text, read as `KnowledgeTags`. */
export const StoredTags = z
  .string()
  .transform((text): unknown => JSON.parse(text))
  .pipe(KnowledgeTags);

/** What a record is given and where, enough to say which tags it can hold. */
interface Placed {
  readonly scope: KnowledgeScope;
  readonly projectId: string | null;
}

/**
 * The tags a record is stored with. A write that names none keeps those of the record it replaces, so an
 * agent's new wording never undoes the builder's tags. A part is a folder of one project, so only a
 * record of that project keeps its parts.
 */
export function tagsFor(
  at: Placed,
  given: KnowledgeTags | undefined,
  replaced?: Placed & { readonly tags: KnowledgeTags },
): KnowledgeTags {
  const tags = tidyTags(given ?? replaced?.tags ?? { parts: [], kinds: [], stages: [] });
  const moved = given === undefined && replaced?.projectId !== at.projectId;
  return at.scope !== KnowledgeScope.Project || moved ? { ...tags, parts: [] } : tags;
}

/**
 * When someone said what a record applies to: now when the write names tags. A write that names none keeps the tags of
 * the record it replaces, so it keeps their date too, unless the record moved to another project's parts.
 */
export function checkedAt(
  ctx: WriteContext,
  at: Placed,
  given: KnowledgeTags | undefined,
  replaced?: { readonly projectId: string | null; readonly tagsCheckedAt: string | null },
): string | null {
  if (given !== undefined) return ctx.now;
  return replaced?.projectId === at.projectId ? replaced.tagsCheckedAt : null;
}

/** Parts to keep records to, with the areas whose files relate to them, which the caller works out. */
export interface KnowledgeWithin {
  readonly parts: readonly string[];
  readonly areas: readonly string[];
}

export const inList = (values: readonly string[]): SQL =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/** Whether a record's parts and `parts` relate: one holds the other, compared as text so `_` is no wildcard. */
export function withinSql(column: (name: string) => SQL, within: KnowledgeWithin): SQL {
  const related = within.parts.map(
    (part) => sql`(t.value = ${part}
      OR substr(t.value, 1, length(${part}) + 1) = ${`${part}/`}
      OR substr(${part}, 1, length(t.value) + 1) = t.value || '/')`,
  );
  const tagged = sql`EXISTS (SELECT 1 FROM json_each(${column('tags')}, '$.parts') t WHERE ${sql.join(related, sql` OR `)})`;
  return within.areas.length === 0
    ? tagged
    : sql`(${tagged} OR (${column('scope')} = ${KnowledgeScope.Area} AND ${column('area')} IN (${inList(within.areas)})))`;
}
