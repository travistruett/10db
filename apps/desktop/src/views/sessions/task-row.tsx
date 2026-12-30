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
import { Box, Button, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useAllowed } from '../../conversation/row-state';
import { usePatchChat } from '../../daemon/chat-queries';
import { useNamedReach, usePatchTask, useRemoveTask, useTasks } from '../../daemon/queries';
import classes from './task-row.module.css';

// Sessions UI spec §7.3, "Task rows": a chat's builder tools as one-line rows. The title opens the task on the
// Board and Undo shows on hover. Tasks filed one after another share one box (`FiledTasks`). Undo removes an
// unstarted task, puts back an edit's old values, or restores the title; the daemon's refusal (a task that has
// started) is said in the row itself.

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
  builderChecks: 'whether you check it',
  areas: 'the areas',
  dependsOn: 'what it waits on',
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

/** The task the row names, from its project's list; undefined while unknown. */
function useListedTask(projectId: ProjectId, taskId: TaskId | null) {
  const tasks = useTasks(projectId, useNamedReach(projectId, taskId === null ? [] : [taskId]));
  return tasks.data?.find((t) => t.id === taskId);
}

interface Line {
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
  boxed = false,
}: {
  readonly rowId: string;
  readonly result: ChatToolResult;
  readonly context: TaskRowContext;
  /** In a box whose heading already says what was done, so the row is the title alone. */
  readonly boxed?: boolean;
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
          title: `Started ${task?.title ?? 'a task'}`,
          meta: '',
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'task_offer':
        return {
          title: `Suggested ${result.actions.map(({ action }) => OFFER_WORDS[action]).join(' or ')}`,
          meta: '',
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'task_criteria':
        return {
          title: `Suggested ${String(result.criteria.length)} acceptance ${result.criteria.length === 1 ? 'criterion' : 'criteria'}`,
          meta: result.criteria.join(' · '),
          board: result.taskId,
          undo: null,
          undone: '',
        };
      case 'title':
        return {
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

  const struck = undone && result.kind === 'task' ? 'line-through' : undefined;
  return (
    <Box role={boxed ? 'listitem' : undefined} className={classes['frame']}>
      <div className={classes['row']}>
        {line.board === null || undone ? (
          <Text size="sm" title={line.title} td={struck} className={classes['title']}>
            {line.title}
          </Text>
        ) : (
          <Text
            size="sm"
            title={line.title}
            className={classes['title']}
            renderRoot={(props) => (
              <Link {...props} to="/board" search={{ task: line.board ?? undefined }} />
            )}
          >
            {line.title}
          </Text>
        )}
        {line.meta === '' || boxed ? null : (
          <Text size="xs" c="dimmed" truncate title={line.meta} className={classes['meta']}>
            {line.meta}
          </Text>
        )}
        {undone ? (
          <Text size="xs" c="dimmed" ml="auto" style={{ flex: 'none' }}>
            {line.undone}
          </Text>
        ) : line.undo === null ? null : (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            onClick={undo}
            className={classes['undo']}
          >
            Undo
          </Button>
        )}
      </div>
      {refusal === null ? null : (
        <Text size="xs" c="red">
          {refusal}
        </Text>
      )}
    </Box>
  );
}

/** How many filed tasks the box shows before the rest wait behind Show All. */
const FILED_SHOWN = 6;

export interface FiledTask {
  readonly rowId: string;
  readonly result: Extract<ChatToolResult, { kind: 'task' }>;
}

/** Tasks a turn filed one after another, as one box: how many and where, then a line for each. */
export function FiledTasks({
  tasks,
  context,
}: {
  readonly tasks: readonly FiledTask[];
  readonly context: TaskRowContext;
}) {
  const [whole, setWhole] = useState(false);
  const columns = new Set(tasks.map((task) => task.result.column));
  const [column] = columns;
  const heading = `${String(tasks.length)} tasks added${columns.size === 1 && column !== undefined ? ` to ${column}` : ''}`;
  const shown = whole ? tasks : tasks.slice(0, FILED_SHOWN);
  return (
    <Box className={classes['filed']}>
      <Text size="xs" c="dimmed" pb={4}>
        {heading}
      </Text>
      <div role="list" aria-label={heading}>
        {shown.map((task) => (
          <TaskRow
            key={task.rowId}
            rowId={task.rowId}
            result={task.result}
            context={context}
            boxed
          />
        ))}
      </div>
      {shown.length < tasks.length ? (
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          ml={-8}
          onClick={() => {
            setWhole(true);
          }}
        >
          Show All
        </Button>
      ) : null}
    </Box>
  );
}
