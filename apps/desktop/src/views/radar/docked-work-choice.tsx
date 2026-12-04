import { WorkPlace, type ChatDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { useState, type ReactNode, type RefObject } from 'react';
import { useChatWork, useChooseWork, type ChoseWork } from '../../daemon/chat-work-queries';
import { useProjectFolder } from '../../daemon/project-folder-queries';
import { useProjects } from '../../daemon/queries';
import { barHidden } from '../sessions/bar-hidden';
import { settledWords, WorkBar } from '../sessions/work-bar';

/**
 * Where a docked chat's work happens, asked in place: the Sessions bar over the composer while the chat's work
 * state is choosing, so a discussion that makes a first change or runs outside its sandbox does not wait on a
 * question only Sessions shows. The turn resumes by itself once the builder picks; the ask card that may follow is
 * the conversation's own (`DockedAsk`). Nothing when the chat is not asking, is sealed or its project is gone.
 * Esc hides the question until the chat asks again, as Sessions does, and a pick or Esc returns the focus to the
 * composer.
 */
export function DockedWorkChoice({
  chat,
  agentLabel,
  sealed,
  input,
}: {
  readonly chat: ChatDto;
  readonly agentLabel: string;
  /** Its work moved to a task: nothing to ask. */
  readonly sealed: boolean;
  /** The composer's input, which takes the focus back. */
  readonly input?: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
}): ReactNode {
  const work = useChatWork(chat.id);
  const folder = useProjectFolder(chat.projectId);
  const projects = useProjects();
  const choose = useChooseWork();
  const askedAt = chat.work?.askedAt ?? null;
  // Esc hides the bar until a refused change asks again, which changes `askedAt`.
  const [hiddenFor, setHiddenFor] = useState<string | null | undefined>(() =>
    barHidden.get(chat.id),
  );
  // What a lost choice said, kept with the question it answered so it never shows under a later one.
  const [settled, setSettled] = useState<{
    readonly work: ChoseWork['work'];
    readonly askedAt: string | null;
  } | null>(null);
  const removed =
    projects.data !== undefined && !projects.data.some((project) => project.id === chat.projectId);
  const asking = chat.work?.place === WorkPlace.Choosing && hiddenFor !== askedAt;
  const shown =
    settled !== null && (askedAt === null || settled.askedAt === askedAt) ? settled.work : null;
  if (sealed || removed) return null;
  if (!asking)
    return shown === null ? null : (
      <Text size="xs" c="dimmed" px="md" role="status">
        {settledWords(shown)}
      </Text>
    );
  return (
    <WorkBar
      key={askedAt ?? 'asked'}
      agentLabel={agentLabel}
      branch={work.data?.branch ?? folder?.branch ?? null}
      state={work.data}
      pending={choose.isPending}
      settled={shown}
      error={choose.error?.message ?? null}
      onHide={() => {
        barHidden.set(chat.id, askedAt);
        setHiddenFor(askedAt);
        input?.current?.focus();
      }}
      onChoose={(place) => {
        choose.mutate(
          { chatId: chat.id, place },
          {
            onSuccess: (answer) => {
              setSettled(answer.chosen ? null : { work: answer.work, askedAt });
              input?.current?.focus();
            },
          },
        );
      }}
    />
  );
}
