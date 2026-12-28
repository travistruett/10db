import type { z } from 'zod';

/** The JSON kept under `key`; `empty` when there is none, it does not parse or the storage cannot be read. */
export function readStored<T>(
  storage: () => Storage,
  key: string,
  schema: z.ZodType<T>,
  empty: T,
): T {
  try {
    const raw = storage().getItem(key);
    if (raw === null) return empty;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : empty;
  } catch {
    return empty;
  }
}
