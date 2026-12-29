import { z } from 'zod';

/** Where a friction entry came from: a call 10db or a judge refused, one the sandbox broke, or a session's note. */
export const FrictionKind = { Refusal: 'refusal', Sandbox: 'sandbox', Note: 'note' } as const;
export type FrictionKind = (typeof FrictionKind)[keyof typeof FrictionKind];

/**
 * What the batch review made of an entry: in a proposal, already covered by a task, already fixed, or not worth a
 * task. An entry it never mentioned has none.
 */
export const FrictionVerdict = {
  Proposed: 'proposed',
  Filed: 'filed',
  Fixed: 'fixed',
  Noise: 'noise',
} as const;
export type FrictionVerdict = (typeof FrictionVerdict)[keyof typeof FrictionVerdict];

/** The longest a friction note may be: one line. */
export const FRICTION_NOTE_MAX_CHARS = 280;

/** Whether 10db logs a project's friction. */
export const FrictionLogDto = z.object({ on: z.boolean() });
export type FrictionLogDto = z.infer<typeof FrictionLogDto>;
