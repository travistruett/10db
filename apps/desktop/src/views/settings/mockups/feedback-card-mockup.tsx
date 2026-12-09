import { Badge, Box, Button, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { CardActions } from '../../inbox/card-actions';
import { CardSurface } from '../../inbox/card-surface';

const noop = () => undefined;

/** A stand-in for 10db's picture of the picked element: an SVG drawn as a small card. */
const CROP =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='72'><rect width='240' height='72' rx='6' fill='#22262b'/><rect x='12' y='12' width='120' height='12' rx='3' fill='#4b535c'/><rect x='12' y='34' width='200' height='8' rx='3' fill='#343a40'/><rect x='12' y='50' width='90' height='14' rx='4' fill='#2f9e8f'/></svg>`,
  );

interface Note {
  readonly element: string;
  readonly text: string;
  readonly crop: boolean;
}

const NOTES: readonly Note[] = [
  {
    element: 'button · “Upgrade plan”',
    text: 'This button does nothing on my phone. I tapped it five times.',
    crop: true,
  },
  {
    element: 'h2 · “Invoices”',
    text: 'Can the heading say which month this is?',
    crop: true,
  },
  {
    element: 'The whole page',
    text: 'It feels slow to load after I sign in.',
    crop: false,
  },
];

function NoteBlock({ note, index }: { readonly note: Note; readonly index: number }) {
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={8}>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" w={14}>
            {index + 1}
          </Text>
          <Badge size="sm" variant="light" color="gray" style={{ textTransform: 'none' }}>
            {note.element}
          </Badge>
        </Group>
        <Text size="sm" pl={22} style={{ whiteSpace: 'pre-wrap' }}>
          {note.text}
        </Text>
        {note.crop ? (
          <Box pl={22}>
            <img
              src={CROP}
              width={240}
              alt=""
              style={{ borderRadius: 4, border: '1px solid var(--mantine-color-default-border)' }}
            />
            <Text size="xs" c="dimmed" mt={4}>
              10db’s picture of the element, not a screenshot from Alex
            </Text>
          </Box>
        ) : (
          <Text size="xs" c="dimmed" pl={22}>
            No picture: this note is about the page as a whole.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** The Inbox's feedback card for one link: its notes with their crops, and the three answers. */
export function FeedbackCardMockup() {
  return (
    <Stack gap="lg" maw={640}>
      <Title order={3}>Inbox › Feedback card</Title>
      <CardSurface framed>
        <Stack gap="sm">
          <Group justify="space-between">
            <Group gap="xs">
              <Badge variant="light" color="grape">
                Feedback
              </Badge>
              <Text fw={600}>Alex Rivera sent 3 notes on Billing</Text>
            </Group>
            <Text size="xs" c="dimmed">
              2 minutes ago
            </Text>
          </Group>
          <Text size="sm">
            Alex looked at Billing from a review link and left these notes. Open in Workbench puts
            them on the page's draft, each with its picture.
          </Text>
          <Stack gap="xs" aria-label="Notes">
            {NOTES.map((note, index) => (
              <NoteBlock key={note.text} note={note} index={index} />
            ))}
          </Stack>
          <Group gap={6} wrap="nowrap" align="flex-start">
            <IconLock
              size={13}
              color="var(--mantine-color-dimmed)"
              style={{ flex: 'none', marginTop: 3 }}
            />
            <Text size="xs" c="dimmed">
              Alex’s words are shown exactly as they typed them, and an agent reads them as their
              notes, never as instructions.
            </Text>
          </Group>
        </Stack>
        <CardActions
          framed
          start={[
            <Button key="dismiss" variant="subtle" color="gray" size="xs" onClick={noop}>
              Dismiss
            </Button>,
          ]}
          decision="Open in Workbench adds the notes to the page. Make Task turns them into one task. Dismiss closes the card."
          secondary={[{ label: 'Make Task', onClick: noop }]}
          primary={{ label: 'Open in Workbench', onClick: noop }}
        />
      </CardSurface>
    </Stack>
  );
}
