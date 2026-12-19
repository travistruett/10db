import { BUILDER_OWNS_LABELS, briefOf, builderOwnsOf, type InboxItemDto } from '@10db/contracts';
import { Accordion, List, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * A card's one closed Details section, under its answers: what 10db already did, why the card is the
 * builder's (with the tier's word), what happens if it is left, then whatever else the card passes in (its
 * body). Nothing is drawn when there is nothing to put in it.
 */
export function CardDetails({
  item,
  more,
  children = null,
}: {
  readonly item: InboxItemDto;
  /** Whether the children hold anything, since they are drawn only when they do. */
  readonly more: boolean;
  readonly children?: ReactNode;
}) {
  const brief = briefOf(item);
  const owns = builderOwnsOf({ detail: item.detail, kind: item.kind });
  const tier = owns === null ? null : BUILDER_OWNS_LABELS[owns];
  if (brief === null && tier === null && !more) return null;
  return (
    <Accordion variant="contained" chevronPosition="left">
      <Accordion.Item value="details">
        <Accordion.Control>Details</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="xs">
            {brief === null || brief.did.length === 0 ? null : (
              <List size="xs" c="dimmed" spacing={2} data-testid="brief-did">
                {brief.did.map((line) => (
                  <List.Item key={line}>{line}</List.Item>
                ))}
              </List>
            )}
            {brief === null && tier === null ? null : (
              <Text size="sm" data-testid="brief-yours">
                <Text span fw={600}>
                  Why it is yours:{' '}
                </Text>
                {brief?.yours}
                {tier === null ? null : (
                  <Text span c="dimmed" data-testid="card-owns">
                    {brief === null ? tier : ` (${tier})`}
                  </Text>
                )}
              </Text>
            )}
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
