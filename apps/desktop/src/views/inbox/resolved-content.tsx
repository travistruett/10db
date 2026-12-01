import type { InboxItemDto } from '@10db/contracts';
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { CardHeader } from './card-header';
import { CardBody } from './inbox-card';
import classes from './inbox-card.module.css';
import { KIND_ICONS } from './kind-icons';
import { KIND_LABELS, optionLabel } from './permission-labels';
import { ResolvedDetail } from './resolved-detail';

/** The card's options as it offered them, read-only, with the one chosen marked. */
function ReadOnlyOptions({ item }: { readonly item: InboxItemDto }) {
  const chosen = item.answer?.choice ?? null;
  return (
    <Stack gap="xs">
      {item.options.map((option) => {
        const picked = option.label === chosen;
        return (
          <Paper
            key={option.label}
            withBorder
            p="sm"
            style={
              picked ? { borderColor: 'var(--mantine-primary-color-filled)' } : { opacity: 0.7 }
            }
          >
            <Group wrap="nowrap" align="flex-start" gap="sm">
              <IconCheck
                size={16}
                stroke={2}
                aria-hidden
                color="var(--mantine-primary-color-filled)"
                style={{ flexShrink: 0, marginTop: 2, visibility: picked ? 'visible' : 'hidden' }}
              />
              <div>
                <Group gap="xs">
                  <Text size="sm" fw={500}>
                    {optionLabel(item, option)}
                  </Text>
                  {picked ? (
                    <Badge size="xs" variant="light">
                      Chosen
                    </Badge>
                  ) : null}
                  {item.recommendation === option.label ? (
                    <Badge size="xs" variant="outline">
                      Recommended
                    </Badge>
                  ) : null}
                </Group>
                {option.description ? (
                  <Text size="xs" c="dimmed">
                    {option.description}
                  </Text>
                ) : null}
              </div>
            </Group>
          </Paper>
        );
      })}
    </Stack>
  );
}

/**
 * The content for a Resolved row: the card as it was asked (its head, body and options, read-only, the
 * chosen one marked), then how it closed.
 */
export function ResolvedContent({ item }: { readonly item: InboxItemDto }) {
  return (
    <Stack gap="md" className={classes['content']}>
      <CardHeader
        item={item}
        icon={KIND_ICONS[item.kind]}
        kind={KIND_LABELS[item.kind]}
        framed={false}
      />
      <CardBody item={item} />
      {item.options.length === 0 ? null : <ReadOnlyOptions item={item} />}
      <ResolvedDetail item={item} />
    </Stack>
  );
}
