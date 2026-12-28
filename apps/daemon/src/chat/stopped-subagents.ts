import type { ChatId } from '@10db/contracts';
import { z } from 'zod';
import { listSetting, type DbReader, type WriteContext } from '@10db/db';

// The subagents a session lost when 10db closed it, kept until a session of the chat has been told.
// The resumed provider session reads its own end of them as the builder stopping them, and goes on
// without starting them again unless it is told otherwise.

const stopped = (chatId: ChatId) => listSetting(`chat-stopped-subagents:${chatId}`, z.string());

/** What each was doing, oldest first. */
export function readStoppedSubagents(db: DbReader, chatId: ChatId): string[] {
  return stopped(chatId).read(db);
}

export function recordStoppedSubagents(
  ctx: WriteContext,
  chatId: ChatId,
  doing: readonly string[],
): void {
  const { read, write } = stopped(chatId);
  write(ctx, [...read(ctx.tx), ...doing]);
}

/** Drops the `count` oldest, which a session has now been told of. */
export function forgetStoppedSubagents(ctx: WriteContext, chatId: ChatId, count: number): void {
  const { read, write } = stopped(chatId);
  write(ctx, read(ctx.tx).slice(count));
}

export function stoppedSubagentsNote(doing: readonly string[]): string {
  return `10db closed your earlier session, which stopped these subagents before they finished: ${doing.join('; ')}. The builder did not stop them: if you still need what one was doing, start it again, whatever another notice says.`;
}
