import { ReviewerVerdict, type ReviewerAnswer, type WatchpointCardDetail } from '@10db/contracts';
import { Box, Group, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconHelpCircle, IconPlugConnectedX } from '@tabler/icons-react';

/** The verdict in the card's words, and the mark beside it. */
const VERDICT: Readonly<
  Record<
    ReviewerVerdict,
    { readonly words: string; readonly icon: typeof IconHelpCircle; readonly color: string }
  >
> = {
  [ReviewerVerdict.Clean]: {
    words: 'Reviewer found it clean',
    icon: IconHelpCircle,
    color: 'gray',
  },
  [ReviewerVerdict.Doubt]: { words: 'Reviewer is not sure', icon: IconHelpCircle, color: 'yellow' },
  [ReviewerVerdict.OneWayDoor]: {
    words: 'Reviewer found a one-way door',
    icon: IconAlertTriangle,
    color: 'orange',
  },
  [ReviewerVerdict.Unavailable]: {
    words: 'Reviewer couldn’t answer',
    icon: IconPlugConnectedX,
    color: 'gray',
  },
};

/** The daemon's lead for a verdict in the card's body, so the same words can be left out of it below the note. */
const BODY_LEAD: Readonly<Record<ReviewerVerdict, string>> = {
  [ReviewerVerdict.Clean]: 'Reviewer: clean.',
  [ReviewerVerdict.Doubt]: 'Reviewer is not sure.',
  [ReviewerVerdict.OneWayDoor]: 'Reviewer found a one-way door.',
  [ReviewerVerdict.Unavailable]: "The reviewer couldn't answer:",
};

interface Reviewed {
  readonly key: string;
  readonly label: string;
  readonly review: ReviewerAnswer;
}

/** The watchpoints on the card a reviewer passed to the builder, with what it said. */
export function reviewedWatchpoints(rows: WatchpointCardDetail['watchpoints']): Reviewed[] {
  return rows.flatMap((row) =>
    row.review === undefined ? [] : [{ key: row.key, label: row.label, review: row.review }],
  );
}

/**
 * The card's body without the paragraphs the reviewer notes already show. The daemon writes each as
 * "<label>: <lead> <reason>" with the notes on the next line; a paragraph that doesn't match stays, so a change in
 * the daemon's words shows them twice rather than losing them.
 */
export function bodyWithoutReviews(body: string, reviewed: readonly Reviewed[]): string {
  let rest = body;
  for (const { label, review } of reviewed) {
    const words = [
      `${label}: ${BODY_LEAD[review.verdict]} ${review.reason}`,
      ...(review.notes === undefined ? [] : [review.notes]),
    ].join('\n');
    rest = rest.replace(words, '');
  }
  return rest.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * What a fresh reviewer said of a watchpoint it passed to the builder, leading the card and set apart from the
 * watch's own text: the verdict and the watchpoint in a small line, the reviewer's reason in full weight, its notes
 * dimmed under it.
 */
export function ReviewerNote({ label, review }: Omit<Reviewed, 'key'>) {
  const verdict = VERDICT[review.verdict];
  const Icon = verdict.icon;
  return (
    <Box
      component="section"
      aria-label={`Reviewer on ${label}`}
      px="md"
      py={12}
      style={{
        background: 'var(--tendb-color-panel)',
        borderRadius: 'var(--mantine-radius-md)',
      }}
    >
      <Group gap={6} wrap="nowrap" mb={6}>
        <Icon
          size={16}
          stroke={1.5}
          aria-hidden
          style={{ flex: 'none', color: `var(--mantine-color-${verdict.color}-filled)` }}
        />
        <Text fz={12} fw={600}>
          {verdict.words}
        </Text>
        <Text fz={12} c="dimmed">
          {`on ${label}`}
        </Text>
      </Group>
      <Stack gap={4}>
        <Text fz="sm" c="bright" style={{ overflowWrap: 'anywhere' }}>
          {review.reason}
        </Text>
        {review.notes === undefined ? null : (
          <Text fz="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {review.notes}
          </Text>
        )}
      </Stack>
    </Box>
  );
}
