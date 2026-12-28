import { WorkPlace, type ChatDto } from '@10db/contracts';
import { useState } from 'react';
import type { ChoseWork } from '../../daemon/chat-work-queries';
import { barHidden } from './bar-hidden';

/**
 * The state of the bar that asks where a chat's work happens: whether it is asking, what a lost choice said,
 * hiding the question (Esc) and keeping the answer to a choice.
 */
export function useWorkChoiceBar(chat: ChatDto) {
  const askedAt = chat.work?.askedAt ?? null;
  // Esc hides the bar until a refused change asks again, which changes `askedAt`.
  const [hiddenFor, setHiddenFor] = useState<string | null | undefined>(() =>
    barHidden.get(chat.id),
  );
  // What a lost choice said, kept with the question it answered so it never shows under a later one.
  const [settled, setSettled] = useState<{
    readonly work: ChoseWork['work'];
    readonly askedAt: string | null;
  } | null>(null);
  return {
    askedAt,
    asking: chat.work?.place === WorkPlace.Choosing && hiddenFor !== askedAt,
    // Kept until the next question is asked, which the bar's own line cannot do.
    shownSettled:
      settled !== null && (askedAt === null || settled.askedAt === askedAt) ? settled.work : null,
    hide: (): void => {
      barHidden.set(chat.id, askedAt);
      setHiddenFor(askedAt);
    },
    settle: (answer: ChoseWork): void => {
      setSettled(answer.chosen ? null : { work: answer.work, askedAt });
    },
  };
}
