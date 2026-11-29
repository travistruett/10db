import { ReviewLabel } from '@10db/contracts';
import { z } from 'zod';

/** The socket's file name in the door's folder. */
export const SOCKET_FILE = 'door.sock';

/** What the daemon writes to the door's stdin, one JSON object a line: the key first, then reloads. */
export const DoorInLine = z.discriminatedUnion('kind', [
  /** The door key, base64: 32 random bytes the Worker signs requests with. */
  z.strictObject({ kind: z.literal('key'), key: z.base64().min(1) }),
  /** The table file now holds this version: read it. */
  z.strictObject({ kind: z.literal('reload'), version: z.number().int().nonnegative() }),
]);
export type DoorInLine = z.infer<typeof DoorInLine>;

/** What the door writes to its stdout, one JSON object a line. */
export const DoorOutLine = z.discriminatedUnion('kind', [
  /** The door now serves the table of this version. */
  z.strictObject({ kind: z.literal('table'), version: z.number().int().nonnegative() }),
  /** A signed `POST /__10db/mail` came in: the daemon pulls notes now. */
  z.strictObject({ kind: z.literal('mail') }),
  /**
   * The answer bytes a label has sent since its `quotaFrom`, in this run of the door. A label that
   * leaves the table and comes back in one run starts again from zero, its earlier count sent as an
   * ended line first: the reader adds the counts, never keeps only the last.
   */
  z.strictObject({
    kind: z.literal('used'),
    label: ReviewLabel,
    quotaFrom: z.iso.datetime(),
    bytes: z.int().nonnegative(),
  }),
]);
export type DoorOutLine = z.infer<typeof DoorOutLine>;

/** One line of JSON, or null when it is not JSON or not of `schema`. */
export function parseLine<T>(schema: z.ZodType<T>, line: string): T | null {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** A line to write: JSON and a newline. */
export function lineOf(value: DoorInLine | DoorOutLine): string {
  return `${JSON.stringify(value)}\n`;
}
