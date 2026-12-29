import type { TaskId } from '@10db/contracts';
import { ActionIcon, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMessages } from '@tabler/icons-react';
import { useShapeOf } from '../../daemon/shape-queries';
import { useTaskSession } from '../../daemon/task-session-queries';
import { useOpenSession } from './open-session';

const LABEL = 'Open the Session It Came From';

/**
 * The session a task came from, for its drawer's top edge: the chat whose Do It made it, or the Plan it was written
 * in. It comes back first if it was closed or archived. A task filed by hand came from none and shows nothing.
 */
export function OpenSourceSession({ taskId }: { readonly taskId: TaskId }) {
  const session = useTaskSession(taskId);
  const planned = useShapeOf({ taskId }).data?.chatId;
  const openSession = useOpenSession();
  const chatId = session.data?.fromChat?.chatId ?? planned ?? null;
  // Until the chat is read, the Plan could stand in its place and then change under a press.
  if (session.isLoading || chatId === null) return null;
  const open = (): void => {
    openSession(chatId).catch((error: unknown) => {
      notifications.show({
        color: 'red',
        title: "Couldn't open the session",
        message: error instanceof Error ? error.message : String(error),
      });
    });
  };
  return (
    <Tooltip label={LABEL} withArrow>
      <ActionIcon variant="subtle" color="gray" aria-label={LABEL} onClick={open}>
        <IconMessages size={18} stroke={1.5} />
      </ActionIcon>
    </Tooltip>
  );
}
