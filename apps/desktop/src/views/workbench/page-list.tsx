import type { AreaDef, PassStartPageDto } from '@10db/contracts';
import type { TaskId } from '@10db/contracts';
import { ActionIcon, Group, Menu, Stack, Text, Title } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useRemoveTask } from '../../daemon/queries';
import { TickCard, TickRow } from './tick-list';
import { ConfirmModal } from '../../shell/confirm-modal';
import {
  blockedReason,
  changedLine,
  othersOf,
  pageLabelIn,
  type JoinableTask,
  type PickTicks,
} from './start-pass-rules';

export interface PageListProps {
  readonly pages: readonly PassStartPageDto[];
  readonly tasks: readonly JoinableTask[];
  readonly areas: readonly AreaDef[];
  readonly ticks: PickTicks;
  readonly onTicks: (ticks: PickTicks) => void;
  /** Now, in epoch milliseconds: when each page's files last changed is said from here. */
  readonly now: number;
}

/** A titled list on the start page: a heading with its count and one dimmed line, then the rows in a card. */
function TickSection({
  title,
  line,
  count,
  children,
}: {
  readonly title: string;
  readonly line: string;
  readonly count: number;
  readonly children: readonly ReactNode[];
}) {
  return (
    <Stack gap="xs" role="group" aria-label={title}>
      <Stack gap={2}>
        <Group gap="xs" align="baseline">
          <Title order={4}>{title}</Title>
          <Text size="sm" c="dimmed">
            {count}
          </Text>
        </Group>
        <Text size="sm" c="dimmed">
          {line}
        </Text>
      </Stack>
      <TickCard>{children}</TickCard>
    </Stack>
  );
}

/** An open UI task's menu: open it on the Board, or remove it (it has not run). */
function TaskMenu({
  taskId,
  title,
  ran,
}: {
  readonly taskId: TaskId;
  readonly title: string;
  readonly ran: boolean;
}) {
  const navigate = useNavigate();
  const remove = useRemoveTask();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Menu position="bottom-end">
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${title} options`}>
            <IconDots size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            onClick={() => {
              void navigate({ to: '/board', search: { task: taskId } });
            }}
          >
            Open on Board
          </Menu.Item>
          <Menu.Item
            color="red"
            onClick={() => {
              remove.reset();
              setAsking(true);
            }}
          >
            Discard Task
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <ConfirmModal
        opened={asking}
        title="Discard Task"
        confirmLabel="Discard Task"
        destructive
        loading={remove.isPending}
        error={remove.isError ? remove.error.message : null}
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          remove.mutate(taskId, {
            onSuccess: () => {
              setAsking(false);
            },
          });
        }}
      >
        {ran
          ? `Remove "${title}"? It leaves the Board; what its earlier runs did stays in its history.`
          : `Remove "${title}"? It has not run, so nothing else is lost; it leaves the Board.`}
      </ConfirmModal>
    </>
  );
}

/**
 * The project's pages as rows to tick, then the open UI tasks that can join (Workbench spec §4.2). A
 * row that would hold a file a ticked row holds is disabled and says why, by the same rule the search
 * picker uses (`blockedReason`).
 */
export function PageList({ pages, tasks, areas, ticks, onTicks, now }: PageListProps) {
  return (
    <Stack gap="xl">
      <TickSection title="Pages" line="Tick the pages to work through." count={pages.length}>
        {pages.map((page) => {
          const checked = ticks.pages.includes(page.area);
          const blocked = checked ? null : blockedReason({ pages: [page.area] }, ticks, areas);
          return (
            <TickRow
              key={page.area}
              label={page.label}
              checked={checked}
              disabled={blocked !== null}
              detail={page.route}
              aside={changedLine(page, now)}
              notes={[
                ...(page.noRouteReason === undefined ? [] : [page.noRouteReason]),
                ...(page.heldBy === null ? [] : [`Waits for ${page.heldBy.title}`]),
                ...(blocked === null ? [] : [blocked]),
              ]}
              onChange={(on) => {
                onTicks({
                  ...ticks,
                  pages: on
                    ? [...ticks.pages, page.area]
                    : ticks.pages.filter((name) => name !== page.area),
                });
              }}
            />
          );
        })}
      </TickSection>
      {tasks.length === 0 ? null : (
        <TickSection
          title="Open UI Tasks"
          line="Board tasks that change a page. Tick one to work on it here."
          count={tasks.length}
        >
          {tasks.map((task) => {
            const checked = ticks.tasks.some((t) => t.taskId === task.taskId);
            const blocked = checked
              ? null
              : blockedReason(task, othersOf(ticks, { taskId: task.taskId }), areas);
            return (
              <TickRow
                key={task.taskId}
                label={task.title}
                checked={checked}
                disabled={blocked !== null}
                aside={task.pages.map((name) => pageLabelIn(areas, name)).join(', ')}
                notes={blocked === null ? [] : [blocked]}
                menu={<TaskMenu taskId={task.taskId} title={task.title} ran={task.ran === true} />}
                onChange={(on) => {
                  onTicks({
                    ...ticks,
                    tasks: on
                      ? [...ticks.tasks, task]
                      : ticks.tasks.filter((t) => t.taskId !== task.taskId),
                  });
                }}
              />
            );
          })}
        </TickSection>
      )}
    </Stack>
  );
}
