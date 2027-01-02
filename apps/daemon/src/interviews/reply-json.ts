import type { z } from 'zod';
import { jsonOrNull } from '../json-or-null';

/**
 * The objects of a model's JSON array that are shaped as asked, whatever prose is around it; the others are passed
 * over, so one bad entry doesn't lose the rest. Null when the reply holds no such array.
 */
export function objectsIn<T>(reply: string, shape: z.ZodType<T>): T[] | null {
  if (/\[\s*\]/.test(reply.trim()) && !reply.includes('{')) return [];
  // From the first object to the last, so a bracket in the prose around the array is no part of it.
  const json = jsonOrNull(/\[\s*\{[\s\S]*\}\s*\]/.exec(reply)?.[0] ?? null);
  if (!Array.isArray(json)) return null;
  return json.flatMap((entry) => {
    const read = shape.safeParse(entry);
    return read.success ? [read.data] : [];
  });
}

/** The entries of `list` a model named by number, counted from 1; a number that isn't on the list is dropped. */
export const byNumber = <T>(numbers: readonly number[], list: readonly T[]): T[] =>
  [...new Set(numbers)].flatMap((n) => {
    const entry = list[n - 1];
    return entry === undefined ? [] : [entry];
  });
