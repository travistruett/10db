import type { CommandName } from '../command-specs';

/**
 * What `help <command>` prints below a command's options, a line each: the fields it takes and answers with, an
 * example, and when to leave it to the builder. A command its signature explains has none.
 */
export type CommandNotes = Readonly<Partial<Record<CommandName, readonly string[]>>>;
