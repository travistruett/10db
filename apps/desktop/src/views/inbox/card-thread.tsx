import type { ChatDto, InboxItemDto } from '@10db/contracts';
import { Anchor, Box } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { ConversationFlow, WorkingLine } from '../../conversation';
import { useCardDiscussion } from '../../daemon/chat-queries';
import { useDiscussionEntries } from '../radar/discussion-entries';
import { useOpenSessionNotice } from '../sessions/open-session';
import classes from './card-actions.module.css';
import { useHasWindowPages } from './update-page';
import { KEYS_IGNORE_ATTRIBUTE } from './use-inbox-keys';

/** The question asked last, as the page draws it. */
const lastQuestion = (el: HTMLElement): Element | undefined =>
  [...el.querySelectorAll('[data-question]')].at(-1);

/**
 * What was asked about a card and answered, as the end of the card's own text: the words alone, in the page's
 * scroll. What the agent read to answer is in Sessions. `asked` counts the questions sent from this window: each
 * brings its question into view, and the page follows the answer until the question is at the top or the builder
 * moves the page.
 */
export function CardThread({
  item,
  asked,
}: {
  readonly item: InboxItemDto;
  readonly asked: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chat = useCardDiscussion(item.id);
  useEffect(() => {
    const el = box.current;
    if (el === null || asked === 0) return;
    // The question just sent is not drawn yet, so the page stays where it is until one after this one is.
    const before = lastQuestion(el);
    // The page can't scroll past its end, so a short answer leaves the page there, its question in view.
    const follow = new ResizeObserver(() => {
      const question = lastQuestion(el);
      if (question !== before) question?.scrollIntoView({ block: 'start' });
    });
    follow.observe(el);
    const stopped = new AbortController();
    const leave = (): void => {
      follow.disconnect();
      stopped.abort();
    };
    const heard = { capture: true, passive: true, signal: stopped.signal };
    for (const moves of ['wheel', 'touchmove', 'pointerdown'] as const)
      document.addEventListener(moves, leave, heard);
    // Writing the next question moves nothing; any other key may.
    document.addEventListener(
      'keydown',
      ({ target }) => {
        if (target instanceof Element && target.closest(`[${KEYS_IGNORE_ATTRIBUTE}]`) !== null)
          return;
        leave();
      },
      heard,
    );
    window.addEventListener('resize', leave, heard);
    return leave;
  }, [asked]);
  return (
    <div ref={box} className={classes['thread']}>
      {chat === null ? null : <Exchange chat={chat} />}
    </div>
  );
}

function Exchange({ chat }: { readonly chat: ChatDto }) {
  const { conversation, entries, working, streaming, tool } = useDiscussionEntries(chat, {
    words: true,
  });
  const { open, notice } = useOpenSessionNotice();
  const inSessions = useHasWindowPages();
  if (entries.length === 0) return null;
  const agentLabel = conversation.capabilities.label;
  return (
    <Box role="region" aria-label="Questions about this card" className={classes['exchange']}>
      <ConversationFlow entries={entries} agentLabel={agentLabel} busy={streaming !== null} />
      <WorkingLine
        conversation={conversation}
        streaming={streaming}
        agentLabel={agentLabel}
        starting="Working…"
        {...(tool === undefined ? {} : { tool })}
      />
      {notice}
      {working || !inSessions ? null : (
        <Anchor
          component="button"
          type="button"
          fz={12}
          c="dimmed"
          mt="xs"
          onClick={() => {
            open(chat.id);
          }}
        >
          Open in Sessions
        </Anchor>
      )}
    </Box>
  );
}
