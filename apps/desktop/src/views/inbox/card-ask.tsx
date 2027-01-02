import { askedAnswerOf, type InboxItemDto } from '@10db/contracts';
import { Box, Button } from '@mantine/core';
import { IconHelpCircle } from '@tabler/icons-react';
import {
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { pendingAsks, useConversationCards } from '../../conversation/permission-request';
import { useCardDiscussion, useChatModels, useDiscussCard } from '../../daemon/chat-queries';
import { useConversationItemsState } from '../../daemon/conversation-queries';
import { useAskInUse } from '../radar/ask-in-use';
import { DiscussionAsk } from '../radar/discussion';
import classes from './card-actions.module.css';
import { CardAskSlot } from './card-ask-slot';
import { cardQuestions } from './card-questions';
import { CardThread } from './card-thread';
import { KEYS_IGNORE_ATTRIBUTE } from './use-inbox-keys';

/** What the card's Explain button asks. */
const EXPLAIN =
  'In plain words: what is this about, what would each answer do here, and which one would you pick and why?';

/** What the Inbox does with the box from outside, such as its `a` key. */
export interface AskHandle {
  readonly focus: () => void;
}

/**
 * Asking about the card on screen: the box stands in the card's bar, over its answers, and what is said ends the
 * card's text. The first question makes the card's chat, on the account of the card's project.
 */
export function AskAboutCard({
  item,
  askRef,
  children,
}: {
  readonly item: InboxItemDto;
  readonly askRef: Ref<AskHandle>;
  /** The card. */
  readonly children: ReactNode;
}) {
  const [asked, setAsked] = useState(0);
  const chat = useCardDiscussion(item.id);
  const discussed = chat !== null;
  // Only the oldest ask is docked, so a later one leaves the answers where they are.
  const docked = pendingAsks(useConversationCards(chat?.conversationId ?? null))[0];
  const answering = docked !== undefined && askedAnswerOf(docked)?.cardId === item.id;
  const ask = useRef<(question: string) => void>(null);
  return (
    <CardAskSlot
      value={{
        answering,
        thread: <CardThread item={item} asked={asked} />,
        ask: (
          <CardAsk
            item={item}
            askRef={askRef}
            sendRef={ask}
            onAsk={() => {
              setAsked((count) => count + 1);
            }}
          />
        ),
        explain:
          discussed || asked > 0 ? null : (
            <Button
              variant="default"
              size="compact-sm"
              leftSection={<IconHelpCircle size={14} stroke={1.5} aria-hidden />}
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                ask.current?.(EXPLAIN);
              }}
            >
              Explain This
            </Button>
          ),
      }}
    >
      {children}
    </CardAskSlot>
  );
}

/** One line until it is used, then the questions a builder most likely has and the model it asks. */
function CardAsk({
  item,
  askRef,
  sendRef,
  onAsk,
}: {
  readonly item: InboxItemDto;
  readonly askRef: Ref<AskHandle>;
  /** Asks a question for a button on the card. */
  readonly sendRef: Ref<(question: string) => void>;
  readonly onAsk: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { inUse, onFocus, onBlur, leave } = useAskInUse(box, 'main');
  const chat = useCardDiscussion(item.id);
  const discuss = useDiscussCard(item.id);
  const models = useChatModels(item.projectId);
  const { items } = useConversationItemsState(chat?.conversationId ?? null);
  const asked = items.some((entry) => entry.kind === 'message');
  useImperativeHandle(askRef, () => ({
    focus: () => box.current?.querySelector('textarea')?.focus(),
  }));
  // Esc hands the keyboard back to the card, so its digits and Enter answer it again.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    event.target.blur();
    leave();
  };
  return (
    <Box
      ref={box}
      className={classes['ask']}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      {...{ [KEYS_IGNORE_ATTRIBUTE]: true }}
    >
      <DiscussionAsk
        about={{ kind: 'card', id: item.id }}
        chat={chat}
        scope={{ projectId: item.projectId }}
        start={async () => (await discuss.mutateAsync()).id}
        onAsk={onAsk}
        askRef={sendRef}
        quiet={!inUse}
        suggestions={inUse && !asked ? cardQuestions(item) : []}
        disabledReason={models.error?.message ?? null}
      />
    </Box>
  );
}
