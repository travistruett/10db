import { z } from 'zod';
import { ChatId, ProjectId } from './ids';

// Sessions spec §7.3: who has Your folder. A chat writes there only while its turn holds it, and 10db's
// own writers (a task, a pass, its git work) keep it to themselves; attended holders share.

/** What holds Your folder. */
export const FolderHolderKind = {
  Lane: 'lane',
  GitWork: 'git_work',
  ChatTurn: 'chat_turn',
  WaitingChat: 'waiting_chat',
  Takeover: 'takeover',
} as const;
export type FolderHolderKind = (typeof FolderHolderKind)[keyof typeof FolderHolderKind];

/** Who is asking for the folder. */
export const FolderAsker = {
  LaneStart: 'lane_start',
  GitWork: 'git_work',
  ChatTurn: 'chat_turn',
  Takeover: 'takeover',
} as const;
export type FolderAsker = (typeof FolderAsker)[keyof typeof FolderAsker];

/** What a holder does to an asker. */
export const FolderOutcome = {
  /** Both use the folder at once. */
  Shares: 'shares',
  /** The asker waits for the holder to leave. */
  Waits: 'waits',
  /** The asker is refused; nothing is queued. */
  Refused: 'refused',
  /** A chat runs on the read-only profile, or waits, as the builder picks. */
  ReadsOrWaits: 'reads_or_waits',
} as const;
export type FolderOutcome = (typeof FolderOutcome)[keyof typeof FolderOutcome];

/** The notice a task in Your folder shows while a chat holds or waits for the folder. */
export const FOLDER_HOLD_WAIT_NOTICE_KEY = 'folder-hold';

/** What a chat's send does when Your folder is held: wait for it. */
export const FolderWhileHeld = { Wait: 'wait' } as const;
export type FolderWhileHeld = (typeof FolderWhileHeld)[keyof typeof FolderWhileHeld];
export const FolderWhileHeldInput = z.enum(FolderWhileHeld);

/**
 * One holder of Your folder, as the words name it. `name` is the task's, pass's or chat's title (the
 * first of a lane's when `more` counts the others) and is empty for 10db's git work, whose `what` says it.
 */
export const FolderHolderDto = z.object({
  kind: z.enum(FolderHolderKind),
  name: z.string(),
  /** How many more of the same kind hold it: a lane's `more` counts the other tasks. */
  more: z.int().nonnegative(),
  /** The chat, for a chat's turn, a waiting chat or a taken-over chat. */
  chatId: ChatId.nullable(),
  /** What 10db's git work is doing, for `git_work`: "switching Your folder back to `main`". */
  what: z.string().nullable(),
});
export type FolderHolderDto = z.infer<typeof FolderHolderDto>;

/** A holder with the words that name it ("the task ‘Bump vite’ and 2 more"), and whether it keeps a chat's turn out. */
export const FolderHolderView = FolderHolderDto.extend({
  words: z.string(),
  /** A chat's turn can't hold the folder with it: the turn waits or reads only. */
  keepsChatOut: z.boolean(),
});
export type FolderHolderView = z.infer<typeof FolderHolderView>;

/** Who holds a project's checkout now, for the session bar and the composer. */
export const FolderDto = z.object({
  projectId: ProjectId,
  /** The branch Your folder is on, or null when it can't be read or is detached. */
  branch: z.string().nullable(),
  holders: z.array(FolderHolderView),
});
export type FolderDto = z.infer<typeof FolderDto>;
