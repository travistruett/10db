import { mockupKeyDocument, MockupStepKey, type ShapeViewDto } from '@10db/contracts';
import {
  ActionIcon,
  Box,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useWindowEvent } from '@mantine/hooks';
import { IconArrowLeft, IconArrowRight, IconCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { MockupFull, MockupThumb } from './attachment-view';
import { mockupCards, type MockupCard } from './mockup-cards';
import { SteppingFrame } from './stepping-frame';

// The plan's mock-ups in one grid, two to a row: each card is the picture, the task it is for, Approved in
// green when it is, and where it came from. A click opens it full size; ← and → step through the grid's order.

function Card({ card, onOpen }: { readonly card: MockupCard; readonly onOpen: () => void }) {
  return (
    <UnstyledButton
      aria-label={`Open mock-up full size: ${card.title}`}
      onClick={onOpen}
      style={{ display: 'block', width: '100%', textAlign: 'left' }}
    >
      <Stack gap={6}>
        <MockupThumb source={card.source} title={card.title} />
        <Text fz={13} fw={600} c="bright" lineClamp={2}>
          {card.title}
        </Text>
        <Group gap={8} wrap="nowrap">
          {card.approved ? (
            <Text
              fz={12}
              c="green"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <IconCheck size={14} stroke={2} aria-hidden="true" />
              Approved
            </Text>
          ) : null}
          <Text fz={12} c="dimmed" truncate="end">
            {card.sourceLine}
          </Text>
        </Group>
      </Stack>
    </UnstyledButton>
  );
}

function Viewer({
  cards,
  index,
  onIndex,
}: {
  readonly cards: readonly MockupCard[];
  readonly index: number | null;
  readonly onIndex: (next: number | null) => void;
}) {
  const card = index === null ? undefined : cards[index];
  const step = (by: number): void => {
    if (index !== null) onIndex((index + by + cards.length) % cards.length);
  };
  useWindowEvent('keydown', (event) => {
    if (card === undefined || cards.length < 2) return;
    if (event.key === MockupStepKey.Previous) step(-1);
    else if (event.key === MockupStepKey.Next) step(1);
  });
  // A page with another to step to is drawn so that its frame passes ← and → on.
  const stepping =
    card?.source.kind === 'html' && cards.length > 1 ? mockupKeyDocument(card.source.html) : null;
  return (
    <Modal
      opened={card !== undefined}
      onClose={() => {
        onIndex(null);
      }}
      title={card === undefined ? '' : `Mock-up: ${card.title}`}
      size="xl"
    >
      {card === undefined ? null : (
        <Stack gap="sm">
          {stepping === null ? (
            <MockupFull key={card.id} source={card.source} title={card.title} />
          ) : (
            <SteppingFrame key={card.id} document={stepping} title={card.title} onStep={step} />
          )}
          <Group justify="space-between">
            <Text fz={12} c="dimmed">
              {`${String(index === null ? 0 : index + 1)} of ${String(cards.length)} · ${card.sourceLine}`}
            </Text>
            {cards.length < 2 ? null : (
              <Group gap={6}>
                <ActionIcon
                  variant="default"
                  aria-label="Previous mock-up"
                  onClick={() => {
                    step(-1);
                  }}
                >
                  <IconArrowLeft size={16} stroke={1.5} />
                </ActionIcon>
                <ActionIcon
                  variant="default"
                  aria-label="Next mock-up"
                  onClick={() => {
                    step(1);
                  }}
                >
                  <IconArrowRight size={16} stroke={1.5} />
                </ActionIcon>
              </Group>
            )}
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/** The plan's mock-ups, newest version of each, as a grid of cards. */
export function MockupGrid({ view }: { readonly view: ShapeViewDto }) {
  const cards = mockupCards(view);
  const [open, setOpen] = useState<number | null>(null);
  if (cards.length === 0)
    return (
      <Text size="sm" c="dimmed">
        No mock-ups yet. Drop one into the conversation, or ask for one.
      </Text>
    );
  return (
    <Box>
      <SimpleGrid cols={2} spacing="md" verticalSpacing="lg" aria-label="Mock-ups">
        {cards.map((card, i) => (
          <Card
            key={card.id}
            card={card}
            onOpen={() => {
              setOpen(i);
            }}
          />
        ))}
      </SimpleGrid>
      <Viewer cards={cards} index={open} onIndex={setOpen} />
    </Box>
  );
}
