import { WatchpointCardDetail, WatchpointChoice, type InboxItemDto } from '@10db/contracts';
import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { useWatchpointHits } from '../../daemon/watchpoint-queries';
import { WatchpointFolds, WholeDiff } from '../board/watchpoint-folds';
import { CardActions } from './card-actions';
import { CardSurface } from './card-surface';
import { decisionLine } from './decision-line';
import classes from './inbox-card.module.css';
import { PullRequestLink } from './pull-request-link';
import { useCardAnswer } from './use-card-answer';
import { useViewTaskButton } from './view-task';

export interface WatchpointCardProps {
  readonly item: InboxItemDto;
  /** The kind badge and title, laid out as on every other expanded card. */
  readonly header: ReactNode;
  /** The Send Back note, kept by the Inbox so deselecting the card does not lose it. */
  readonly note: string;
  readonly onNote: (note: string) => void;
  /** Called when the card turned out to be answered elsewhere; without it the card says so itself. */
  readonly onAnsweredElsewhere?: () => void;
  readonly framed?: boolean;
}

/**
 * A change that hit a watchpoint set to Hold: the daemon's summary, the pull request it holds, then the folds of the
 * run's reading, read live. It is answered Merge, which lets the pull request merge, or Send Back, which closes it
 * and files a follow-up with the note. A card with no pull request to hold is answered Looks Right instead, and the
 * run never waits on it.
 */
export function WatchpointCard({
  item,
  header,
  note,
  onNote,
  onAnsweredElsewhere,
  framed = true,
}: WatchpointCardProps) {
  const answer = useCardAnswer(item, {
    onAnswered: () => {
      onNote('');
    },
    onAnsweredElsewhere,
  });
  const workstreamId = item.targets[0]?.workstreamId;
  const reading = useWatchpointHits(workstreamId).data;
  const viewTask = useViewTaskButton(item, !framed);
  // A detail that does not parse is today's card: the daemon wrote it, and a stale one only loses the held parts.
  const parsed = WatchpointCardDetail.safeParse(item.detail);
  const held = parsed.success ? parsed.data.held : undefined;
  const prUrl = held?.prUrl ?? null;

  return (
    <CardSurface framed={framed}>
      <Stack gap={framed ? 'sm' : 'md'} className={framed ? undefined : classes['content']}>
        {header}
        {item.body === '' ? null : (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {item.body}
          </Text>
        )}
        {prUrl === null ? null : <PullRequestLink url={prUrl} />}
        {reading === undefined || reading.hits.length === 0 ? null : (
          <WatchpointFolds hits={reading.hits} open="all" />
        )}
      </Stack>
      <CardActions
        framed={framed}
        start={[
          viewTask,
          reading?.canOpenDiff === true && workstreamId !== undefined ? (
            <WholeDiff workstreamId={workstreamId} />
          ) : null,
        ]}
        error={answer.failure}
        decision={decisionLine(item)}
        sendBack={{
          label: 'What Needs to Change',
          description:
            held === undefined
              ? 'The follow-up task gets this note.'
              : 'Closes the pull request, and the follow-up task gets this note.',
          note,
          onNote,
          onSend: (trimmed) => {
            answer.respond({ choice: WatchpointChoice.SendBack, note: trimmed });
          },
          pending: answer.pending,
        }}
        primary={{
          label: held === undefined ? 'Looks Right' : 'Merge',
          loading: answer.pending,
          onClick: () => {
            answer.respond({
              choice: held === undefined ? WatchpointChoice.LooksRight : WatchpointChoice.Merge,
            });
          },
        }}
      />
    </CardSurface>
  );
}
