import type { ChatDto, InboxItemDto } from '@10db/contracts';
import { Anchor, Box } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { ConversationFlow, WorkingLine } from '../../conversation';
import { useCardDiscussion } from '../../daemon/chat-queries';
import { useDiscussionEntries } from '../radar/discussion-entries';
import { useOpenSessionNotice } from '../sessions/open-session';
import classes from './card-actions.module.css';
import { useHasWindowPages } from './update-page';

/**
 * What was asked about a card and answered, as the end of the card's own text: the words alone, in the page's
 * scroll. What the agent read to answer is in Sessions. `asked` counts the questions sent from this window: each
 * brings its question into view, and the page follows the answer until the question is at the top or the builder
 * takes the scroll.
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
    const scroller = el?.closest('main') ?? null;
    if (el === null || scroller === null || asked === 0) return;
    // The page can't scroll past its end, so a short answer leaves the page there, its question in view.
    const follow = new ResizeObserver(() => {
      [...el.querySelectorAll('[data-question]')].at(-1)?.scrollIntoView({ block: 'start' });
    });
    follow.observe(el);
    const leave = (): void => {
      follow.disconnect();
    };
    const taken = ['wheel', 'touchmove', 'pointerdown'] as const;
    for (const event of taken) scroller.addEventListener(event, leave, { passive: true });
    return () => {
      leave();
      for (const event of taken) scroller.removeEventListener(event, leave);
    };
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
