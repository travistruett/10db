import { createStore, openDatabase } from '@10db/db';
import type { z } from 'zod';

/** A seed script's `<database> <json>` arguments: the parsed seed and the database opened. */
export function openSeed<S extends z.ZodType>(script: string, schema: S) {
  const [databasePath, json] = process.argv.slice(2);
  if (!databasePath || !json) throw new Error(`usage: ${script} <database> <json>`);
  const seed: z.output<S> = schema.parse(JSON.parse(json));
  return { seed, store: createStore(openDatabase(databasePath)) };
}
