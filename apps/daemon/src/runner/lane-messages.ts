import { randomUUID } from 'node:crypto';
import {
  TaskMessageAuthor,
  TaskMessageKind,
  type TaskId,
  type TaskMessageId,
} from '@10db/contracts';
import {
  listTaskThreadRows,
  taskConversationOf,
  type DbReader,
  type TaskMessageRow,
} from '@10db/db';
import {
  builderMessageText,
  createDelivery,
  outgoingMessage as deliveryOutgoing,
  type OutgoingMessage,
  type PictureLimits,
} from '../conversation';
import type { StateStore } from '../events';
import type { SessionHandle } from '../sessions';

// Workbench spec §6.3. A builder message is pushed to a lane session under a client uuid, and is
// delivered only when a turn is seen to take it: pushing puts it in a channel in the daemon's memory,
// which a crash loses and a turn that is ending never reads. Its first push goes under the UUID of
// its row's id; any later one goes under a uuid of its own, since Claude Code runs no turn for a
// message under a uuid its transcript already holds (it acknowledges and drops it).

/**
 * The task's builder messages no turn has taken, pushed to a session or not, oldest first: while there
 * is one, the builder is waiting for the agent.
 */
export function untakenMessages(reader: DbReader, taskId: TaskId): TaskMessageId[] {
  return listTaskThreadRows(reader, taskId)
    .filter(
      (m) =>
        m.author === TaskMessageAuthor.Builder &&
        m.kind === TaskMessageKind.Message &&
        m.deliveredAt === null,
    )
    .map((m) => m.id);
}

/**
 * The message as the session is sent it, in the thread's words: each picture that fits as a block
 * after `spent` bytes the session already holds goes as one, and the others are named by their paths
 * (the conversation library's `outgoingMessage`).
 */
export function outgoingMessage(
  message: TaskMessageRow,
  spent: number,
  limits: PictureLimits,
  readsPictureFiles = false,
  held = 0,
): OutgoingMessage {
  return deliveryOutgoing(
    message,
    spent,
    limits,
    readsPictureFiles,
    builderMessageText,
    randomUUID,
    held,
  );
}

export type LaneMessages = ReturnType<typeof createDelivery>;

export interface LaneMessagesDeps {
  readonly state: StateStore;
  readonly taskId: TaskId;
  readonly handle: Pick<SessionHandle, 'send' | 'interrupt'>;
  /** The picture limits of the account the session runs on. */
  readonly limits: PictureLimits;
  /** The builder message the session's prompt carried, and the uuid it went under. */
  readonly prompt?: { readonly uuid: string; readonly messageId: TaskMessageId };
  /**
   * The agent reads each picture from its stored file (Codex), and its lane can open none by its
   * path, so every push sends every picture of the message so, whatever the budget or an earlier send.
   */
  readonly readsPictureFiles?: boolean;
}

/** One lane session's side of the task's thread: the conversation library over its thread. */
export function createLaneMessages(deps: LaneMessagesDeps): LaneMessages {
  const { state, taskId } = deps;
  return createDelivery({
    state,
    conversation: () => taskConversationOf(state.db, taskId)?.id ?? null,
    handle: deps.handle,
    limits: deps.limits,
    ...(deps.prompt === undefined ? {} : { prompt: deps.prompt }),
    ...(deps.readsPictureFiles === undefined ? {} : { readsPictureFiles: deps.readsPictureFiles }),
    messageText: builderMessageText,
  });
}
