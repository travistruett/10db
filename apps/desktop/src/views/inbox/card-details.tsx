import { BUILDER_OWNS_LABELS, briefOf, builderOwnsOf, type InboxItemDto } from '@10db/contracts';
import { Accordion, List, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * The line saying why a card is the builder's, with the tier's word. Where what the answer allows turns on it (a
 * permission or a hooks card) it stands above the answers; on the rest it is in Details.
 */
export function YoursLine({
  item,
  yours,
}: {
  readonly item: InboxItemDto;
  readonly yours: string | null;
}) {
  const owns = builderOwnsOf({ detail: item.detail, kind: item.kind });
  const tier = owns === null ? null : BUILDER_OWNS_LABELS[owns];
  if (yours === null && tier === null) return null;
  return (
    <Text size="sm" data-testid="brief-yours">
      <Text span fw={600}>
        Why it is yours:{' '}
      </Text>
      {yours}
      {tier === null ? null : (
        <Text span c="dimmed" data-testid="card-owns">
          {yours === null ? tier : ` (${tier})`}
        </Text>
      )}
    </Text>
  );
}

/**
 * A card's one closed Details section, under its answers: what 10db already did, why the card is the
 * builder's (with the tier's word), what happens if it is left, then whatever else the card passes in (its
 * body). Nothing is drawn when there is nothing to put in it.
 */
export function CardDetails({
  item,
  more,
  happened = null,
  yoursAbove = false,
  holds = null,
  children = null,
}: {
  readonly item: InboxItemDto;
  /** The brief's sentence when the card left it out because its title says it, so it shows nowhere else. */
  readonly happened?: string | null;
  /** Whether the card draws why it is yours above its answers, so Details leaves it out. */
  readonly yoursAbove?: boolean;
  /** What is inside besides words, such as "3 findings", said on the closed section. */
  readonly holds?: string | null;
  /** Whether the children hold anything, since they are drawn only when they do. */
  readonly more: boolean;
  readonly children?: ReactNode;
}) {
  const brief = briefOf(item);
  if (brief === null && !more) return null;
  return (
    <Accordion variant="contained" chevronPosition="left">
      <Accordion.Item value="details">
        <Accordion.Control>{holds === null ? 'Details' : `Details · ${holds}`}</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="xs">
            {happened === null ? null : (
              <Text size="sm" data-testid="brief-happened">
                {happened}
              </Text>
            )}
            {brief === null || brief.did.length === 0 ? null : (
              <List size="xs" c="dimmed" spacing={2} data-testid="brief-did">
                {brief.did.map((line) => (
                  <List.Item key={line}>{line}</List.Item>
                ))}
              </List>
            )}
            {yoursAbove ? null : <YoursLine item={item} yours={brief?.yours ?? null} />}
            {brief === null ? null : (
              <Text size="sm" data-testid="brief-if-left">
                <Text span fw={600}>
                  If you leave it:{' '}
                </Text>
                {brief.ifLeft}
              </Text>
            )}
            {children}
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
