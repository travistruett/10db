import { KnowledgeScope, KnowledgeTags, tidyTags } from '@10db/contracts';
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
