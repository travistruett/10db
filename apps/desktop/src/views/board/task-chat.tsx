import {
  ConversationState,
  type ChatDto,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { useRef, type Ref } from 'react';
import { useChatModels, useDiscussTask } from '../../daemon/chat-queries';
import { useConversation, useConversationItemsState } from '../../daemon/conversation-queries';
import { useAskInUse } from '../radar/ask-in-use';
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
  const { inUse, onFocus, onBlur } = useAskInUse(box, '[data-surface-drawer]');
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
