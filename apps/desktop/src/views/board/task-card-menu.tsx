import {
  BoardStatus,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type TaskDto,
} from '@10db/contracts';
import { ActionIcon, Menu, Modal } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { useRef, useState } from 'react';
import { IconDots } from '@tabler/icons-react';
import type { DropTarget, MenuMove } from './drop-rules';
import type { HoldOption } from './task-hold';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { useTryIt } from './use-try-it';

const STARTABLE: readonly BoardStatus[] = [BoardStatus.Ready, BoardStatus.Backlog];
/**
 * An open task whose latest workstream was cancelled, or finished and was reopened after its pull
 * request closed, can run again; a failed one blocks the task and is retried from the Factory.
 */
const RESTARTABLE: readonly WorkstreamState[] = [WorkstreamState.Cancelled, WorkstreamState.Done];

/**
 * A Backlog task queues until its dependencies finish; a parked task never starts; a held one
 * queues again. A failed run shipped anyway whose pull request then closed without merging
 * (`shippedAnywayClosed`) sits in Blocked with nothing to retry, so it starts afresh from there, as
 * does one the daemon says is started again (`blocked.startAgain`).
 */
export function canStart(
  task: TaskDto,
  latest: WorkstreamState | undefined,
  shippedAnywayClosed = false,
  onItsCard = false,
): boolean {
  if (task.boardColumnId !== null || task.status !== TaskStatus.Open) return false;
  // A run that ended holding only its branch goes on by its card's answer, never by Start.
  if (onItsCard) return false;
  if (latest === WorkstreamState.Held) return true;
  const startsAfresh = shippedAnywayClosed || task.blocked?.startAgain === true;
  if (startsAfresh && latest === WorkstreamState.Failed)
    return task.boardStatus === BoardStatus.Blocked;
  if (!STARTABLE.includes(task.boardStatus)) return false;
  return task.workstreamId === null || (latest !== undefined && RESTARTABLE.includes(latest));
}

export interface TaskCardMenuProps {
  readonly task: TaskDto;
  /** The task's batch: a task in one and in no pass offers Try It when it holds a page. */
  readonly batch?: Pick<BatchDto, 'passId'> | undefined;
  readonly latest: WorkstreamState | undefined;
  /** The latest run failed, shipped anyway, and its pull request closed without merging. */
  readonly shippedAnywayClosed?: boolean;
  /** The latest run ended holding only its branch and waits on its card. */
  readonly onItsCard?: boolean;
  /** A Start for this task is out; asking again would only repeat it. */
  readonly starting?: boolean;
  /** Title of an unfinished dependency parked in a human column, which would keep a started task queued for ever. */
  readonly parkedDependency: string | null;
  readonly moves: readonly MenuMove[];
  readonly onMove: (target: DropTarget) => void;
  readonly onStart: () => void;
  /** Present when the task waits for a lane; it goes first in line. */
  readonly onRunNext?: () => void;
  /** Hold for a started task that has not run, or why it can't be held; absent when there is nothing to hold. */
  readonly hold?: HoldOption | null;
  readonly onHold?: () => void;
  /** Present for a held task: removing it deletes its worktree and branch. */
  readonly onRemove?: () => void;
  /** Present when the task's run can still stop; the board asks the builder to confirm. */
  readonly onCancelRun?: () => void;
  /** Present when the task's workstream failed and the daemon will retry it. */
  readonly onRetry?: () => void;
  /** Present when the task's batch is open or not shipped; abandoning deletes the branch when nothing is committed on it, keeps it otherwise, and cancels its unfinished tasks. */
  readonly onAbandon?: () => void;
  /** Why Abandon is held back: a run on the branch is live, and the daemon won't cut it short. */
  readonly abandonRefusal?: string | null;
  /** Present when the task's run failed or its pull request closed; closing takes the task off the Board. */
  readonly onCloseTask?: () => void;
  /** Present when the task's pull request closed without merging; reopening plans the task again. */
  readonly onReopenTask?: () => void;
  /** The line under Close: what becomes of the task's branch or worktree. */
  readonly closeLine?: string;
}

/**
 * A board holds one menu per card, and a Mantine Menu is costly to mount, so a card shows a plain button
 * until the builder first opens it; the menu mounts then, already open.
 */
export function TaskCardMenu(props: TaskCardMenuProps) {
  const [armed, setArmed] = useState(false);
  if (armed) return <OpenableTaskCardMenu {...props} />;
  return (
    <ActionIcon
      variant="subtle"
      color="gray"
      size="sm"
      aria-label={`Actions for ${props.task.title}`}
      aria-haspopup="menu"
      onClick={() => {
        setArmed(true);
      }}
    >
      <IconDots size={16} stroke={1.5} />
    </ActionIcon>
  );
}

