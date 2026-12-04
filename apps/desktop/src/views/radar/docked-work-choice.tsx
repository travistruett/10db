import { WorkPlace, type ChatDto } from '@10db/contracts';
import { useState } from 'react';
import { useChatWork, useChooseWork, type ChoseWork } from '../../daemon/chat-work-queries';
import { useProjectFolder } from '../../daemon/project-folder-queries';
import { WorkBar } from '../sessions/work-bar';

/**
 * Where a docked chat's work happens, asked in place: the Sessions bar over the composer while the chat's work
 * state is choosing, so a discussion that makes a first change or runs outside its sandbox does not stop. The
 * turn resumes by itself once the builder picks. Nothing when the chat is not asking.
 */
export function DockedWorkChoice({
  chat,
  agentLabel,
}: {
  readonly chat: ChatDto;
  readonly agentLabel: string;
}) {
  const work = useChatWork(chat.id);
  const folder = useProjectFolder(chat.projectId);
  const choose = useChooseWork();
  const askedAt = chat.work?.askedAt ?? null;
  // Esc hides the bar until the chat asks again, which changes `askedAt`.
  const [hiddenFor, setHiddenFor] = useState<string | null | undefined>(undefined);
  const [settled, setSettled] = useState<ChoseWork['work'] | null>(null);
  if (chat.work?.place !== WorkPlace.Choosing || hiddenFor === askedAt) return null;
  return (
    <WorkBar
      key={askedAt ?? 'asked'}
      agentLabel={agentLabel}
      branch={work.data?.branch ?? folder?.branch ?? null}
      state={work.data}
      pending={choose.isPending}
      settled={settled}
      error={choose.error?.message ?? null}
      onHide={() => {
        setHiddenFor(askedAt);
      }}
      onChoose={(place) => {
        choose.mutate(
          { chatId: chat.id, place },
          {
            onSuccess: (answer) => {
              setSettled(answer.chosen ? null : answer.work);
            },
          },
        );
      }}
    />
  );
}
