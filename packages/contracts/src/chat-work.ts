import { z } from 'zod';

// Where a session's work happens, what the strip and the bar read about it, and the requests behind
// the git steps and Archive.

type ValueOf<T> = T[keyof T];

const Timestamp = z.iso.datetime();

/**
 * Where a session works once it goes to change files. A session that has not asked yet is reading, which
 * is `null` on the row and in `ChatWork`, never a place of its own.
 */
export const WorkPlace = {
  /** The first change was refused and the builder is being asked where it should happen. */
  Choosing: 'choosing',
  /** Working in the builder's checkout. */
  Here: 'here',
  /** A new branch's worktree is being made. */
  Moving: 'moving',
  /** Working in its own worktree on its own branch. */
  Branch: 'branch',
} as const;
export type WorkPlace = ValueOf<typeof WorkPlace>;

/** A session's place, as the Sessions screen reads it. Every field but `place` is null until it applies. */
export const ChatWork = z.object({
  place: z.enum(WorkPlace),
  branch: z.string().nullable(),
  /** Null on a branch with no worktree: archived, swept, or one that could not be remade. */
  worktree: z.string().nullable(),
  /** Bumped by each refused first change while choosing; the bar's Esc keys on it. */
  askedAt: Timestamp.nullable(),
});
export type ChatWork = z.infer<typeof ChatWork>;

/** What made a session ask where its work happens: an edit, or a command that runs outside the sandbox. */
export const FirstChangeKind = { Edit: 'edit', Command: 'command' } as const;
export type FirstChangeKind = ValueOf<typeof FirstChangeKind>;

/** What a session's agent reads when its first change is refused while the builder chooses where it goes. */
export const WAITING_FOR_CHOICE = 'Waiting for the builder to choose where this work happens.';

/** What a session's agent reads when it changes files while its new branch is being made. */
export const CHAT_MOVING = 'This session is moving to its own branch. Wait for the move to finish.';

/** The two places the builder can answer a first change with. */
export const ChosenPlace = z.enum([WorkPlace.Here, WorkPlace.Branch]);
export type ChosenPlace = z.infer<typeof ChosenPlace>;

/** `POST /chats/:chatId/work`: where the builder wants the work. */
export const ChatWorkChoice = z.strictObject({ place: ChosenPlace });
export type ChatWorkChoice = z.infer<typeof ChatWorkChoice>;

/** The next git step the strip offers. */
export const ChatGitStep = {
  Commit: 'commit',
  /** The pull request conflicts with its base: the session is asked to merge the base and resolve it. */
  UpdateBranch: 'update_branch',
  OpenPullRequest: 'open_pull_request',
  Merge: 'merge',
  MergeLocal: 'merge_local',
} as const;
export type ChatGitStep = ValueOf<typeof ChatGitStep>;

const Count = z.int().nonnegative();

/** `GET /chats/:chatId/work`: the facts the strip and the bar are drawn from. */
export const ChatWorkStateDto = z.object({
  place: z.enum(WorkPlace).nullable(),
  branch: z.string().nullable(),
  baseBranch: z.string().nullable(),
  dirtyFiles: Count,
  ahead: Count,
  /** Files changed in the builder's checkout that this session did not make. */
  uncommittedInCheckout: Count,
  /** The paths this session's allowed edits named, relative to its root. */
  touched: z.array(z.string()),
  pullRequest: z
    .object({
      number: z.int().positive(),
      url: z.string(),
      checks: z.object({ passed: Count, total: Count, failing: Count }),
      mergeable: z.boolean().nullable(),
      merged: z.boolean(),
    })
    .nullable(),
  next: z.enum(ChatGitStep).nullable(),
  /** Why `next` can't run, or the failed move's words. */
  refusal: z.string().nullable(),
  /** The bar's dim line, such as a Board task changing files on a branch. */
  holder: z.string().nullable(),
  /**
   * The builder's last answer to the first-change question in this project, which the bar offers as the
   * default. Null before the first answer, and from a daemon that remembers none.
   */
  lastChoice: ChosenPlace.nullable().default(null),
  /**
   * What made the session ask, while it asks. A command outside the sandbox cannot run on a branch, so the
   * bar offers the checkout for it. An edit from a daemon that records none.
   */
  askedFor: z.enum(FirstChangeKind).default(FirstChangeKind.Edit),
});
export type ChatWorkStateDto = z.infer<typeof ChatWorkStateDto>;

/** `POST /chats/:chatId/commit`. */
export const ChatCommitRequest = z.strictObject({
  message: z.string().trim().min(1),
  paths: z.array(z.string().min(1)).min(1),
});
export type ChatCommitRequest = z.infer<typeof ChatCommitRequest>;

/** What Archive would delete with the worktree: the 409 an archive answers when the list it was given is short. */
export const ArchivePreviewDto = z.object({
  branch: z.string().nullable(),
  uncommitted: z.array(z.string()),
  ignored: z.array(z.string()),
});
export type ArchivePreviewDto = z.infer<typeof ArchivePreviewDto>;

/** `POST /chats/:chatId/archive`: the losses the builder was warned about. */
export const ArchiveRequest = z.strictObject({
  uncommitted: z.array(z.string()).optional(),
  ignored: z.array(z.string()).optional(),
});
export type ArchiveRequest = z.infer<typeof ArchiveRequest>;
