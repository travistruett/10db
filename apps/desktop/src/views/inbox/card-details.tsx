import { BUILDER_OWNS_LABELS, briefOf, builderOwnsOf, type InboxItemDto } from '@10db/contracts';
import { Accordion, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { CardSection } from './card-section';

/**
 * The line saying why a hooks card is the builder's, with the tier's word. What running the hooks reaches is said only
 * here, so it stands above the answers; every other card says it in Details.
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
 * A card's one closed Details section, under its answers: 10db's own account of the card, each part under a
 * small label. What the builder needs in order to answer is never in here; it stands above the answers. Nothing
 * is drawn when there is nothing to put in it.
 */
export function CardDetails({
  item,
  more,
  happened = null,
  yoursAbove = false,
  children = null,
}: {
  readonly item: InboxItemDto;
  /** The brief's sentence when the card left it out because its title says it, so it shows nowhere else. */
  readonly happened?: string | null;
  /** Whether the card draws why it is yours above its answers, so Details leaves it out. */
  readonly yoursAbove?: boolean;
  /** Whether the children hold anything, since they are drawn only when they do. */
  readonly more: boolean;
  readonly children?: ReactNode;
}) {
  const brief = briefOf(item);
  if (brief === null && !more) return null;
  const owns = builderOwnsOf({ detail: item.detail, kind: item.kind });
  const tier = owns === null ? null : BUILDER_OWNS_LABELS[owns];
  const yours = yoursAbove ? null : (brief?.yours ?? null);
  return (
    <Accordion variant="contained" chevronPosition="left">
      <Accordion.Item value="details">
        <Accordion.Control>Details</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="md">
            {happened === null ? null : (
              <CardSection label="What happened" testId="brief-happened">
                <Text size="sm">{happened}</Text>
              </CardSection>
            )}
            {yoursAbove || (yours === null && tier === null) ? null : (
              <CardSection label="Why it is yours" testId="brief-yours">
                <Text size="sm">
                  {yours}
                  {tier === null ? null : (
                    <Text span c="dimmed" data-testid="card-owns">
                      {yours === null ? tier : ` (${tier})`}
                    </Text>
                  )}
                </Text>
              </CardSection>
            )}
            {brief === null ? null : (
              <CardSection label="If you leave it" testId="brief-if-left">
                <Text size="sm">{brief.ifLeft}</Text>
              </CardSection>
            )}
            {brief === null || brief.did.length === 0 ? null : (
              <CardSection label="What 10db did" testId="brief-did">
                <Stack gap={2}>
                  {brief.did.map((line) => (
                    <Text key={line} size="sm">
                      {line}
                    </Text>
                  ))}
                </Stack>
              </CardSection>
            )}
            {children}
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