function OpenableTaskCardMenu({
  task,
  batch,
  latest,
  shippedAnywayClosed = false,
  onItsCard = false,
  starting = false,
  parkedDependency,
  moves,
  onMove,
  onStart,
  onRunNext,
  hold = null,
  onHold,
  onRemove,
  onCancelRun,
  onRetry,
  onAbandon,
  abandonRefusal = null,
  onCloseTask,
  onReopenTask,
  closeLine,
}: TaskCardMenuProps) {
  const startable = canStart(task, latest, shippedAnywayClosed, onItsCard);
  const clipboard = useClipboard({ timeout: 1500 });
  // Mounted already open, the menu has no opener on record to give focus back to; this button is it.
  const opener = useRef<HTMLButtonElement>(null);
  // Held here, not in the dropdown, so a memory ask outlives the menu closing.
  const tryIt = useTryIt(task, batch);
  return (
    <>
      <Modal opened={tryIt.ask !== null} onClose={tryIt.dismissAsk} title="Try It" size="sm">
        {tryIt.ask === null ? null : (
          <AppBudgetAskView
            ask={tryIt.ask}
            busy={tryIt.busy}
            onAnswer={tryIt.run}
            onCancel={tryIt.dismissAsk}
          />
        )}
      </Modal>
      <Menu
        position="bottom-end"
        withinPortal
        defaultOpened
        onClose={() => {
          opener.current?.focus();
        }}
      >
        <Menu.Target>
          <ActionIcon
            ref={opener}
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={`Actions for ${task.title}`}
          >
            <IconDots size={16} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {tryIt.offered ? (
            <>
              <Menu.Item
                disabled={tryIt.disabled}
                onClick={() => {
                  tryIt.run();
                }}
              >
                {tryIt.label}
              </Menu.Item>
              {tryIt.cost === null ? null : <Menu.Label tt="none">{tryIt.cost}</Menu.Label>}
              {moves.length > 0 || startable ? <Menu.Divider /> : null}
            </>
          ) : null}
          {moves.map((m) => (
            <Menu.Item
              key={m.label}
              disabled={m.target === null || m.refusal !== null}
              onClick={() => {
                if (m.target && m.refusal === null) onMove(m.target);
              }}
            >
              {m.refusal === null ? m.label : `${m.label} (${m.refusal})`}
            </Menu.Item>
          ))}
          {moves.length > 0 && startable ? <Menu.Divider /> : null}
          {startable ? (
            <Menu.Item disabled={starting || parkedDependency !== null} onClick={onStart}>
              {starting
                ? 'Starting…'
                : parkedDependency === null
                  ? 'Start'
                  : `Start (${parkedDependency} is parked; move it to Backlog or Ready first)`}
            </Menu.Item>
          ) : null}
          {onRunNext ? (
            <>
              {moves.length > 0 ? <Menu.Divider /> : null}
              <Menu.Item onClick={onRunNext}>Run Next</Menu.Item>
            </>
          ) : null}
          {hold ? (
            <Menu.Item
              disabled={hold.kind === 'refused'}
              onClick={() => {
                if (hold.kind === 'hold') onHold?.();
              }}
            >
              {hold.kind === 'hold' ? 'Hold' : `Hold (${hold.reason.replace(/\.$/, '')})`}
            </Menu.Item>
          ) : null}
          {onRemove ? (
            <Menu.Item color="red" onClick={onRemove}>
              Remove
            </Menu.Item>
          ) : null}
          {onCancelRun || onRetry || onAbandon || onCloseTask || onReopenTask ? (
            <Menu.Divider />
          ) : null}
          {onCancelRun ? (
            <Menu.Item color="red" onClick={onCancelRun}>
              Cancel Run
            </Menu.Item>
          ) : null}
          {onRetry ? <Menu.Item onClick={onRetry}>Retry</Menu.Item> : null}
          {onReopenTask ? <Menu.Item onClick={onReopenTask}>Reopen</Menu.Item> : null}
          {onCloseTask ? (
            <>
              <Menu.Item onClick={onCloseTask}>Close Task</Menu.Item>
              {closeLine ? <Menu.Label tt="none">{closeLine}</Menu.Label> : null}
            </>
          ) : null}
          {onAbandon ? (
            <Menu.Item color="red" disabled={abandonRefusal !== null} onClick={onAbandon}>
              {abandonRefusal === null
                ? 'Abandon'
                : `Abandon (${abandonRefusal.replace(/\.$/, '')})`}
            </Menu.Item>
          ) : null}
          <Menu.Divider />
          {/* The menu stays open so the item can say it copied. */}
          <Menu.Item
            closeMenuOnClick={false}
            onClick={() => {
              clipboard.copy(task.id);
            }}
          >
            {clipboard.copied ? 'Copied' : 'Copy ID'}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </>
  );
}
