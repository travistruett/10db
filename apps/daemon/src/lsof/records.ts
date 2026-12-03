import { z } from 'zod';
import { LsofUnreadableError } from './errors';

/** A process id as `lsof -F` prints it: a positive integer without sign or leading zero. */
export const LsofPid = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number);

/** A field that must appear, read from its first value (a field id's values arrive as a list). */
export function lsofOne<Output>(value: z.ZodType<Output, string>) {
  return z
    .array(z.string())
    .min(1)
    .transform((values) => values[0] ?? '')
    .pipe(value);
}

/** A field that may repeat or be absent: every value, in order, each checked by `item`. */
export function lsofList<Output>(item: z.ZodType<Output, string>) {
  return z.array(item).default([]);
}

/** A socket name `lsof -nP` prints for a listener, `<host>:<port>`, host kept as printed (`*`, `[::1]`). */
export const LsofListenAddress = z
  .string()
  .regex(/^.+:\d{1,5}$/)
  .transform((name) => {
    const colon = name.lastIndexOf(':');
    return { host: name.slice(0, colon), port: Number(name.slice(colon + 1)) };
  })
  .refine((address) => address.port >= 1 && address.port <= 65535);

/** The field ids a failed parse names, never what lsof printed there. */
function failingFields(error: z.ZodError): string {
  return error.issues.map((issue) => issue.path.join('.') || '(root)').join(', ');
}

/**
 * The records in `lsof -F` output, each read through `schema`. Each line is a one-character field id followed by its
 * value, and a record runs from one `p` line to the next, so the schema is given `{ <id>: <values in order> }` and,
 * as a non-strict object, drops ids it did not ask for. Empty output has no records. Anything else that does not fit
 * throws LsofUnreadableError naming the record and its fields, never their values.
 */
export function lsofRecords<T extends z.ZodType>(output: string, schema: T): z.output<T>[] {
  const lines = output.split('\n').filter((line) => line.length > 0);
  if (lines.length === 0) return [];
  const grouped: Record<string, string[]>[] = [];
  for (const line of lines) {
    const id = line.slice(0, 1);
    if (id === 'p') grouped.push({});
    const current = grouped.at(-1);
    if (current === undefined) {
      throw new LsofUnreadableError('lsof output does not start with a process record');
    }
    (current[id] ??= []).push(line.slice(1));
  }
  return grouped.map((fields, index) => {
    const parsed = schema.safeParse(fields);
    if (!parsed.success) {
      throw new LsofUnreadableError(
        `lsof output is missing or malformed in record ${String(index)}: ${failingFields(parsed.error)}`,
      );
    }
    return parsed.data;
  });
}
