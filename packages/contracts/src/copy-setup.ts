import { z } from 'zod';
import { ProjectCommand } from './entities';

// What a setup session saves for a pass's copy, or says it could not (spec §5.3). Both are the inputs of
// MCP tools offered only to that session's lane.

/** The commands a setup session works out once and saves to the project's settings. */
export const SaveCopySetupInput = z.strictObject({
  appCommand: ProjectCommand,
  teardownCommand: ProjectCommand,
  devLoginCommand: ProjectCommand.optional(),
});
export type SaveCopySetupInput = z.infer<typeof SaveCopySetupInput>;

/** What a setup session tried, and why it could not make the copy's app start. */
export const CannotSetUpCopyInput = z.strictObject({
  tried: z.array(z.string().min(1).max(300)).min(1).max(8),
  why: z.string().min(1).max(600),
});
export type CannotSetUpCopyInput = z.infer<typeof CannotSetUpCopyInput>;
