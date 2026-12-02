import { z } from 'zod';
import { ProjectCommand } from './entities';

// What a setup session saves for a pass's copy, or says it could not (spec §5.3). Both are the inputs of
// MCP tools offered only to that session's lane.

/** The commands a setup session works out once and saves to the project's settings. */
export const SaveCopySetupInput = z.strictObject({
  appCommand: ProjectCommand,
  teardownCommand: ProjectCommand,
  /** The project's dev login, changed so it also signs in to a copy's own app; absent when it needed no change. */
  devLoginCommand: ProjectCommand.optional(),
});
export type SaveCopySetupInput = z.infer<typeof SaveCopySetupInput>;

/** What a setup session tried, and why it could not make the copy's app start. */
export const CannotSetUpCopyInput = z.strictObject({
  tried: z.array(z.string().min(1).max(300)).min(1).max(8),
  why: z.string().min(1).max(600),
});
export type CannotSetUpCopyInput = z.infer<typeof CannotSetUpCopyInput>;

export const SAVE_COPY_SETUP_TOOL = 'save_copy_setup';
export const CANNOT_SET_UP_COPY_TOOL = 'cannot_set_up_copy';

export const SAVE_COPY_SETUP_DESCRIPTION =
  "Hands over the commands that start this project's app in a freshly cut copy of it: the app command and its teardown command. Each must be exactly a Bash command you ran in this session that was allowed and exited 0, and the app command must have been run after the teardown's latest run. When the project's dev login had to change to sign in to the copy's own app, hand the changed one as devLoginCommand, also exactly a command you ran that exited 0. Nothing is saved yet: 10db resets the copy, runs your app command once itself in the fresh copy and saves the commands only if the app answers and, where the project has a dev login, it signs in there; a changed dev login must also still sign in at the project's own address with no copy id. Your session ends when this is accepted.";

export const CANNOT_SET_UP_COPY_DESCRIPTION =
  "Says that you could not make this project's app start in a copy. `tried` is a few plain sentences on what you tried, and `why` one plain sentence on what stopped you. Both are shown to the builder, so write words, never commands. Your session ends when this is called.";
