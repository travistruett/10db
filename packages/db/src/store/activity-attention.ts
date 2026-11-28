import { z } from 'zod';
import type { ActivityAttentionDto } from '@10db/contracts';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/** The app setting that holds when the Activity icon's dot was last raised. */
const ATTENTION_KEY = 'activity.attention';
const AttentionShape = z.object({ since: z.iso.datetime().nullable() });

/** A setting that doesn't parse reads as no dot: it is a boundary, and a bad value must never raise one. */
export function readActivityAttention(db: DbReader): ActivityAttentionDto {
  const parsed = AttentionShape.safeParse(getAppSetting(db, ATTENTION_KEY));
  return parsed.success ? parsed.data : { since: null };
}

/** Raises the dot, keeping the time of the first change it has not shown yet. */
export function markActivityAttention(ctx: WriteContext): void {
  if (readActivityAttention(ctx.tx).since !== null) return;
  setAppSetting(ctx, ATTENTION_KEY, { since: ctx.now });
}

/** Clears the dot: the builder opened Activity. */
export function clearActivityAttention(ctx: WriteContext): void {
  if (readActivityAttention(ctx.tx).since === null) return;
  setAppSetting(ctx, ATTENTION_KEY, { since: null });
}
