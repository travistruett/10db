import type { TaskDto } from '@10db/contracts';
import { Button, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useRef } from 'react';
import { afterSend } from '../../conversation/drafts';
import { usePostTaskMessage } from '../../daemon/pass-queries';
import { dropPreviewPicks } from '../../desktop/preview';
import { draftKey, useSessionDraft } from '../sessions/session-drafts';
import { PickChips } from '../workbench/pick-chips';
import { picksMessage, withoutPick } from '../workbench/pick-message';

/**
 * The notes the builder marked up in a Try It of this task, waiting in its drawer. Send puts them in the
 * task's thread, where its next run reads them; it starts no run.
 */
export function TryItNotes({ task }: { readonly task: Pick<TaskDto, 'id' | 'projectId'> }) {
  const [draft, setDraft] = useSessionDraft(draftKey.task(task.id));
  const post = usePostTaskMessage(task.id);
  const head = useRef<HTMLDivElement>(null);
  const picks = draft.picks ?? [];
  if (picks.length === 0) return null;
  const send = (): void => {
    // Only the visible picks go from here. Review notes belong to the pass's composer.
    const sent = { ...draft, reviewNotes: [] };
    const message = picksMessage(sent);
    post.mutate(
      { text: message.text, pictures: message.pictures },
      {
        onSuccess: () => {
          setDraft((now) => afterSend(now, sent));
          void dropPreviewPicks(
            task.projectId,
            picks.map((p) => p.pick.id),
          );
        },
        onError: (error) => {
          notifications.show({
            color: 'red',
            title: "Couldn't send the notes",
            message: error.message,
          });
        },
      },
    );
  };
  return (
    <Stack gap="xs">
      <PickChips
        projectId={task.projectId}
        route={picks[0]?.pick.route ?? null}
        picks={picks}
        headRef={head}
        onRemove={(pickId) => {
          setDraft((now) => withoutPick(now, pickId));
          void dropPreviewPicks(task.projectId, [pickId]);
        }}
      />
      <Button size="xs" variant="light" loading={post.isPending} onClick={send}>
        Send Notes to This Task
      </Button>
    </Stack>
  );
}
