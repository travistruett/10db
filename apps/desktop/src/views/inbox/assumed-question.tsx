import type { DecisionRecording, InboxItemDto } from '@10db/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { dropCard, refreshCard } from '../../daemon/inbox-live';
import { useDaemon } from '../../daemon/provider';
import { useAnswerInbox } from '../../daemon/queries';
import type { NoteHandle } from './card-actions';
import { cardAnswer, recommended } from './card-answer';
import { InboxCard } from './inbox-card';
import { defaultRecording } from './record-decision';

/** What the builder has changed on one question: unset fields keep the card's own starting answer. */
interface Draft {
  readonly choice: string | null;
  readonly note: string;
  readonly recording: DecisionRecording | null | undefined;
  readonly error: string | null;
}

const NO_DRAFT: Draft = { choice: null, note: '', recording: undefined, error: null };

/** A question 10db went ahead on, with its answers: it starts on the option the run took, and an answer closes it. */
export function AssumedQuestion({ item }: { readonly item: InboxItemDto }) {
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
