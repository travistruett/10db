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

/** What `note_friction` takes, in a lane and in a chat. The daemon checks the note and says why when it keeps nothing. */
export const FrictionNoteInput = z.object({
  note: z
    .string()
    .describe(
      `What got in your way, on one line of at most ${String(FRICTION_NOTE_MAX_CHARS)} characters. No code, file contents, keys or passwords.`,
    ),
});

/** What `note_friction` answers. */
export const FrictionNoteOutput = z.object({ message: z.string() });

/** What both tools tell the agent `note_friction` is for. */
export const NOTE_FRICTION_DESCRIPTION =
  'Tell 10db, in one call, that something in 10db or your surroundings got in your way: a tool that failed oddly or answered too much to read, a wait or a slow start, a restart that lost work, an instruction that was wrong. It returns at once, stops nothing and asks the builder nothing; carry on with your work. 10db already logs refused calls and sandbox failures by itself. Paste no code, file contents, keys or command lines.';

/** Whether 10db logs a project's friction. */
export const FrictionLogDto = z.object({ on: z.boolean() });
export type FrictionLogDto = z.infer<typeof FrictionLogDto>;
