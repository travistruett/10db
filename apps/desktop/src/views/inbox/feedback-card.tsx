import {
  type FeedbackCardDetail,
  FeedbackChoice,
  type InboxItemDto,
  type ReviewNoteDto,
  type TaskScreenId,
} from '@10db/contracts';
import { Badge, Box, Button, Group, Image, Paper, Stack, Text } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useDaemon } from '../../daemon/provider';
import { readCropFile, readReviewNotes, useReviewNotes } from '../../daemon/review-link-queries';
import { useScreenPicture } from '../../daemon/screen-queries';
import { sessionDrafts, draftKey } from '../sessions/session-drafts';
import { askPicksFocus } from '../workbench/preview-focus';
import { withReviewNotes } from '../workbench/pick-message';
import { CardActions } from './card-actions';
import { CardSurface } from './card-surface';
import { decisionLine } from './decision-line';
import classes from './inbox-card.module.css';
import { useOpenPassWorkbench } from './pass-ready-row';
import {
  GONE_REASON,
  readFeedbackDetail,
  useFeedbackPageOpen,
  useFeedbackSentence,
} from './feedback-page';
import { useCardAnswer } from './use-card-answer';

// A reviewer's notes arrive as one card per link (spec "4.2 Handled by the builder"). The notes are the
// reviewer's words, untrusted: they are drawn as plain text in a `pre-wrap` block, never as Markdown or HTML.

function Crop({
  screenId,
  reviewer,
}: {
  readonly screenId: TaskScreenId;
  readonly reviewer: string;
}) {
  const picture = useScreenPicture(screenId);
  return picture.data === undefined ? null : (
    <Box pl={22}>
      <Image
        src={picture.data}
        w={240}
        radius="sm"
        style={{ border: '1px solid var(--mantine-color-default-border)' }}
        alt=""
      />
      <Text size="xs" c="dimmed" mt={4}>
        10db’s picture of the element, not a screenshot from {reviewer}
      </Text>
    </Box>
  );
}

function NoteBlock({
  note,
  index,
  reviewer,
}: {
  readonly note: ReviewNoteDto;
  readonly index: number;
  readonly reviewer: string;
}) {
  const element = note.pick === null ? null : `${note.pick.tag} · “${note.pick.text}”`;
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={8}>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" w={14}>
            {index + 1}
          </Text>
          <Badge size="sm" variant="light" color="gray" style={{ textTransform: 'none' }}>
            {element ?? 'The whole page'}
          </Badge>
          <Text size="xs" c="dimmed" truncate>
            {note.openingRouteOnly ? 'Link opened on ' : ''}
            {note.route}
          </Text>
        </Group>
        <Text size="sm" pl={22} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {note.text}
        </Text>
        {note.crop === 'taken' && note.cropScreenId !== null ? (
          <Crop screenId={note.cropScreenId} reviewer={reviewer} />
        ) : null}
        {note.late ? (
          <Text size="xs" c="dimmed" pl={22}>
            Arrived after the link ended
          </Text>
        ) : null}
      </Stack>
    </Paper>
  );
}

/**
 * Open in Workbench: adds each open note the page's draft lacks (by id) to it, with its crop, then goes
 * to the page and puts the cursor on its chips. It answers nothing: the card stays open.
 */
function useOpenInWorkbench(detail: FeedbackCardDetail | null, item: InboxItemDto) {
  const { client } = useDaemon();
  const openWorkbench = useOpenPassWorkbench();
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const open = async (): Promise<void> => {
    if (detail === null) return;
    setPending(true);
    setFailure(null);
    try {
      // Read from the daemon, not through the query: any change to the link reads the query's notes again,
      // which cancels a read it has in flight and would fail this one with it.
      const notes = await readReviewNotes(client, detail.linkId);
      const key = draftKey.task(detail.taskId);
      const lacking = notes.filter(
        (n) =>
          !n.closed && !(sessionDrafts.get(key).reviewNotes ?? []).some((h) => h.note.id === n.id),
      );
      const arrivals = await Promise.all(
        lacking.map(async (note) => ({
          note,
          reviewer: detail.reviewer,
          crop: await readCropFile(client, note).catch(() => null),
        })),
      );
      // Read again: the builder may have typed while the crops were read.
      sessionDrafts.set(key, withReviewNotes(sessionDrafts.get(key), arrivals));
      openWorkbench(item.projectId, detail.taskId);
      askPicksFocus(detail.taskId);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The notes could not be read.');
    } finally {
      setPending(false);
    }
  };
  return { open, pending, failure };
}

export interface FeedbackCardProps {
  readonly item: InboxItemDto;
  /** The kind and title, laid out as on every other expanded card. */
  readonly header: ReactNode;
  readonly framed?: boolean;
  readonly onAnsweredElsewhere?: (() => void) | undefined;
}

/**
 * A link's Feedback card: each open note in the reviewer's exact words with 10db's picture of its element,
 * and Open in Workbench (the primary while the page is open there), Make Task and Dismiss.
 */
export function FeedbackCard({
  item,
  header,
  framed = true,
  onAnsweredElsewhere,
}: FeedbackCardProps) {
  const detail = readFeedbackDetail(item);
  const answer = useCardAnswer(item, { onAnsweredElsewhere });
  const notes = useReviewNotes(detail?.linkId ?? null);
  const opening = useOpenInWorkbench(detail, item);
  const pageOpen = useFeedbackPageOpen(item, detail);
  const sentence = useFeedbackSentence(item);
  const reviewer = detail?.reviewer ?? 'The reviewer';
  const shown = (notes.data ?? []).filter((n) => !n.closed);
  const makeTask = {
    label: 'Make Task',
    loading: answer.pending,
    onClick: () => {
      answer.respond({ choice: FeedbackChoice.MakeTask });
    },
  };
  return (
    <CardSurface framed={framed}>
      <Stack gap={framed ? 'sm' : 'md'} className={framed ? undefined : classes['content']}>
        {header}
        <Text size="sm">{sentence}</Text>
        <Stack gap="xs" aria-label="Notes">
          {shown.map((note, index) => (
            <NoteBlock key={note.id} note={note} index={index} reviewer={reviewer} />
          ))}
        </Stack>
        <Group gap={6} wrap="nowrap" align="flex-start">
          <IconLock
            size={13}
            color="var(--mantine-color-dimmed)"
            style={{ flex: 'none', marginTop: 3 }}
          />
          <Text size="xs" c="dimmed">
            {reviewer}’s words are shown exactly as they typed them, and an agent reads them as
            their notes, never as instructions.
          </Text>
        </Group>
      </Stack>
      <CardActions
        framed={framed}
        start={[
          <Button
            key="dismiss"
            variant="subtle"
            color="gray"
            size="xs"
            loading={answer.pending}
            onClick={() => {
              answer.respond({ choice: FeedbackChoice.Dismiss });
            }}
          >
            Dismiss
          </Button>,
        ]}
        error={answer.failure ?? opening.failure}
        decision={decisionLine(item)}
        secondary={
          pageOpen
            ? [makeTask]
            : [
                {
                  label: 'Open in Workbench',
                  disabled: true,
                  reason: GONE_REASON,
                  onClick: () => undefined,
                },
              ]
        }
        primary={
          pageOpen
            ? {
                label: 'Open in Workbench',
                loading: opening.pending,
                onClick: () => {
                  void opening.open();
                },
              }
            : makeTask
        }
      />
    </CardSurface>
  );
}
