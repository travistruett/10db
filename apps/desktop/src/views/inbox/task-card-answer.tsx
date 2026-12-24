import {
  CardType,
  isAssumedQuestion,
  isCardType,
  isDismissable,
  isWaitingCard,
  type DecisionRecording,
  type InboxItemDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { Text } from '@mantine/core';
import { useRef, useState } from 'react';
import type { NoteHandle } from './card-actions';
import { cardAnswer, recommended } from './card-answer';
import { CardInTask } from './card-surface';
import { KEEP_OFF_NEEDS_PICK, keepOffNeedsPick } from './hook-approval';
import { InboxCard } from './inbox-card';
import { defaultRecording } from './record-decision';
import { useCardAnswer } from './use-card-answer';

/** Cards about something a run did on the side, or that it failed: its work does not wait on their answer. */
const ASIDE: readonly CardType[] = [
  CardType.TaskFailed,
  CardType.SkippedCalls,
  CardType.SettingsChanged,
  CardType.StrayWrite,
  CardType.GuardrailStray,
  CardType.ForeignClaimWrite,
];

/**
 * The open card a task's work waits on: the one its run names, else the newest that targets the run and asks for
 * an answer. A flag that only tells, a card 10db is still handling, a question it went ahead on and a card about
 * something else the run did ask nothing here. Nor does a failed run's: the drawer shows its problems with the
 * same ways on. A red base is fixed for every run it holds, so its card stays in the Inbox.
 */
export function cardOfRun(
  items: readonly InboxItemDto[],
  run: Pick<WorkstreamSummaryDto, 'id' | 'nextAction'> | undefined,
): InboxItemDto | null {
  if (run === undefined || run.nextAction.kind === 'base_red') return null;
  const asking = items.filter(
    (item) =>
      item.targets.some((target) => target.workstreamId === run.id) &&
      !isDismissable(item) &&
      !isWaitingCard(item) &&
      !isAssumedQuestion(item) &&
      !ASIDE.some((type) => isCardType(item, type)),
  );
  const named = 'inboxId' in run.nextAction ? run.nextAction.inboxId : null;
  return (
    asking.find((item) => item.id === named) ??
    asking.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ??
    null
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
    <CardInTask value>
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
    </CardInTask>
  );
}
