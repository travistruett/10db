import {
  InboxListState,
  InboxOutcome,
  inboxOutcome,
  isAssumedQuestion,
  isDismissable,
  Urgency,
  type InboxItemDto,
} from '@10db/contracts';
import { assumedQuestionsTitle } from './assumed-questions-row';
import { cardSentence, repeatsTitle } from './card-sentence';
import { cardWorkOf } from './card-work';
import { useFeedbackSentence } from './feedback-page';
import { Badge, Button, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { InboxRow } from '../../daemon/inbox-queries';
import { ProjectLabel } from '../../shell/project-label';
import { shortAgo } from '../factory/short-ago';
import classes from './inbox-row-item.module.css';
import { passReadyTitle } from './pass-ready-row';
import { answerWords } from './resolved-detail';
import { useSessionOfCard } from './session-card-link';
import { cardText } from './system-card-list';
import type { SystemCard } from './system-cards';
import { recipientsOf } from './waiting-row';

/** The words for how a resolved card closed, on its row and in the filter. */
export const OUTCOME_LABELS: Readonly<Record<InboxOutcome, string>> = {
  [InboxOutcome.Answered]: 'Answered',
  [InboxOutcome.TenDb]: 'Closed by 10db',
  [InboxOutcome.Slack]: 'Slack Answer',
};

export const OpenRowKind = { System: 'system', Inbox: 'inbox' } as const;
export type OpenRowKind = (typeof OpenRowKind)[keyof typeof OpenRowKind];

/**
 * A row of Open: one of 10db's own cards, or a row the daemon sent. `key` is what selection follows.
 * `element` is what the row's element is kept by: a flag's key holds its words, so a card whose words change
 * gets a new key, and keyed by that its element would be replaced under the pointer, losing a click whose
 * press came before the change and release after. The row's first card stays the same through it.
 */
export type OpenRow =
  | {
      readonly kind: typeof OpenRowKind.System;
      readonly key: string;
      readonly element: string;
      readonly card: SystemCard;
    }
  | {
      readonly kind: typeof OpenRowKind.Inbox;
      readonly key: string;
      readonly element: string;
      readonly row: InboxRow;
    };

/** The row of a system card; its key never collides with a card's id or a group's key. */
export function systemRow(card: SystemCard): OpenRow {
  const key = `system:${card.key}`;
  return { kind: OpenRowKind.System, key, element: key, card };
}

export function inboxRowOf(row: InboxRow): OpenRow {
  return { kind: OpenRowKind.Inbox, key: row.key, element: row.items[0].id, row };
}

const firstLine = (text: string): string => text.split('\n')[0] ?? '';

export function Lines({
  mark = null,
  title,
  count,
  age,
  second,
  failure,
  titleLines = 1,
}: {
  /** How many lines the title may take before it is cut; Activity's rows keep one. */
  readonly titleLines?: 1 | 2;
  /** A mark before the title, where it tells rows apart (a warning in Activity); most rows have none. */
  readonly mark?: ReactNode;
  readonly title: string;
  readonly count: number;
  readonly age: string | null;
  readonly second: ReactNode;
  readonly failure: string | null;
}) {
  return (
    <div className={classes['item']}>
      <div className={classes['titleLine']}>
        {mark}
        <Text
          fz={13}
          fw={500}
          c="var(--mantine-color-bright)"
          lineClamp={titleLines}
          title={title}
          style={{ minWidth: 0, lineHeight: 1.3, overflowWrap: 'anywhere' }}
        >
          {title}
        </Text>
        {count > 1 ? (
          <Text fz={11} c="dimmed" style={{ flexShrink: 0 }}>
            {`×${String(count)}`}
          </Text>
        ) : null}
        {age === null ? null : (
          <Text
            fz={11}
            c="dimmed"
            style={{ flexShrink: 0, marginLeft: 'auto', whiteSpace: 'nowrap' }}
          >
            {age}
          </Text>
        )}
      </div>
      <div className={classes['line']}>
        {failure === null ? (
          second
        ) : (
          <Text fz={12} c="red" truncate style={{ minWidth: 0 }}>
            {failure}
          </Text>
        )}
      </div>
    </div>
  );
}

/** What a Waiting or Resolved row's second line says after the project. */
function closedLine(state: InboxListState, item: InboxItemDto, now: number): string {
  if (state === InboxListState.Waiting) {
    const sent = item.send?.sentAt;
    return `Waiting on ${recipientsOf(item)}${sent == null ? '' : ` · ${shortAgo(sent, now)}`}`;
  }
  const choice = item.answer?.choice;
  const answer =
    choice === undefined || choice === 'dismissed' ? 'Dismissed' : answerWords(item, choice);
  return `${OUTCOME_LABELS[inboxOutcome(item)]} · ${answer}`;
}

/** How long ago a row's card happened: Open's arrived, Waiting's was sent, Resolved's closed. */
function rowAge(state: InboxListState, item: InboxItemDto, now: number): string {
  if (state === InboxListState.Waiting && item.send?.sentAt != null)
    return shortAgo(item.send.sentAt, now);
  return shortAgo(state === InboxListState.Resolved ? item.updatedAt : item.createdAt, now);
}

/**
 * A High marker on an Open row: Open lists the most urgent first, so it says why a row sits above
 * a newer one. Normal and Low rows are the common case and carry none.
 */
function UrgencyMark({ urgency }: { readonly urgency: Urgency }) {
  if (urgency !== Urgency.High) return null;
  return (
    <Badge size="xs" color="red" variant="light" style={{ flexShrink: 0 }}>
      High
    </Badge>
  );
}

/** A row's one sentence, none when the title already says it. */
function rowSentence(item: InboxItemDto): string {
  const sentence = cardSentence(item);
  return sentence === null || repeatsTitle(sentence, item.title) ? '' : sentence;
}

/** Whether the card's title already holds the name of its task, so the second line need not say it again. */
function titleNamesWork(item: InboxItemDto, workTitle: string | null): boolean {
  return workTitle !== null && item.title.toLowerCase().includes(workTitle.toLowerCase());
}

/**
 * What an Open row says after its title: the source (the project's mark, then the task's or chat's name, so the
 * mark alone says the project) and, where the title already names the task, the project and the card's sentence.
 */
function OpenSource({ item }: { readonly item: InboxItemDto }) {
  const session = useSessionOfCard(item);
  const sentence = useFeedbackSentence(item);
  const work = cardWorkOf(item);
  const named = titleNamesWork(item, work.title);
  const showsSource = session !== null || (work.title !== null && !named);
  return (
    <>
      <ProjectLabel projectId={item.projectId} showName={!showsSource} />
      {session !== null ? (
        <>
          <Badge size="xs" variant="outline" style={{ flexShrink: 0 }}>
            Chat
          </Badge>
          <Text fz={12} c="var(--mantine-color-text)" truncate style={{ minWidth: 0 }}>
            {session.title}
          </Text>
        </>
      ) : (
        <Text
          fz={12}
          c={
            work.title === null || named || sentence !== null
              ? 'dimmed'
              : 'var(--mantine-color-text)'
          }
          truncate
          style={{ minWidth: 0 }}
        >
          {sentence ?? (named ? rowSentence(item) : (work.title ?? rowSentence(item)))}
        </Text>
      )}
    </>
  );
}

/**
 * The two lines of a row in the panel (spec §4.1 "A row"): the title, how many and how long ago,
 * then the project and what the card is about.
 */
export function InboxRowItem({
  row,
  state,
  now,
  failure,
}: {
  readonly row: OpenRow;
  readonly state: InboxListState;
  readonly now: number;
  /** Why this row's last dismiss failed, shown on the row. */
  readonly failure: string | null;
}) {
  if (row.kind === OpenRowKind.System) {
    const { title, body } = cardText(row.card);
    return (
      <Lines
        title={title}
        count={1}
        age={null}
        second={
          <Text fz={12} c="dimmed" truncate style={{ minWidth: 0 }}>
            {firstLine(body)}
          </Text>
        }
        failure={null}
      />
    );
  }
  const items = row.row.items;
  const [first] = items;
  const pass = row.row.passId !== null;
  const assumed = state === InboxListState.Open && isAssumedQuestion(first);
  return (
    <Lines
      titleLines={2}
      mark={state === InboxListState.Open ? <UrgencyMark urgency={first.urgency} /> : null}
      title={assumed ? assumedQuestionsTitle(items.length) : first.title}
      count={pass || assumed ? 1 : items.length}
      age={rowAge(state, first, now)}
      second={
        state === InboxListState.Open && !pass && !assumed ? (
          <OpenSource item={first} />
        ) : (
          <>
            <ProjectLabel projectId={first.projectId} />
            <Text fz={12} c="dimmed" truncate style={{ minWidth: 0 }}>
              {state !== InboxListState.Open
                ? closedLine(state, first, now)
                : pass
                  ? passReadyTitle(items.length)
                  : 'Nothing is waiting on you'}
            </Text>
          </>
        )
      }
      failure={failure}
    />
  );
}

/**
 * A dismissable row's Dismiss, drawn by the list beside the row's option. It is a flag row of Open that is not a
 * pass's; any other row has none.
 */
export function InboxRowDismiss({
  row,
  state,
  pending,
  onDismiss,
}: {
  readonly row: OpenRow;
  readonly state: InboxListState;
  readonly pending: boolean;
  readonly onDismiss: (row: InboxRow) => void;
}) {
  if (row.kind !== OpenRowKind.Inbox) return null;
  const items = row.row.items;
  const [first] = items;
  if (state !== InboxListState.Open || row.row.passId !== null || !isDismissable(first))
    return null;
  const verb = items.length > 1 ? 'Dismiss All' : 'Dismiss';
  return (
    <Button
      size="compact-xs"
      variant="default"
      loading={pending}
      aria-label={`${verb}: ${first.title}`}
      onClick={() => {
        onDismiss(row.row);
      }}
    >
      {verb}
    </Button>
  );
}
