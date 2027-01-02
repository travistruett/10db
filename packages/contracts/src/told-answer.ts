import { z } from 'zod';
import type { InboxItemDto } from './entities';
import { InboxItemId } from './ids';

/** The `detail` key of a chat's inline ask for an answer to a card: the card and the answer it is for. */
export const TOLD_ANSWER_DETAIL = 'toldAnswer';

export const AskedAnswer = z.object({ cardId: InboxItemId, choice: z.string() });
export type AskedAnswer = z.infer<typeof AskedAnswer>;

/** The card and answer an inline ask is for; null for any other ask. */
export const askedAnswerOf = (ask: Pick<InboxItemDto, 'detail'>): AskedAnswer | null =>
  AskedAnswer.safeParse(ask.detail?.[TOLD_ANSWER_DETAIL]).data ?? null;
