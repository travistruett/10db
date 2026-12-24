import {
  ConversationState,
  type ChatDto,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { useEffect, useRef, useState, type FocusEvent, type Ref, type RefObject } from 'react';
import { useChatModels, useDiscussTask } from '../../daemon/chat-queries';
import { useConversation, useConversationItemsState } from '../../daemon/conversation-queries';
import { DiscussionAsk, DiscussionThread } from '../radar/discussion';
import { SuggestedCriteriaList } from './suggested-criteria';
import classes from './task-drawer.module.css';
import { standingOffers, TaskOffers } from './task-offers';
import type { SuggestedCriteria } from './use-suggested-criteria';
import type { TaskActions } from './use-task-actions';

const SETTLED: ReadonlySet<ConversationState> = new Set([
  ConversationState.IdleCold,
  ConversationState.IdleWarm,
]);

/** What the thread leaves a suggested list: the answer above it keeps a few lines however far the box below grows. */
const SUGGESTED_ROOM = 'max(96px, calc(100cqh - 270px))';

/** The Chat tab: what was asked about the task and answered, with what the last answer offers to do under it. */
export function TaskChat({
  task,
  run,
  chat,
  actions,
  suggested,
}: {
  readonly task: TaskDto;
  readonly run: WorkstreamSummaryDto | undefined;
  /** Null before the first question. */
  readonly chat: ChatDto | null;
  readonly actions: TaskActions;
  readonly suggested: SuggestedCriteria;
}) {
  if (chat === null)
    return (
      <Text size="sm" c="dimmed">
        Ask anything about this task. The answer shows up here.
      </Text>
    );
  return (
    <Asked
      key={chat.id}
      task={task}
      run={run}
      chat={chat}
      actions={actions}
      suggested={suggested}
    />
  );
}

function Asked({
  task,
  run,
  chat,
  actions,
  suggested,
}: {
  readonly task: TaskDto;
  readonly run: WorkstreamSummaryDto | undefined;
  readonly chat: ChatDto;
  readonly actions: TaskActions;
  readonly suggested: SuggestedCriteria;
}) {
  const { items } = useConversationItemsState(chat.conversationId);
  const state = (useConversation(chat.conversationId).data ?? chat.conversation).state;
  // A turn under way may still take back what it offered.
  const settled = SETTLED.has(state);
  const offers = settled ? standingOffers(items, task.id, run?.lastActivityAt ?? null) : [];
  return (
    <Box className={classes['chat']}>
      <DiscussionThread
        chat={chat}
        hideable={false}
        foot={
          <>
            {settled && suggested.lines.length > 0 ? (
              <Box px="md" py="sm" className={classes['suggested']}>
                <SuggestedCriteriaList
                  suggested={suggested}
                  title="Acceptance criteria"
                  room={SUGGESTED_ROOM}
                  primary
                />
              </Box>
            ) : null}
            <TaskOffers offers={offers} actions={actions} />
          </>
        }
      />
    </Box>
  );
}

/**
 * Whether the builder is using the box: from the moment it takes the focus until they turn to the rest of the
 * drawer. A menu it opens lies outside the drawer and is still its own. The box shrinks as it is left, which moves
 * what stands over it, so a press elsewhere counts once it is a whole click: shrinking as the button goes down would
 * slide what was pressed out from under the pointer.
 */
function useInUse(box: RefObject<HTMLElement | null>): {
  readonly inUse: boolean;
  readonly onFocus: () => void;
  readonly onBlur: (event: FocusEvent) => void;
} {
  const [inUse, setInUse] = useState(false);
  const pressing = useRef(false);
  useEffect(() => {
    if (!inUse) return;
    const onPress = (): void => {
      pressing.current = true;
    };
    const onRelease = (): void => {
      pressing.current = false;
    };
    const onClick = ({ target }: MouseEvent): void => {
      if (!(target instanceof Element) || box.current?.contains(target)) return;
      if (target.closest('[data-surface-drawer]') !== null) setInUse(false);
    };
    const capture = { capture: true };
    document.addEventListener('pointerdown', onPress, capture);
    document.addEventListener('pointerup', onRelease, capture);
    document.addEventListener('pointercancel', onRelease, capture);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('pointerdown', onPress, capture);
      document.removeEventListener('pointerup', onRelease, capture);
      document.removeEventListener('pointercancel', onRelease, capture);
      document.removeEventListener('click', onClick);
      pressing.current = false;
    };
  }, [inUse, box]);
  return {
    inUse,
    onFocus: () => {
      setInUse(true);
    },
    // The keyboard's way out. Focus that lands on the drawer as a whole says nothing.
    onBlur: ({ relatedTarget }) => {
      if (pressing.current) return;
      if (!(relatedTarget instanceof Element) || box.current?.contains(relatedTarget)) return;
      const drawer = relatedTarget.closest('[data-surface-drawer]');
      if (drawer !== null && drawer !== relatedTarget) setInUse(false);
    },
  };
}

/**
 * The box at the foot of a task's drawer: one line until it is used, then the questions that fit where the task
 * stands and the model it asks. The first question makes the task's chat; every one is answered in the Chat tab.
 */
export function TaskAsk({
  hidden,
  task,
  chat,
  questions,
  chatShown,
  onAsk,
  askRef,
}: {
  readonly task: TaskDto;
  readonly chat: ChatDto | null;
  readonly questions: readonly string[];
  /** The Chat tab is open. */
  readonly chatShown: boolean;
  readonly onAsk: () => void;
  /** Asks a question for a button elsewhere in the drawer. */
  readonly askRef: Ref<(question: string) => void>;
  /** Something else has the foot for now; what is written in the box waits in it. */
  readonly hidden: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { inUse, onFocus, onBlur } = useInUse(box);
  const discuss = useDiscussTask(task.id);
  const models = useChatModels(task.projectId);
  // Read from the thread itself: the questions leave with the first one drawn in it, never a moment later, when a
  // second click of the same press would ask again.
  const { items } = useConversationItemsState(chat?.conversationId ?? null);
  const asked = items.some((item) => item.kind === 'message');
  const suggest = chatShown ? !asked : inUse;
  return (
    <Box ref={box} hidden={hidden} className={classes['ask']} onFocus={onFocus} onBlur={onBlur}>
      <DiscussionAsk
        about={{ kind: 'task', id: task.id }}
        chat={chat}
        scope={{ projectId: task.projectId, accountId: null }}
        start={async () => (await discuss.mutateAsync()).id}
        quiet={!inUse}
        suggestions={suggest ? questions : []}
        disabledReason={models.error?.message ?? null}
        onAsk={onAsk}
        askRef={askRef}
      />
    </Box>
  );
}
