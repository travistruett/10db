import { z } from 'zod';
import { PROJECT_COMMAND_MAX_CHARS } from './project-command-length';

/** A named command a committed `10db.json` runs: what the builder sees it called, and what it runs. */
export const action = {
  name: z.string().trim().min(1).max(80),
  command: z
    .string()
    .max(PROJECT_COMMAND_MAX_CHARS)
    .refine((command) => command.trim() !== '', 'The command is blank'),
};
