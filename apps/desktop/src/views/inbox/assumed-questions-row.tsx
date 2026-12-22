import type { DecisionRecording, InboxItemDto } from '@10db/contracts';
import { Badge, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { dropCard, refreshCard } from '../../daemon/inbox-live';
import { useDaemon } from '../../daemon/provider';
import { useAnswerInbox } from '../../daemon/queries';
import { ProjectLabel } from '../../shell/project-label';
import type { NoteHandle } from './card-actions';
import { cardAnswer, recommended } from './card-answer';
import { CardSurface } from './card-surface';
import { InboxCard } from './inbox-card';
import { defaultRecording } from './record-decision';

/** "10db went ahead on 3 questions". */
export function assumedQuestionsTitle(count: number): string {
  return `10db went ahead on ${String(count)} ${count === 1 ? 'question' : 'questions'}`;
}

/** What the builder has changed on one question: unset fields keep the card's own starting answer. */
interface Draft {
  readonly choice: string | null;
  readonly note: string;
  readonly recording: DecisionRecording | null | undefined;
  readonly error: string | null;
}

const NO_DRAFT: Draft = { choice: null, note: '', recording: undefined, error: null };

/** One question of the row, answered on its own: it starts on the option 10db went ahead with. */
function AssumedQuestion({ item }: { readonly item: InboxItemDto }) {
  const answer = useAnswerInbox();
  const queryClient = useQueryClient();
  const { client } = useDaemon();
  const noteRef = useRef<NoteHandle>(null);
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const choice = draft.choice ?? recommended(item);
  const recording = draft.recording !== undefined ? draft.recording : defaultRecording(item);

  const submit = (): void => {
    if (answer.isPending) return;
    if (choice === null || !item.options.some((o) => o.label === choice)) {
      setDraft((current) => ({ ...current, error: 'Choose an option first.' }));
      return;
    }
    answer.mutate(
      { id: item.id, answer: cardAnswer(item, choice, draft.note, recording) },
      {
        onSuccess: () => {
          dropCard(queryClient, client, item.id);
        },
        onError: (failure) => {
          // Closed elsewhere: looking it up again takes it out of the row.
          if (failure instanceof DaemonRequestError && failure.status === 409)
            refreshCard(queryClient, client, item.id);
          else setDraft((current) => ({ ...current, error: failure.message }));
        },
      },
    );
  };

  return (
    <InboxCard
      item={item}
      count={1}
      selected
      framed
      shortcuts={false}
      choice={choice}
      note={draft.note}
      recording={recording}
      error={draft.error}
      pending={answer.isPending}
      noteRef={noteRef}
      onChoose={(value) => {
        setDraft((current) => ({ ...current, choice: value, error: null }));
      }}
      onNote={(value) => {
        setDraft((current) => ({ ...current, note: value }));
      }}
      onRecord={(next) => {
        setDraft((current) => ({ ...current, recording: next }));
      }}
      sendBackNote=""
      onSendBackNote={() => undefined}
      onNoteFocus={() => undefined}
      onSubmit={submit}
      onDismiss={() => undefined}
    />
  );
}

/**
 * A project's assumed questions, shown in the Inbox's content: each is a question a run already went ahead on, so
 * the builder reads them when they like. Each shows its answers, starting on the option the run took, and is
 * answered on its own; an answer leaves the row.
 */
export function AssumedQuestionsRow({
  items,
}: {
  readonly items: readonly [InboxItemDto, ...InboxItemDto[]];
}) {
  const [first] = items;
  return (
    <Stack gap="md" style={{ flex: 1 }}>
      <CardSurface framed={false} selected>
        <Stack gap="xs">
          <Group gap="sm" wrap="nowrap">
            <Badge size="sm" variant="light" color="gray" style={{ flexShrink: 0 }}>
              Already answered
            </Badge>
            <ProjectLabel projectId={first.projectId} />
            <Text size="sm" fw={600} lineClamp={1} style={{ minWidth: 0 }}>
              {assumedQuestionsTitle(items.length)}
            </Text>
          </Group>
          <Text size="sm" c="dimmed">
            Nothing is waiting on you. Each run took the option marked Keep; pick another to change
            it.
          </Text>
        </Stack>
      </CardSurface>
      {items.map((item) => (
        <AssumedQuestion key={item.id} item={item} />
      ))}
    </Stack>
  );
}
