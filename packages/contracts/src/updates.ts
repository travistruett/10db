import { z } from 'zod';
import { InboxItemDto } from './entities';
import { ProjectId, ResearchRunId, TaskId, WorkstreamId } from './ids';

// The Inbox's Updates: what the builder asked to be told of and need not answer. A row is worked out from what is
// stored each time it is read; only when each was last read is kept.

export const UpdateKind = {
  /** A watchpoint's matches in one project. */
  Watchpoint: 'watchpoint',
  /** A Radar report with something left to act on or try. */
  Radar: 'radar',
  /** A project's questions 10db went ahead on. */
  WentAhead: 'went_ahead',
  /** What an agent said about a card after the card was answered. */
  CardReply: 'card_reply',
} as const;
export type UpdateKind = (typeof UpdateKind)[keyof typeof UpdateKind];

/** A row's key: what it is about, never its words, so it is the same row as more lands in it. */
export const UpdateKey = z.string().min(1).max(300);
export type UpdateKey = z.infer<typeof UpdateKey>;

/** The files one task's match lists; `fileCount` says how many there were. */
export const UPDATE_FILES_SHOWN = 6;
/** The tasks one row lists, newest first; `taskCount` says how many there were. */
export const UPDATE_TASKS_SHOWN = 12;

const Row = z.object({
  key: UpdateKey,
  /** When the newest thing in the row happened. The row is unread while this is later than its last read. */
  at: z.iso.datetime(),
  unread: z.boolean(),
});

/** One task's change to what a watchpoint covers. */
export const UpdateTask = z.object({
  taskId: TaskId,
  workstreamId: WorkstreamId,
  title: z.string(),
  at: z.iso.datetime(),
  /** It landed in the row since the row was last read. */
  unread: z.boolean(),
  files: z.array(
    z.object({
      path: z.string(),
      /** Null for a binary file. */
      added: z.int().nullable(),
      removed: z.int().nullable(),
    }),
  ),
  fileCount: z.int().nonnegative(),
  /** What a reviewer found wrong with the change, or doubted about it; null when none did. */
  concern: z.string().nullable(),
  /** Why the reviewer of a watchpoint set to Review cleared the change; null when it has no such answer. */
  cleared: z.string().nullable(),
});
export type UpdateTask = z.infer<typeof UpdateTask>;

export const WatchpointUpdate = Row.extend({
  kind: z.literal(UpdateKind.Watchpoint),
  projectId: ProjectId,
  watchpoint: z.object({ key: z.string(), label: z.string(), why: z.string() }),
  tasks: z.array(UpdateTask).min(1),
  taskCount: z.int().positive(),
});
export type WatchpointUpdate = z.infer<typeof WatchpointUpdate>;

export const RadarUpdate = Row.extend({
  kind: z.literal(UpdateKind.Radar),
  runId: ResearchRunId,
  name: z.string(),
  /** The one project the report is about; null when it read several. */
  projectId: ProjectId.nullable(),
  /** The findings not yet settled, by verdict. */
  act: z.int().nonnegative(),
  try: z.int().nonnegative(),
  watch: z.int().nonnegative(),
});
export type RadarUpdate = z.infer<typeof RadarUpdate>;

export const WentAheadUpdate = Row.extend({
  kind: z.literal(UpdateKind.WentAhead),
  projectId: ProjectId,
  /** The open questions, newest first. Each can still be answered another way. */
  questions: z.array(InboxItemDto).min(1),
});
export type WentAheadUpdate = z.infer<typeof WentAheadUpdate>;

export const CardReplyUpdate = Row.extend({
  kind: z.literal(UpdateKind.CardReply),
  projectId: ProjectId,
  /** The closed card, whose chat still takes a reply. */
  card: InboxItemDto,
  /** What the agent said last. */
  reply: z.string(),
});
export type CardReplyUpdate = z.infer<typeof CardReplyUpdate>;

export const UpdateDto = z.discriminatedUnion('kind', [
  WatchpointUpdate,
  RadarUpdate,
  WentAheadUpdate,
  CardReplyUpdate,
]);
export type UpdateDto = z.infer<typeof UpdateDto>;

/** `GET /updates`: every update, newest first. */
export const UpdatesDto = z.object({ updates: z.array(UpdateDto) });
export type UpdatesDto = z.infer<typeof UpdatesDto>;

/**
 * `POST /updates/read`: marks rows read or unread. A read names the `at` the builder was shown, so what landed since
 * keeps the row unread.
 */
export const UpdatesReadInput = z.strictObject({
  rows: z.array(z.strictObject({ key: UpdateKey, at: z.iso.datetime() })).max(1000),
  read: z.boolean(),
});
export type UpdatesReadInput = z.infer<typeof UpdatesReadInput>;

/** `POST /updates/fix`: files a task to fix what a run changed under a watchpoint, with the builder's note. */
export const UpdateFixInput = z.strictObject({
  workstreamId: WorkstreamId,
  /** The watchpoint's name, which the task's title says. */
  watchpoint: z.string().trim().min(1).max(80),
  note: z.string().trim().min(1).max(4000),
});
export type UpdateFixInput = z.infer<typeof UpdateFixInput>;

export const UpdateFixDto = z.object({ taskId: TaskId });
export type UpdateFixDto = z.infer<typeof UpdateFixDto>;
