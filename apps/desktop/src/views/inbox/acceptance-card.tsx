import {
  AcceptanceChoice,
  AcceptanceDetail,
  AcceptanceVerdict,
  briefOf,
  foundNote,
  type InboxItemDto,
} from '@10db/contracts';
import { Accordion, List, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { CardActions } from './card-actions';
import { CardBriefBlock } from './card-brief';
import { CardSurface } from './card-surface';
import { acceptanceCounts, decisionLine } from './decision-line';
import classes from './inbox-card.module.css';
import { isProductCallCard, isTryItCard } from './permission-labels';
import { useCardAnswer } from './use-card-answer';
import { useViewTaskButton } from './view-task';

export interface AcceptanceCardProps {
  readonly item: InboxItemDto;
  /** The kind badge and title, laid out as on every other expanded card. */
  readonly header: ReactNode;
  /** The Send back note, kept by the Inbox so deselecting the card does not lose it. */
  readonly note: string;
  readonly onNote: (note: string) => void;
  /** Called when the card turned out to be answered elsewhere; without it the card says so itself. */
  readonly onAnsweredElsewhere?: () => void;
  readonly framed?: boolean;
}

/** From here the evidence starts open: the Mac's pane has the room, a phone keeps it folded under the counts. */
const WIDE_QUERY = '(min-width: 48em)';

/** The fold's header: how many checks are unconfirmed and whether an extra behaviour is named. */
const evidenceHeader = (unmet: number, extra: boolean): string =>
  [unmet === 0 ? null : `${String(unmet)} not confirmed`, extra ? '1 extra' : null]
    .filter((part) => part !== null)
    .join(', ');

/**
 * What 10db could not confirm on work that went on, after asking for more as often as its budget allows, or
 * that only the builder can confirm: the builder says it looks done, says it is not needed, which takes it off
 * the task, or says it needs work with a note, which files a follow-up task. The run never waits on this card.
 */
export function AcceptanceCard({
  item,
  header,
  note,
  onNote,
  onAnsweredElsewhere,
  framed = true,
}: AcceptanceCardProps) {
  const answer = useCardAnswer(item, {
    onAnswered: () => {
      onNote('');
    },
    onAnsweredElsewhere,
  });
  const viewTask = useViewTaskButton(item, !framed);
  const detail = AcceptanceDetail.safeParse(item.detail);
  const open = detail.success
    ? detail.data.criteria.filter((c) => c.verdict !== AcceptanceVerdict.Met)
    : [];

  const { unmet, extra } = acceptanceCounts(item);
  // Read before the first paint, so the fold mounts open or shut and never springs open.
  const wide = useMediaQuery(WIDE_QUERY, true, { getInitialValueInEffect: false });

  // A try-it card asks for a quick test of a change that is in the builder's hands: its body says what to do, and
  // it has no evidence to show.
  const tryIt = isTryItCard(item);
  // The builder's own product call reads as that call: Right As It Is, Not Needed, Change It.
  const productCall = isProductCallCard(item);
  // Review findings already filed as a task: the card names it on its last line and offers no Needs Work.
  const canSendBack = item.options.some((o) => o.label === AcceptanceChoice.SendBack);
  const followUpLine = canSendBack || tryIt ? null : (item.body.split('\n').at(-1) ?? null);

  return (
    <CardSurface framed={framed}>
      <Stack gap={framed ? 'sm' : 'md'} className={framed ? undefined : classes['content']}>
        {header}
        <CardBriefBlock item={item} listButtons />
        {tryIt ? (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {item.body}
          </Text>
        ) : null}
        {tryIt || (open.length === 0 && !extra) ? null : (
          // The header says the counts and the line by the buttons says what each answer does; a phone folds the
          // evidence away under them.
          <Accordion
            variant="contained"
            chevronPosition="left"
            defaultValue={wide ? 'evidence' : null}
          >
            <Accordion.Item value="evidence">
              <Accordion.Control>{evidenceHeader(unmet, extra)}</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="sm">
                  {open.length === 0 ? null : (
                    <List size="sm" spacing={4}>
                      {open.map((c) => (
                        <List.Item key={c.criterion}>
                          {c.criterion}
                          <Text size="xs" c="dimmed">
                            {foundNote(c.note)}
                          </Text>
                        </List.Item>
                      ))}
                    </List>
                  )}
                  {detail.success && detail.data.unasked !== null ? (
                    <Text size="sm">
                      It may also do something the task didn't ask for: {detail.data.unasked}
                    </Text>
                  ) : null}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        )}
        {followUpLine === null ? null : <Text size="sm">{followUpLine}</Text>}
      </Stack>
      <CardActions
        framed={framed}
        start={[viewTask]}
        error={answer.failure}
        // The brief's own lines say what each button does.
        decision={briefOf(item) === null ? decisionLine(item) : null}
        sendBack={
          canSendBack || tryIt
            ? {
                label: tryIt ? 'What Is Still Broken' : 'What Needs to Change',
                buttonLabel: tryIt ? 'Still Broken' : productCall ? 'Change It' : 'Needs Work',
                description: 'A new task to fix it gets this note.',
                note,
                onNote,
                onSend: (trimmed) => {
                  answer.respond({ choice: AcceptanceChoice.SendBack, note: trimmed });
                },
                pending: answer.pending,
              }
            : null
        }
        secondary={
          item.options.some((o) => o.label === AcceptanceChoice.Drop)
            ? [
                {
                  label: tryIt ? 'Skip' : 'Not Needed',
                  disabled: answer.pending,
                  onClick: () => {
                    answer.respond({ choice: AcceptanceChoice.Drop });
                  },
                },
              ]
            : []
        }
        primary={{
          label: tryIt ? 'Works' : productCall ? 'Right As It Is' : 'Looks Done',
          loading: answer.pending,
          onClick: () => {
            answer.respond({ choice: AcceptanceChoice.Accept });
          },
        }}
      />
    </CardSurface>
  );
}
