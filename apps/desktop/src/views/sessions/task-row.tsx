import {
  BoardStatus,
  TaskOfferAction,
  type ChatId,
  type ChatToolResult,
  type ProjectId,
  type TaskEditPrevious,
  type TaskId,
  andList,
} from '@10db/contracts';
import { Box, Button, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useAllowed } from '../../conversation/row-state';
import { usePatchChat } from '../../daemon/chat-queries';
import { useNamedReach, usePatchTask, useRemoveTask, useTasks } from '../../daemon/queries';
import classes from './task-row.module.css';

// Sessions UI spec §7.3, "Task rows": a chat's builder tools as one-line rows, with Open on Board and Undo.
// A row is not expandable. Undo removes an unstarted task, puts back an edit's old values, or restores the
// title; the daemon's refusal (a task that has started) is said in the row itself.

export interface TaskRowContext {
  readonly chatId: ChatId;
  readonly projectId: ProjectId;
}

/** What each field of a task is called in "Changed the title and the criteria". */
const FIELD_WORDS: Readonly<Record<keyof TaskEditPrevious, string>> = {
  title: 'the title',
  why: 'the why',
  description: 'the description',
  acceptanceCriteria: 'the criteria',
  rigor: 'the rigor',
  kinds: 'the kinds',
  kindsOff: 'the kinds taken off',
  effortPin: 'the effort',
  areas: 'the areas',
  landing: 'the landing',
};

/** What each action an answer offers is called in "Suggested Retry or Close Task": the drawer's own labels. */
const OFFER_WORDS: Readonly<Record<TaskOfferAction, string>> = {
  [TaskOfferAction.Retry]: 'Retry',
  [TaskOfferAction.Start]: 'Start',
  [TaskOfferAction.StartOver]: 'Start Over',
  [TaskOfferAction.RunNext]: 'Run Next',
  [TaskOfferAction.Reopen]: 'Reopen Task',
  [TaskOfferAction.Hold]: 'Hold',
  [TaskOfferAction.CancelRun]: 'Cancel Run',
  [TaskOfferAction.Close]: 'Close Task',
};

/** "the title", "the title and the criteria", "the title, the why and the criteria". */
export function fieldsInWords(previous: TaskEditPrevious): string {
  const words = (Object.keys(previous) as (keyof TaskEditPrevious)[]).map((k) => FIELD_WORDS[k]);
  return words.length === 0 ? 'the task' : andList(words);
}

/** A task still sits where it can be taken back until its first run. */
const UNSTARTED: ReadonlySet<string> = new Set([BoardStatus.Backlog, BoardStatus.Ready]);

function Dot() {
  return (
    <Box
      aria-hidden="true"
      w={8}
      h={8}
      bg="var(--mantine-color-dimmed)"
      style={{ borderRadius: '50%', flex: 'none' }}
    />
  );
}

function OpenOnBoard({ taskId }: { readonly taskId: TaskId }) {
  return (
    <Button
      size="compact-xs"
      variant="subtle"
      style={{ flex: 'none' }}
      renderRoot={(props) => <Link {...props} to="/board" search={{ task: taskId }} />}
    >
      Open on Board
    </Button>
  );
}

/** The task the row names, from its project's list; undefined while unknown. */
function useListedTask(projectId: ProjectId, taskId: TaskId | null) {
  const tasks = useTasks(projectId, useNamedReach(projectId, taskId === null ? [] : [taskId]));
  return tasks.data?.find((t) => t.id === taskId);
}

interface Line {
  readonly dot: boolean;
  readonly title: string;
  readonly meta: string;
  readonly board: TaskId | null;
  readonly undo: (() => Promise<unknown>) | null;
  /** What the row says once Undo has run. */
  readonly undone: string;
}

export function TaskRow({
  rowId,
  result,
  context,
}: {
  readonly rowId: string;
  readonly result: ChatToolResult;
  readonly context: TaskRowContext;
}) {
  const remove = useRemoveTask();
  const patchTask = usePatchTask();
  const patchChat = usePatchChat();
  const taskId = result.kind === 'title' ? null : result.taskId;
  const task = useListedTask(context.projectId, taskId);
  // Whether the daemon can still take the task's change back: unknown reads as yes, and the daemon decides.
  const unstarted = taskId !== null && (task === undefined || UNSTARTED.has(task.boardStatus));
  // Whether Undo has run outlives the row: a windowed list unmounts rows that scroll away.
  const [undone, markUndone] = useAllowed(`${rowId}:undone`);
  const [refusal, setRefusal] = useState<string | null>(null);

  const line = ((): Line => {
    switch (result.kind) {
      case 'task':
        return {
          dot: true,
          title: result.title,
          meta: `Added to ${result.column}`,
          board: result.taskId,
          undo: unstarted ? () => remove.mutateAsync(result.taskId) : null,
          undone: 'Removed',
        };
      case 'task_edit': {
        const { previous } = result;
        const any = Object.keys(previous).length > 0;
        return {
          dot: false,
          title: result.title,
          meta: `Changed ${fieldsInWords(previous)}`,
          board: result.taskId,
          undo:
            unstarted && any
              ? () => patchTask.mutateAsync({ taskId: result.taskId, patch: previous })
              : null,
          undone: 'Restored',
        };
      }
      case 'start':
        return {
          dot: false,
          title: `Started ${task?.title ?? 'a task'}`,
          meta: '',
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'task_offer':
        return {
          dot: false,
          title: `Suggested ${result.actions.map(({ action }) => OFFER_WORDS[action]).join(' or ')}`,
          meta: '',
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'task_criteria':
        return {
          dot: false,
          title: `Suggested ${String(result.criteria.length)} acceptance ${result.criteria.length === 1 ? 'criterion' : 'criteria'}`,
          meta: result.criteria.join(' · '),
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'title':
        return {
          dot: false,
          title: `Renamed this session to ‘${result.title}’`,
          meta: '',
          board: null,
          undo: () =>
            patchChat.mutateAsync({ chatId: context.chatId, title: result.previousTitle }),
          undone: 'Restored',
        };
    }
  })();

  const undo = (): void => {
    const run = line.undo;
    if (run === null) return;
    setRefusal(null);
    run().then(
      () => {
        markUndone();
      },
      (error: unknown) => {
        setRefusal(error instanceof Error ? error.message : String(error));
      },
    );
  };

  return (
    <Box className={classes['frame']}>
      <Group gap={8} wrap="nowrap" mih={28} className={classes['row']}>
        {line.dot ? <Dot /> : null}
        <Text
          size="sm"
          className={classes['title']}
          title={line.title}
          td={undone && result.kind === 'task' ? 'line-through' : undefined}
        >
          {line.title}
        </Text>
        {line.meta === '' ? null : (
          <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
            {line.meta}
          </Text>
        )}
        <Box className={classes['space']} />
        {undone ? (
          <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
            {line.undone}
          </Text>
        ) : (
          <>
            {line.board === null ? null : <OpenOnBoard taskId={line.board} />}
            {line.undo === null ? null : (
              <Button size="compact-xs" variant="subtle" onClick={undo} style={{ flex: 'none' }}>
                Undo
              </Button>
            )}
          </>
        )}
      </Group>
      {refusal === null ? null : (
        <Text size="xs" c="red" pl={16}>
          {refusal}
        </Text>
      )}
    </Box>
  );
}
