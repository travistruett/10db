import { ATTACHMENT_MAX_BYTES, type TaskAttachmentDto, type TaskId } from '@10db/contracts';
import { Progress, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { AttachPhase, runAttach, type AttachAdapter } from '../../attach';
import { useSendTaskAttachment } from '../../daemon/task-attachment-queries';

// How a task takes files, for every surface that attaches to one: the Board's cards, the task drawer,
// New Task and a proposal's card. One adapter, so a file is checked and sent the same way from each.

const MAX_MB = ATTACHMENT_MAX_BYTES / (1024 * 1024);

/** Why a file is too big to attach, or null; it is known before the file is read. */
export function tooBig(file: { readonly name: string; readonly size: number }): string | null {
  return file.size > ATTACHMENT_MAX_BYTES
    ? `${file.name} is over the limit of ${String(MAX_MB)} MB`
    : null;
}

/** The attach kit's adapter for one task: the size check the daemon would make, then the send. */
export function useTaskAttachAdapter(): (taskId: TaskId) => AttachAdapter<TaskAttachmentDto> {
  const { send, landed } = useSendTaskAttachment();
  return (taskId) => ({
    check: tooBig,
    send: async (file, report, signal) => {
      const attached = await send(taskId, file, report, signal);
      await landed(taskId);
      return attached;
    },
  });
}

let minted = 0;

/**
 * Sends files to a task from a surface with no place for chips (a Board card, New Task once its task
 * exists): one notification names the task and shows how far the files are, then what landed and why
 * any was refused. Resolves with the reasons refused, none when every file landed.
 */
export function useAttachWithNotice(): (
  task: { readonly id: TaskId; readonly title: string },
  files: readonly File[],
) => Promise<readonly string[]> {
  const adapterFor = useTaskAttachAdapter();
  return async (task, files) => {
    if (files.length === 0) return [];
    minted += 1;
    const id = `task-attach-${String(minted)}`;
    const title = `Attaching to "${task.title}"`;
    const body = (index: number, fraction: number) => (
      <Stack gap={6}>
        <Text size="xs" c="dimmed" truncate>
          {files.length === 1
            ? (files[0]?.name ?? '')
            : `${String(index + 1)} of ${String(files.length)}: ${files[index]?.name ?? ''}`}
        </Text>
        <Progress
          size="xs"
          value={Math.round(fraction * 100)}
          aria-label={`Copying ${files[index]?.name ?? 'the file'}`}
        />
      </Stack>
    );
    notifications.show({
      id,
      title,
      message: body(0, 0),
      loading: true,
      autoClose: false,
      withCloseButton: false,
    });
    const refused: string[] = [];
    let done = 0;
    await runAttach(files, adapterFor(task.id), (index, step) => {
      switch (step.phase) {
        case AttachPhase.Sending:
          notifications.update({ id, title, message: body(index, step.progress), loading: true });
          return;
        case AttachPhase.Done:
          done += 1;
          return;
        case AttachPhase.Refused:
          refused.push(step.reason);
          return;
      }
    });
    notifications.update({
      id,
      loading: false,
      withCloseButton: true,
      color: refused.length > 0 ? 'red' : 'green',
      // A refusal stays until read; a plain success leaves on its own.
      autoClose: refused.length > 0 ? false : 4000,
      title:
        done === 0
          ? `Nothing was attached to "${task.title}"`
          : `Attached ${String(done)} ${done === 1 ? 'file' : 'files'} to "${task.title}"`,
      message:
        refused.length === 0 ? (
          'Every session on the task reads them at .10db/attachments/.'
        ) : (
          <Stack gap={2} role="alert">
            {refused.map((reason, index) => (
              <Text key={`${String(index)}-${reason}`} size="xs">
                {reason}
              </Text>
            ))}
          </Stack>
        ),
    });
    return refused;
  };
}
