import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import type { Json } from '../json';
import type { DbReader, WriteContext } from './store';

function isJson(value: unknown): value is Json {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isJson);
  if (typeof value === 'object') return Object.values(value).every(isJson);
  return false;
}

/** Returns the stored value, or undefined when the key is unset or its stored text is not JSON. */
export function getAppSetting(db: DbReader, key: string): Json | undefined {
  const row = db
    .select({ value: schema.appSettings.value })
    .from(schema.appSettings)
    .where(eq(schema.appSettings.key, key))
    .get();
  return isJson(row?.value) ? row.value : undefined;
}

/** The setting as `schema` reads it, or `fallback` when it is unset or not that shape. */
export function readAppSetting<S extends z.ZodType, F>(
  db: DbReader,
  key: string,
  schema: S,
  fallback: F,
): z.output<S> | F {
  const parsed = schema.safeParse(getAppSetting(db, key));
  return parsed.success ? parsed.data : fallback;
}

/**
 * A list kept under one setting. It reads as empty when unset or not that shape, and writing an empty list
 * deletes the setting.
 */
export function listSetting<T extends Json>(
  key: string,
  item: z.ZodType<T>,
): {
  read: (db: DbReader) => T[];
  write: (ctx: WriteContext, items: readonly T[]) => void;
} {
  const list = z.array(item);
  return {
    read: (db) => readAppSetting(db, key, list, []),
    write: (ctx, items) => {
      if (items.length === 0) deleteAppSetting(ctx, key);
      else setAppSetting(ctx, key, [...items]);
    },
  };
}

/** Every stored setting whose key starts with `prefix`, in key order; a value that is not JSON is left out. */
export function listAppSettings(
  db: DbReader,
  prefix: string,
): readonly { key: string; value: Json }[] {
  // `like`'s own wildcards in the prefix would widen the match, so they are escaped.
  const escaped = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = db
    .select({ key: schema.appSettings.key, value: schema.appSettings.value })
    .from(schema.appSettings)
    .where(sql`${schema.appSettings.key} like ${`${escaped}%`} escape '\\'`)
    .orderBy(schema.appSettings.key)
    .all();
  return rows.flatMap((row) => (isJson(row.value) ? [{ key: row.key, value: row.value }] : []));
}

export function setAppSetting(ctx: WriteContext, key: string, value: Json): void {
  ctx.tx
    .insert(schema.appSettings)
    .values({ key, value, updatedAt: ctx.now })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: ctx.now } })
    .run();
}

export function deleteAppSetting(ctx: WriteContext, key: string): void {
  ctx.tx.delete(schema.appSettings).where(eq(schema.appSettings.key, key)).run();
}

/** The app setting that holds the Decisions config. */
export const JUDGE_SETTING_KEY = 'judge';
