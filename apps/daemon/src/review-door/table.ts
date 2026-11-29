import { z } from 'zod';

/** The table's file name in the door's folder; the daemon replaces it whole, by rename. */
export const TABLE_FILE = 'table.json';

/**
 * What the door may forward to, written by the daemon and read from disk by the door. It holds no
 * link yet; the links' fields arrive with the door's forwarding.
 */
export const DoorTable = z.strictObject({
  v: z.literal(1),
  version: z.number().int().nonnegative(),
  links: z.array(z.never()),
});
export type DoorTable = z.infer<typeof DoorTable>;
