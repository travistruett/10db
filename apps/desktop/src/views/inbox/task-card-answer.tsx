import {
  CardType,
  isAssumedQuestion,
  isCardType,
  isDismissable,
  isWaitingCard,
  type DecisionRecording,
  type InboxItemDto,
  type WorkstreamId,
} from '@10db/contracts';
import { Text } from '@mantine/core';
import { useRef, useState } from 'react';
import type { NoteHandle } from './card-actions';
import { cardAnswer, recommended } from './card-answer';
import { KEEP_OFF_NEEDS_PICK, keepOffNeedsPick } from './hook-approval';
import { InboxCard } from './inbox-card';
import { defaultRecording } from './record-decision';
import { useCardAnswer } from './use-card-answer';

/**
 * The open card a task's run waits on, newest first when there are several: one that asks for an answer. A flag
 * that only tells, a card 10db is still handling and a question it went ahead on ask nothing here. Nor does a
 * failed run's: the drawer shows its problems with the same ways on, whether or not the card has answers too.
 */
export function cardOfRun(
  items: readonly InboxItemDto[],
  run: WorkstreamId | undefined,
): InboxItemDto | null {
  if (run === undefined) return null;
  return (
    items
      .filter(
        (item) =>
          item.targets.some((target) => target.workstreamId === run) &&
          !isDismissable(item) &&
          !isCardType(item, CardType.TaskFailed) &&
          !isWaitingCard(item) &&
          !isAssumedQuestion(item),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
  );
}

/**
 * An Inbox card where its task is open: the same card, with the same answers, so a question is answered beside
 * the work it is about. It takes no keys of its own, since the drawer is not the Inbox. Give it the card's id as
 * its key, so one card's draft never reaches the next.
 */
export function TaskCardAnswer({ item }: { readonly item: InboxItemDto }) {
  const [choice, setChoice] = useState<string | null>(() => recommended(item));
  const [note, setNote] = useState('');
  const [recording, setRecording] = useState<DecisionRecording | null>(() =>
    defaultRecording(item),
  );
  const [sendBackNote, setSendBackNote] = useState('');
  const [myself, setMyself] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const noteRef = useRef<NoteHandle>(null);
  const answer = useCardAnswer(item, {
    onAnsweredElsewhere: () => {
      setStale(true);
    },
  });
  if (stale)
    return (
      <Text size="sm" role="status">
        This card was already answered.
      </Text>
    );
  const submit = (): void => {
    if (answer.pending) return;
    if (choice === null || !item.options.some((option) => option.label === choice)) {
      setRefusal('Choose an option first.');
      return;
    }
    if (keepOffNeedsPick(item, choice)) {
      setRefusal(KEEP_OFF_NEEDS_PICK);
      return;
    }
    setRefusal(null);
    answer.respond(cardAnswer(item, choice, note, recording));
  };
  return (
    <InboxCard
      item={item}
      count={1}
      selected={false}
      choice={choice}
      note={note}
      recording={recording}
      error={refusal ?? answer.failure}
      pending={answer.pending}
      noteRef={noteRef}
      onChoose={(picked) => {
        setChoice(picked);
        setRefusal(null);
      }}
      onNote={setNote}
      onRecord={setRecording}
      sendBackNote={sendBackNote}
      onSendBackNote={setSendBackNote}
      onAnsweredElsewhere={() => {
        setStale(true);
      }}
      onNoteFocus={() => undefined}
      onSubmit={submit}
      onDismiss={() => undefined}
      shortcuts={false}
      inTask
      answeringMyself={myself}
      onAnswerMyself={setMyself}
    />
  );
}
