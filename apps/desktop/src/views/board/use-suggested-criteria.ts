import {
  BoardStatus,
  ConversationItemAuthor,
  ConversationState,
  TaskStatus,
  type ChatDto,
  type ConversationItemDto,
  type ConversationItemId,
  type TaskDto,
} from '@10db/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { useChatModels } from '../../daemon/chat-queries';
import { useConversation, useConversationItemsState } from '../../daemon/conversation-queries';
import { usePatchTask } from '../../daemon/queries';
import { chatToolResult } from '../sessions/chat-entries';
import { criteriaLines } from './areas-text';
import { SUGGEST_CRITERIA } from './criteria-to-suggest';

export interface SuggestedLine {
  readonly text: string;
  readonly kept: boolean;
}

/** The acceptance criteria the task's chat suggests, as the builder has changed them so far. */
export interface SuggestedCriteria {
  /** The task still takes criteria: it is open, on the Board, and its work has not landed. */
  readonly open: boolean;
  /** The latest list; empty once it was added or dismissed. */
  readonly lines: readonly SuggestedLine[];
  /** What the chat that was asked for a list says while there is none yet; null when none is on its way. */
  readonly coming: string | null;
  /** Why the chat can't be asked for one, such as an account with no model for it. */
  readonly refusal: string | null;
  readonly change: (at: number, change: Partial<SuggestedLine>) => void;
  /** Puts the kept lines on the task, after the ones it has. */
  readonly add: () => void;
  readonly dismiss: () => void;
  readonly adding: boolean;
  readonly error: string | null;
}

// The lists the builder added or dismissed, kept for the next time the drawer opens: a list whose every line was
// rewritten looks like none of the task's criteria.
const ANSWERED_KEY = 'tendb.board.answeredCriteria';
const ANSWERED_MAX = 100;
const Answered = z.array(z.string());

function readAnswered(): readonly string[] {
  try {
    const parsed = Answered.safeParse(JSON.parse(localStorage.getItem(ANSWERED_KEY) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

interface Standing {
  readonly id: ConversationItemId;
  readonly lines: readonly SuggestedLine[];
}

/** The newest list the chat suggested for the task, without the lines the task already has. */
function newestList(
  items: readonly ConversationItemDto[],
  task: Pick<TaskDto, 'id' | 'acceptanceCriteria'>,
): Standing | null {
  for (const item of items.toReversed()) {
    if (item.kind !== 'tool_call') continue;
    const result = chatToolResult(item.call);
    if (result?.kind !== 'task_criteria' || result.taskId !== task.id) continue;
    const lines = result.criteria
      .filter((text) => !task.acceptanceCriteria.includes(text))
      .map((text) => ({ text, kept: true }));
    return { id: item.id, lines };
  }
  return null;
}

const READING = 'Reading the code to suggest some. It answers in Chat.';

/** Where a list that was asked for is; a chat in any other state has none on its way. */
const COMING: Readonly<Partial<Record<ConversationState, string>>> = {
  [ConversationState.Starting]: READING,
  [ConversationState.Running]: READING,
  [ConversationState.WaitingCard]:
    'It needs an answer from you in Chat before it can suggest some.',
  [ConversationState.PausedAccount]: 'Asked in Chat. It answers once the account can run again.',
};

/** Held by the drawer, so what the builder changed in the list is the same in the Brief and in Chat. */
export function useSuggestedCriteria(
  task: TaskDto,
  chat: ChatDto | null,
  onAdded: () => void,
): SuggestedCriteria {
  const { items } = useConversationItemsState(chat?.conversationId ?? null);
  const conversation = useConversation(chat?.conversationId ?? null).data ?? chat?.conversation;
  const models = useChatModels(task.projectId);
  const patch = usePatchTask();
  const [answered, setAnswered] = useState(readAnswered);
  const [changed, setChanged] = useState<Standing | null>(null);

  const open =
    task.status === TaskStatus.Open &&
    (task.passId ?? null) === null &&
    task.boardStatus !== BoardStatus.InReview &&
    task.boardStatus !== BoardStatus.Done;
  const newest = open ? newestList(items, task) : null;
  const standing = newest === null || answered.includes(newest.id) ? null : newest;
  // A list sent again keeps what the builder dropped from the one before it.
  const dropped = new Set(changed?.lines.flatMap((line) => (line.kept ? [] : [line.text])));
  const lines =
    changed !== null && changed.id === standing?.id
      ? changed.lines
      : (standing?.lines ?? []).map((line) => ({ ...line, kept: !dropped.has(line.text) }));
  const asked = items.findLast(
    (item) => item.kind === 'message' && item.author === ConversationItemAuthor.Builder,
  );

  const answer = (id: ConversationItemId): void => {
    const next = [id, ...readAnswered()].slice(0, ANSWERED_MAX);
    setAnswered(next);
    try {
      localStorage.setItem(ANSWERED_KEY, JSON.stringify(next));
    } catch {
      // No storage: it is answered for as long as this drawer is open.
    }
  };
  return {
    open,
    lines,
    coming:
      conversation !== undefined && asked?.kind === 'message' && asked.text === SUGGEST_CRITERIA
        ? (COMING[conversation.state] ?? null)
        : null,
    refusal: models.error?.message ?? null,
    change: (at, change) => {
      if (standing === null) return;
      setChanged({
        id: standing.id,
        lines: lines.map((line, index) => (index === at ? { ...line, ...change } : line)),
      });
    },
    add: () => {
      if (standing === null) return;
      const kept = criteriaLines(
        lines.flatMap((line) => (line.kept ? [line.text] : [])).join('\n'),
      ).filter((line) => !task.acceptanceCriteria.includes(line));
      patch.mutate(
        {
          taskId: task.id,
          patch: { acceptanceCriteria: [...task.acceptanceCriteria, ...new Set(kept)] },
        },
        {
          onSuccess: () => {
            answer(standing.id);
            onAdded();
          },
        },
      );
    },
    dismiss: () => {
      if (standing !== null) answer(standing.id);
    },
    adding: patch.isPending,
    error: patch.error?.message ?? null,
  };
}
