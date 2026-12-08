import { z } from 'zod';

/** The longest command a project setting holds: a copy's app command may carry a proxy and a dev server. */
export const PROJECT_COMMAND_MAX_CHARS = 6000;

/** A named command a committed `10db.json` runs: what the builder sees it called, and what it runs. */
export const action = {
  name: z.string().trim().min(1).max(80),
  command: z
    .string()
    .max(PROJECT_COMMAND_MAX_CHARS)
    .refine((command) => command.trim() !== '', 'The command is blank'),
};
